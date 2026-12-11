import type { PxRect, RelBox } from './types.js';
/** Convertit une bbox relative en pixels, bornée à l'image. Retourne undefined si elle est vide. */
export declare function relToPx(box: RelBox, imageWidth: number, imageHeight: number): PxRect | undefined;
export declare function pxToRel(rect: PxRect, imageWidth: number, imageHeight: number): RelBox;
/** Réduit un rectangle de `margin` pixels de chaque côté (la marge diminue si le rectangle est trop petit). */
export declare function inset(rect: PxRect, margin: number): PxRect;
