/** Écart-type du grain (0..255) en dessous duquel le fond est jugé lisse : la diffusion seule suffit. */
export declare const SMOOTH_GRAIN = 0.9;
export interface TexturedFill {
    rgb: Float32Array;
    /** Écart-type du grain repéré autour (0..255) ; 0 si fond lisse. */
    grain: number;
    /** Pièces de texture copiées. */
    tiles: number;
}
/**
 * Remplit `unknown` à partir des pixels de `data` (RGBA) : fond lisse par diffusion harmonique (sur la moyenne locale des pixels
 * utilisables), puis grain recopié depuis des pièces voisines. `usable` = pixels fiables (ni glyphe ni halo) : sources et références.
 * Les pixels hors `unknown` gardent leur valeur d'origine.
 */
export declare function inpaintTextured(data: ArrayLike<number>, w: number, h: number, unknown: Uint8Array, usable: Uint8Array, seed?: number): TexturedFill;
