import { sampleMedianColor } from './background.js';
import type { Pixels, PxRect, Rgb, Surface } from './types.js';

const clamp = (n: number, min: number, max: number): number => Math.min(max, Math.max(min, n));

/** Rectangle borné à une surface `width` x `height` ; undefined s'il est vide. */
export function clampRect(r: PxRect, width: number, height: number): PxRect | undefined {
  const x0 = clamp(Math.floor(r.x), 0, width);
  const y0 = clamp(Math.floor(r.y), 0, height);
  const x1 = clamp(Math.ceil(r.x + r.width), 0, width);
  const y1 = clamp(Math.ceil(r.y + r.height), 0, height);
  return x1 > x0 && y1 > y0 ? { x: x0, y: y0, width: x1 - x0, height: y1 - y0 } : undefined;
}

export function unionRect(a: PxRect, b: PxRect): PxRect {
  const x0 = Math.min(a.x, b.x);
  const y0 = Math.min(a.y, b.y);
  const x1 = Math.max(a.x + a.width, b.x + b.width);
  const y1 = Math.max(a.y + a.height, b.y + b.height);
  return { x: x0, y: y0, width: x1 - x0, height: y1 - y0 };
}

export function intersectRect(a: PxRect, b: PxRect): PxRect | undefined {
  const x0 = Math.max(a.x, b.x);
  const y0 = Math.max(a.y, b.y);
  const x1 = Math.min(a.x + a.width, b.x + b.width);
  const y1 = Math.min(a.y + a.height, b.y + b.height);
  return x1 > x0 && y1 > y0 ? { x: x0, y: y0, width: x1 - x0, height: y1 - y0 } : undefined;
}

export function growRect(r: PxRect, dx: number, dy: number): PxRect {
  return { x: r.x - dx, y: r.y - dy, width: r.width + 2 * dx, height: r.height + 2 * dy };
}

/** Distance entre deux couleurs : plus grand écart par canal. */
export const colorDistance = (a: Rgb, b: Rgb): number => Math.max(Math.abs(a.r - b.r), Math.abs(a.g - b.g), Math.abs(a.b - b.b));

/** Marge de dilatation (px) du masque de texte : 18 % du petit côté du texte + 3 px (couvre les traits qui dépassent la boîte du modèle). */
export function dilationPad(textRect: PxRect): number {
  return Math.round(0.18 * Math.min(textRect.width, textRect.height)) + 3;
}

/** Masque de nettoyage : la boîte serrée du texte dilatée de `dilationPad`, bornée à l'image. */
export function dilatedMask(textRect: PxRect, width: number, height: number, pad: number = dilationPad(textRect)): PxRect {
  return clampRect(growRect(textRect, pad, pad), width, height) ?? textRect;
}

/** Lit une zone de la surface (bornée) ; undefined si vide. */
export function readRect(surface: Surface, rect: PxRect): { rect: PxRect; pixels: Pixels } | undefined {
  const r = clampRect(rect, surface.width, surface.height);
  return r ? { rect: r, pixels: surface.getPixels(r) } : undefined;
}

export interface RingStats {
  median: Rgb;
  /** Écart moyen (plus grand écart par canal) des pixels de l'anneau à la médiane : ~0 sur un aplat, grand sur un dessin. */
  spread: number;
  count: number;
}

/** Statistiques de l'anneau d'épaisseur `band` situé à `gap` px autour de `rect` (hors de `rect`). */
export function sampleRing(surface: Surface, rect: PxRect, band = 4, gap = 1): RingStats {
  const outer = clampRect(growRect(rect, gap + band, gap + band), surface.width, surface.height);
  if (!outer) return { median: { r: 255, g: 255, b: 255 }, spread: 0, count: 0 };
  const px = surface.getPixels(outer);
  const inner = growRect(rect, gap, gap);
  const inRing = (x: number, y: number): boolean => {
    const gx = outer.x + x;
    const gy = outer.y + y;
    return !(gx >= inner.x && gx < inner.x + inner.width && gy >= inner.y && gy < inner.y + inner.height);
  };
  const median = sampleMedianColor(px, inRing);
  let n = 0;
  let sum = 0;
  for (let y = 0; y < px.height; y++) {
    for (let x = 0; x < px.width; x++) {
      if (!inRing(x, y)) continue;
      const o = (y * px.width + x) * 4;
      if ((px.data[o + 3] ?? 255) < 128) continue;
      sum += colorDistance({ r: px.data[o] ?? 0, g: px.data[o + 1] ?? 0, b: px.data[o + 2] ?? 0 }, median);
      n++;
    }
  }
  return { median, spread: n === 0 ? 0 : sum / n, count: n };
}

