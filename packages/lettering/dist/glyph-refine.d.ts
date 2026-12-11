import type { Pixels, PxRect, Rgb } from './types.js';
export interface GlyphRefinement {
    /** Pixels d'encre du texte (ponctuation et glyphes collés au contour compris), hors contour. */
    glyph: Uint8Array;
    /** Pixels de halo (anti-crénelage, artefacts JPEG), à effacer en plus des glyphes dilatés. */
    halo: Uint8Array;
    /** Zone peignable : intérieur élargi à ce que le contour enferme, jamais le trait. */
    reach: Uint8Array;
    /** `true` : le contour fermé a été reconnu (reach élargi, ponctuation et glyphes collés traités). */
    outlined: boolean;
}
/** Extrémum glissant carré de rayon `r`, séparable (max ou min). */
export declare function grayMorph(src: Float32Array, w: number, h: number, r: number, kind: 'max' | 'min'): Float32Array;
export interface RefineInput {
    pixels: Pixels;
    /** Intérieur strict (fond de la bulle et trous), glyphes compris. */
    interior: Uint8Array;
    /** Glyphes trouvés dans l'intérieur strict (écart au fond > tolérance). */
    glyph: Uint8Array;
    fill: Rgb;
    /** Zone de départ du texte, en coordonnées de la fenêtre. */
    seed: PxRect;
}
export declare function refineGlyphs(input: RefineInput): GlyphRefinement;
