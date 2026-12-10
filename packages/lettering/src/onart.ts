// Texte posé sur le dessin (onomatopées, texte libre) : masque des glyphes par couleur, test « fond uni ou dégradé doux » par densité de
// contours, effacement par reconstruction harmonique (prolonge un aplat ou un dégradé), inclinaison du texte d'origine et choix de
// l'emplacement d'une légende là où le dessin est le plus calme.
import { sampleMedianColor } from './background.js';
import { colorDistance, clampRect, growRect, intersectRect } from './mask.js';
import { dilate3, floodComponent, inpaintHarmonic, softMask, toFloatRgb } from './pixelops.js';
import type { PaintPatch } from './interior.js';
import type { Pixels, PxRect, Rgb, Surface } from './types.js';

/** Seuil de laplacien (plus grand écart par canal) au-delà duquel un pixel est un contour du dessin. */
const EDGE_THRESHOLD = 18;
/** Part maximale de pixels de contour pour qu'un fond soit jugé « uni ou dégradé doux ». */
export const SMOOTH_EDGE_DENSITY = 0.05;

export interface OnArtAnalysis {
  rect: PxRect;
  pixels: Pixels;
  /** Pixels des glyphes (remplissage et contour). */
  glyph: Uint8Array;
  /** Glyphes dilatés : zone à reconstruire. */
  erase: Uint8Array;
  fillColor: Rgb;
  outlineColor?: Rgb;
  /** Inclinaison du texte d'origine (radians, 0 si pas fiable). */
  angle: number;
  smooth: boolean;
  edgeDensity: number;
  /** Boîte des glyphes (coordonnées de la surface). */
  ink: PxRect;
}

const rgbAt = (px: Pixels, i: number): Rgb => ({ r: px.data[i * 4] ?? 0, g: px.data[i * 4 + 1] ?? 0, b: px.data[i * 4 + 2] ?? 0 });

/** Carte des contours (laplacien 4 voisins) : 1 = contour. Les bords de la fenêtre ne sont pas évalués. */
export function edgeMap(px: Pixels): Uint8Array {
  const { width: w, height: h } = px;
  const out = new Uint8Array(w * h);
  for (let y = 1; y < h - 1; y++)
    for (let x = 1; x < w - 1; x++) {
      const i = y * w + x;
      let m = 0;
      for (let c = 0; c < 3; c++) {
        const v = px.data[i * 4 + c] ?? 0;
        const lap = Math.abs(4 * v - (px.data[(i - 1) * 4 + c] ?? 0) - (px.data[(i + 1) * 4 + c] ?? 0) - (px.data[(i - w) * 4 + c] ?? 0) - (px.data[(i + w) * 4 + c] ?? 0));
        if (lap > m) m = lap;
      }
      if (m > EDGE_THRESHOLD) out[i] = 1;
    }
  return out;
}

/** Deux couleurs d'encre dominantes (remplissage, contour) parmi les pixels de `use`. */
function inkColors(px: Pixels, use: Uint8Array): { a: Rgb; b?: Rgb } | undefined {
  const buckets = new Map<number, { n: number; r: number; g: number; b: number }>();
  for (let i = 0; i < px.width * px.height; i++) {
    if (!use[i]) continue;
    const c = rgbAt(px, i);
    const key = ((c.r >> 4) << 8) | ((c.g >> 4) << 4) | (c.b >> 4);
    const k = buckets.get(key);
    if (k) {
      k.n++;
      k.r += c.r;
      k.g += c.g;
      k.b += c.b;
    } else buckets.set(key, { n: 1, r: c.r, g: c.g, b: c.b });
  }
  const sorted = [...buckets.values()].sort((x, y) => y.n - x.n);
  const toRgb = (k: { n: number; r: number; g: number; b: number }): Rgb => ({ r: Math.round(k.r / k.n), g: Math.round(k.g / k.n), b: Math.round(k.b / k.n) });
  const first = sorted[0];
  if (!first) return undefined;
  const a = toRgb(first);
  // Deuxième couleur : franchement différente de la première et assez représentée.
  let b: Rgb | undefined;
  for (const k of sorted.slice(1)) {
    const c = toRgb(k);
    if (k.n >= 0.12 * first.n && colorDistance(a, c) > 90) {
      b = c;
      break;
    }
  }
  return b ? { a, b } : { a };
}

