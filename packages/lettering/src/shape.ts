import type { PxPoint, PxRect, RelBox, RelPoint } from './types.js';
import { relToPx } from './geometry.js';

/** Forme d'une bulle, en pixels : ellipse, rectangle (bandeau de narration) ou polygone (contour détecté). */
export type Shape =
  | { kind: 'ellipse'; cx: number; cy: number; rx: number; ry: number }
  | { kind: 'rect'; x: number; y: number; width: number; height: number }
  | { kind: 'polygon'; points: PxPoint[] }
  | MaskShape;

/**
 * Forme décrite pixel par pixel (intérieur réel d'une bulle) : `data` (1 = utilisable) couvre le rectangle
 * `x, y, width, height` ; `pivotX` est la colonne autour de laquelle les lignes de texte sont centrées.
 */
export interface MaskShape {
  kind: 'mask';
  x: number;
  y: number;
  width: number;
  height: number;
  data: Uint8Array;
  pivotX: number;
  /** Forme entaillée d'un côté (bulle qui en touche une autre) : colonne sur laquelle centrer les lignes autant que possible, plutôt qu'au milieu de leur corde. */
  axisX?: number;
}

export interface Bounds {
  left: number;
  top: number;
  right: number;
  bottom: number;
}

export interface Chord {
  left: number;
  right: number;
}

/** Nombre d'échantillons horizontaux pris sur la hauteur d'une ligne pour un polygone. */
const BAND_SAMPLES = 5;

export function shapeBounds(shape: Shape): Bounds {
  switch (shape.kind) {
    case 'ellipse':
      return { left: shape.cx - shape.rx, top: shape.cy - shape.ry, right: shape.cx + shape.rx, bottom: shape.cy + shape.ry };
    case 'rect':
    case 'mask':
      return { left: shape.x, top: shape.y, right: shape.x + shape.width, bottom: shape.y + shape.height };
    case 'polygon': {
      let left = Infinity;
      let top = Infinity;
      let right = -Infinity;
      let bottom = -Infinity;
      for (const p of shape.points) {
        left = Math.min(left, p.x);
        top = Math.min(top, p.y);
        right = Math.max(right, p.x);
        bottom = Math.max(bottom, p.y);
      }
      return { left, top, right, bottom };
    }
  }
}

/** Centre de la boîte englobante (point de référence du centrage). */
export function shapeCenter(shape: Shape): PxPoint {
  const b = shapeBounds(shape);
  return { x: (b.left + b.right) / 2, y: (b.top + b.bottom) / 2 };
}

/** Rectangle entier couvrant la forme, borné à une surface `width` x `height`. Undefined s'il est vide. */
export function boundsRect(shape: Shape, width: number, height: number): PxRect | undefined {
  const b = shapeBounds(shape);
  const left = Math.max(0, Math.floor(b.left));
  const top = Math.max(0, Math.floor(b.top));
  const right = Math.min(width, Math.ceil(b.right));
  const bottom = Math.min(height, Math.ceil(b.bottom));
  return right > left && bottom > top ? { x: left, y: top, width: right - left, height: bottom - top } : undefined;
}

function pointInPolygon(points: readonly PxPoint[], x: number, y: number): boolean {
  let inside = false;
  for (let i = 0, j = points.length - 1; i < points.length; j = i++) {
    const a = points[i]!;
    const b = points[j]!;
    if (a.y > y !== b.y > y && x < ((b.x - a.x) * (y - a.y)) / (b.y - a.y) + a.x) inside = !inside;
  }
  return inside;
}

export function containsPoint(shape: Shape, x: number, y: number): boolean {
  switch (shape.kind) {
    case 'ellipse': {
      const dx = (x - shape.cx) / shape.rx;
      const dy = (y - shape.cy) / shape.ry;
      return dx * dx + dy * dy <= 1;
    }
    case 'rect':
      return x >= shape.x && x <= shape.x + shape.width && y >= shape.y && y <= shape.y + shape.height;
    case 'polygon':
      return pointInPolygon(shape.points, x, y);
    case 'mask': {
      const ix = Math.floor(x - shape.x);
      const iy = Math.floor(y - shape.y);
      return ix >= 0 && iy >= 0 && ix < shape.width && iy < shape.height && shape.data[iy * shape.width + ix] === 1;
    }
  }
}

