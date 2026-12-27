export interface FitInput {
    text: string;
    /** Zone de texte disponible en pixels. */
    width: number;
    height: number;
    /** Largeur d'une ligne à une taille de police donnée (injectée : canvas, table de métriques, etc.). */
    measureText: (text: string, fontPx: number) => number;
    minFont?: number;
    maxFont?: number;
    /** Interligne en multiple de la taille de police. Défaut : 1,15. */
    lineHeight?: number;
    /** Impose une taille (correction manuelle) : pas de recherche. */
    fontSize?: number;
    /** Langue du texte (BCP-47) : active la césure par mots des écritures sans espaces. */
    lang?: string;
}
export interface FitResult {
    fontSize: number;
    lines: string[];
    /** Hauteur d'une ligne (px). */
    lineHeightPx: number;
    /** Hauteur totale du bloc de texte (px). */
    blockHeight: number;
    /** Décalage vertical du bloc pour le centrer dans la zone (px, >= 0 s'il tient). */
    offsetY: number;
    /** false si même la plus petite taille (ou la taille imposée) déborde. */
    fits: boolean;
}
export declare const DEFAULT_MIN_FONT = 8;
export declare const DEFAULT_MAX_FONT = 72;
export declare const DEFAULT_LINE_HEIGHT = 1.15;
/**
 * Plus grande taille de police entière (entre `minFont` et `maxFont`) pour laquelle le texte, une
 * fois coupé en lignes, tient dans la zone ; recherche binaire (la hauteur du bloc croît avec la
 * taille). On préfère ne pas couper de mot : ce n'est autorisé que si cela est inévitable à la
 * taille minimale (mot très long, texte sans espaces). Le bloc est centré verticalement. Si rien
 * ne tient, retourne `minFont` avec `fits: false`.
 */
export declare function fitText(input: FitInput): FitResult;