const lum = (c: Rgb): number => 0.299 * c.r + 0.587 * c.g + 0.114 * c.b;

/** Analyse un texte sur le dessin : `ext` est sa boîte (modèle ou pixels). Undefined si aucun glyphe n'est trouvé. */
export function analyzeOnArt(surface: Surface, ext: PxRect): OnArtAnalysis | undefined {
  const { width: SW, height: SH } = surface;
  const padX = Math.round(ext.width * 0.12) + 6;
  const padY = Math.round(ext.height * 0.25) + 6;
  const region = clampRect(growRect(ext, padX, padY), SW, SH);
  if (!region) return undefined;
  const px = surface.getPixels(region);
  const w = px.width;
  const h = px.height;
  const n = w * h;
  // Fond estimé : prolongement harmonique (lisse) de l'anneau de 3 px au bord de la région vers l'intérieur (aplat ou dégradé).
  const bg = toFloatRgb(px.data, n);
  {
    // Anneau de 3 px au bord de la région, côté par côté : un côté isolé (marge de la page, cadre, autre dessin) est écarté.
    const sides: Array<{ name: 'l' | 'r' | 't' | 'b'; median: Rgb; count: number }> = [];
    const at = (side: string, x: number, y: number): boolean =>
      side === 'l' ? x < 3 : side === 'r' ? x >= w - 3 : side === 't' ? y < 3 : y >= h - 3;
    for (const name of ['l', 'r', 't', 'b'] as const) {
      const med = sampleMedianColor({ width: w, height: h, data: px.data }, (x, y) => at(name, x, y));
      sides.push({ name, median: med, count: 1 });
    }
    const others = (s: (typeof sides)[number]): Array<(typeof sides)[number]> => sides.filter((o) => o !== s);
    const isolated = (s: (typeof sides)[number]): boolean => {
      const rest = others(s);
      const farAll = rest.every((o) => colorDistance(o.median, s.median) > 70);
      const restAgree = rest.every((p) => rest.every((q) => colorDistance(p.median, q.median) <= 70));
      return farAll && restAgree;
    };
    const usable = new Set(sides.filter((s) => !isolated(s)).map((s) => s.name));
    const ring = new Uint8Array(n);
    const unknownBg = new Uint8Array(n);
    for (let y = 0; y < h; y++)
      for (let x = 0; x < w; x++) {
        const i = y * w + x;
        const edge = ([...usable] as string[]).some((side) => at(side, x, y));
        ring[i] = edge ? 1 : 0;
        unknownBg[i] = edge ? 0 : 1;
      }
    inpaintHarmonic(bg, w, h, unknownBg, ring, 120);
  }
  const diff = new Uint8Array(n);
  const strong = new Uint8Array(n);
  for (let i = 0; i < n; i++) {
    const d = colorDistance(rgbAt(px, i), { r: bg[i * 3] ?? 0, g: bg[i * 3 + 1] ?? 0, b: bg[i * 3 + 2] ?? 0 });
    diff[i] = d > 26 ? 1 : 0;
    strong[i] = d >= 60 ? 1 : 0;
  }
  const extW = intersectRect(ext, region);
  if (!extW) return undefined;
  const inExt = new Uint8Array(n);
  const inExtDiff = new Uint8Array(n);
  for (let y = extW.y - region.y; y < extW.y - region.y + extW.height; y++)
    for (let x = extW.x - region.x; x < extW.x - region.x + extW.width; x++) {
      inExt[y * w + x] = 1;
      inExtDiff[y * w + x] = strong[y * w + x] ?? 0;
    }
  // Boîte du modèle approximative : un glyphe à moins d'~0,4 hauteur de ligne de la boîte en fait partie.
  const slack = Math.max(4, Math.round(Math.min(ext.height, ext.width) * 0.4));
  const wideRect = intersectRect(growRect(ext, slack, slack), region);
  const inWide = new Uint8Array(n);
  if (wideRect)
    for (let y = wideRect.y - region.y; y < wideRect.y - region.y + wideRect.height; y++)
      for (let x = wideRect.x - region.x; x < wideRect.x - region.x + wideRect.width; x++) inWide[y * w + x] = 1;
  const colors = inkColors(px, inExtDiff);
  if (!colors) return undefined;
  const near = (i: number): boolean => colorDistance(rgbAt(px, i), colors.a) <= 56 || (colors.b !== undefined && colorDistance(rgbAt(px, i), colors.b) <= 56);
  const fillGuess = colors.b && lum(colors.b) > lum(colors.a) ? colors.b : colors.a;
  const cand0 = new Uint8Array(n);
  for (let i = 0; i < n; i++) if (strong[i] && near(i)) cand0[i] = 1;
  // Composantes (jointes par une dilatation d'1 px) qui touchent la boîte du texte ; on écarte celles qui sont démesurées (dessin).
  const joined = dilate3(cand0, w, h, 1);
  const seen = new Uint8Array(n);
  const cand = new Uint8Array(n);
  for (let i = 0; i < n; i++) {
    if (!joined[i] || seen[i]) continue;
    const comp = floodComponent(joined, w, h, i, seen);
    let touches = false;
    let fills = 0;
    for (const p of comp.pixels) {
      if (inWide[p] && cand0[p]) touches = true;
      if (cand0[p] && colorDistance(rgbAt(px, p), fillGuess) <= 56) fills++;
    }
    // Un glyphe à contour contient aussi du remplissage clair : un trait sombre isolé (tête d'un personnage, bord de case) n'en est pas un.
    if (!touches || comp.pixels.length > 2.4 * ext.width * ext.height || (colors.b !== undefined && fills < 4)) continue;
    for (const p of comp.pixels) if (cand0[p]) cand[p] = 1;
  }
  let count = 0;
  let x0 = w, y0 = h, x1 = -1, y1 = -1;
  let sx = 0, sy = 0;
  for (let i = 0; i < n; i++) {
    if (!cand[i]) continue;
    count++;
    const x = i % w;
    const y = (i - x) / w;
    sx += x;
    sy += y;
    if (x < x0) x0 = x;
    if (x > x1) x1 = x;
    if (y < y0) y0 = y;
    if (y > y1) y1 = y;
  }
  if (count < 12) return undefined;
  // Inclinaison : axe principal des pixels de glyphe, si le bloc est assez allongé.
  const mx = sx / count;
  const my = sy / count;
  let sxx = 0, syy = 0, sxy = 0;
  for (let i = 0; i < n; i++) {
    if (!cand[i]) continue;
    const dx = (i % w) - mx;
    const dy = Math.floor(i / w) - my;
    sxx += dx * dx;
    syy += dy * dy;
    sxy += dx * dy;
  }
  const tr = sxx + syy;
  const det = sxx * syy - sxy * sxy;
  const disc = Math.sqrt(Math.max(0, (tr * tr) / 4 - det));
  const l1 = tr / 2 + disc;
  const l2 = Math.max(1e-6, tr / 2 - disc);
  let angle = 0;
  if (Math.sqrt(l1 / l2) >= 1.6) {
    angle = 0.5 * Math.atan2(2 * sxy, sxx - syy);
    if (Math.abs(angle) > (20 * Math.PI) / 180 || Math.abs(angle) < (2 * Math.PI) / 180) angle = 0;
  }
  // Zone effacée : glyphes dilatés de 3 px + halo (pixels un peu écartés du fond, collés aux glyphes : anti-crénelage, ombre).
  const core = dilate3(cand, w, h, 3);
  const near3 = dilate3(cand, w, h, 4);
  const erase = new Uint8Array(n);
  for (let i = 0; i < n; i++) erase[i] = core[i] || (near3[i] && diff[i]) ? 1 : 0;
  // Densité de contours du dessin autour (hors glyphes dilatés) : fond uni ou dégradé doux si faible.
  const edges = edgeMap(px);
  const wide = dilate3(erase, w, h, 2);
  let known = 0;
  let edgeCount = 0;
  for (let i = 0; i < n; i++) {
    if (wide[i]) continue;
    const x = i % w;
    const y = (i - x) / w;
    if (x < 1 || y < 1 || x > w - 2 || y > h - 2) continue;
    known++;
    if (edges[i]) edgeCount++;
  }
  const edgeDensity = known === 0 ? 1 : edgeCount / known;
  const ink = { x: region.x + x0, y: region.y + y0, width: x1 - x0 + 1, height: y1 - y0 + 1 };
  // Remplissage = couleur la plus claire des deux (texte blanc, contour sombre) ; sinon la dominante.
  let fillColor = colors.a;
  let outlineColor: Rgb | undefined;
  if (colors.b) {
    if (lum(colors.a) >= lum(colors.b)) {
      fillColor = colors.a;
      outlineColor = colors.b;
    } else {
      fillColor = colors.b;
      outlineColor = colors.a;
    }
  }
  return {
    rect: region,
    pixels: px,
    glyph: cand,
    erase,
    fillColor,
    ...(outlineColor ? { outlineColor } : {}),
    angle,
    smooth: edgeDensity < SMOOTH_EDGE_DENSITY,
    edgeDensity,
    ink,
  };
}

