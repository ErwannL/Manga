// Bulles qui se touchent sans trait entre elles : leur fond ne fait qu'une seule zone, fermée par un contour commun. On cherche cette
// zone entière (la boîte du modèle, souvent décalée, n'en est qu'une approximation), puis on la partage au col, là où elle est la plus
// étroite entre deux textes : chaque bulle garde sa part et tous ses caractères.
import { clampRect, colorDistance, growRect, intersectRect, unionRect } from './mask.js';
import { FILL_TOLERANCE, WORD_JOIN, candidateColors, farFrom } from './interior.js';
import { dilate3, distanceToZero, erodeDisk, fillHoles, floodComponent } from './pixelops.js';
import type { PxRect, Rgb, Surface } from './types.js';

/** Une bulle telle que le modèle la donne : sa boîte et celle de son texte. */
export interface BubbleBoxes {
  bbox: PxRect;
  text: PxRect;
}

/** Part d'une bulle dans une zone commune à plusieurs. */
export interface BubbleShare {
  /** Fenêtre du partage (coordonnées de la surface). */
  rect: PxRect;
  /** 1 = pixel qui revient à cette bulle : sa part de la zone et ce qui la borde (trait du contour compris). */
  mine: Uint8Array;
  /** Cadre de sa part de la zone. */
  bbox: PxRect;
  /** Cadre de ses caractères. */
  text: PxRect;
}

/** Marge (part du petit côté) dont on élargit une boîte pour savoir si une autre bulle peut la toucher. */
const TOUCH_MARGIN = 0.15;
/** La zone commune ne dépasse pas ce nombre de fois la somme des ellipses des boîtes : au-delà, c'est le fond de la page. */
const MAX_AREA_RATIO = 1.6;
/** Part minimale de sa propre ellipse que chaque bulle doit recevoir. */
const MIN_SHARE_RATIO = 0.35;
/** Un amas d'encre plus petit (px) est une poussière du JPEG. */
const MIN_CLUSTER = 6;

const ellipseArea = (r: PxRect): number => (Math.PI / 4) * r.width * r.height;

/** Les bulles dont la boîte touche presque celle de `own`. */
export function touchingBubbles(own: BubbleBoxes, others: readonly BubbleBoxes[]): BubbleBoxes[] {
  const m = Math.round(TOUCH_MARGIN * Math.min(own.bbox.width, own.bbox.height));
  const reach = growRect(own.bbox, m, m);
  return others.filter((o) => intersectRect(o.bbox, reach) !== undefined);
}

/** Écart (px) d'un point à un rectangle, 0 dedans. */
const distanceToRect = (r: PxRect, x: number, y: number): number => Math.hypot(Math.max(r.x - x, 0, x - (r.x + r.width)), Math.max(r.y - y, 0, y - (r.y + r.height)));

/** Bulle (indice) à qui revient un amas centré en (x, y) : le texte le plus proche ; dans plusieurs à la fois, le centre le plus proche. */
function nearestText(boxes: readonly BubbleBoxes[], x: number, y: number): number {
  let best = 0;
  let bestScore = Infinity;
  for (const [i, { text }] of boxes.entries()) {
    const centre = Math.hypot(x - (text.x + text.width / 2), y - (text.y + text.height / 2));
    const score = distanceToRect(text, x, y) + 1e-3 * centre;
    if (score < bestScore) {
      bestScore = score;
      best = i;
    }
  }
  return best;
}

/**
 * Ligne de partage des eaux de `zone` : chaque pixel revient au marqueur (`labels` > 0) qui l'atteint sans passer par plus étroit. Les parts
 * s'étendent des endroits les plus éloignés du bord vers les plus proches : elles se rencontrent au col.
 */
