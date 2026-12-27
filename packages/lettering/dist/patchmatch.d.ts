/**
 * Remplit les pixels `hole` de `data` (RGBA, w x h) à partir de pièces prises dans `source` (pixels fiables, hors trou). Renvoie 3 canaux
 * flottants par pixel (les pixels hors trou gardent leur valeur). Les parties du trou posées sur un aplat le prolongent directement. Repli
 * sur la diffusion harmonique quand il n'y a pas de pièce source.
 */
export declare function inpaintPatches(data: ArrayLike<number>, w: number, h: number, hole: Uint8Array, source: Uint8Array, seed?: number): Float32Array;
