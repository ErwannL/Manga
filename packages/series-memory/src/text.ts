const escapeRegExp = (s: string): string => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

const LATIN_EDGE = /^[\p{Script=Latin}\p{N}]/u;
const LATIN_EDGE_END = /[\p{Script=Latin}\p{N}]$/u;

/**
 * Regex de recherche exacte et insensible à la casse. Pour les termes en alphabet latin, exige des
 * frontières de mot (« Ken » ne correspond pas à « token ») ; les écritures CJK n'ont pas d'espaces,
 * la recherche y est donc une simple sous-chaîne.
 */
export function termRegex(term: string, flags = 'iu'): RegExp {
  const t = term.trim();
  const before = LATIN_EDGE.test(t) ? '(?<![\\p{Script=Latin}\\p{N}])' : '';
  const after = LATIN_EDGE_END.test(t) ? '(?![\\p{Script=Latin}\\p{N}])' : '';
  return new RegExp(`${before}${escapeRegExp(t)}${after}`, flags);
}

export function containsTerm(text: string, term: string): boolean {
  return term.trim() !== '' && termRegex(term).test(text);
}

/** Remplace toutes les occurrences (insensible à la casse) de `term` par `replacement`. */
export function replaceTerm(text: string, term: string, replacement: string): string {
  return text.replace(termRegex(term, 'giu'), () => replacement);
}