/** Efface les glyphes : reconstruction harmonique à partir des pixels voisins (prolonge un aplat ou un dégradé), bord adouci de 1 px. */
export function onArtPatch(an: OnArtAnalysis): PaintPatch {
  const { width: w, height: h } = an.pixels;
  const n = w * h;
  const soft = dilate3(an.erase, w, h, 1);
  const rgb = toFloatRgb(an.pixels.data, n);
  const known = new Uint8Array(n);
  for (let i = 0; i < n; i++) known[i] = soft[i] ? 0 : 1;
  inpaintHarmonic(rgb, w, h, soft, known, 150);
  const alpha = softMask(an.erase, w, h);
  const out = new Uint8ClampedArray(n * 4);
  for (let i = 0; i < n; i++) {
    const a = an.erase[i] ? 1 : Math.min(1, alpha[i]! * 1.5);
    if (a <= 0 || !soft[i]) continue;
    out[i * 4] = rgb[i * 3]!;
    out[i * 4 + 1] = rgb[i * 3 + 1]!;
    out[i * 4 + 2] = rgb[i * 3 + 2]!;
    out[i * 4 + 3] = Math.round(a * 255);
  }
  return { rect: an.rect, rgba: out };
}

/**
 * Emplacement d'une légende `width` x `height` autour de `ext` : le rectangle de plus faible densité de contours (le dessin y est
 * calme : ni visage ni trait fin), pas trop loin du texte, sans recouvrir `ext`. Undefined si rien ne tient dans la surface.
 */
