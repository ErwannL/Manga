import type { Rgb } from './types.js';
/** Distance euclidienne de chaque pixel à 1 au pixel à 0 le plus proche (0 sur les pixels à 0). Le bord de la fenêtre compte comme un 0. */
export declare function distanceToZero(inside: Uint8Array, w: number, h: number): Float32Array;
/** Pixels à au plus `r` px d'un pixel de `seed` (disque). */
export declare function dilateDisk(seed: Uint8Array, w: number, h: number, r: number): Uint8Array;
/**
 * Érosion par un disque : pixels à au moins `r` px de tout pixel absent de `mask`. Le bord de la fenêtre compte comme absent, sauf si
 * `edgeIsInside` (le fond se prolonge au-delà de la fenêtre : un fond qui touche le bord doit continuer à le toucher).
 */
export declare function erodeDisk(mask: Uint8Array, w: number, h: number, r: number, edgeIsInside?: boolean): Uint8Array;
/** Dilatation 3x3 (8 voisins) répétée `times` fois, éventuellement bornée à `within`. */
export declare function dilate3(seed: Uint8Array, w: number, h: number, times?: number, within?: Uint8Array): Uint8Array;
/** Érosion 3x3 répétée (le bord de la fenêtre compte comme absent). */
export declare function erode3(mask: Uint8Array, w: number, h: number, times?: number): Uint8Array;
export interface Component {
    /** Indices des pixels de la composante. */
    pixels: Int32Array;
    touchesBorder: boolean;
}
/** Composante connexe (4 voisins) de `mask` contenant `start`, marquée dans `seen`. */
export declare function floodComponent(mask: Uint8Array, w: number, h: number, start: number, seen: Uint8Array): Component;
/** Pixels atteignables (4 voisins) depuis le bord de la fenêtre sans traverser `mask`. */
export declare function floodOutside(mask: Uint8Array, w: number, h: number): Uint8Array;
/** Remplit les trous : pixels non atteignables depuis le bord de la fenêtre sans traverser `mask`. */
export declare function fillHoles(mask: Uint8Array, w: number, h: number): Uint8Array;
/** Couleur dominante (mode, seaux de 8 niveaux par canal, moyenne du seau gagnant) des pixels de `data` pour lesquels `use(i)` est vrai. */
export declare function modeColor(data: ArrayLike<number>, count: number, use: (i: number) => boolean): Rgb | undefined;
/**
 * Reconstruit les pixels `unknown` à partir des pixels `known` voisins : propagation couche par couche (moyenne des voisins déjà
 * connus), puis relaxation harmonique (Gauss-Seidel) qui prolonge sans coupure un aplat, un dégradé linéaire ou une teinte douce.
 * `rgb` : 3 canaux flottants par pixel, modifiés sur les pixels inconnus. Les pixels ni connus ni inconnus sont ignorés.
 */
export declare function inpaintHarmonic(rgb: Float32Array, w: number, h: number, unknown: Uint8Array, known: Uint8Array, iterations?: number): void;
/** Convertit des pixels RGBA en canaux flottants (3 par pixel). */
export declare function toFloatRgb(data: ArrayLike<number>, count: number): Float32Array;
/** Flou de boîte 3x3 d'un masque binaire en alpha 0..1. */
export declare function softMask(mask: Uint8Array, w: number, h: number): Float32Array;
/**
 * Comme `inpaintHarmonic`, mais par teinte de fond : quand les pixels connus se répartissent en plusieurs teintes franches (bulle
 * translucide dont une bande colorée du décor traverse le blanc), chaque pixel inconnu est rempli à partir des seuls pixels connus de
 * la teinte la plus proche (propagation du plus proche voisin connu), jamais d'un mélange des deux (gris délavé). Une seule teinte :
 * simple `inpaintHarmonic`. `rgb` est modifié sur les pixels inconnus.
 */
export declare function inpaintByCluster(rgb: Float32Array, w: number, h: number, unknown: Uint8Array, known: Uint8Array, iterations?: number, ref?: Float32Array): void;
