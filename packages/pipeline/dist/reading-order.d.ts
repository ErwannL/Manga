import type { ReadingDirection, ReadingMode } from '@manga/shared';
import type { Lang } from './langs.js';
import type { Bubble } from './types.js';
export type { ReadingDirection };
/** Manga japonais : droite→gauche. Manhwa / manhua / occidental : gauche→droite. Toujours haut→bas. */
export declare const DEFAULT_READING_DIRECTIONS: Record<Lang, ReadingDirection>;
export declare function readingDirectionFor(lang: Lang, overrides?: Partial<Record<Lang, ReadingDirection>>): ReadingDirection;
/**
 * Sens de lecture d'une page : réglage explicite (`manga` / `webtoon` / `comics`) sinon, en `auto`, bande verticale
 * (hauteur / largeur > 2,5) → `ttb`, sinon défaut de la langue (`ja` → `rtl`, les autres → `ltr`).
 */
export declare function pageReadingDirection(page: {
    width: number;
    height: number;
}, lang: Lang, mode: ReadingMode | undefined, overrides?: Partial<Record<Lang, ReadingDirection>>): ReadingDirection;
/**
 * Trie les bulles dans l'ordre de lecture du format (voir `orderByReading`). Déterministe (départage par id).
 * Renvoie une copie avec `readingOrder` renseigné ; ne modifie pas l'entrée.
 */
export declare function sortReadingOrder(bubbles: readonly Bubble[], direction: ReadingDirection): Bubble[];
