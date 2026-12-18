/** Mesure la largeur en pixels d'une ligne de texte (à une taille de police fixée par l'appelant). */
export type MeasureLine = (text: string) => number;
/** Vrai si la langue s'écrit sans espaces entre les mots (thaï, khmer, lao, birman, japonais, chinois). */
export declare function isSpacelessLang(lang: string | undefined): boolean;
/** Découpe en graphèmes (jamais un signe combinant séparé de sa lettre de base). */
export declare function splitGraphemes(text: string, lang?: string): string[];
/**
 * Découpe un mot sans espaces en unités de césure par segmentation en mots (`Intl.Segmenter`), la
 * ponctuation restant collée au mot précédent. Sans segmenteur, ou hors langues sans espaces : le mot entier.
 */
export declare function splitWords(word: string, lang?: string): string[];
export declare function wrapText(text: string, maxWidth: number, rawMeasure: MeasureLine, lang?: string): string[];
