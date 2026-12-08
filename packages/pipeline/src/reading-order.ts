import type { Lang } from './langs.js';
import type { BBox, Bubble } from './types.js';

export type ReadingDirection = 'rtl' | 'ltr';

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

const centerY = (b: BBox): number => b.y + b.height / 2;
const centerX = (b: BBox): number => b.x + b.width / 2;

/**
 * Trie en lignes (bandes horizontales) de haut en bas ; dans une ligne, de droite à gauche (rtl)
 * ou de gauche à droite (ltr). Une bulle appartient à la ligne courante si son centre vertical
 * tombe dans la bande de la première bulle de la ligne. Déterministe (départage par id).
 * Renvoie une copie avec `readingOrder` renseigné ; ne modifie pas l'entrée.
 */
export function sortReadingOrder(bubbles: readonly Bubble[], direction: ReadingDirection): Bubble[] {
  const byTop = [...bubbles].sort((a, b) => a.bbox.y - b.bbox.y || a.id.localeCompare(b.id));
  const rows: Bubble[][] = [];
  let bandBottom = -Infinity;
  for (const bubble of byTop) {
    const row = rows[rows.length - 1];
    if (row !== undefined && centerY(bubble.bbox) <= bandBottom) {
      row.push(bubble);
    } else {
      rows.push([bubble]);
      bandBottom = bubble.bbox.y + bubble.bbox.height;
    }
  }
  const sign = direction === 'rtl' ? -1 : 1;
  return rows
    .flatMap((row) =>
      row.sort((a, b) => sign * (centerX(a.bbox) - centerX(b.bbox)) || a.id.localeCompare(b.id)),
    )
    .map((bubble, readingOrder) => ({ ...bubble, readingOrder }));
}
