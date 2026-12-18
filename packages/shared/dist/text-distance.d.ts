/**
 * Distance d'édition (Levenshtein) entre deux textes, comptée en caractères Unicode (une syllabe hangul ou un
 * caractère CJK = 1). S'arrête dès que la distance dépasse `max` (renvoie alors `max + 1`).
 */
export declare function editDistance(a: string, b: string, max?: number): number;