function floodFromMarkers(zone: Uint8Array, labels: Uint8Array, w: number, h: number): void {
  const depth = distanceToZero(zone, w, h);
  let deepest = 0;
  for (const d of depth) if (d > deepest) deepest = d;
  const levels: number[][] = Array.from({ length: Math.ceil(deepest) + 2 }, () => []);
  const levelOf = (i: number): number => Math.floor(deepest - depth[i]!);
  for (let i = 0; i < labels.length; i++) if (labels[i]) levels[levelOf(i)]!.push(i);
  for (const [level, queue] of levels.entries())
    for (let q = 0; q < queue.length; q++) {
      const i = queue[q]!;
      const x = i % w;
      const visit = (j: number): void => {
        if (!zone[j] || labels[j]) return;
        labels[j] = labels[i]!;
        levels[Math.max(level, levelOf(j))]!.push(j);
      };
      if (x > 0) visit(i - 1);
      if (x < w - 1) visit(i + 1);
      if (i >= w) visit(i - w);
      if (i < labels.length - w) visit(i + w);
    }
}

/** Étend les parts à toute la fenêtre : un pixel hors de la zone (trait, dessin) revient à la part la plus proche. */
function spreadLabels(labels: Uint8Array, w: number, h: number): void {
  const queue = new Int32Array(w * h);
  let end = 0;
  for (let i = 0; i < labels.length; i++) if (labels[i]) queue[end++] = i;
  for (let q = 0; q < end; q++) {
    const i = queue[q]!;
    const x = i % w;
    const label = labels[i]!;
    for (const j of [x > 0 ? i - 1 : i, x < w - 1 ? i + 1 : i, i >= w ? i - w : i, i < labels.length - w ? i + w : i]) {
      if (labels[j]) continue;
      labels[j] = label;
      queue[end++] = j;
    }
  }
}

/** Cadre (coordonnées de la fenêtre) des pixels pour lesquels `use` est vrai. */
function boundsOf(w: number, h: number, use: (i: number) => boolean): PxRect | undefined {
  let x0 = w;
  let y0 = h;
  let x1 = -1;
  let y1 = -1;
  for (let y = 0, i = 0; y < h; y++)
    for (let x = 0; x < w; x++, i++) {
      if (!use(i)) continue;
      if (x < x0) x0 = x;
      if (x > x1) x1 = x;
      if (y < y0) y0 = y;
      y1 = y;
    }
  return x1 < 0 ? undefined : { x: x0, y: y0, width: x1 - x0 + 1, height: y1 - y0 + 1 };
}

/**
 * Part de la bulle `own` dans la zone qu'elle partage avec ses voisines. Undefined quand il n'y a rien à partager : un trait sépare les
 * bulles, la zone n'est pas fermée (elle sort de la fenêtre), ou aucune voisine n'y a de texte.
 */
