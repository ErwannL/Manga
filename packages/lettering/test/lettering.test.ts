import { describe, expect, it } from 'vitest';
import {
  cleanBubbles,
  fitText,
  inset,
  letterBubbles,
  relToPx,
  renderLocalizedPage,
  sampleBackground,
  textColorFor,
  wrapText,
} from '../src/index.js';
import { MemorySurface, mono } from './helpers.js';

describe('wrapText', () => {
  const measure = (s: string): number => [...s].length; // 1 px par caractère

  it('coupe aux espaces sans dépasser la largeur', () => {
    expect(wrapText('un deux trois quatre', 10, measure)).toEqual(['un deux', 'trois', 'quatre']);
  });

  it('respecte les retours explicites et ignore les espaces superflus', () => {
    expect(wrapText('a  b\nc', 20, measure)).toEqual(['a b', 'c']);
  });

  it('coupe un mot plus large que la ligne, y compris sans espaces (CJK)', () => {
    expect(wrapText('abcdefghij', 4, measure)).toEqual(['abcd', 'efgh', 'ij']);
    expect(wrapText('こんにちは世界', 3, measure)).toEqual(['こんに', 'ちは世', '界']);
  });

  it('retourne aucune ligne pour un texte vide', () => {
    expect(wrapText('   ', 10, measure)).toEqual([]);
  });
});

describe('fitText', () => {
  const base = { measureText: mono, minFont: 6, maxFont: 100 };

  it('choisit la plus grande taille qui tient (recherche binaire, taille maximale incluse)', () => {
    // 5 caractères de 0,5 em : une ligne jusqu'à 80 px ; au-delà le mot serait coupé, ce qu'on évite.
    const r = fitText({ ...base, text: 'abcde', width: 200, height: 200 });
    expect(r.fontSize).toBe(80);
    expect(r.lines).toEqual(['abcde']);
    expect(r.fits).toBe(true);
    // Plafonné par maxFont quand la zone est très grande.
    expect(fitText({ ...base, text: 'abcde', width: 900, height: 900 }).fontSize).toBe(100);
  });

  it('la taille retournée tient et la suivante ne tient pas', () => {
    const text = 'le renard brun saute par-dessus le chien paresseux';
    const r = fitText({ ...base, text, width: 120, height: 90 });
    expect(r.fits).toBe(true);
    expect(r.blockHeight).toBeLessThanOrEqual(90);
    const next = fitText({ ...base, text, width: 120, height: 90, fontSize: r.fontSize + 1 });
    expect(next.fits).toBe(false);
  });

  it('centre verticalement le bloc', () => {
    const r = fitText({ ...base, text: 'ab', width: 100, height: 100, maxFont: 20, lineHeight: 1 });
    expect(r.blockHeight).toBe(20);
    expect(r.offsetY).toBe(40);
  });

  it('retourne minFont avec fits=false si rien ne tient', () => {
    const r = fitText({ ...base, text: 'x'.repeat(200), width: 20, height: 20 });
    expect(r.fontSize).toBe(6);
    expect(r.fits).toBe(false);
  });

  it('respecte une taille imposée sans recherche', () => {
    const r = fitText({ ...base, text: 'abc', width: 100, height: 100, fontSize: 30 });
    expect(r.fontSize).toBe(30);
    expect(r.lineHeightPx).toBeCloseTo(34.5);
  });
});

describe('sampleBackground', () => {
  const region = (w: number, h: number, paint: (x: number, y: number) => [number, number, number, number]) => {
    const data = new Uint8ClampedArray(w * h * 4);
    for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) data.set(paint(x, y), (y * w + x) * 4);
    return { width: w, height: h, data };
  };

  it('prend la couleur dominante du bord, pas le texte du centre', () => {
    const px = region(20, 20, (x, y) => (x > 5 && x < 14 && y > 5 && y < 14 ? [0, 0, 0, 255] : [250, 240, 230, 255]));
    expect(sampleBackground(px)).toEqual({ r: 250, g: 240, b: 230 });
  });

  it('ignore un contour minoritaire grâce à l\'inset', () => {
    const px = region(20, 20, (x, y) => (Math.min(x, y, 19 - x, 19 - y) < 2 ? [0, 0, 0, 255] : [200, 220, 255, 255]));
    expect(sampleBackground(px, { inset: 2, band: 3 })).toEqual({ r: 200, g: 220, b: 255 });
  });

  it('ignore les pixels transparents et retombe sur du blanc', () => {
    const px = region(6, 6, () => [0, 0, 0, 0]);
    expect(sampleBackground(px)).toEqual({ r: 255, g: 255, b: 255 });
  });
});

