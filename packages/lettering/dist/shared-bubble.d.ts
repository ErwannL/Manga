import type { PxRect, Rgb, Surface } from './types.js';
/** Une bulle telle que le modèle la donne : sa boîte et celle de son texte. */
export interface BubbleBoxes {
    bbox: PxRect;
    text: PxRect;
}
/** Part d'une bulle dans une zone commune à plusieurs. */
export interface BubbleShare {
    /** Fenêtre du partage (coordonnées de la surface). */
    rect: PxRect;
    /** 1 = pixel qui revient à cette bulle : sa part de la zone et ce qui la borde (trait du contour compris), sans les jours entre les bulles. */
    mine: Uint8Array;
    /** Cadre de sa part de la zone. */
    bbox: PxRect;
    /** Cadre de ses caractères. */
    text: PxRect;
}
/** Les bulles dont la boîte touche presque celle de `own`. */
export declare function touchingBubbles(own: BubbleBoxes, others: readonly BubbleBoxes[]): BubbleBoxes[];
/**
 * Part de la bulle `own` dans la zone qu'elle partage avec ses voisines. Undefined quand il n'y a rien à partager : un trait sépare les
 * bulles, la zone n'est pas fermée (elle sort de la fenêtre), ou aucune voisine n'y a de texte.
 */
export declare function shareBubble(surface: Surface, own: BubbleBoxes, others: readonly BubbleBoxes[], hint?: Rgb): BubbleShare | undefined;
