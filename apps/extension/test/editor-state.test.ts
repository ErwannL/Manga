import { describe, expect, it } from 'vitest';
import { History, boxToPx, docFromApi, normalizeFontSize, setBoxPx, storedEditsSchema, updateBubble } from '../src/editor/state.js';

const api = [
  { bbox: { x: 0.1, y: 0.1, w: 0.5, h: 0.2 }, sourceText: 'テスト', translatedText: 'Bonjour' },
  { bbox: { x: 0.5, y: 0.5, w: 0.4, h: 0.4 }, sourceText: '２', translatedText: 'Salut' },
];
const size = { width: 800, height: 1000 };

describe('doc d\'édition', () => {
  it('part des bulles de l\'API, sans taille de police imposée', () => {
    const doc = docFromApi(api);
    expect(doc.bubbles.map((b) => [b.id, b.text, b.fontSize])).toEqual([
      ['b0', 'Bonjour', null],
      ['b1', 'Salut', null],
    ]);
  });

  it('modifie une seule bulle sans muter l\'original', () => {
    const doc = docFromApi(api);
    const next = updateBubble(doc, 'b1', { text: 'Coucou' });
    expect(next.bubbles[1]?.text).toBe('Coucou');
    expect(doc.bubbles[1]?.text).toBe('Salut');
    expect(next.bubbles[0]).toBe(doc.bubbles[0]);
  });

  it('déplace / redimensionne en pixels en restant dans l\'image', () => {
    const doc = docFromApi(api);
    expect(boxToPx(doc.bubbles[0]!.bbox, size)).toEqual({ x: 80, y: 100, width: 400, height: 200 });
    const moved = setBoxPx(doc, 'b0', { x: 700 }, size).bubbles[0]!;
    expect(boxToPx(moved.bbox, size).x).toBe(400); // 800 - largeur 400
    const tiny = setBoxPx(doc, 'b0', { width: 0, height: -5 }, size).bubbles[0]!;
    expect(boxToPx(tiny.bbox, size)).toMatchObject({ width: 8, height: 8 });
    expect(setBoxPx(doc, 'b0', { x: Number.NaN }, size)).toEqual(doc);
    expect(setBoxPx(doc, 'inconnu', { x: 1 }, size)).toBe(doc);
  });

  it('normalise la taille de police (0 = automatique)', () => {
    expect(normalizeFontSize(0)).toBeNull();
    expect(normalizeFontSize(Number.NaN)).toBeNull();
    expect(normalizeFontSize(23.6)).toBe(24);
    expect(normalizeFontSize(9999)).toBe(200);
  });

  it('valide le format persisté', () => {
    const ok = { url: 'http://x/y.png', bubbles: docFromApi(api).bubbles };
    expect(storedEditsSchema.safeParse(ok).success).toBe(true);
    expect(storedEditsSchema.safeParse({ ...ok, bubbles: [{ id: 'b0' }] }).success).toBe(false);
    expect(storedEditsSchema.safeParse('corrompu').success).toBe(false);
  });
});

describe('History', () => {
  it('annule et rétablit', () => {
    const h = new History(1);
    h.commit(2);
    h.commit(3);
    expect(h.undo()).toBe(true);
    expect(h.present).toBe(2);
    expect(h.canRedo).toBe(true);
    expect(h.redo()).toBe(true);
    expect(h.present).toBe(3);
    expect(h.redo()).toBe(false);
  });

  it('fusionne les saisies de même clé en une étape, jusqu\'à seal()', () => {
    const h = new History('');
    h.commit('a', 'text');
    h.commit('ab', 'text');
    h.commit('abc', 'text');
    h.seal();
    h.commit('abcd', 'text');
    h.undo();
    expect(h.present).toBe('abc');
    h.undo();
    expect(h.present).toBe('');
    expect(h.canUndo).toBe(false);
  });

  it('une nouvelle modification vide la pile de rétablissement et ignore les états identiques', () => {
    const h = new History(0);
    h.commit(1);
    h.undo();
    h.commit(5);
    expect(h.canRedo).toBe(false);
    h.commit(5);
    h.undo();
    expect(h.present).toBe(0);
  });

  it('borne la profondeur', () => {
    const h = new History(0, 3);
    for (let i = 1; i <= 10; i++) h.commit(i);
    let n = 0;
    while (h.undo()) n++;
    expect(n).toBe(3);
  });
});
