import type { Bubble } from '@manga/shared';

export interface Rect {
  left: number;
  top: number;
  width: number;
  height: number;
}

export interface Viewport {
  width: number;
  height: number;
}

/** Libellé accessible d'une bulle sans traduction (texte d'origine conservé). */
export const UNTRANSLATED_LABEL = 'non traduit';

export interface BlockLayout extends Rect {
  text: string;
  fontSize: number;
  /** Bulle non traduite : `text` est le texte d'origine ; marquée visuellement et pour les lecteurs d'écran. */
  untranslated: boolean;
}

export interface OverlayLayout {
  /** false si l'image est masquée, de taille nulle ou entièrement hors de la fenêtre. */
  visible: boolean;
  /** Cadre de l'image en coordonnées fenêtre (position: fixed). */
  frame: Rect;
  /** Blocs en pixels, relatifs au coin haut-gauche du cadre. */
  blocks: BlockLayout[];
}

export const MIN_FONT_PX = 9;
export const MAX_FONT_PX = 28;
const PADDING_PX = 3;
const LINE_HEIGHT = 1.2;
const AVG_CHAR_WIDTH_EM = 0.58;

const clamp01 = (n: number): number => (Number.isFinite(n) ? Math.min(1, Math.max(0, n)) : 0);

/** Plus grande taille de police (px) pour laquelle une estimation du texte tient dans le bloc. */
export function fitFontSize(text: string, width: number, height: number): number {
  const innerW = Math.max(1, width - 2 * PADDING_PX);
  const innerH = Math.max(1, height - 2 * PADDING_PX);
  const length = Math.max(1, [...text].length);
  for (let size = MAX_FONT_PX; size > MIN_FONT_PX; size -= 1) {
    const charsPerLine = Math.max(1, Math.floor(innerW / (size * AVG_CHAR_WIDTH_EM)));
    const lines = Math.ceil(length / charsPerLine);
    if (lines * size * LINE_HEIGHT <= innerH) return size;
  }
  return MIN_FONT_PX;
}

/**
 * Calcule la disposition de l'overlay à partir du rectangle courant de l'image
 * (getBoundingClientRect) : les bbox relatives (0..1) sont converties en pixels, bornées à l'image.
 */
export function computeOverlayLayout(imageRect: Rect, bubbles: readonly Bubble[], viewport: Viewport): OverlayLayout {
  const { left, top, width, height } = imageRect;
  const frame: Rect = { left, top, width, height };
  const intersects = left < viewport.width && top < viewport.height && left + width > 0 && top + height > 0;
  const visible = width > 0 && height > 0 && intersects;
  if (!visible) return { visible: false, frame, blocks: [] };

  const blocks: BlockLayout[] = [];
  for (const b of bubbles) {
    const x = clamp01(b.bbox.x);
    const y = clamp01(b.bbox.y);
    const w = Math.min(clamp01(b.bbox.w), 1 - x);
    const h = Math.min(clamp01(b.bbox.h), 1 - y);
    const bw = Math.round(w * width);
    const bh = Math.round(h * height);
    if (bw < 4 || bh < 4) continue;
    blocks.push({
      left: Math.round(x * width),
      top: Math.round(y * height),
      width: bw,
      height: bh,
      text: b.translatedText,
      untranslated: b.status === 'untranslated',
      fontSize: fitFontSize(b.translatedText, bw, bh),
    });
  }
  return { visible: true, frame, blocks };
}
