import type { Shape } from './shape.js';
/** Boîte relative à l'image (0..1, origine en haut à gauche), comme les bulles de l'API. */
export interface RelBox {
    x: number;
    y: number;
    w: number;
    h: number;
}
/** Point relatif à l'image (0..1). */
export interface RelPoint {
    x: number;
    y: number;
}
/** Point en pixels. */
export interface PxPoint {
    x: number;
    y: number;
}
/** Rectangle en pixels entiers, origine en haut à gauche. */
export interface PxRect {
    x: number;
    y: number;
    width: number;
    height: number;
}
export interface Rgb {
    r: number;
    g: number;
    b: number;
}
/** Pixels RGBA (4 octets par pixel, ligne par ligne). */
export interface Pixels {
    width: number;
    height: number;
    data: ArrayLike<number>;
}
/**
 * Surface de dessin minimale, implémentée par un canvas (extension) ou tout autre moteur raster.
 * Le cœur n'utilise que ces opérations : il ne dépend ni du DOM ni de Node.
 */
export interface Surface {
    readonly width: number;
    readonly height: number;
    /** Pixels RGBA de la zone demandée (déjà bornée à la surface). */
    getPixels(rect: PxRect): Pixels;
    fillRect(rect: PxRect, color: Rgb): void;
    /** Largeur en pixels de `text` (une seule ligne) à la taille de police donnée. */
    measureText(text: string, fontPx: number): number;
    /**
     * Dessine une ligne centrée horizontalement sur `centerX`, dont le haut est à `top`. `rotation` : fait pivoter la ligne autour du
     * point (`cx`, `cy`) (texte incliné d'une onomatopée) ; absent : texte droit.
     */
    drawText(text: string, centerX: number, top: number, fontPx: number, color: Rgb, rotation?: TextRotation): void;
    /** Choisit la police des mesures et dessins suivants (famille, graisse, italique). Absent : police unique. */
    useTextStyle?(style: TextStyle): void;
    /** Direction du texte des mesures et dessins suivants (canvas : `ctx.direction`). Absent : direction par défaut. */
    useTextDirection?(direction: 'ltr' | 'rtl'): void;
    /** Remplit une forme (ellipse, polygone…) ; absent : le rectangle englobant est rempli par `fillRect`. */
    fillShape?(shape: Shape, color: Rgb): void;
    /**
     * Compose (source-over) des pixels RGBA sur `rect` (4 octets par pixel, alpha inclus) : sert aux remplissages dégradés
     * et aux bords adoucis du nettoyage. Absent : le nettoyage retombe sur des aplats (`fillRect`), sans bord adouci.
     */
    drawPixels?(rect: PxRect, rgba: Uint8ClampedArray): void;
}
/** Rotation d'une ligne de texte : angle en radians (sens horaire) autour du point (`cx`, `cy`). */
export interface TextRotation {
    angle: number;
    cx: number;
    cy: number;
}
/** Police BD (texte courant), d'affichage (cris, onomatopées, voix démoniaque) ou à chasse fixe (voix robotique). */
export interface TextStyle {
    family: 'comic' | 'display' | 'mono';
    bold: boolean;
    italic: boolean;
    /** Graisse légère (300), vraie police fine (murmure) ; la pile `light` de la famille BD. */
    light?: boolean;
    /** Épaisseur du contour du texte en fraction de la taille de police (absent : sans contour). */
    strokeEm?: number;
    /** Couleur du contour. */
    strokeColor?: Rgb;
    /** Ombre portée douce (flou en fraction de la taille de police) : texte clair sur fond sombre, sans contour dur. */
    shadowEm?: number;
    shadowColor?: Rgb;
}
/** Nature d'une bulle (mêmes valeurs que `BubbleStyle` de l'API). */
export type LetterStyle = 'speech' | 'thought' | 'shout' | 'sfx' | 'narration';
/** Nature de la zone de texte (mêmes valeurs que `TextKind` de l'API). */
export type LetterKind = 'bubble' | 'narration' | 'sfx' | 'free_text';
/** Contour de la bulle (mêmes valeurs que `BubbleShape` de l'API). */
export type LetterShape = 'oval' | 'rect' | 'jagged' | 'cloud' | 'none';
/** Voix du texte (mêmes valeurs que `Voice` de l'API). */
export type LetterVoice = 'normal' | 'shout' | 'whisper' | 'robotic' | 'demonic' | 'thought' | 'sign';
