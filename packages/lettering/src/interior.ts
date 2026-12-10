// Intérieur réel d'une bulle, calculé sur les pixels : diffusion depuis le texte sur les pixels proches de la couleur de la bulle,
// bornée par le trait du contour (fermeture des petites brèches par érosion du fond), puis masque des glyphes, couleur de fond (mode
// des pixels sans glyphe), zone de texte inscrite (transformée en distance) et pièce de peinture (glyphes dilatés, bord adouci,
// jamais hors de l'intérieur).
import { clampRect, colorDistance, growRect, intersectRect, unionRect } from './mask.js';
import { refineGlyphs } from './glyph-refine.js';
import { dilate3, dilateDisk, distanceToZero, erodeDisk, fillHoles, floodComponent, inpaintByCluster, inpaintHarmonic, modeColor, softMask, toFloatRgb } from './pixelops.js';
import type { MaskShape } from './shape.js';
import type { Pixels, PxRect, Rgb, Surface } from './types.js';

/** Écart de couleur (plus grand écart par canal) au-delà duquel un pixel n'est plus « du fond de la bulle ». */
export const FILL_TOLERANCE = 40;
/** Contour ouvert : marge (px) dont on élargit la boîte du texte quand elle s'ajoute à l'ellipse de la bulle. */
const BOUNDED_SEED_MARGIN = 14;

export interface InteriorAnalysis {
  /** Fenêtre d'analyse (coordonnées de la surface). */
  rect: PxRect;
  pixels: Pixels;
  /** 1 = intérieur de la bulle, glyphes compris, trait du contour exclu. */
  interior: Uint8Array;
  /** 1 = pixels d'encre (hors fond) : glyphes, ponctuation et parties collées au contour (jamais le contour). */
  glyph: Uint8Array;
  /** 1 = halo des glyphes (anti-crénelage, artefacts JPEG) à effacer en plus. */
  halo: Uint8Array;
  /** 1 = zone peignable : l'intérieur élargi à ce que le contour fermé enferme (bande translucide), hors contour. */
  reach: Uint8Array;
  fill: Rgb;
  /** Boîte exacte des glyphes (coordonnées de la surface). */
  ink: PxRect;
  /** `closed` : contour fermé ; `bounded` : contour ouvert, intérieur borné par la forme de la boîte du modèle. */
  closure: 'closed' | 'bounded';
}

export interface InteriorInput {
  /** Boîte (approximative) du texte : point de départ de la recherche. */
  seed: PxRect;
  /** Boîte de la bulle. */
  bbox: PxRect;
  barrier: 'ellipse' | 'rect';
  /** Couleur de fond indiquée par le modèle (candidate parmi d'autres). */
  hint?: Rgb | undefined;
  tol?: number;
}

const inEllipse = (box: PxRect, x: number, y: number, scale: number): boolean => {
  const dx = (x - (box.x + box.width / 2)) / ((box.width / 2) * scale);
  const dy = (y - (box.y + box.height / 2)) / ((box.height / 2) * scale);
  return dx * dx + dy * dy <= 1;
};

/** Seaux de couleur les plus fréquents (16 niveaux par canal) d'une zone : couleurs candidates du fond. */
function candidateColors(px: Pixels, inRegion: Uint8Array, max: number): Rgb[] {
  const buckets = new Map<number, { n: number; r: number; g: number; b: number }>();
  let total = 0;
  for (let i = 0; i < px.width * px.height; i++) {
    if (!inRegion[i]) continue;
    const o = i * 4;
    if ((px.data[o + 3] ?? 255) < 128) continue;
    const r = px.data[o] ?? 0;
    const g = px.data[o + 1] ?? 0;
    const b = px.data[o + 2] ?? 0;
    const key = ((r >> 4) << 8) | ((g >> 4) << 4) | (b >> 4);
    const k = buckets.get(key);
    if (k) {
      k.n++;
      k.r += r;
      k.g += g;
      k.b += b;
    } else buckets.set(key, { n: 1, r, g, b });
    total++;
  }
  const sorted = [...buckets.values()].sort((a, b) => b.n - a.n);
  const out: Rgb[] = [];
  for (const b of sorted) {
    if (out.length >= max) break;
    if (out.length > 0 && b.n < 0.08 * total) break;
    const c = { r: Math.round(b.r / b.n), g: Math.round(b.g / b.n), b: Math.round(b.b / b.n) };
    if (out.every((o) => colorDistance(o, c) > 24)) out.push(c);
  }
  return out;
}