export function shareBubble(surface: Surface, own: BubbleBoxes, others: readonly BubbleBoxes[], hint?: Rgb): BubbleShare | undefined {
  const near = touchingBubbles(own, others);
  if (near.length === 0) return undefined;
  const boxes = [own, ...near];
  const around = boxes.map(({ bbox }) => growRect(bbox, Math.max(10, Math.round(0.3 * bbox.width)), Math.max(10, Math.round(0.3 * bbox.height))));
  const win = clampRect(around.reduce(unionRect), surface.width, surface.height);
  if (!win) return undefined;
  const px = surface.getPixels(win);
  const { width: w, height: h } = px;
  const n = w * h;
  const seed = intersectRect(own.text, win);
  if (!seed) return undefined;
  const inSeed = new Uint8Array(n);
  for (let y = seed.y - win.y; y < seed.y - win.y + seed.height; y++) inSeed.fill(1, y * w + seed.x - win.x, y * w + seed.x - win.x + seed.width);
  const local = boxes.map(({ bbox, text }) => ({ bbox: { ...bbox, x: bbox.x - win.x, y: bbox.y - win.y }, text: { ...text, x: text.x - win.x, y: text.y - win.y } }));

  const colors = candidateColors(px, inSeed, 2);
  if (hint && colors.every((c) => colorDistance(c, hint) > 24)) colors.push(hint);
  for (const color of colors) {
    const off = farFrom(px, color, FILL_TOLERANCE);
    const zone = closedZone(off, inSeed, w, h, (x0, y0, x1, y1) => (x0 <= 0 && win.x > 0) || (y0 <= 0 && win.y > 0) || (x1 >= w - 1 && win.x + w < surface.width) || (y1 >= h - 1 && win.y + h < surface.height));
    if (!zone) continue;
    let area = 0;
    for (const v of zone) area += v;

    // Caractères de la zone, par mots (amas joints) : un mot n'est jamais coupé en deux.
    const ink = new Uint8Array(n);
    for (let i = 0; i < n; i++) ink[i] = zone[i] && off[i] ? 1 : 0;
    const words = dilate3(ink, w, h, WORD_JOIN);
    const seen = new Uint8Array(n);
    const labels = new Uint8Array(n);
    const written = new Set<number>();
    for (let i = 0; i < n; i++) {
      if (!words[i] || seen[i]) continue;
      const strokes = floodComponent(words, w, h, i, seen).pixels.filter((p) => ink[p]);
      if (strokes.length < MIN_CLUSTER) continue;
      let sx = 0;
      let sy = 0;
      for (const p of strokes) {
        sx += p % w;
        sy += Math.floor(p / w);
      }
      const label = nearestText(local, sx / strokes.length, sy / strokes.length) + 1;
      written.add(label);
      for (const p of strokes) labels[p] = label;
    }
    if (!written.has(1) || written.size < 2) continue;
    const sharing = [...written].map((label) => boxes[label - 1]!.bbox);
    if (area > MAX_AREA_RATIO * sharing.reduce((sum, b) => sum + ellipseArea(b), 0)) continue;

    const text = boundsOf(w, h, (i) => labels[i] === 1)!;
    floodFromMarkers(zone, labels, w, h);
    const areas = new Map<number, number>();
    for (const l of labels) if (l) areas.set(l, (areas.get(l) ?? 0) + 1);
    if ([...written].some((label) => (areas.get(label) ?? 0) < MIN_SHARE_RATIO * ellipseArea(boxes[label - 1]!.bbox))) continue;
    const bbox = boundsOf(w, h, (i) => labels[i] === 1)!;
    spreadLabels(labels, w, h);
    const mine = new Uint8Array(n);
    for (let i = 0; i < n; i++) mine[i] = labels[i] === 1 ? 1 : 0;
    return { rect: win, mine, bbox: { ...bbox, x: bbox.x + win.x, y: bbox.y + win.y }, text: { ...text, x: text.x + win.x, y: text.y + win.y } };
  }
  return undefined;
}

/**
 * Zone de fond, trous remplis, qui recouvre le plus le texte ; undefined si elle sort de la fenêtre. Un trait percé d'une brèche de 3 px
 * au plus la ferme aussi (second essai, fond érodé de 2 px).
 */
function closedZone(off: Uint8Array, inSeed: Uint8Array, w: number, h: number, leaks: (x0: number, y0: number, x1: number, y1: number) => boolean): Uint8Array | undefined {
  const fill = new Uint8Array(off.length);
  for (let i = 0; i < off.length; i++) fill[i] = off[i] ? 0 : 1;
  for (const k of [0, 2]) {
    const mask = k === 0 ? fill : erodeDisk(fill, w, h, k - 0.01, true);
    const seen = new Uint8Array(mask.length);
    let best: Int32Array | undefined;
    let bestOverlap = 0;
    for (let i = 0; i < mask.length; i++) {
      if (!inSeed[i] || !mask[i] || seen[i]) continue;
      const comp = floodComponent(mask, w, h, i, seen).pixels;
      let overlap = 0;
      for (const p of comp) overlap += inSeed[p]!;
      if (overlap <= bestOverlap) continue;
      bestOverlap = overlap;
      best = comp;
    }
    if (!best) continue;
    const zone = new Uint8Array(mask.length);
    for (const p of best) zone[p] = 1;
    const box = boundsOf(w, h, (i) => zone[i] === 1)!;
    if (leaks(box.x, box.y, box.x + box.width - 1, box.y + box.height - 1)) continue;
    return fillHoles(k === 0 ? zone : dilate3(zone, w, h, k, fill), w, h);
  }
  return undefined;
}