export function pickCaptionRect(surface: Surface, ext: PxRect, width: number, height: number): { rect: PxRect; density: number } | undefined {
  const { width: SW, height: SH } = surface;
  if (width > SW || height > SH) return undefined;
  const win = clampRect(growRect(ext, width + 8, height + 8), SW, SH);
  if (!win) return undefined;
  const px = surface.getPixels(win);
  const w = px.width;
  const h = px.height;
  const edges = edgeMap(px);
  const integral = new Uint32Array((w + 1) * (h + 1));
  for (let y = 0; y < h; y++) {
    let row = 0;
    for (let x = 0; x < w; x++) {
      row += edges[y * w + x]!;
      integral[(y + 1) * (w + 1) + x + 1] = integral[y * (w + 1) + x + 1]! + row;
    }
  }
  const sum = (x: number, y: number, rw: number, rh: number): number =>
    integral[(y + rh) * (w + 1) + x + rw]! - integral[y * (w + 1) + x + rw]! - integral[(y + rh) * (w + 1) + x]! + integral[y * (w + 1) + x]!;
  const ex = ext.x - win.x;
  const ey = ext.y - win.y;
  const cx = ex + ext.width / 2;
  const cy = ey + ext.height / 2;
  const diag = Math.hypot(width + ext.width, height + ext.height);
  let best: { rect: PxRect; density: number; cost: number } | undefined;
  const step = Math.max(4, Math.round(Math.min(width, height) / 6));
  for (let y = 0; y + height <= h; y += step) {
    for (let x = 0; x + width <= w; x += step) {
      // Sans recouvrir le texte d'origine (marge de 2 px).
      if (x < ex + ext.width + 2 && x + width > ex - 2 && y < ey + ext.height + 2 && y + height > ey - 2) continue;
      const density = sum(x, y, width, height) / (width * height);
      const dist = Math.hypot(x + width / 2 - cx, y + height / 2 - cy);
      const cost = density + 0.06 * (dist / diag);
      if (!best || cost < best.cost) best = { rect: { x: win.x + x, y: win.y + y, width, height }, density, cost };
    }
  }
  return best ? { rect: best.rect, density: best.density } : undefined;
}