interface Attempt {
  interior: Uint8Array;
  grown: Uint8Array;
  score: number;
  area: number;
  fill: Rgb;
  closure: 'closed' | 'bounded';
}

/**
 * Tente de trouver l'intérieur de la bulle autour de `input.seed`. Pour chaque couleur candidate du fond : pixels proches de la
 * couleur, érodés de k px (k = 1, 2, 3 : ferme les brèches du trait de moins de 2k px), composante qui recouvre le plus la zone de
 * recherche, rendue à sa taille (dilatation géodésique), trous remplis (les glyphes). Meilleur score = le plus de glyphes enfermés.
 * Contour ouvert (la diffusion déborde de la fenêtre) : on borne par la forme de la boîte du modèle. Undefined si rien de plausible.
 */
export function analyzeInterior(surface: Surface, input: InteriorInput): InteriorAnalysis | undefined {
  const { width: SW, height: SH } = surface;
  let tol = input.tol ?? FILL_TOLERANCE;
  const gx = Math.max(10, Math.round(input.bbox.width * 0.45));
  const gy = Math.max(10, Math.round(input.bbox.height * 0.45));
  const win = clampRect(unionRect(growRect(input.bbox, gx, gy), growRect(input.seed, 4, 4)), SW, SH);
  if (!win) return undefined;
  const px = surface.getPixels(win);
  const w = px.width;
  const h = px.height;
  const n = w * h;

  const margin = Math.max(8, Math.round(0.5 * Math.min(input.seed.width, input.seed.height)));
  const sr = intersectRect(growRect(input.seed, margin, margin), win);
  if (!sr) return undefined;
  const inSeed = new Uint8Array(n);
  let seedCount = 0;
  for (let y = sr.y - win.y; y < sr.y - win.y + sr.height; y++)
    for (let x = sr.x - win.x; x < sr.x - win.x + sr.width; x++) {
      inSeed[y * w + x] = 1;
      seedCount++;
    }
  if (seedCount < 9) return undefined;

  const cands = candidateColors(px, inSeed, 3);
  if (input.hint && cands.every((c) => colorDistance(c, input.hint!) > 24)) cands.push(input.hint);
  if (cands.length === 0) return undefined;

  const bboxW = { x: input.bbox.x - win.x, y: input.bbox.y - win.y, width: input.bbox.width, height: input.bbox.height };
  const dist = (i: number, c: Rgb): number => colorDistance({ r: px.data[i * 4] ?? 0, g: px.data[i * 4 + 1] ?? 0, b: px.data[i * 4 + 2] ?? 0 }, c);
  const edgeOk = (x0: number, y0: number, x1: number, y1: number): boolean =>
    !((x0 <= 0 && win.x > 0) || (y0 <= 0 && win.y > 0) || (x1 >= w - 1 && win.x + w < SW) || (y1 >= h - 1 && win.y + h < SH));

  const seedBox = {
    x0: input.seed.x - win.x - BOUNDED_SEED_MARGIN,
    y0: input.seed.y - win.y - BOUNDED_SEED_MARGIN,
    x1: input.seed.x - win.x + input.seed.width + BOUNDED_SEED_MARGIN,
    y1: input.seed.y - win.y + input.seed.height + BOUNDED_SEED_MARGIN,
  };
  const tryCandidate = (c: Rgb, bounded: boolean): Attempt | undefined => {
    const passable = new Uint8Array(n);
    for (let i = 0; i < n; i++) {
      if (dist(i, c) > tol) continue;
      if (bounded) {
        const x = (i % w) + 0.5;
        const y = Math.floor(i / w) + 0.5;
        const inside = input.barrier === 'ellipse' ? inEllipse(bboxW, x, y, 1.03) : x >= bboxW.x - 1 && x <= bboxW.x + bboxW.width + 1 && y >= bboxW.y - 1 && y <= bboxW.y + bboxW.height + 1;
        // Les lignes de texte débordent souvent de l'ellipse inscrite (coins) : la boîte du texte, un peu élargie, fait aussi partie de l'intérieur.
        if (!inside && !(x >= seedBox.x0 && x <= seedBox.x1 && y >= seedBox.y0 && y <= seedBox.y1)) continue;
      }
      passable[i] = 1;
    }
    const attemptK = (k: number): Attempt | undefined => {
      const eroded = k === 0 ? passable : erodeDisk(passable, w, h, k - 0.01, true);
      // Composantes de fond qui recouvrent la zone de recherche : la plus recouvrante ne doit pas déborder ; les autres, si elles ne
      // débordent pas non plus, lui sont réunies (une ombre du dessin, un détail sous une bulle translucide coupent le fond en morceaux).
      const seen = new Uint8Array(n);
      const comps: Array<{ pixels: number[]; overlap: number; leak: boolean }> = [];
      for (let i = 0; i < n; i++) {
        if (!inSeed[i] || !eroded[i] || seen[i]) continue;
        const comp = floodComponent(eroded, w, h, i, seen);
        let x0 = w;
        let y0 = h;
        let x1 = -1;
        let y1 = -1;
        let overlap = 0;
        for (const p of comp.pixels) {
          const x = p % w;
          const y = (p - x) / w;
          if (x < x0) x0 = x;
          if (x > x1) x1 = x;
          if (y < y0) y0 = y;
          if (y > y1) y1 = y;
          if (inSeed[p]) overlap++;
        }
        comps.push({ pixels: comp.pixels, overlap, leak: !edgeOk(x0, y0, x1, y1) });
      }
      if (comps.length === 0) return undefined;
      comps.sort((a, b) => b.overlap - a.overlap);
      const best = comps[0]!;
      if (best.leak) return undefined;
      const core = new Uint8Array(n);
      for (const comp of comps) {
        if (comp.leak || (comp !== best && comp.overlap < Math.max(20, 0.02 * seedCount))) continue;
        for (const p of comp.pixels) core[p] = 1;
      }
      // Rendu à sa taille : dilatation géodésique dans le fond.
      const grown = k === 0 ? core : dilate3(core, w, h, k, passable);
      const filled = fillHoles(grown, w, h);
      // Intérieur démesuré (deux bulles sans trait entre elles, fuite par une brèche large) : borné à la forme de la boîte du modèle.
      let total = 0;
      for (let i = 0; i < n; i++) total += filled[i] ?? 0;
      const boxArea = input.barrier === 'ellipse' ? (Math.PI / 4) * input.bbox.width * input.bbox.height : input.bbox.width * input.bbox.height;
      if (total > 1.35 * boxArea) {
        for (let i = 0; i < n; i++) {
          if (!filled[i]) continue;
          const x = (i % w) + 0.5;
          const y = Math.floor(i / w) + 0.5;
          const inside = input.barrier === 'ellipse' ? inEllipse(bboxW, x, y, 1.25) : x >= bboxW.x - 3 && x <= bboxW.x + bboxW.width + 3 && y >= bboxW.y - 3 && y <= bboxW.y + bboxW.height + 3;
          if (!inside) filled[i] = 0;
        }
      }
      let holes = 0;
      let area = 0;
      let solid = 0;
      for (let i = 0; i < n; i++) {
        if (!filled[i]) continue;
        area++;
        if (grown[i]) solid++;
        if (!grown[i] && inSeed[i]) holes++;
      }
      // Le fond de la bulle en est la majeure partie : un anneau fin (le trait du contour, glyphes collés compris) qui enferme la bulle
      // n'est pas « le fond ».
      if (solid < 0.35 * area) return undefined;
      // Les glyphes sont une minorité de l'intérieur : sinon c'est un anneau de fond autour d'autre chose (une bulle, un personnage).
      if (holes < 6 || holes > 0.5 * area) return undefined;
      if (area > 2.6 * input.bbox.width * input.bbox.height || area < 0.25 * seedCount) return undefined;
      const fill = modeColor(px.data, n, (i) => grown[i] === 1) ?? c;
      return { interior: filled, grown, score: holes, area, fill, closure: bounded ? 'bounded' : 'closed' };
    };
    if (bounded) return attemptK(0) ?? attemptK(1);
    // Fuite par une brèche étroite du trait : l'intérieur à k = 0 est bien plus grand que celui à k = 2 (qui ferme les brèches de 4 px).
    const a0 = attemptK(0);
    const a2 = attemptK(2);
    if (a0 && a2) return a0.area > 1.2 * a2.area ? a2 : a0;
    return a0 ?? a2 ?? attemptK(1) ?? attemptK(3);
  };

  const search = (bounded: boolean): Attempt | undefined => {
    let found: Attempt | undefined;
    for (const c of cands) {
      const a = tryCandidate(c, bounded);
      if (a && (!found || a.score > found.score)) found = a;
    }
    return found;
  };
  const ellipseArea = (Math.PI / 4) * input.bbox.width * input.bbox.height;
  let chosen = search(false);
  // Bulle translucide ou à fond nuancé : l'intérieur trouvé est trop petit, on réessaie avec une tolérance plus large.
  if (!chosen || chosen.area < 0.4 * ellipseArea) {
    tol = tol * 1.6;
    const wide = search(false);
    if (wide && (!chosen || wide.area > chosen.area)) chosen = wide;
    else tol = input.tol ?? FILL_TOLERANCE;
  }
  if (!chosen) {
    chosen = search(true);
  }
  if (!chosen) return undefined;

  // Glyphes : pixels de l'intérieur qui s'écartent du fond, puis affinage (ponctuation, glyphes collés au contour, halo).
  const glyph0 = new Uint8Array(n);
  for (let i = 0; i < n; i++) if (chosen.interior[i] && dist(i, chosen.fill) > tol) glyph0[i] = 1;
  const seedW = { x: input.seed.x - win.x, y: input.seed.y - win.y, width: input.seed.width, height: input.seed.height };
  const refined = refineGlyphs({ pixels: px, interior: chosen.interior, glyph: glyph0, fill: chosen.fill, seed: seedW });
  const glyph = refined.glyph;
  let gx0 = w;
  let gy0 = h;
  let gx1 = -1;
  let gy1 = -1;
  const rows = new Uint32Array(h);
  const cols = new Uint32Array(w);
  for (let i = 0; i < n; i++) {
    if (!glyph[i]) continue;
    const x = i % w;
    const y = (i - x) / w;
    rows[y] = (rows[y] ?? 0) + 1;
    cols[x] = (cols[x] ?? 0) + 1;
  }
  for (let y = 0; y < h; y++) if ((rows[y] ?? 0) >= 2) { gy0 = Math.min(gy0, y); gy1 = Math.max(gy1, y); }
  for (let x = 0; x < w; x++) if ((cols[x] ?? 0) >= 2) { gx0 = Math.min(gx0, x); gx1 = Math.max(gx1, x); }
  if (gx1 < 0 || gy1 < 0) return undefined;
  const ink = { x: win.x + gx0, y: win.y + gy0, width: gx1 - gx0 + 1, height: gy1 - gy0 + 1 };
  return { rect: win, pixels: px, interior: chosen.interior, glyph, halo: refined.halo, reach: refined.reach, fill: chosen.fill, ink, closure: chosen.closure };
}

