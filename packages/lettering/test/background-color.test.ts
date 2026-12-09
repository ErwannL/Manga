import { describe, expect, it } from 'vitest';
import { cleanBubbles, cleanShapedBubbles, sampleBubbleBackground, sampleMedianColor } from '../src/index.js';
import type { Rgb } from '../src/index.js';
import { MemorySurface } from './helpers.js';

/** Pose des « traits de texte » sombres (environ 20 % de la zone) dans un rectangle. */
function scribble(s: MemorySurface, x0: number, y0: number, w: number, h: number, ink: Rgb): void {
  for (let y = y0 + 6; y < y0 + h - 6; y += 5) s.fillRect({ x: x0 + 8, y, width: w - 16, height: 2 }, ink);
}

describe('sampleMedianColor', () => {
  it('renvoie la médiane par canal malgré un texte sombre minoritaire', () => {
    const px = new Uint8ClampedArray(10 * 10 * 4);
    for (let i = 0; i < 100; i++) px.set(i < 20 ? [10, 10, 10, 255] : [255, 244, 200, 255], i * 4);
    expect(sampleMedianColor({ width: 10, height: 10, data: px })).toEqual({ r: 255, g: 244, b: 200 });
  });

  it('ignore les pixels transparents : blanc sans pixel exploitable', () => {
    const px = new Uint8ClampedArray(2 * 2 * 4).fill(0);
    expect(sampleMedianColor({ width: 2, height: 2, data: px })).toEqual({ r: 255, g: 255, b: 255 });
  });
});

describe('sampleBubbleBackground', () => {
  it('bulle très chargée : le bord l’emporte sur une médiane polluée par le texte', () => {
    const w = 20;
    const px = new Uint8ClampedArray(w * w * 4);
    for (let y = 0; y < w; y++)
      for (let x = 0; x < w; x++) {
        const edge = Math.min(x, y, w - 1 - x, w - 1 - y) < 3;
        px.set(edge ? [255, 255, 255, 255] : [0, 0, 0, 255], (y * w + x) * 4);
      }
    expect(sampleBubbleBackground({ width: w, height: w, data: px })).toEqual({ r: 255, g: 255, b: 255 });
  });
});

describe('nettoyage sur page couleur', () => {
  const yellow: Rgb = { r: 255, g: 236, b: 150 };
  const grey: Rgb = { r: 120, g: 128, b: 140 };

  it('bulle jaune pâle sur fond bleu : remplie en jaune, pas en blanc', () => {
    const s = new MemorySurface(200, 200, { r: 40, g: 90, b: 200 });
    s.fillRect({ x: 40, y: 40, width: 120, height: 100 }, yellow);
    scribble(s, 40, 40, 120, 100, { r: 20, g: 20, b: 20 });
    const [plan] = cleanBubbles(s, [{ x: 0.2, y: 0.2, w: 0.6, h: 0.5 }]);
    expect(plan?.background).toEqual(yellow);
    expect(s.pixel(100, 90)).toEqual(yellow);
  });

  it('bulle sombre à texte clair : remplie en gris sombre', () => {
    const s = new MemorySurface(200, 200, { r: 200, g: 60, b: 60 });
    s.fillRect({ x: 40, y: 40, width: 120, height: 100 }, grey);
    scribble(s, 40, 40, 120, 100, { r: 250, g: 250, b: 250 });
    const [plan] = cleanBubbles(s, [{ x: 0.2, y: 0.2, w: 0.6, h: 0.5 }]);
    expect(plan?.background).toEqual(grey);
  });

  it('bulle ovale (forme) sur page couleur : fond médian de la bulle', () => {
    const s = new MemorySurface(240, 240, { r: 30, g: 120, b: 60 });
    s.fillRect({ x: 40, y: 40, width: 160, height: 120 }, yellow);
    scribble(s, 40, 40, 160, 120, { r: 10, g: 10, b: 10 });
    const [plan] = cleanShapedBubbles(s, [{ bbox: { x: 40 / 240, y: 40 / 240, w: 160 / 240, h: 120 / 240 }, text: 'x' }]);
    expect(plan?.background).toEqual(yellow);
  });
});