/** Centre de gravité d'un polygone (aire signée) ; centre de la boîte pour un polygone dégénéré. */
function polygonCentroid(points: readonly PxPoint[]): PxPoint {
  let area = 0;
  let cx = 0;
  let cy = 0;
  for (let i = 0, j = points.length - 1; i < points.length; j = i++) {
    const a = points[j]!;
    const b = points[i]!;
    const cross = a.x * b.y - b.x * a.y;
    area += cross;
    cx += (a.x + b.x) * cross;
    cy += (a.y + b.y) * cross;
  }
  if (Math.abs(area) < 1e-6) return shapeCenter({ kind: 'polygon', points: [...points] });
  return { x: cx / (3 * area), y: cy / (3 * area) };
}

/** Homothétie de rapport `factor` autour du centre de la forme. */
export function scaleShape(shape: Shape, factor: number): Shape {
  switch (shape.kind) {
    case 'ellipse':
      return { ...shape, rx: shape.rx * factor, ry: shape.ry * factor };
    case 'mask':
      return shape;
    case 'rect': {
      const w = shape.width * factor;
      const h = shape.height * factor;
      return { kind: 'rect', x: shape.x + (shape.width - w) / 2, y: shape.y + (shape.height - h) / 2, width: w, height: h };
    }
    case 'polygon': {
      const c = polygonCentroid(shape.points);
      return { kind: 'polygon', points: shape.points.map((p) => ({ x: c.x + (p.x - c.x) * factor, y: c.y + (p.y - c.y) * factor })) };
    }
  }
}

/**
 * Réduit la forme de `margin` pixels. Ellipse et rectangle : décalage exact. Polygone : homothétie
 * autour du centre de gravité qui retire `margin` px sur le plus petit demi-axe (approximation
 * suffisante pour des contours convexes ou hérissés).
 */
export function insetShape(shape: Shape, margin: number): Shape {
  const m = Math.max(0, margin);
  switch (shape.kind) {
    case 'mask':
      return shape;
    case 'ellipse':
      return { ...shape, rx: Math.max(1, shape.rx - m), ry: Math.max(1, shape.ry - m) };
    case 'rect':
      return {
        kind: 'rect',
        x: shape.x + m,
        y: shape.y + m,
        width: Math.max(1, shape.width - 2 * m),
        height: Math.max(1, shape.height - 2 * m),
      };
    case 'polygon': {
      const b = shapeBounds(shape);
      const reach = Math.max(1, Math.min(b.right - b.left, b.bottom - b.top) / 2);
      return scaleShape(shape, Math.max(0.2, 1 - m / reach));
    }
  }
}

/** Intersections d'une droite horizontale `y` avec le polygone, triées. */
function polygonXs(points: readonly PxPoint[], y: number): number[] {
  const xs: number[] = [];
  for (let i = 0, j = points.length - 1; i < points.length; j = i++) {
    const a = points[i]!;
    const b = points[j]!;
    if (a.y > y !== b.y > y) xs.push(a.x + ((y - a.y) * (b.x - a.x)) / (b.y - a.y));
  }
  return xs.sort((p, q) => p - q);
}

/** Intervalle horizontal intérieur à la hauteur `y` (celui qui contient `refX`, sinon le plus large). */
function polygonChordAt(points: readonly PxPoint[], y: number, refX: number): Chord | undefined {
  const xs = polygonXs(points, y);
  let best: Chord | undefined;
  for (let k = 0; k + 1 < xs.length; k += 2) {
    const c = { left: xs[k]!, right: xs[k + 1]! };
    if (refX >= c.left && refX <= c.right) return c;
    if (!best || c.right - c.left > best.right - best.left) best = c;
  }
  return best && refX >= best.left && refX <= best.right ? best : undefined;
}