/** Pièce de peinture : un rectangle de pixels RGBA, alpha > 0 seulement là où il faut peindre. */
export interface PaintPatch {
  rect: PxRect;
  rgba: Uint8ClampedArray;
}

/** Écart de luminance (0..255) à la médiane locale au-delà duquel un pixel du bord de la zone effacée est un trait fin, pas le fond. */
const THIN_STROKE_LUMA = 10;

/**
 * Zone à reconstruire élargie aux traits fins qui la bordent : dans une bulle translucide, le décor vu par transparence (traits clairs ou
 * gris) touche les glyphes ; pris comme source, il serait étalé en tache grise (fantôme en « › »). Ces pixels (à moins de 4 px de la zone,
 * luminance à plus de `THIN_STROKE_LUMA` de la médiane locale des pixels connus) ne servent pas de source ; ils ne sont pas repeints.
 */
function withThinStrokes(data: ArrayLike<number>, soft: Uint8Array, known: Uint8Array, w: number, h: number): Uint8Array {
  const n = w * h;
  const luma = new Float32Array(n);
  for (let i = 0; i < n; i++) luma[i] = 0.299 * (data[i * 4] ?? 0) + 0.587 * (data[i * 4 + 1] ?? 0) + 0.114 * (data[i * 4 + 2] ?? 0);
  const ring = dilate3(soft, w, h, 4);
  const unknown = Uint8Array.from(soft);
  const R = 4;
  const win: number[] = [];
  for (let y = 0; y < h; y++)
    for (let x = 0; x < w; x++) {
      const i = y * w + x;
      if (!ring[i] || soft[i] || !known[i]) continue;
      win.length = 0;
      for (let yy = Math.max(0, y - R); yy <= Math.min(h - 1, y + R); yy++)
        for (let xx = Math.max(0, x - R); xx <= Math.min(w - 1, x + R); xx++) {
          const j = yy * w + xx;
          if (known[j] && !soft[j]) win.push(luma[j]!);
        }
      if (win.length < 8) continue;
      win.sort((a, b) => a - b);
      if (Math.abs(luma[i]! - win[win.length >> 1]!) > THIN_STROKE_LUMA) unknown[i] = 1;
    }
  return unknown;
}

