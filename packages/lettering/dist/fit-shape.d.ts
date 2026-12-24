import type { Shape } from './shape.js';
export interface ShapeFitInput {
    /** Zone de texte (déjà réduite des marges) : le texte ne doit pas en sortir. */
    shape: Shape;
    text: string;
    /** Largeur d'une ligne à une taille de police donnée. */
    measureText: (text: string, fontPx: number) => number;
    minFont?: number;
    /** Défaut : 22 % de la hauteur de la forme (un texte de BD ne remplit jamais toute la bulle). */
    maxFont?: number;
    /** Interligne en multiple de la taille de police. Défaut : 1,15. */
    lineHeight?: number;
    /** Impose une taille (correction manuelle) : pas de recherche. */
    fontSize?: number;
    /** Langue du texte (BCP-47) : césure par mots (thaï, khmer, japonais…) et par graphème. */
    lang?: string;
    /** Garde les retours à la ligne du texte (fenêtre de statut, liste, lettre) ; sinon ce sont des espaces. */
    keepBreaks?: boolean;
}
export interface PlacedLine {
    text: string;
    /** Milieu horizontal de la ligne (milieu de la corde de la forme à cette hauteur). */
    centerX: number;
    /** Haut de la ligne (le texte occupe `[top, top + fontSize]`). */
    top: number;
    /** Largeur mesurée (px). */
    width: number;
}
export interface ShapeFitResult {
    fontSize: number;
    lines: PlacedLine[];
    lineHeightPx: number;
    /** false si même la plus petite taille ne tient pas : le texte est alors dessiné au mieux, hors garantie. */
    fits: boolean;
}
export declare const SHAPE_MIN_FONT = 8;
interface Token {
    text: string;
    /** Collé au précédent (après un trait d'union) : pas d'espace entre les deux. */
    glue: boolean;
    /** Commence une nouvelle ligne (retour à la ligne voulu). */
    hard?: boolean;
}
/**
 * Découpe en unités de césure : coupure aux espaces ordinaires et après les traits d'union
 * (« peut-être » → « peut- » / « être »). Les espaces insécables (U+00A0, U+202F) ne coupent pas :
 * « bon ! » et « Quoi ? » restent d'un bloc. Les retours à la ligne du texte source sont des espaces, sauf avec `keepBreaks`.
 */
export declare function tokenize(text: string, lang?: string, keepBreaks?: boolean): Token[];
/**
 * Lettre `text` dans une forme (ellipse, rectangle ou polygone) : recherche dichotomique de la plus
 * grande taille entière pour laquelle chaque ligne, chacune à sa propre hauteur, tient dans la corde
 * de la forme. Césure aux espaces et aux traits d'union, bloc centré verticalement, chaque ligne
 * centrée sur le milieu de sa corde. Garantie : si `fits`, aucune ligne ne dépasse la forme.
 */
export declare function fitInShape(input: ShapeFitInput): ShapeFitResult;
export {};