/** Corde d'un masque sur la bande `[top, bottom]` : intersection, sur toutes les lignes de pixels de la bande, du segment qui contient (ou approche) le pivot. */
function maskChord(shape: MaskShape, top: number, bottom: number): Chord | undefined {
  const y0 = Math.floor(top - shape.y);
  const y1 = Math.ceil(bottom - shape.y) - 1;
  if (y0 < 0 || y1 >= shape.height || y1 < y0) return undefined;
  const pivot = Math.min(shape.width - 1, Math.max(0, Math.round(shape.pivotX - shape.x)));
  let left = -Infinity;
  let right = Infinity;
  for (let y = y0; y <= y1; y++) {
    const row = y * shape.width;
    // Segment le plus proche du pivot (celui qui le contient, sinon le plus voisin).
    let bestL = -1;
    let bestR = -1;
    let bestGap = Infinity;
    let x = 0;
    while (x < shape.width) {
      if (!shape.data[row + x]) {
        x++;
        continue;
      }
      const l = x;
      while (x < shape.width && shape.data[row + x]) x++;
      const gap = pivot < l ? l - pivot : pivot >= x ? pivot - x + 1 : 0;
      if (gap < bestGap) {
        bestGap = gap;
        bestL = l;
        bestR = x;
      }
    }
    if (bestL < 0 || bestGap > 0) return undefined;
    left = Math.max(left, shape.x + bestL);
    right = Math.min(right, shape.x + bestR);
  }
  return right > left ? { left, right } : undefined;
}

/**
 * Plus grand segment horizontal entièrement contenu dans la forme sur toute la bande verticale
 * `[top, bottom]` (la ligne de texte occupe cette bande). Undefined si la bande sort de la forme.
 */
export function chordAt(shape: Shape, top: number, bottom: number): Chord | undefined {
  switch (shape.kind) {
    case 'rect': {
      if (top < shape.y || bottom > shape.y + shape.height) return undefined;
      return { left: shape.x, right: shape.x + shape.width };
    }
    case 'ellipse': {
      if (top < shape.cy - shape.ry || bottom > shape.cy + shape.ry) return undefined;
      // La corde la plus étroite de la bande est à l'extrémité la plus éloignée du centre.
      const far = Math.max(Math.abs(top - shape.cy), Math.abs(bottom - shape.cy));
      const half = shape.rx * Math.sqrt(Math.max(0, 1 - (far / shape.ry) ** 2));
      return half > 0 ? { left: shape.cx - half, right: shape.cx + half } : undefined;
    }
    case 'mask':
      return maskChord(shape, top, bottom);
    case 'polygon': {
      const b = shapeBounds(shape);
      if (top < b.top || bottom > b.bottom) return undefined;
      const refX = polygonCentroid(shape.points).x;
      let left = -Infinity;
      let right = Infinity;
      for (let i = 0; i < BAND_SAMPLES; i++) {
        const y = top + ((bottom - top) * i) / (BAND_SAMPLES - 1);
        const c = polygonChordAt(shape.points, y, refX);
        if (!c) return undefined;
        left = Math.max(left, c.left);
        right = Math.min(right, c.right);
      }
      return right > left ? { left, right } : undefined;
    }
  }
}

/**
 * Forme d'une bulle en pixels. Contour détecté (>= 3 points) : polygone ; bandeau de narration :
 * rectangle ; sinon l'ellipse inscrite dans la bbox. Undefined si la bbox est vide.
 */
export function shapeFromBubble(
  bbox: RelBox,
  polygon: readonly RelPoint[] | undefined,
  style: string | undefined,
  imageWidth: number,
  imageHeight: number,
): Shape | undefined {
  const box = relToPx(bbox, imageWidth, imageHeight);
  if (!box) return undefined;
  if (polygon && polygon.length >= 3) {
    const points = polygon.map((p) => ({
      x: Math.min(1, Math.max(0, Number.isFinite(p.x) ? p.x : 0)) * imageWidth,
      y: Math.min(1, Math.max(0, Number.isFinite(p.y) ? p.y : 0)) * imageHeight,
    }));
    const b = shapeBounds({ kind: 'polygon', points });
    if (b.right - b.left >= 2 && b.bottom - b.top >= 2) return { kind: 'polygon', points };
  }
  if (style === 'narration') return { kind: 'rect', x: box.x, y: box.y, width: box.width, height: box.height };
  return { kind: 'ellipse', cx: box.x + box.width / 2, cy: box.y + box.height / 2, rx: box.width / 2, ry: box.height / 2 };
}
