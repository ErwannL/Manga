// @vitest-environment jsdom
import { beforeEach, describe, expect, it } from 'vitest';
import { MIN_BATCH_SIDE_PX, listEligibleImages } from '../src/selection.js';

function addImage(src: string, w: number, h: number, style = ''): HTMLImageElement {
  const img = document.createElement('img');
  img.src = src;
  img.style.cssText = style;
  img.getBoundingClientRect = () => ({ width: w, height: h, top: 0, left: 0, right: w, bottom: h, x: 0, y: 0, toJSON: () => ({}) });
  document.body.append(img);
  return img;
}

describe('listEligibleImages', () => {
  beforeEach(() => {
    document.body.innerHTML = '';
  });

  it('garde les grandes images dans l’ordre du document, ignore les petites, cachées et doublons', () => {
    const a = addImage('https://img.test/a.png', 800, 1200);
    addImage('https://img.test/icon.png', 24, 24);
    addImage('https://img.test/edge.png', MIN_BATCH_SIDE_PX - 1, 800);
    addImage('https://img.test/hidden.png', 800, 1200, 'display:none');
    const b = addImage('https://img.test/b.png', 600, 900);
    addImage('https://img.test/a.png', 800, 1200); // doublon d'URL
    expect(listEligibleImages()).toEqual([a, b]);
  });

  it('inclut les images hors de la fenêtre (toute la page, pas seulement le visible)', () => {
    const far = addImage('https://img.test/far.png', 800, 1200);
    far.getBoundingClientRect = () => ({ width: 800, height: 1200, top: 9000, left: 0, right: 800, bottom: 10200, x: 0, y: 9000, toJSON: () => ({}) });
    expect(listEligibleImages()).toEqual([far]);
  });
});
