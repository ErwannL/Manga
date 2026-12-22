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

const HIGH_RESOLUTION: VisionLimits = { maxEdge: 2576, maxTokens: 4784 };
const STANDARD: VisionLimits = { maxEdge: 1568, maxTokens: 1568 };

/** Haute résolution à partir des modèles 4.7 ; résolution standard pour les plus anciens. */
export function visionLimits(model: string): VisionLimits {
  const version = /-(\d+)(?:-(\d{1,2}))?(?:-|$)/.exec(model);
  if (!version) return HIGH_RESOLUTION;
  const value = Number(version[1]) * 100 + Number(version[2] ?? 0);
  return value >= 407 ? HIGH_RESOLUTION : STANDARD;
}

const PATCH = 28;

export function resizedSize({ width, height }: Size, { maxEdge, maxTokens }: VisionLimits): Size {
  const fits = (w: number, h: number): boolean => {
    const cols = Math.ceil(w / PATCH);
    const rows = Math.ceil(h / PATCH);
    return cols * PATCH <= maxEdge && rows * PATCH <= maxEdge && cols * rows <= maxTokens;
  };
  if (fits(width, height)) return { width, height };
  if (height > width) {
    const turned = resizedSize({ width: height, height: width }, { maxEdge, maxTokens });
    return { width: turned.height, height: turned.width };
  }
  // Plus grand côté long qui tient dans les limites, à proportions gardées.
  const ratio = width / height;
  const other = (w: number): number => Math.max(1, Math.round(w / ratio));
  let lo = 1;
  let hi = width;
  while (lo + 1 < hi) {
    const mid = (lo + hi) >> 1;
    if (fits(mid, other(mid))) lo = mid;
    else hi = mid;
  }
  return { width: lo, height: other(lo) };
}
