import type { Pixels, PxRect, Rgb } from './types.js';
export interface OutlinedText {
    /** Pixels des lettres : cœur et liseré. */
    glyph: Uint8Array;
    /** Cœur des lettres seul. */
    core: Uint8Array;
    fillColor: Rgb;
    outlineColor: Rgb;
    /** Épaisseur du liseré (px). */
    outlineWidth: number;
    /** Recouvrement (0..1) entre la boîte des lettres trouvées et la boîte annoncée. */
    score: number;
}
/** Couleurs dominantes des pixels de `box` (histogramme grossier, pics espacés). */
export declare function dominantColors(px: Pixels, box: PxRect, max?: number): Rgb[];
/** Bords de la fenêtre confondus avec ceux de l'image : une lettre peut y être coupée, son cœur y touche sans être ouvert. */
export interface OpenSides {
    left: boolean;
    top: boolean;
    right: boolean;
    bottom: boolean;
}
/**
 * Lettres à contour de `px` pour la boîte `box` (coordonnées de `px`). Undefined si aucune construction « cœur cerné d'un liseré fin »
 * ne remplit assez la boîte : texte plein, ou boîte posée à côté du texte. Grande fenêtre : la couleur du liseré est choisie sur une copie
 * réduite, seule la couleur retenue est ensuite analysée à pleine résolution. `inks` : couleurs possibles du liseré (celles de `px` par
 * défaut) ; sur une copie détramée, les gris de mélange au bord des lettres ne sont pas des encres.
 */
export declare function findOutlinedText(px: Pixels, box: PxRect, imageSides?: OpenSides, others?: readonly PxRect[], inks?: readonly Rgb[]): OutlinedText | undefined;
export interface SolidText {
    /** Pixels des lettres, liseré compris s'il y en a un. */
    glyph: Uint8Array;
    color: Rgb;
    score: number;
    /** Nombre d'amas retenus (à peu près un par lettre). */
    count: number;
    /** Liseré trouvé autour des lettres quand il se fond dans un trait du dessin de sa couleur : il n'enferme alors rien à lui seul. */
    outlineColor?: Rgb;
    outlineWidth?: number;
}
/**
 * Texte plein (sans liseré) posé sur le dessin : composantes d'une même couleur, à bords nets, contenues dans la boîte, d'épaisseur de
 * trait plausible, et qui la remplissent ensemble. Undefined si rien n'y ressemble (texte en dégradé, boîte posée à côté). `colors` :
 * couleurs essayées (par défaut, les dominantes de la boîte).
 */
export declare function findSolidText(px: Pixels, box: PxRect, imageSides?: OpenSides, others?: readonly PxRect[], colors?: readonly Rgb[]): SolidText | undefined;
export interface Glow {
    /** Rayon (px) du halo autour des lettres ; 0 sans halo. */
    radius: number;
    /** Couleur du halo au ras des lettres. */
    color?: Rgb;
}
/**
 * Halo lumineux ou ombre autour des lettres `glyph` : couche après couche, la couleur MÉDIANE au ras du texte s'écarte de celle du dessin
 * plus lointain et rejoint peu à peu celui-ci. Autour d'un texte sans halo, la médiane des couches ne change pas.
 */
export declare function measureGlow(px: Pixels, glyph: Uint8Array, maxRadius: number): Glow;