/** Seuil d'écart de couleur au-delà duquel un pixel est de l'encre (texte) par rapport au fond. */
export const INK_THRESHOLD = 48;

/**
 * Étendue réelle du texte dans `search` : boîte englobante des pixels qui s'écartent de `background`, en ignorant les
 * lignes et colonnes quasi vides (poussière, bord de bulle). Undefined si rien ne ressort ou si la zone est surchargée
 * (plus de 60 % d'encre : un dessin, pas du texte).
 */
export function inkExtent(surface: Surface, search: PxRect, background: Rgb, threshold = INK_THRESHOLD): PxRect | undefined {
  const read = readRect(surface, search);
  if (!read) return undefined;
  const { rect, pixels } = read;
  const { width, height, data } = pixels;
  const rows = new Uint32Array(height);
  const cols = new Uint32Array(width);
  let ink = 0;
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const o = (y * width + x) * 4;
      if ((data[o + 3] ?? 255) < 128) continue;
      if (colorDistance({ r: data[o] ?? 0, g: data[o + 1] ?? 0, b: data[o + 2] ?? 0 }, background) > threshold) {
        rows[y] = (rows[y] ?? 0) + 1;
        cols[x] = (cols[x] ?? 0) + 1;
        ink++;
      }
    }
  }
  if (ink < 6 || ink > 0.6 * width * height) return undefined;
  const minRow = Math.max(2, Math.round(width * 0.01));
  const minCol = Math.max(2, Math.round(height * 0.01));
  let y0 = 0;
  while (y0 < height && (rows[y0] ?? 0) < minRow) y0++;
  let y1 = height - 1;
  while (y1 > y0 && (rows[y1] ?? 0) < minRow) y1--;
  let x0 = 0;
  while (x0 < width && (cols[x0] ?? 0) < minCol) x0++;
  let x1 = width - 1;
  while (x1 > x0 && (cols[x1] ?? 0) < minCol) x1--;
  if (y0 >= height || x0 >= width) return undefined;
  return { x: rect.x + x0, y: rect.y + y0, width: x1 - x0 + 1, height: y1 - y0 + 1 };
}

// ---------------------------------------------------------------------------------------------------------------------
// Remplissage par les bords (fond dégradé ou texturé) : interpolation de Coons entre les quatre côtés de la zone.

interface Line {
  r: Float32Array;
  g: Float32Array;
  b: Float32Array;
}

const newLine = (n: number): Line => ({ r: new Float32Array(n), g: new Float32Array(n), b: new Float32Array(n) });

function medianOf(values: number[]): number {
  values.sort((a, b) => a - b);
  return values[values.length >> 1] ?? 0;
}

/**
 * Couleur du bord le long d'un côté : pour chaque position, médiane des pixels de la bande adjacente sur une fenêtre de
 * `±radius` positions (robuste aux traits fins du dessin). `side` : où se trouve la bande par rapport à `rect`.
 */
function edgeLine(surface: Surface, rect: PxRect, side: 'left' | 'right' | 'top' | 'bottom', band: number, radius: number): Line | undefined {
  const horizontal = side === 'top' || side === 'bottom';
  const strip: PxRect =
    side === 'left'
      ? { x: rect.x - band, y: rect.y, width: band, height: rect.height }
      : side === 'right'
        ? { x: rect.x + rect.width, y: rect.y, width: band, height: rect.height }
        : side === 'top'
          ? { x: rect.x, y: rect.y - band, width: rect.width, height: band }
          : { x: rect.x, y: rect.y + rect.height, width: rect.width, height: band };
  const inside = clampRect(strip, surface.width, surface.height);
  if (!inside || inside.width !== strip.width || inside.height !== strip.height) return undefined; // bord d'image : côté indisponible
  const px = surface.getPixels(inside);
  const n = horizontal ? rect.width : rect.height;
  const line = newLine(n);
  const at = (pos: number, depth: number, c: number): number => {
    const x = horizontal ? pos : depth;
    const y = horizontal ? depth : pos;
    return px.data[(y * px.width + x) * 4 + c] ?? 0;
  };
  const depthCount = horizontal ? px.height : px.width;
  for (let i = 0; i < n; i++) {
    const lo = Math.max(0, i - radius);
    const hi = Math.min(n - 1, i + radius);
    for (const [c, arr] of [[0, line.r], [1, line.g], [2, line.b]] as const) {
      const vals: number[] = [];
      for (let p = lo; p <= hi; p++) for (let d = 0; d < depthCount; d++) vals.push(at(p, d, c));
      arr[i] = medianOf(vals);
    }
  }
  return line;
}

