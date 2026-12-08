import type { Pixels, PxRect, Rgb, Surface } from '../src/index.js';

/** Surface en mémoire : fond uni + fonctions de dessin enregistrées ; chaque caractère mesure 0,5 em. */
export class MemorySurface implements Surface {
  readonly data: Uint8ClampedArray;
  readonly texts: Array<{ text: string; centerX: number; top: number; fontPx: number; color: Rgb }> = [];

  constructor(
    readonly width: number,
    readonly height: number,
    fill: Rgb = { r: 255, g: 255, b: 255 },
  ) {
    this.data = new Uint8ClampedArray(width * height * 4);
    this.fillRect({ x: 0, y: 0, width, height }, fill);
  }

  getPixels(rect: PxRect): Pixels {
    const out = new Uint8ClampedArray(rect.width * rect.height * 4);
    for (let y = 0; y < rect.height; y++) {
      const src = ((rect.y + y) * this.width + rect.x) * 4;
      out.set(this.data.subarray(src, src + rect.width * 4), y * rect.width * 4);
    }
    return { width: rect.width, height: rect.height, data: out };
  }

  fillRect(rect: PxRect, c: Rgb): void {
    for (let y = rect.y; y < rect.y + rect.height; y++) {
      for (let x = rect.x; x < rect.x + rect.width; x++) {
        const o = (y * this.width + x) * 4;
        this.data.set([c.r, c.g, c.b, 255], o);
      }
    }
  }

  pixel(x: number, y: number): Rgb {
    const o = (y * this.width + x) * 4;
    return { r: this.data[o] ?? 0, g: this.data[o + 1] ?? 0, b: this.data[o + 2] ?? 0 };
  }

  measureText(text: string, fontPx: number): number {
    return [...text].length * fontPx * 0.5;
  }

  drawText(text: string, centerX: number, top: number, fontPx: number, color: Rgb): void {
    this.texts.push({ text, centerX, top, fontPx, color });
  }
}

export const mono = (text: string, fontPx: number): number => [...text].length * fontPx * 0.5;
