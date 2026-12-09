import { afterEach, describe, expect, it, vi } from 'vitest';
import { fitInShape, fitText, letterBubbles, letterShapedBubbles, splitGraphemes, splitWords, wrapText } from '../src/index.js';
import type { Rgb } from '../src/index.js';
import { MemorySurface } from './helpers.js';

/** 1 px par graphème : une largeur qui ne dépend pas de la découpe en points de code. */
const byGrapheme = (s: string): number => splitGraphemes(s).length;

const HINDI = 'क्षत्रिय क्षत्रिय क्षत्रिय';
const KHMER = 'ខ្ញុំស្រលាញ់ឆ្មាខ្មែរ';
const THAI = 'สวัสดีครับพี่น้องทุกคน';

/** Un signe combinant ne doit jamais commencer une ligne. */
const startsWithMark = (line: string): boolean => /^\p{M}/u.test(line);

/** Positions (en unités UTF-16) des frontières de mots du texte. */
function wordBoundaries(text: string, lang: string): Set<number> {
  const bounds = new Set<number>([0]);
  let acc = 0;
  for (const w of splitWords(text, lang)) bounds.add((acc += w.length));
  return bounds;
}

describe('splitGraphemes', () => {
  afterEach(() => vi.unstubAllGlobals());

  it('garde les conjoints hindi et les voyelles thaï/khmer avec leur base', () => {
    expect(splitGraphemes('क्षत्रिय')).toEqual(['क्ष', 'त्रि', 'य']);
    expect(splitGraphemes('ที่')).toEqual(['ที่']);
    expect(splitGraphemes('ខ្ញុំ')).toEqual(['ខ្ញុំ']);
  });

  it('repli sans Intl.Segmenter : mêmes graphèmes pour les cas usuels', () => {
    vi.stubGlobal('Intl', { ...Intl, Segmenter: undefined });
    expect(splitGraphemes('क्षत्रिय')).toEqual(['क्ष', 'त्रि', 'य']);
    expect(splitGraphemes('ที่ดี')).toEqual(['ที่', 'ดี']);
    expect(splitGraphemes('ខ្ញុំ')).toEqual(['ខ្ញុំ']);
    expect(splitGraphemes('éa')).toEqual(['é', 'a']);
  });
});

describe('wrapText : jamais de signe combinant séparé de sa lettre', () => {
  afterEach(() => vi.unstubAllGlobals());

  it.each([
    ['hindi', HINDI, 'hi'],
    ['khmer', KHMER, 'km'],
    ['thaï', THAI, 'th'],
  ])('%s : mot trop large coupé par graphème', (_name, text, lang) => {
    for (const width of [1, 2, 3, 4]) {
      const lines = wrapText(text, width, byGrapheme, lang);
      expect(lines.length).toBeGreaterThan(1);
      for (const line of lines) expect(startsWithMark(line)).toBe(false);
      // Aucune perte : recoller les lignes redonne le texte (hors espaces de césure).
      expect(lines.join('').replace(/\s/g, '')).toBe(text.replace(/\s/g, ''));
    }
  });

  it('hindi sans Intl.Segmenter (repli) : coupe par conjoint, sans signe orphelin', () => {
    vi.stubGlobal('Intl', { ...Intl, Segmenter: undefined });
    const text = 'क्षत्रियक्षत्रिय';
    const lines = wrapText(text, 2, byGrapheme, 'hi');
    expect(lines.length).toBeGreaterThan(1);
    for (const line of lines) expect(startsWithMark(line)).toBe(false);
    expect(lines.join('')).toBe(text);
  });
});

