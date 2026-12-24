/**
 * Taille à laquelle le modèle voit une image. Au-delà de ses limites, une image est réduite avant lecture, et les
 * coordonnées rendues se rapportent à l'image réduite. Règle et algorithme : documentation du fournisseur,
 * « Coordinates and bounding boxes » (relevée le 2026-12-21).
 */
export interface VisionLimits {
    /** Côté long maximal, en pixels. */
    maxEdge: number;
    /** Nombre maximal de carrés de 28 px (un token chacun). */
    maxTokens: number;
}
export interface Size {
    width: number;
    height: number;
}
/** Haute résolution à partir des modèles 4.7 ; résolution standard pour les plus anciens. */
export declare function visionLimits(model: string): VisionLimits;
export declare function resizedSize({ width, height }: Size, { maxEdge, maxTokens }: VisionLimits): Size;
