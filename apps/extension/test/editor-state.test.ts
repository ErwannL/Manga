import { describe, expect, it } from 'vitest';
import { History, boxToPx, docFromApi, mergeSaved, normalizeFontSize, setBoxPx, storedEditsSchema, updateBubble } from '../src/editor/state.js';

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

describe('contour et style de bulle', () => {
  const shaped = [
    {
      bbox: { x: 0.2, y: 0.2, w: 0.4, h: 0.2 },
      polygon: [
        { x: 0.2, y: 0.2 },
        { x: 0.6, y: 0.2 },
        { x: 0.4, y: 0.4 },
      ],
      style: 'thought' as const,
      sourceText: 'x',
      translatedText: 'y',
    },
  ];

  it("conserve contour et style depuis l'API", () => {
    const b = docFromApi(shaped).bubbles[0]!;
    expect(b.style).toBe('thought');
    expect(b.polygon).toHaveLength(3);
  });

  it('le contour suit la bbox (déplacement et redimensionnement)', () => {
    const doc = docFromApi(shaped);
    const moved = setBoxPx(doc, 'b0', { x: 400 }, { width: 1000, height: 1000 }).bubbles[0]!;
    expect(moved.bbox.x).toBeCloseTo(0.4);
    expect(moved.polygon![0]!.x).toBeCloseTo(0.4);
    expect(moved.polygon![1]!.x).toBeCloseTo(0.8);
    const wide = updateBubble(doc, 'b0', { bbox: { x: 0.2, y: 0.2, w: 0.8, h: 0.2 } }).bubbles[0]!;
    expect(wide.polygon![1]!.x).toBeCloseTo(1);
    expect(wide.polygon![2]!.x).toBeCloseTo(0.6);
    // Texte seul : le contour n'est pas recalculé.
    const same = updateBubble(doc, 'b0', { text: 'z' }).bubbles[0]!;
    expect(same.polygon).toBe(doc.bubbles[0]!.polygon);
  });

  it("complète d'anciennes corrections (sans contour) depuis l'original, tant que la bbox n'a pas bougé", () => {
    const original = docFromApi(shaped);
    const old = { bubbles: [{ id: 'b0', bbox: original.bubbles[0]!.bbox, text: 'corrigé', sourceText: 'x', fontSize: null }] };
    const merged = mergeSaved(old, original).bubbles[0]!;
    expect(merged.text).toBe('corrigé');
    expect(merged.polygon).toBe(original.bubbles[0]!.polygon);
    expect(merged.style).toBe('thought');
    const moved = { bubbles: [{ ...old.bubbles[0]!, bbox: { x: 0.3, y: 0.2, w: 0.4, h: 0.2 } }] };
    expect(mergeSaved(moved, original).bubbles[0]!.polygon).toBeUndefined();
  });
});

describe('bulles non traduites dans l\'éditeur', () => {
  it('docFromApi marque la bulle et conserve le texte d\'origine', () => {
    const doc = docFromApi([{ ...api[0]!, translatedText: 'テスト', status: 'untranslated' }, api[1]!]);
    expect(doc.bubbles[0]).toMatchObject({ text: 'テスト', untranslated: true });
    expect(doc.bubbles[1]?.untranslated).toBeUndefined();
  });
});