/**
 * Peinture de l'intérieur d'une bulle : les glyphes dilatés (`dilation` px, 3 par défaut) sont reconstruits à partir des pixels de fond
 * voisins (aplat, ou dégradé de la bulle), bord adouci de 1 px, le tout borné à l'intérieur : aucun pixel hors de l'intérieur n'est touché.
 */
export function interiorPatch(an: InteriorAnalysis, dilation = 3): PaintPatch {
  const { width: w, height: h } = an.pixels;
  const n = w * h;
  const reach = an.reach;
  const grown = dilate3(an.glyph, w, h, dilation, reach);
  const erase = new Uint8Array(n);
  for (let i = 0; i < n; i++) erase[i] = grown[i] || (an.halo[i] && reach[i]) ? 1 : 0;
  const soft = dilate3(erase, w, h, 1, reach);
  const rgb = toFloatRgb(an.pixels.data, n);
  const known = new Uint8Array(n);
  for (let i = 0; i < n; i++) {
    if (soft[i]) {
      rgb[i * 3] = an.fill.r;
      rgb[i * 3 + 1] = an.fill.g;
      rgb[i * 3 + 2] = an.fill.b;
    } else known[i] = reach[i] ?? 0;
  }
  inpaintByCluster(rgb, w, h, withThinStrokes(an.pixels.data, soft, known, w, h), known, 40);
  const alpha = softMask(erase, w, h);
  const out = new Uint8ClampedArray(n * 4);
  for (let i = 0; i < n; i++) {
    if (!reach[i]) continue;
    const a = erase[i] ? 1 : Math.min(1, alpha[i]! * 1.5);
    if (a <= 0) continue;
    out[i * 4] = rgb[i * 3]!;
    out[i * 4 + 1] = rgb[i * 3 + 1]!;
    out[i * 4 + 2] = rgb[i * 3 + 2]!;
    out[i * 4 + 3] = Math.round(a * 255);
  }
  return { rect: an.rect, rgba: out };
}

