/**
 * Bandes découpées par le site : webtoons.com, par exemple, coupe chaque épisode en images de 690×1280 empilées sans
 * marge. Traduite seule, une tranche coupe les bulles à cheval sur deux images (texte lu à moitié, traduction qui
 * déborde). Les tranches qui se suivent sont donc regroupées en « lots » traduits d'un bloc, avec en plus une partie
 * de la tranche voisine au-dessus et au-dessous, pour qu'une bulle à cheval sur la jointure de deux lots soit lue entière.
 */

/** Rectangle en px CSS, coordonnées du document (indépendantes du défilement). */
export interface Box {
  left: number;
  top: number;
  width: number;
  height: number;
}

/** Tolérance (px CSS) : bords alignés et images jointives malgré les arrondis du navigateur. */
export const SLICE_TOLERANCE_PX = 3;
/** Taille minimale (px CSS) d'une tranche : en dessous, c'est une icône, un séparateur ou une publicité. */
export const MIN_SLICE_WIDTH_PX = 150;
export const MIN_SLICE_HEIGHT_PX = 24;
/** Tranches par lot (4 tranches de webtoons.com ≈ 5 120 px). */
export const SLICES_PER_UNIT = 4;
/** Part de la tranche voisine ajoutée au-dessus et au-dessous d'un lot, comme contexte. */
export const CONTEXT_RATIO = 0.4;

/** Vrai si `lower` est collée sous `upper`, même bord gauche et même largeur. */
export function stacksOnto(upper: Box, lower: Box, tol = SLICE_TOLERANCE_PX): boolean {
  const gap = lower.top - (upper.top + upper.height);
  return Math.abs(upper.left - lower.left) <= tol && Math.abs(upper.width - lower.width) <= tol && gap >= -tol && gap <= tol;
}

/**
 * Chaînes d'images empilées, de haut en bas (indices dans `boxes`). Une image sans voisine forme une chaîne d'un élément.
 * Chaque image appartient à une seule chaîne.
 */
export function chainBoxes(boxes: readonly Box[]): number[][] {
  const order = boxes.map((_, i) => i).sort((a, b) => (boxes[a]?.top ?? 0) - (boxes[b]?.top ?? 0) || a - b);
  const used = new Set<number>();
  const chains: number[][] = [];
  for (const start of order) {
    if (used.has(start)) continue;
    used.add(start);
    const chain = [start];
    for (;;) {
      const last = boxes[chain[chain.length - 1]!]!;
      const next = order.find((j) => !used.has(j) && stacksOnto(last, boxes[j]!));
      if (next === undefined) break;
      used.add(next);
      chain.push(next);
    }
    chains.push(chain);
  }
  return chains.sort((a, b) => (boxes[a[0]!]?.top ?? 0) - (boxes[b[0]!]?.top ?? 0));
}

/**
 * Découpe une chaîne de `n` tranches en lots consécutifs, `size` au plus : de tailles égales (à une près) ou, avec
 * `full`, pleins sauf le dernier (chaîne encore en train de se charger : les lots déjà formés ne bougent plus).
 */
export function planChunks(n: number, size = SLICES_PER_UNIT, full = false): Array<{ start: number; end: number }> {
  if (n <= 0) return [];
  const count = Math.ceil(n / Math.max(1, size));
  if (full) return Array.from({ length: count }, (_, i) => ({ start: i * size, end: Math.min(n, (i + 1) * size) - 1 }));
  const base = Math.floor(n / count);
  const extra = n % count;
  const out: Array<{ start: number; end: number }> = [];
  let start = 0;
  for (let i = 0; i < count; i++) {
    const len = base + (i < extra ? 1 : 0);
    out.push({ start, end: start + len - 1 });
    start += len;
  }
  return out;
}

/** Bande d'un lot, en px CSS relatifs au haut du lot (contexte compris). */
export interface UnitGeometry {
  /** Hauteur totale (contexte compris) et largeur, px CSS. */
  width: number;
  height: number;
  /** Hauteur du contexte pris sur la tranche du dessus, et sur celle du dessous. */
  contextTop: number;
  contextBottom: number;
  /**
   * Morceaux à assembler, de haut en bas : pour chaque image, la bande de l'image (`srcTop`, `srcHeight`, en part de sa
   * hauteur, 0..1) et sa place dans le lot (`y`, `height`, px CSS).
   */
  pieces: Array<{ index: number; srcTop: number; srcHeight: number; y: number; height: number }>;
}

/**
 * Géométrie d'un lot : `own` = boîtes des tranches du lot ; `before` / `after` = tranches voisines (contexte), absentes en
 * début ou fin de chaîne. Les positions suivent la mise en page (px CSS) : l'overlay se cale ainsi exactement sur la page.
 */
export function unitGeometry(own: readonly Box[], before?: Box, after?: Box, ratio = CONTEXT_RATIO): UnitGeometry {
  const first = own[0];
  const last = own[own.length - 1];
  if (!first || !last) throw new Error('lot vide');
  const contextTop = before ? before.height * ratio : 0;
  const contextBottom = after ? after.height * ratio : 0;
  const ownHeight = last.top + last.height - first.top;
  const pieces: UnitGeometry['pieces'] = [];
  if (before && contextTop > 0) pieces.push({ index: -1, srcTop: 1 - ratio, srcHeight: ratio, y: 0, height: contextTop });
  own.forEach((b, i) => pieces.push({ index: i, srcTop: 0, srcHeight: 1, y: contextTop + (b.top - first.top), height: b.height }));
  if (after && contextBottom > 0) pieces.push({ index: own.length, srcTop: 0, srcHeight: ratio, y: contextTop + ownHeight, height: contextBottom });
  return { width: first.width, height: contextTop + ownHeight + contextBottom, contextTop, contextBottom, pieces };
}

/** Bulle en coordonnées relatives (0..1) du lot. */
interface RelBox {
  bbox: { x: number; y: number; w: number; h: number };
}

/**
 * Bulles à afficher pour ce lot : celles dont le centre tombe dans ses propres tranches. Une bulle du contexte est
 * affichée par le lot voisin, qui la voit lui aussi entière : jamais deux fois.
 */
export function ownBubbles<T extends RelBox>(bubbles: readonly T[], geometry: UnitGeometry): T[] {
  const top = geometry.contextTop / geometry.height;
  const bottom = (geometry.height - geometry.contextBottom) / geometry.height;
  return bubbles.filter((b) => {
    const center = b.bbox.y + b.bbox.h / 2;
    return center >= top && center < bottom;
  });
}
