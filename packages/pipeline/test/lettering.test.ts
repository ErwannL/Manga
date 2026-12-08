import { describe, expect, it } from 'vitest';
import type { PxRect, Rgb, Surface } from '@manga/lettering';
import { SurfaceCleaner, SurfaceLetterer } from '../src/adapters/lettering.js';
import type { RasterBackend } from '../src/adapters/lettering.js';
import type { Bubble, Page } from '../src/types.js';
import { makePage } from './helpers.js';

class MemSurface implements Surface {
  readonly data: Uint8ClampedArray;
  readonly texts: string[] = [];
  constructor(
    readonly width: number,
    readonly height: number,
  ) {
    this.data = new Uint8ClampedArray(width * height * 4).fill(255);
  }
  getPixels(r: PxRect) {
    const out = new Uint8ClampedArray(r.width * r.height * 4);
    for (let y = 0; y < r.height; y++) {
      const s = ((r.y + y) * this.width + r.x) * 4;
      out.set(this.data.subarray(s, s + r.width * 4), y * r.width * 4);
    }
    return { width: r.width, height: r.height, data: out };
  }
  fillRect(r: PxRect, c: Rgb): void {
    for (let y = r.y; y < r.y + r.height; y++)
      for (let x = r.x; x < r.x + r.width; x++) this.data.set([c.r, c.g, c.b, 255], (y * this.width + x) * 4);
  }
  measureText(t: string, px: number): number {
    return [...t].length * px * 0.5;
  }
  drawText(t: string): void {
    this.texts.push(t);
  }
}

function backend(): RasterBackend & { surfaces: MemSurface[] } {
  const surfaces: MemSurface[] = [];
  return {
    surfaces,
    open(page: Page) {
      const s = new MemSurface(page.width, page.height);
      surfaces.push(s);
      return Promise.resolve(s);
    },
    export(_s: Surface, source: Page) {
      return Promise.resolve({ ...source, image: new Uint8Array([9, 9, 9]) });
    },
  };
}

const bubble: Bubble = { id: 'b1', bbox: { x: 100, y: 100, width: 400, height: 300 }, readingOrder: 0 };

describe('SurfaceCleaner / SurfaceLetterer', () => {
  it('nettoie : ré-encode la page via le backend, sans bulle la page est rendue telle quelle', async () => {
    const b = backend();
    const page = makePage(0);
    expect(await new SurfaceCleaner(b).clean(page, [])).toBe(page);
    const out = await new SurfaceCleaner(b).clean(page, [bubble]);
    expect(Array.from(out.image)).toEqual([9, 9, 9]);
    expect(out.index).toBe(0);
    expect(b.surfaces).toHaveLength(1);
  });

  it('lettre : dessine le texte traduit de chaque bulle', async () => {
    const b = backend();
    const out = await new SurfaceLetterer(b).letter(makePage(0), [
      { bubble, translation: { bubbleId: 'b1', text: 'Bonjour', targetLang: 'fr' } },
    ]);
    expect(Array.from(out.image)).toEqual([9, 9, 9]);
    expect(b.surfaces[0]?.texts.join('')).toBe('Bonjour');
  });
});