/**
 * Zone où le texte peut être lettré : l'intérieur éloigné du trait de `margin` px, débarrassé des pointes étroites (queue de la bulle)
 * par ouverture d'un disque de 45 % du rayon inscrit ; `pivotX` = colonne du centre inscrit. Undefined si l'intérieur est trop petit.
 */
export function interiorTextShape(interior: Uint8Array, rect: PxRect, marginPx?: number): MaskShape | undefined {
  const w = rect.width;
  const h = rect.height;
  const d = distanceToZero(interior, w, h);
  let dmax = 0;
  for (const v of d) if (v > dmax) dmax = v;
  if (dmax < 4) return undefined;
  const margin = marginPx ?? Math.max(3, Math.round(0.08 * dmax));
  const eroded = new Uint8Array(w * h);
  for (let i = 0; i < eroded.length; i++) eroded[i] = interior[i] && d[i]! > margin ? 1 : 0;
  const d2 = distanceToZero(eroded, w, h);
  let d2max = 0;
  for (const v of d2) if (v > d2max) d2max = v;
  if (d2max < 2) return undefined;
  const r = 0.45 * d2max;
  const seeds = new Uint8Array(w * h);
  for (let i = 0; i < seeds.length; i++) seeds[i] = d2[i]! >= r ? 1 : 0;
  const reach = dilateDisk(seeds, w, h, r);
  const data = new Uint8Array(w * h);
  let sx = 0;
  let sn = 0;
  let x0 = w;
  let y0 = h;
  let x1 = -1;
  let y1 = -1;
  for (let y = 0; y < h; y++)
    for (let x = 0; x < w; x++) {
      const i = y * w + x;
      if (!eroded[i] || !reach[i]) continue;
      data[i] = 1;
      if (x < x0) x0 = x;
      if (x > x1) x1 = x;
      if (y < y0) y0 = y;
      if (y > y1) y1 = y;
      if (d2[i]! >= 0.85 * d2max) {
        sx += x;
        sn++;
      }
    }
  if (x1 < 0 || sn === 0) return undefined;
  // Rogne la fenêtre à la boîte utile.
  const bw = x1 - x0 + 1;
  const bh = y1 - y0 + 1;
  const cropped = new Uint8Array(bw * bh);
  for (let y = 0; y < bh; y++) for (let x = 0; x < bw; x++) cropped[y * bw + x] = data[(y + y0) * w + x + x0]!;
  return { kind: 'mask', x: rect.x + x0, y: rect.y + y0, width: bw, height: bh, data: cropped, pivotX: rect.x + sx / sn + 0.5 };
}

