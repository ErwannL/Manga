/**
 * Regex de recherche exacte et insensible à la casse. Pour les termes en alphabet latin, exige des
 * frontières de mot (« Ken » ne correspond pas à « token ») ; les écritures CJK n'ont pas d'espaces,
 * la recherche y est donc une simple sous-chaîne.
 */
export declare function termRegex(term: string, flags?: string): RegExp;
export declare function containsTerm(text: string, term: string): boolean;
/** Remplace toutes les occurrences (insensible à la casse) de `term` par `replacement`. */
export declare function replaceTerm(text: string, term: string, replacement: string): string;
