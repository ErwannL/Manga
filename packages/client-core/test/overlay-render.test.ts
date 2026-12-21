import { describe, expect, it, vi } from 'vitest';
import type { Bubble } from '@manga/shared';
import { COMIC_FAMILY, DISPLAY_FAMILY, FONT_STACKS } from '../src/font-stacks.js';
import { LayerSurface, createLayerRenderer, toSpecs } from '../src/overlay-render.js';

const bubble: Bubble = {
  bbox: { x: 0.1, y: 0.2, w: 0.5, h: 0.3 },
  polygon: [
    { x: 0.1, y: 0.2 },
    { x: 0.6, y: 0.2 },
    { x: 0.35, y: 0.5 },
  ],
  style: 'thought',
  sourceText: '이거 심상치 않은데…',
  translatedText: 'Ça sent pas bon, ça…',
};

describe('toSpecs', () => {
  it('transmet contour, style et texte tels quels (casse naturelle, « … » conservé)', () => {
    expect(toSpecs([bubble])[0]).toMatchObject({ bbox: bubble.bbox, polygon: bubble.polygon, style: 'thought', text: 'Ça sent pas bon, ça…' });
  });

  it('sans contour ni style (réponse d’un ancien serveur ou du cache local) : ellipse inscrite, dialogue', () => {
    const [spec] = toSpecs([{ bbox: bubble.bbox, sourceText: 'x', translatedText: 'Salut' }]);
    expect(spec?.polygon).toBeUndefined();
    expect(spec?.style).toBeUndefined();
  });
});

describe('toSpecs : bulles non traduites', () => {
  it('ne nettoie ni ne reletter une bulle untranslated (le texte d\'origine reste dans l\'image)', () => {
    const specs = toSpecs([{ ...bubble, status: 'untranslated' }, { ...bubble, translatedText: 'Salut' }]);
    expect(specs).toHaveLength(1);
    expect(specs[0]?.text).toBe('Salut');
  });
});

describe('polices embarquées', () => {
  it('les familles ont un nom propre et un repli système', () => {
    expect(FONT_STACKS.comic).toContain(`"${COMIC_FAMILY}"`);
    expect(FONT_STACKS.comic).toContain('Comic Sans MS');
    expect(FONT_STACKS.display).toContain(`"${DISPLAY_FAMILY}"`);
  });
});

describe('LayerSurface sans image source', () => {
  it('échantillonne du blanc opaque (fond supposé blanc)', () => {
    const surface = new LayerSurface(undefined, {} as CanvasRenderingContext2D, 100, 100);
    const px = surface.getPixels({ x: 0, y: 0, width: 2, height: 2 });
    expect(px.data.length).toBe(16);
    expect([...(px.data as Uint8ClampedArray)].every((v) => v === 255)).toBe(true);
  });
});

describe('createLayerRenderer', () => {
  /** Canvas minimal : assez pour analyser et lettrer sans navigateur. */
  const fakeDocument = (counts: { drawImage: number; reads: number }): { createElement: () => unknown } => ({
    createElement: () => {
      const ctx = {
        measureText: (t: string) => ({ width: t.length * 8 }),
        drawImage: () => void counts.drawImage++,
        getImageData: (_x: number, _y: number, width: number, height: number) => {
          counts.reads++;
          return { width, height, data: new Uint8ClampedArray(width * height * 4).fill(255) };
        },
        fillRect: () => undefined,
        fillText: () => undefined,
        strokeText: () => undefined,
        putImageData: () => undefined,
      };
      return { width: 0, height: 0, getContext: () => ctx };
    },
  });
  const at = (y: number): Bubble => ({ bbox: { x: 0.2, y, w: 0.4, h: 0.1 }, sourceText: '진짜', translatedText: 'Vraiment ?', kind: 'bubble', shape: 'oval' });
  const source = { width: 400, height: 900 } as ImageBitmap;

  it('l’image n’est copiée qu’une fois et les bulles déjà vues ne sont pas relues', async () => {
    const counts = { drawImage: 0, reads: 0 };
    vi.stubGlobal('document', fakeDocument(counts));
    vi.stubGlobal('ImageData', class {});
    try {
      const renderer = createLayerRenderer(source, source);
      const first = await renderer.render([at(0.05), at(0.45)]);
      expect(first?.reports).toHaveLength(2);
      const reads = counts.reads;
      const copies = counts.drawImage;
      await renderer.render([at(0.05), at(0.45)]);
      // Même page : aucune analyse, seulement le dessin (une lecture au plus par bulle pour la couleur du fond).
      expect(counts.reads - reads).toBeLessThanOrEqual(2);
      expect(counts.reads - reads).toBeLessThan(reads);
      expect(copies).toBeGreaterThan(0);
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it('rendu abandonné en route : rien n’est rendu', async () => {
    vi.stubGlobal('document', fakeDocument({ drawImage: 0, reads: 0 }));
    vi.stubGlobal('ImageData', class {});
    let now = 0;
    vi.stubGlobal('performance', { now: () => (now += 50) });
    try {
      const renderer = createLayerRenderer(source, source);
      expect(await renderer.render([at(0.05), at(0.45)], 'fr', () => true)).toBeUndefined();
      expect((await renderer.render([at(0.05), at(0.45)], 'fr', () => false))?.reports).toHaveLength(2);
    } finally {
      vi.unstubAllGlobals();
    }
  });
});