// ---------------------------------------------------------------------------------------------------------------------
// Repli sans intérieur fermé : masque des glyphes seuls.

export interface GlyphFallback {
  rect: PxRect;
  pixels: Pixels;
  fill: Rgb;
  /** Pixels de glyphe (avant dilatation). */
  glyph: Uint8Array;
  /** Zone « fond ou glyphe » dans la forme de la bulle (pour borner le lettrage). */
  free: Uint8Array;
  ink: PxRect;
}

/**
 * Pas d'intérieur fermé : couleur du fond = mode des pixels du cœur de la bulle (ellipse ou rectangle de la boîte réduite à 85 %),
 * glyphes = pixels éloignés de cette couleur dans la boîte du texte (un peu élargie pour les boîtes mal calées). Undefined si plus de
 * 55 % de la zone s'écarte du fond : c'est du dessin, pas du texte.
 */
export function glyphFallback(surface: Surface, input: InteriorInput): GlyphFallback | undefined {
  const { width: SW, height: SH } = surface;
  const tol = input.tol ?? FILL_TOLERANCE;
  const win = clampRect(unionRect(growRect(input.bbox, 4, 4), growRect(input.seed, 6, 6)), SW, SH);
  if (!win) return undefined;
  const px = surface.getPixels(win);
  const w = px.width;
  const h = px.height;
  const n = w * h;
  const bboxW = { x: input.bbox.x - win.x, y: input.bbox.y - win.y, width: input.bbox.width, height: input.bbox.height };
  const insideBox = (i: number, scale: number): boolean => {
    const x = (i % w) + 0.5;
    const y = Math.floor(i / w) + 0.5;
    return input.barrier === 'ellipse'
      ? inEllipse(bboxW, x, y, scale)
      : Math.abs(x - (bboxW.x + bboxW.width / 2)) <= (bboxW.width / 2) * scale && Math.abs(y - (bboxW.y + bboxW.height / 2)) <= (bboxW.height / 2) * scale;
  };
  const fill = modeColor(px.data, n, (i) => insideBox(i, 0.85)) ?? input.hint;
  if (!fill) return undefined;
  const margin = Math.max(3, Math.round(0.15 * Math.min(input.seed.width, input.seed.height)));
  const sr = intersectRect(growRect(input.seed, margin, margin), win);
  if (!sr) return undefined;
  const glyph = new Uint8Array(n);
  let count = 0;
  let area = 0;
  for (let y = sr.y - win.y; y < sr.y - win.y + sr.height; y++)
    for (let x = sr.x - win.x; x < sr.x - win.x + sr.width; x++) {
      const i = y * w + x;
      area++;
      if (!insideBox(i, 1) || colorDistance({ r: px.data[i * 4] ?? 0, g: px.data[i * 4 + 1] ?? 0, b: px.data[i * 4 + 2] ?? 0 }, fill) <= tol) continue;
      glyph[i] = 1;
      count++;
    }
  if (count < 6 || count > 0.55 * area) return undefined;
  // Pixels isolés (poussière) ignorés pour la boîte d'encre.
  const rows = new Uint32Array(h);
  const cols = new Uint32Array(w);
  for (let i = 0; i < n; i++) if (glyph[i]) { rows[Math.floor(i / w)]!++; cols[i % w]!++; }
  let y0 = h, y1 = -1, x0 = w, x1 = -1;
  for (let y = 0; y < h; y++) if (rows[y]! >= 2) { y0 = Math.min(y0, y); y1 = Math.max(y1, y); }
  for (let x = 0; x < w; x++) if (cols[x]! >= 2) { x0 = Math.min(x0, x); x1 = Math.max(x1, x); }
  if (y1 < 0 || x1 < 0) return undefined;
  const free = new Uint8Array(n);
  for (let i = 0; i < n; i++) {
    if (!insideBox(i, 0.96)) continue;
    const near = colorDistance({ r: px.data[i * 4] ?? 0, g: px.data[i * 4 + 1] ?? 0, b: px.data[i * 4 + 2] ?? 0 }, fill) <= tol;
    if (near || glyph[i]) free[i] = 1;
  }
  return { rect: win, pixels: px, fill, glyph, free, ink: { x: win.x + x0, y: win.y + y0, width: x1 - x0 + 1, height: y1 - y0 + 1 } };
}