/**
 * Pixels RGBA (alpha 255) qui remplissent `rect` en prolongeant les bords du dessin (interpolation de Coons des quatre côtés
 * échantillonnés juste à l'extérieur) : un dégradé de ciel, un aplat ou une texture douce se prolongent sans coupure.
 * Un côté hors image est remplacé par le côté opposé ; sans aucun côté, `fallback`.
 */
export function edgeInterpolatedPixels(surface: Surface, rect: PxRect, fallback: Rgb, band = 3): Uint8ClampedArray {
  const w = rect.width;
  const h = rect.height;
  const radius = 3;
  let L = edgeLine(surface, rect, 'left', band, radius);
  let R = edgeLine(surface, rect, 'right', band, radius);
  let T = edgeLine(surface, rect, 'top', band, radius);
  let B = edgeLine(surface, rect, 'bottom', band, radius);
  L = L ?? R;
  R = R ?? L;
  T = T ?? B;
  B = B ?? T;
  const out = new Uint8ClampedArray(w * h * 4);
  if (!L || !R || !T || !B) {
    for (let i = 0; i < w * h; i++) out.set([fallback.r, fallback.g, fallback.b, 255], i * 4);
    return out;
  }
  const chans = ['r', 'g', 'b'] as const;
  for (let y = 0; y < h; y++) {
    const v = (y + 0.5) / h;
    for (let x = 0; x < w; x++) {
      const u = (x + 0.5) / w;
      const o = (y * w + x) * 4;
      chans.forEach((c, k) => {
        const tl = ((L[c][0] ?? 0) + (T[c][0] ?? 0)) / 2;
        const tr = ((R[c][0] ?? 0) + (T[c][w - 1] ?? 0)) / 2;
        const bl = ((L[c][h - 1] ?? 0) + (B[c][0] ?? 0)) / 2;
        const br = ((R[c][h - 1] ?? 0) + (B[c][w - 1] ?? 0)) / 2;
        const value =
          (1 - u) * (L[c][y] ?? 0) + u * (R[c][y] ?? 0) + (1 - v) * (T[c][x] ?? 0) + v * (B[c][x] ?? 0) -
          ((1 - u) * (1 - v) * tl + u * (1 - v) * tr + (1 - u) * v * bl + u * v * br);
        out[o + k] = value;
      });
      out[o + 3] = 255;
    }
  }
  return out;
}

/** Applique un bord adouci : l'alpha décroît linéairement de 1 (sur `core`, coordonnées de la surface) à 0 sur `feather` px vers l'extérieur. */
export function applyFeather(rgba: Uint8ClampedArray, area: PxRect, core: PxRect, feather: number): void {
  if (feather <= 0) return;
  for (let y = 0; y < area.height; y++) {
    for (let x = 0; x < area.width; x++) {
      const gx = area.x + x + 0.5;
      const gy = area.y + y + 0.5;
      const dx = Math.max(core.x - gx, 0, gx - (core.x + core.width));
      const dy = Math.max(core.y - gy, 0, gy - (core.y + core.height));
      const d = Math.max(dx, dy);
      if (d <= 0) continue;
      const o = (y * area.width + x) * 4 + 3;
      rgba[o] = Math.round((rgba[o] ?? 255) * clamp(1 - d / feather, 0, 1));
    }
  }
}

/** Pixels RGBA d'une couleur unie sur `area`. */
export function flatPixels(area: PxRect, color: Rgb): Uint8ClampedArray {
  const out = new Uint8ClampedArray(area.width * area.height * 4);
  for (let i = 0; i < area.width * area.height; i++) out.set([color.r, color.g, color.b, 255], i * 4);
  return out;
}

// ---------------------------------------------------------------------------------------------------------------------
// Intérieur réel d'une bulle : remplissage par diffusion depuis le texte, borné par le trait du contour.

export interface FloodRegion {
  /** Boîte englobante de l'intérieur (coordonnées de la surface). */
  bounds: PxRect;
  /** Le pixel (x, y) de la surface est-il à l'intérieur (fond de la bulle, hors encre) ? */
  contains(x: number, y: number): boolean;
  /** Étendue exacte de l'encre : pixels qui ne sont pas du fond mais sont entourés de fond de tous les côtés (les glyphes, pas le trait du contour). */
  ink?: PxRect;
}

/**
 * Intérieur d'une bulle : zone connexe de pixels proches de `background` (à `tol` près) qui touche `seed` (la boîte du
 * texte donnée par le modèle), cherchée dans `limit`. Le trait du contour arrête la diffusion. Les glyphes sont des trous
 * entourés de fond sur les quatre axes : leur boîte donne l'étendue exacte du texte, indépendamment de la boîte du modèle.
 * Undefined si la diffusion déborde de `limit` (contour ouvert : le fond de la page a la couleur de la bulle) ou si rien
 * ne démarre dans `seed`.
 */