describe('wrapText : écritures sans espaces', () => {
  afterEach(() => vi.unstubAllGlobals());

  it('thaï : coupe aux frontières de mots (ฉัน / รัก / แมว / มากๆ)', () => {
    expect(wrapText('ฉันรักแมวมากๆ', 6, byGrapheme, 'th')).toEqual(['ฉันรัก', 'แมว', 'มากๆ']);
  });

  it('thaï : chaque ligne est une suite de mots entiers, quelle que soit la largeur', () => {
    const bounds = wordBoundaries(THAI, 'th');
    for (const width of [5, 6, 8, 10]) {
      const lines = wrapText(THAI, width, byGrapheme, 'th');
      expect(lines.length).toBeGreaterThan(1);
      let pos = 0;
      for (const line of lines) {
        pos += line.length;
        expect(bounds.has(pos)).toBe(true);
      }
    }
  });

  it('japonais : césure aux mots, ponctuation finale collée au mot précédent', () => {
    const text = '私は猫が好きです。';
    const lines = wrapText(text, 4, byGrapheme, 'ja');
    expect(lines.join('')).toBe(text);
    for (const line of lines) expect(line.startsWith('。')).toBe(false);
  });

  it('langues à espaces : comportement inchangé même avec une langue', () => {
    expect(wrapText('un deux trois quatre', 10, (s) => s.length, 'fr')).toEqual(['un deux', 'trois', 'quatre']);
  });

  it('thaï sans Intl.Segmenter : repli par graphème, sans signe orphelin', () => {
    vi.stubGlobal('Intl', { ...Intl, Segmenter: undefined });
    const lines = wrapText(THAI, 5, byGrapheme, 'th');
    expect(lines.join('')).toBe(THAI);
    for (const line of lines) expect(startsWithMark(line)).toBe(false);
  });
});

describe('fitText et fitInShape avec langue', () => {
  const measure = (s: string, px: number): number => byGrapheme(s) * px * 0.5;

  it('fitText : thaï coupé aux mots', () => {
    const r = fitText({ text: THAI, width: 40, height: 100, measureText: measure, lang: 'th', fontSize: 10 });
    expect(r.lines.length).toBeGreaterThan(1);
    expect(r.lines.join('')).toBe(THAI);
    const bounds = wordBoundaries(THAI, 'th');
    let pos = 0;
    for (const line of r.lines) {
      pos += line.length;
      expect(bounds.has(pos)).toBe(true);
    }
  });

  it('fitInShape : un texte thaï sans espaces tient dans la forme, aux frontières de mots', () => {
    const shape = { kind: 'rect' as const, x: 0, y: 0, width: 120, height: 120 };
    const r = fitInShape({ shape, text: THAI, measureText: measure, lang: 'th' });
    expect(r.fits).toBe(true);
    expect(r.lines.length).toBeGreaterThan(1);
    expect(r.lines.map((l) => l.text).join('')).toBe(THAI);
    const bounds = wordBoundaries(THAI, 'th');
    let pos = 0;
    for (const l of r.lines) {
      expect(startsWithMark(l.text)).toBe(false);
      pos += l.text.length;
      expect(bounds.has(pos)).toBe(true);
    }
  });
});

/** Surface qui enregistre la direction en vigueur à chaque dessin. */
class DirectionSurface extends MemorySurface {
  readonly directions: Array<'ltr' | 'rtl'> = [];
  readonly drawnWith: Array<'ltr' | 'rtl' | undefined> = [];
  private current: 'ltr' | 'rtl' | undefined;
  useTextDirection(direction: 'ltr' | 'rtl'): void {
    this.directions.push(direction);
    this.current = direction;
  }
  override drawText(text: string, centerX: number, top: number, fontPx: number, color: Rgb): void {
    this.drawnWith.push(this.current);
    super.drawText(text, centerX, top, fontPx, color);
  }
}

describe('direction du texte (rtl)', () => {
  const spec = { bbox: { x: 0.1, y: 0.1, w: 0.8, h: 0.8 }, text: 'مرحبا بالعالم' };

  it('lettrage en forme : direction rtl posée avant le dessin', () => {
    const s = new DirectionSurface(200, 200);
    letterShapedBubbles(s, [spec], { rtl: true, lang: 'ar' });
    expect(s.directions).toEqual(['rtl']);
    expect(s.texts.length).toBeGreaterThan(0);
    expect(new Set(s.drawnWith)).toEqual(new Set(['rtl']));
  });

  it('lettrage en forme : ltr par défaut', () => {
    const s = new DirectionSurface(200, 200);
    letterShapedBubbles(s, [{ ...spec, text: 'Bonjour' }]);
    expect(s.directions).toEqual(['ltr']);
    expect(new Set(s.drawnWith)).toEqual(new Set(['ltr']));
  });

  it('lettrage rectangulaire : direction rtl aussi', () => {
    const s = new DirectionSurface(200, 200);
    letterBubbles(s, [spec], { rtl: true });
    expect(s.directions).toEqual(['rtl']);
    expect(new Set(s.drawnWith)).toEqual(new Set(['rtl']));
  });

  it('une surface sans useTextDirection reste utilisable', () => {
    const s = new MemorySurface(200, 200);
    expect(() => letterShapedBubbles(s, [spec], { rtl: true })).not.toThrow();
  });
});
