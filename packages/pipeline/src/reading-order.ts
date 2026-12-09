import { directionForMode, isTallStrip, orderByReading } from '@manga/shared';
import type { ReadingDirection, ReadingMode } from '@manga/shared';
import type { Lang } from './langs.js';
import type { Bubble } from './types.js';

export type { ReadingDirection };

/** Manga japonais : droite→gauche. Manhwa / manhua / occidental : gauche→droite. Toujours haut→bas. */
export const DEFAULT_READING_DIRECTIONS: Record<Lang, ReadingDirection> = {
  ja: 'rtl',
  ko: 'ltr',
  zh: 'ltr',
  en: 'ltr',
  fr: 'ltr',
};

export function readingDirectionFor(
  lang: Lang,
  overrides: Partial<Record<Lang, ReadingDirection>> = {},
): ReadingDirection {
  return overrides[lang] ?? DEFAULT_READING_DIRECTIONS[lang];
}

/**
 * Sens de lecture d'une page : réglage explicite (`manga` / `webtoon` / `comics`) sinon, en `auto`, bande verticale
 * (hauteur / largeur > 2,5) → `ttb`, sinon défaut de la langue (`ja` → `rtl`, les autres → `ltr`).
 */
export function pageReadingDirection(
  page: { width: number; height: number },
  lang: Lang,
  mode: ReadingMode | undefined,
  overrides: Partial<Record<Lang, ReadingDirection>> = {},
): ReadingDirection {
  return directionForMode(mode) ?? (isTallStrip(page) ? 'ttb' : readingDirectionFor(lang, overrides));
}

/**
 * Trie les bulles dans l'ordre de lecture du format (voir `orderByReading`). Déterministe (départage par id).
 * Renvoie une copie avec `readingOrder` renseigné ; ne modifie pas l'entrée.
 */
export function sortReadingOrder(bubbles: readonly Bubble[], direction: ReadingDirection): Bubble[] {
  return orderByReading(
    bubbles,
    (b) => ({ x: b.bbox.x, y: b.bbox.y, w: b.bbox.width, h: b.bbox.height }),
    direction,
    (b) => b.id,
  ).map((bubble, readingOrder) => ({ ...bubble, readingOrder }));
}
