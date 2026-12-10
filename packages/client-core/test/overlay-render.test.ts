import { describe, expect, it } from 'vitest';
import type { Bubble } from '@manga/shared';
import { COMIC_FAMILY, DISPLAY_FAMILY, FONT_STACKS } from '../src/font-stacks.js';
import { LayerSurface, toSpecs } from '../src/overlay-render.js';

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
