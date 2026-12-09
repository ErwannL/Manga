import type { ReadingMode } from './schemas.js';

/**
 * Sens de lecture des bulles d'une page.
 * - `rtl` : manga, rangées de haut en bas, droite→gauche dans une rangée.
 * - `ltr` : comics (et manhwa/manhua en pages), rangées de haut en bas, gauche→droite.
 * - `ttb` : webtoon / bande verticale, strictement de haut en bas (centre vertical), gauche→droite en cas d'égalité.
 */
export type ReadingDirection = 'rtl' | 'ltr' | 'ttb';

/** Au-delà de ce rapport hauteur/largeur, une image est une bande verticale (webtoon) à découper en tranches. */
export const STRIP_ASPECT_THRESHOLD = 2.5;

export interface ImageSize {
  width: number;
  height: number;
}

/** Vrai pour une bande verticale : hauteur / largeur strictement supérieure à `STRIP_ASPECT_THRESHOLD`. */
export function isTallStrip(size: ImageSize, threshold = STRIP_ASPECT_THRESHOLD): boolean {
  return size.width > 0 && size.height / size.width > threshold;
}

/** Sens imposé par un réglage explicite ; `auto` (ou absent) renvoie undefined. */
export function directionForMode(mode: ReadingMode | undefined): ReadingDirection | undefined {
  switch (mode) {
    case 'manga':
      return 'rtl';
    case 'webtoon':
      return 'ttb';
    case 'comics':
      return 'ltr';
    default:
      return undefined;
  }
}

/**
 * Sens de lecture par défaut selon le format : bande verticale → `ttb` (toute langue) ; japonais → `rtl` ;
 * coréen, chinois, anglais, français (pages) → `ltr`. Un réglage explicite (`manga`/`webtoon`/`comics`) l'emporte.
 */
export function resolveReadingDirection(input: {
  mode?: ReadingMode | undefined;
  sourceLang?: string | undefined;
  width?: number | undefined;
  height?: number | undefined;
}): ReadingDirection {
  const forced = directionForMode(input.mode);
  if (forced) return forced;
  if (input.width && input.height && isTallStrip({ width: input.width, height: input.height })) return 'ttb';
  return input.sourceLang === 'ja' ? 'rtl' : 'ltr';
}

/** Boîte quelconque (x, y, largeur, hauteur) dans n'importe quelle unité. */
export interface ReadingBox {
  x: number;
  y: number;
  w: number;
  h: number;
}

/**
 * Trie `items` dans l'ordre de lecture. `rtl`/`ltr` : rangées (bandes horizontales) de haut en bas, une bulle appartenant à
 * la rangée courante si son centre vertical tombe dans la bande de la première bulle de la rangée ; dans une rangée,
 * droite→gauche (`rtl`) ou gauche→droite. `ttb` : centre vertical croissant. Déterministe (départage par `tie`).
 * Renvoie une copie ; ne modifie pas l'entrée.
 */
export function orderByReading<T>(
  items: readonly T[],
  box: (item: T) => ReadingBox,
  direction: ReadingDirection,
  tie: (item: T) => string = () => '',
): T[] {
  const cx = (t: T): number => box(t).x + box(t).w / 2;
  const cy = (t: T): number => box(t).y + box(t).h / 2;
  const cmpTie = (a: T, b: T): number => tie(a).localeCompare(tie(b));
  if (direction === 'ttb') return [...items].sort((a, b) => cy(a) - cy(b) || cx(a) - cx(b) || cmpTie(a, b));
  const byTop = [...items].sort((a, b) => box(a).y - box(b).y || cmpTie(a, b));
  const rows: T[][] = [];
  let bandBottom = -Infinity;
  for (const item of byTop) {
    const row = rows[rows.length - 1];
    if (row !== undefined && cy(item) <= bandBottom) {
      row.push(item);
    } else {
      rows.push([item]);
      bandBottom = box(item).y + box(item).h;
    }
  }
  const sign = direction === 'rtl' ? -1 : 1;
  return rows.flatMap((row) => row.sort((a, b) => sign * (cx(a) - cx(b)) || cmpTie(a, b)));
}
