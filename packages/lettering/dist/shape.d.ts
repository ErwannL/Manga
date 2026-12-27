import type { PxPoint, PxRect, RelBox, RelPoint } from './types.js';
/** Forme d'une bulle, en pixels : ellipse, rectangle (bandeau de narration) ou polygone (contour détecté). */
export type Shape = {
    kind: 'ellipse';
    cx: number;
    cy: number;
    rx: number;
    ry: number;
} | {
    kind: 'rect';
    x: number;
    y: number;
    width: number;
    height: number;
} | {
    kind: 'polygon';
    points: PxPoint[];
} | MaskShape;
/**
 * Forme décrite pixel par pixel (intérieur réel d'une bulle) : `data` (1 = utilisable) couvre le rectangle
 * `x, y, width, height` ; `pivotX` est la colonne autour de laquelle les lignes de texte sont centrées.
 */
export interface MaskShape {
    kind: 'mask';
    x: number;
    y: number;
    width: number;
    height: number;
    data: Uint8Array;
    pivotX: number;
    /** Forme entaillée d'un côté (bulle qui en touche une autre) : colonne sur laquelle centrer les lignes autant que possible, plutôt qu'au milieu de leur corde. */
    axisX?: number;
}
export interface Bounds {
    left: number;
    top: number;
    right: number;
    bottom: number;
}
export interface Chord {
    left: number;
    right: number;
}
export declare function shapeBounds(shape: Shape): Bounds;
/** Centre de la boîte englobante (point de référence du centrage). */
export declare function shapeCenter(shape: Shape): PxPoint;
/** Rectangle entier couvrant la forme, borné à une surface `width` x `height`. Undefined s'il est vide. */
export declare function boundsRect(shape: Shape, width: number, height: number): PxRect | undefined;
export declare function containsPoint(shape: Shape, x: number, y: number): boolean;
/** Homothétie de rapport `factor` autour du centre de la forme. */
export declare function scaleShape(shape: Shape, factor: number): Shape;
/**
 * Réduit la forme de `margin` pixels. Ellipse et rectangle : décalage exact. Polygone : homothétie
 * autour du centre de gravité qui retire `margin` px sur le plus petit demi-axe (approximation
 * suffisante pour des contours convexes ou hérissés).
 */
export declare function insetShape(shape: Shape, margin: number): Shape;
/**
 * Plus grand segment horizontal entièrement contenu dans la forme sur toute la bande verticale
 * `[top, bottom]` (la ligne de texte occupe cette bande). Undefined si la bande sort de la forme.
 */
export declare function chordAt(shape: Shape, top: number, bottom: number): Chord | undefined;
/**
 * Forme d'une bulle en pixels. Contour détecté (>= 3 points) : polygone ; bandeau de narration :
 * rectangle ; sinon l'ellipse inscrite dans la bbox. Undefined si la bbox est vide.
 */
export declare function shapeFromBubble(bbox: RelBox, polygon: readonly RelPoint[] | undefined, style: string | undefined, imageWidth: number, imageHeight: number): Shape | undefined;
