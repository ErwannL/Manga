import { describe, expect, it } from 'vitest';
import { CONTEXT_RATIO, chainBoxes, ownBubbles, planChunks, stacksOnto, unitGeometry } from '../src/slices.js';
import type { Box } from '../src/slices.js';
import { visibleRows } from '../src/screen-capture.js';

/** Tranches de webtoons.com : 690×1280 empilées sans marge. */
const slice = (i: number, left = 100): Box => ({ left, top: 50 + i * 1280, width: 690, height: 1280 });

describe('tranches empilées (bande découpée par le site)', () => {
  it('reconnaît deux images collées, même bord gauche, même largeur', () => {
    expect(stacksOnto(slice(0), slice(1))).toBe(true);
    expect(stacksOnto(slice(0), { ...slice(1), top: slice(1).top + 2 })).toBe(true); // arrondi
    expect(stacksOnto(slice(0), { ...slice(1), top: slice(1).top + 16 })).toBe(false); // marge entre deux pages
    expect(stacksOnto(slice(0), { ...slice(1), left: 140 })).toBe(false);
    expect(stacksOnto(slice(0), { ...slice(1), width: 600 })).toBe(false);
  });

  it('regroupe les tranches en chaînes, dans l’ordre, quel que soit l’ordre du document', () => {
    const boxes = [slice(2), slice(0), { left: 900, top: 0, width: 300, height: 300 }, slice(1), slice(4), slice(3)];
    expect(chainBoxes(boxes)).toEqual([[2], [1, 3, 0, 5, 4]]);
  });

  it('pages séparées par une marge : chaînes d’un élément', () => {
    const pages = [
      { left: 0, top: 0, width: 640, height: 960 },
      { left: 0, top: 976, width: 640, height: 960 },
    ];
    expect(chainBoxes(pages)).toEqual([[0], [1]]);
  });

  it('lots de tailles égales, 4 tranches au plus', () => {
    expect(planChunks(0)).toEqual([]);
    expect(planChunks(3)).toEqual([{ start: 0, end: 2 }]);
    expect(planChunks(4)).toEqual([{ start: 0, end: 3 }]);
    expect(planChunks(5)).toEqual([
      { start: 0, end: 2 },
      { start: 3, end: 4 },
    ]);
    expect(planChunks(9).map((c) => c.end - c.start + 1)).toEqual([3, 3, 3]);
    expect(planChunks(60).every((c) => c.end - c.start + 1 === 4)).toBe(true);
    // Chaîne encore en train de se charger : les premiers lots ne changent pas quand elle s'allonge.
    expect(planChunks(5, 4, true)).toEqual([{ start: 0, end: 3 }, { start: 4, end: 4 }]);
    expect(planChunks(7, 4, true)).toEqual([{ start: 0, end: 3 }, { start: 4, end: 6 }]);
  });
});

describe('géométrie d’un lot et bulles affichées', () => {
  it('assemble les tranches et 40 % des voisines, en px de la mise en page', () => {
    const g = unitGeometry([slice(1), slice(2)], slice(0), slice(3));
    expect(g.contextTop).toBeCloseTo(1280 * CONTEXT_RATIO);
    expect(g.contextBottom).toBeCloseTo(1280 * CONTEXT_RATIO);
    expect(g.height).toBeCloseTo(2 * 1280 + 2 * 512);
    expect(g.width).toBe(690);
    expect(g.pieces).toEqual([
      { index: -1, srcTop: 0.6, srcHeight: 0.4, y: 0, height: 512 },
      { index: 0, srcTop: 0, srcHeight: 1, y: 512, height: 1280 },
      { index: 1, srcTop: 0, srcHeight: 1, y: 512 + 1280, height: 1280 },
      { index: 2, srcTop: 0, srcHeight: 0.4, y: 512 + 2560, height: 512 },
    ]);
  });

  it('début de chaîne : pas de contexte au-dessus', () => {
    const g = unitGeometry([slice(0), slice(1)], undefined, slice(2));
    expect(g.contextTop).toBe(0);
    expect(g.pieces[0]).toMatchObject({ index: 0, y: 0 });
  });

  it('n’affiche que les bulles centrées sur ses propres tranches : une bulle du contexte l’est par le lot voisin', () => {
    const g = unitGeometry([slice(1), slice(2)], slice(0), slice(3));
    const at = (yPx: number, hPx = 200) => ({ id: String(yPx), bbox: { x: 0.1, y: yPx / g.height, w: 0.5, h: hPx / g.height } });
    const shown = ownBubbles([at(100), at(500), at(1000), at(2800), at(3000)], g).map((b) => b.id);
    // 100 : contexte du haut ; 500 (centre 600) : à cheval sur la jointure, centre chez nous ; 3000 (centre 3100) : contexte du bas.
    expect(shown).toEqual(['500', '1000', '2800']);
  });

  it('deux lots voisins se partagent les bulles sans doublon ni oubli', () => {
    const chain = [0, 1, 2, 3, 4, 5].map((i) => slice(i));
    const a = unitGeometry(chain.slice(0, 3), undefined, chain[3]);
    const b = unitGeometry(chain.slice(3), chain[2], undefined);
    // Une bulle de 300 px à cheval sur la jointure 2|3, dans les coordonnées de la page.
    for (const pageY of [3 * 1280 - 250, 3 * 1280 - 50]) {
      const inA = { id: 'x', bbox: { x: 0, y: (pageY - 0) / a.height, w: 0.5, h: 300 / a.height } };
      const inB = { id: 'x', bbox: { x: 0, y: (pageY - (3 * 1280 - b.contextTop)) / b.height, w: 0.5, h: 300 / b.height } };
      expect(ownBubbles([inA], a).length + ownBubbles([inB], b).length).toBe(1);
    }
  });
});

describe('capture d’écran : lignes visibles de l’image', () => {
  it('image plus haute que la fenêtre', () => {
    expect(visibleRows({ top: -300, height: 1280 }, 0, 900)).toEqual({ from: 300, to: 1200 });
    expect(visibleRows({ top: 100, height: 1280 }, 0, 900)).toEqual({ from: 0, to: 800 });
    expect(visibleRows({ top: -1000, height: 1280 }, 0, 900)).toEqual({ from: 1000, to: 1280 });
  });

  it('image hors de la zone visible : aucune ligne', () => {
    const rows = visibleRows({ top: 1000, height: 500 }, 0, 900);
    expect(rows.to - rows.from).toBe(0);
  });
});