export function floodInterior(surface: Surface, seed: PxRect, background: Rgb, limit: PxRect, tol = 40): FloodRegion | undefined {
  const read = readRect(surface, limit);
  if (!read) return undefined;
  const { rect, pixels } = read;
  const { width, height, data } = pixels;
  const n = width * height;
  const passable = new Uint8Array(n);
  for (let i = 0; i < n; i++) {
    const o = i * 4;
    if (colorDistance({ r: data[o] ?? 0, g: data[o + 1] ?? 0, b: data[o + 2] ?? 0 }, background) <= tol) passable[i] = 1;
  }
  const seen = new Uint8Array(n);
  const stack: number[] = [];
  for (let y = Math.max(0, seed.y - rect.y); y < Math.min(height, seed.y + seed.height - rect.y); y++)
    for (let x = Math.max(0, seed.x - rect.x); x < Math.min(width, seed.x + seed.width - rect.x); x++) {
      const i = y * width + x;
      if (passable[i] && !seen[i]) {
        seen[i] = 1;
        stack.push(i);
      }
    }
  if (stack.length === 0) return undefined;
  let x0 = width;
  let y0 = height;
  let x1 = -1;
  let y1 = -1;
  const push = (j: number): void => {
    if (passable[j] && !seen[j]) {
      seen[j] = 1;
      stack.push(j);
    }
  };
  while (stack.length > 0) {
    const i = stack.pop()!;
    const x = i % width;
    const y = (i - x) / width;
    if (x < x0) x0 = x;
    if (x > x1) x1 = x;
    if (y < y0) y0 = y;
    if (y > y1) y1 = y;
    if (x > 0) push(i - 1);
    if (x < width - 1) push(i + 1);
    if (y > 0) push(i - width);
    if (y < height - 1) push(i + width);
  }
  // Déborde de la zone de recherche : contour ouvert, résultat inutilisable (sauf bord d'image).
  const touches = (x0 <= 0 && rect.x > 0) || (y0 <= 0 && rect.y > 0) || (x1 >= width - 1 && rect.x + width < surface.width) || (y1 >= height - 1 && rect.y + height < surface.height);
  if (touches) return undefined;

  // Trous : pixels hors diffusion qui ont du fond diffusé à gauche, à droite, au-dessus et en dessous.
  const left = new Uint8Array(n);
  const right = new Uint8Array(n);
  const up = new Uint8Array(n);
  const down = new Uint8Array(n);
  for (let y = 0; y < height; y++) {
    let f = 0;
    for (let x = 0; x < width; x++) {
      left[y * width + x] = f;
      if (seen[y * width + x]) f = 1;
    }
    f = 0;
    for (let x = width - 1; x >= 0; x--) {
      right[y * width + x] = f;
      if (seen[y * width + x]) f = 1;
    }
  }
  for (let x = 0; x < width; x++) {
    let f = 0;
    for (let y = 0; y < height; y++) {
      up[y * width + x] = f;
      if (seen[y * width + x]) f = 1;
    }
    f = 0;
    for (let y = height - 1; y >= 0; y--) {
      down[y * width + x] = f;
      if (seen[y * width + x]) f = 1;
    }
  }
  const rows = new Uint32Array(height);
  const cols = new Uint32Array(width);
  let holes = 0;
  for (let y = y0; y <= y1; y++)
    for (let x = x0; x <= x1; x++) {
      const i = y * width + x;
      if (!seen[i] && left[i] && right[i] && up[i] && down[i]) {
        rows[y] = (rows[y] ?? 0) + 1;
        cols[x] = (cols[x] ?? 0) + 1;
        holes++;
      }
    }
  let ink: PxRect | undefined;
  if (holes >= 6) {
    let ya = y0;
    while (ya <= y1 && (rows[ya] ?? 0) < 2) ya++;
    let yb = y1;
    while (yb > ya && (rows[yb] ?? 0) < 2) yb--;
    let xa = x0;
    while (xa <= x1 && (cols[xa] ?? 0) < 2) xa++;
    let xb = x1;
    while (xb > xa && (cols[xb] ?? 0) < 2) xb--;
    if (ya <= y1 && xa <= x1) ink = { x: rect.x + xa, y: rect.y + ya, width: xb - xa + 1, height: yb - ya + 1 };
  }
  return {
    bounds: { x: rect.x + x0, y: rect.y + y0, width: x1 - x0 + 1, height: y1 - y0 + 1 },
    contains: (gx, gy) => {
      const x = Math.floor(gx) - rect.x;
      const y = Math.floor(gy) - rect.y;
      return x >= 0 && y >= 0 && x < width && y < height && seen[y * width + x] === 1;
    },
    ...(ink ? { ink } : {}),
  };
}