describe('geometry / couleurs', () => {
  it('convertit et borne une bbox relative', () => {
    expect(relToPx({ x: 0.1, y: 0.2, w: 0.5, h: 0.25 }, 200, 100)).toEqual({ x: 20, y: 20, width: 100, height: 25 });
    expect(relToPx({ x: 0.9, y: 0.9, w: 0.5, h: 0.5 }, 100, 100)).toEqual({ x: 90, y: 90, width: 10, height: 10 });
    expect(relToPx({ x: 0.5, y: 0.5, w: 0, h: 0.2 }, 100, 100)).toBeUndefined();
    expect(relToPx({ x: Number.NaN, y: 0, w: 1, h: 1 }, 10, 10)).toEqual({ x: 0, y: 0, width: 10, height: 10 });
  });

  it('inset ne retourne jamais un rectangle vide', () => {
    expect(inset({ x: 0, y: 0, width: 10, height: 10 }, 20)).toEqual({ x: 4, y: 4, width: 2, height: 2 });
  });

  it('choisit un texte lisible sur fond clair ou sombre', () => {
    expect(textColorFor({ r: 255, g: 255, b: 255 })).toEqual({ r: 17, g: 17, b: 17 });
    expect(textColorFor({ r: 10, g: 10, b: 40 })).toEqual({ r: 255, g: 255, b: 255 });
  });
});

describe('nettoyage et lettrage sur une surface', () => {
  const bubble = { x: 0.1, y: 0.1, w: 0.5, h: 0.5 };

  const paint = (): MemorySurface => {
    const s = new MemorySurface(100, 100, { r: 200, g: 200, b: 200 });
    s.fillRect({ x: 10, y: 10, width: 50, height: 50 }, { r: 0, g: 0, b: 0 }); // contour
    s.fillRect({ x: 12, y: 12, width: 46, height: 46 }, { r: 255, g: 250, b: 240 }); // fond de bulle
    s.fillRect({ x: 30, y: 30, width: 10, height: 10 }, { r: 20, g: 20, b: 20 }); // « texte » d'origine
    return s;
  };

  it('efface le texte d\'origine avec le fond de la bulle et préserve le contour', () => {
    const s = paint();
    const plans = cleanBubbles(s, [bubble]);
    expect(plans).toHaveLength(1);
    expect(s.pixel(35, 35)).toEqual({ r: 255, g: 250, b: 240 });
    expect(s.pixel(10, 10)).toEqual({ r: 0, g: 0, b: 0 }); // contour intact
    expect(s.pixel(5, 5)).toEqual({ r: 200, g: 200, b: 200 }); // hors bulle intact
  });

  it('letterBubbles dessine des lignes centrées dans la zone de texte, noires sur fond clair', () => {
    const s = paint();
    const [report] = renderLocalizedPage(s, [{ bbox: bubble, text: 'Bonjour le monde' }]);
    expect(report).toBeDefined();
    const { textRect } = report!;
    expect(s.texts.length).toBeGreaterThan(0);
    for (const t of s.texts) {
      expect(t.centerX).toBeCloseTo(textRect.x + textRect.width / 2);
      expect(t.top).toBeGreaterThanOrEqual(textRect.y - 0.001);
      expect(t.color).toEqual({ r: 17, g: 17, b: 17 });
    }
    expect(s.texts.map((t) => t.text).join(' ')).toBe('Bonjour le monde');
  });

  it('applique la taille de police imposée et ignore les textes vides', () => {
    const s = paint();
    const reports = letterBubbles(s, [
      { bbox: bubble, text: 'Salut', fontSize: 9 },
      { bbox: bubble, text: '   ' },
    ]);
    expect(reports).toHaveLength(1);
    expect(s.texts[0]?.fontPx).toBe(9);
  });
});
