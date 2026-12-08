import { renderLocalizedPage } from '@manga/lettering';
import type { BubbleReport, Pixels, PxRect, Rgb, Surface } from '@manga/lettering';
import type { EditDoc } from './state.js';

const FONT_FAMILY = '"Comic Neue", "Segoe UI", Arial, "Helvetica Neue", sans-serif';
const font = (px: number): string => `700 ${px}px ${FONT_FAMILY}`;
const css = (c: Rgb): string => `rgb(${c.r}, ${c.g}, ${c.b})`;

/** Implémentation canvas 2D de la surface du cœur de lettrage. */
export class CanvasSurface implements Surface {
  readonly width: number;
  readonly height: number;

  constructor(private readonly ctx: CanvasRenderingContext2D) {
    this.width = ctx.canvas.width;
    this.height = ctx.canvas.height;
  }

  getPixels(rect: PxRect): Pixels {
    const data = this.ctx.getImageData(rect.x, rect.y, rect.width, rect.height);
    return { width: data.width, height: data.height, data: data.data };
  }

  fillRect(rect: PxRect, color: Rgb): void {
    this.ctx.fillStyle = css(color);
    this.ctx.fillRect(rect.x, rect.y, rect.width, rect.height);
  }

  measureText(text: string, fontPx: number): number {
    this.ctx.font = font(fontPx);
    return this.ctx.measureText(text).width;
  }

  drawText(text: string, centerX: number, top: number, fontPx: number, color: Rgb): void {
    this.ctx.font = font(fontPx);
    this.ctx.textAlign = 'center';
    this.ctx.textBaseline = 'top';
    this.ctx.fillStyle = css(color);
    this.ctx.fillText(text, centerX, top);
  }
}

/** Dessine l'image d'origine puis applique nettoyage et lettrage de toutes les bulles. */
export function renderPage(canvas: HTMLCanvasElement, image: CanvasImageSource, doc: EditDoc): BubbleReport[] {
  const ctx = canvas.getContext('2d', { willReadFrequently: true });
  if (!ctx) throw new Error('Canvas indisponible');
  ctx.clearRect(0, 0, canvas.width, canvas.height);
  ctx.drawImage(image, 0, 0, canvas.width, canvas.height);
  return renderLocalizedPage(
    new CanvasSurface(ctx),
    doc.bubbles.map((b) => ({ bbox: b.bbox, text: b.text, fontSize: b.fontSize })),
  );
}