/** Peinture du repli : glyphes dilatés de 2 px reconstruits à partir des pixels de fond voisins (pas de rectangle). */
export function glyphFallbackPatch(fb: GlyphFallback, dilation = 2): PaintPatch {
  const { width: w, height: h } = fb.pixels;
  const n = w * h;
  const near = new Uint8Array(n);
  for (let i = 0; i < n; i++)
    near[i] = colorDistance({ r: fb.pixels.data[i * 4] ?? 0, g: fb.pixels.data[i * 4 + 1] ?? 0, b: fb.pixels.data[i * 4 + 2] ?? 0 }, fb.fill) <= FILL_TOLERANCE ? 1 : 0;
  const erase = dilate3(fb.glyph, w, h, dilation);
  const soft = dilate3(erase, w, h, 1);
  const rgb = toFloatRgb(fb.pixels.data, n);
  const known = new Uint8Array(n);
  for (let i = 0; i < n; i++) {
    if (soft[i]) {
      rgb[i * 3] = fb.fill.r;
      rgb[i * 3 + 1] = fb.fill.g;
      rgb[i * 3 + 2] = fb.fill.b;
    } else known[i] = near[i] ?? 0;
  }
  inpaintHarmonic(rgb, w, h, soft, known, 40);
  const alpha = softMask(erase, w, h);
  const out = new Uint8ClampedArray(n * 4);
  for (let i = 0; i < n; i++) {
    const a = erase[i] ? 1 : Math.min(1, alpha[i]! * 1.5);
    if (a <= 0 || !soft[i]) continue;
    out[i * 4] = rgb[i * 3]!;
    out[i * 4 + 1] = rgb[i * 3 + 1]!;
    out[i * 4 + 2] = rgb[i * 3 + 2]!;
    out[i * 4 + 3] = Math.round(a * 255);
  }
  return { rect: fb.rect, rgba: out };
}
