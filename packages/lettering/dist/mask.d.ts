import type { Pixels, PxRect, Rgb, Surface } from './types.js';
/** Rectangle borné à une surface `width` x `height` ; undefined s'il est vide. */
export declare function clampRect(r: PxRect, width: number, height: number): PxRect | undefined;
export declare function unionRect(a: PxRect, b: PxRect): PxRect;
export declare function intersectRect(a: PxRect, b: PxRect): PxRect | undefined;
export declare function growRect(r: PxRect, dx: number, dy: number): PxRect;
/** Distance entre deux couleurs : plus grand écart par canal. */
export declare const colorDistance: (a: Rgb, b: Rgb) => number;
/** Marge de dilatation (px) du masque de texte : 18 % du petit côté du texte + 3 px (couvre les traits qui dépassent la boîte du modèle). */
export declare function dilationPad(textRect: PxRect): number;
/** Masque de nettoyage : la boîte serrée du texte dilatée de `dilationPad`, bornée à l'image. */
export declare function dilatedMask(textRect: PxRect, width: number, height: number, pad?: number): PxRect;
/** Lit une zone de la surface (bornée) ; undefined si vide. */
export declare function readRect(surface: Surface, rect: PxRect): {
    rect: PxRect;
    pixels: Pixels;
} | undefined;
export interface RingStats {
    median: Rgb;
    /** Écart moyen (plus grand écart par canal) des pixels de l'anneau à la médiane : ~0 sur un aplat, grand sur un dessin. */
    spread: number;
    count: number;
}
/** Statistiques de l'anneau d'épaisseur `band` situé à `gap` px autour de `rect` (hors de `rect`). */
export declare function sampleRing(surface: Surface, rect: PxRect, band?: number, gap?: number): RingStats;
/** Seuil d'écart de couleur au-delà duquel un pixel est de l'encre (texte) par rapport au fond. */
export declare const INK_THRESHOLD = 48;
/**
 * Étendue réelle du texte dans `search` : boîte englobante des pixels qui s'écartent de `background`, en ignorant les
 * lignes et colonnes quasi vides (poussière, bord de bulle). Undefined si rien ne ressort ou si la zone est surchargée
 * (plus de 60 % d'encre : un dessin, pas du texte).
 */
export declare function inkExtent(surface: Surface, search: PxRect, background: Rgb, threshold?: number): PxRect | undefined;
/**
 * Pixels RGBA (alpha 255) qui remplissent `rect` en prolongeant les bords du dessin (interpolation de Coons des quatre côtés
 * échantillonnés juste à l'extérieur) : un dégradé de ciel, un aplat ou une texture douce se prolongent sans coupure.
 * Un côté hors image est remplacé par le côté opposé ; sans aucun côté, `fallback`.
 */
export declare function edgeInterpolatedPixels(surface: Surface, rect: PxRect, fallback: Rgb, band?: number): Uint8ClampedArray;
/** Applique un bord adouci : l'alpha décroît linéairement de 1 (sur `core`, coordonnées de la surface) à 0 sur `feather` px vers l'extérieur. */
export declare function applyFeather(rgba: Uint8ClampedArray, area: PxRect, core: PxRect, feather: number): void;
/** Pixels RGBA d'une couleur unie sur `area`. */
export declare function flatPixels(area: PxRect, color: Rgb): Uint8ClampedArray;
export interface FloodRegion {
    /** Boîte englobante de l'intérieur (coordonnées de la surface). */
    bounds: PxRect;
    /** Le pixel (x, y) de la surface est-il à l'intérieur (fond de la bulle, hors encre) ? */
    contains(x: number, y: number): boolean;
    /** Étendue exacte de l'encre : pixels qui ne sont pas du fond mais sont entourés de fond de tous les côtés (les glyphes, pas le trait du contour). */
    ink?: PxRect;
}
/**
 * Intérieur d'une bulle : zone connexe de pixels proches de `background` (à `tol` près) qui touche `seed` (la boîte du
 * texte donnée par le modèle), cherchée dans `limit`. Le trait du contour arrête la diffusion. Les glyphes sont des trous
 * entourés de fond sur les quatre axes : leur boîte donne l'étendue exacte du texte, indépendamment de la boîte du modèle.
 * Undefined si la diffusion déborde de `limit` (contour ouvert : le fond de la page a la couleur de la bulle) ou si rien
 * ne démarre dans `seed`.
 */
export declare function floodInterior(surface: Surface, seed: PxRect, background: Rgb, limit: PxRect, tol?: number): FloodRegion | undefined;
