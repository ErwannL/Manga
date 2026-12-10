// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest';
import { TARGET_LANGUAGES } from '@manga/shared';
import { COMIC_FAMILY, DISPLAY_FAMILY, FONT_STACKS, fontStackFor } from '@manga/client-core';
import { isRtlLang, langRenderOptions } from '@manga/client-core';
import { renderEditedPage } from '../src/editor/page-render.js';
import type { EditDoc } from '../src/editor/state.js';
import { createBubbleElement } from '@manga/client-core';
import { computeOverlayLayout } from '@manga/client-core';
import { LayerSurface } from '@manga/client-core';

describe('fontStackFor', () => {
  it('langues latines et inconnues : piles inchangées', () => {
    for (const lang of ['fr', 'en', 'pt-BR', 'vi', 'tr', 'xx', undefined]) expect(fontStackFor(lang)).toEqual(FONT_STACKS);
  });

  it.each([
    ['ar', 'Noto Sans Arabic'],
    ['fa', 'Noto Sans Arabic'],
    ['ur', 'Noto Sans Arabic'],
    ['he', 'Noto Sans Hebrew'],
    ['hi', 'Noto Sans Devanagari'],
    ['mr', 'Noto Sans Devanagari'],
    ['bn', 'Noto Sans Bengali'],
    ['th', 'Noto Sans Thai'],
    ['km', 'Noto Sans Khmer'],
    ['my', 'Noto Sans Myanmar'],
    ['ka', 'Noto Sans Georgian'],
    ['ja', 'Noto Sans CJK JP'],
    ['ko', 'Noto Sans CJK KR'],
    ['zh-Hans', 'Noto Sans CJK SC'],
    ['zh-Hant', 'Noto Sans CJK TC'],
    ['zh-TW', 'Noto Sans CJK TC'],
    ['ru', 'Noto Sans'],
  ])('%s : police BD d’abord, puis %s, puis sans-serif', (lang, family) => {
    for (const kind of ['comic', 'display'] as const) {
      const stack = fontStackFor(lang)[kind];
      const base = kind === 'comic' ? COMIC_FAMILY : DISPLAY_FAMILY;
      expect(stack.startsWith(`"${base}"`)).toBe(true);
      expect(stack).toContain(`"${family}"`);
      expect(stack.indexOf(base)).toBeLessThan(stack.indexOf(family));
      expect(stack.endsWith(', sans-serif')).toBe(true);
    }
  });

  it('toute langue cible a une pile valide, terminée par sans-serif', () => {
    for (const { code } of TARGET_LANGUAGES) {
      const { comic, display } = fontStackFor(code);
      expect(comic.endsWith('sans-serif')).toBe(true);
      expect(display.endsWith('sans-serif')).toBe(true);
    }
  });
});

describe('langRenderOptions / isRtlLang', () => {
  it('rtl pour arabe, hébreu, persan, ourdou seulement (indicateur de languages.ts)', () => {
    const rtl = TARGET_LANGUAGES.filter((l) => 'rtl' in l).map((l) => l.code);
    expect(rtl.sort()).toEqual(['ar', 'fa', 'he', 'ur']);
    for (const { code } of TARGET_LANGUAGES) expect(isRtlLang(code)).toBe((rtl as readonly string[]).includes(code));
    expect(isRtlLang(undefined)).toBe(false);
  });

  it('options de lettrage : langue et rtl', () => {
    expect(langRenderOptions('ar')).toEqual({ lang: 'ar', rtl: true });
    expect(langRenderOptions('fr')).toEqual({ lang: 'fr' });
    expect(langRenderOptions(undefined)).toEqual({});
  });
});

/** Contexte 2D minimal : mesure 0,5 em par caractère, enregistre police et direction à chaque dessin. */
function fakeContext() {
  const drawn: Array<{ text: string; font: string; direction: string }> = [];
  const ctx = {
    font: '',
    direction: 'ltr',
    textAlign: '',
    textBaseline: '',
    fillStyle: '',
    measureText(text: string) {
      const px = Number(/(\d+(?:\.\d+)?)px/.exec(this.font)?.[1] ?? 10);
      return { width: [...text].length * px * 0.5 };
    },
    fillText(text: string) {
      drawn.push({ text, font: this.font, direction: this.direction });
    },
    fillRect() {},
    strokeText() {},
    save() {},
    restore() {},
    translate() {},
    rotate() {},
    fill() {},
  };
  return { ctx: ctx as unknown as CanvasRenderingContext2D, drawn };
}

const doc: EditDoc = {
  bubbles: [
    {
      id: 'b1',
      bbox: { x: 0.1, y: 0.1, w: 0.8, h: 0.8 },
      sourceText: 'こんにちは',
      text: 'مرحبا بالعالم',
      style: undefined,
      fontSize: null,
    } as unknown as EditDoc['bubbles'][number],
  ],
};

describe('rendu canvas : direction et polices', () => {
  afterEach(() => vi.unstubAllGlobals());

  it('arabe : ctx.direction = rtl et pile arabe pour tout le dessin', () => {
    vi.stubGlobal('Path2D', class { ellipse() {} rect() {} moveTo() {} lineTo() {} closePath() {} });
    const { ctx, drawn } = fakeContext();
    renderEditedPage(new LayerSurface(undefined, ctx, 200, 200, 'ar'), doc, 'ar');
    expect(ctx.direction).toBe('rtl');
    expect(drawn.length).toBeGreaterThan(0);
    for (const d of drawn) {
      expect(d.direction).toBe('rtl');
      expect(d.font).toContain('Noto Sans Arabic');
    }
  });

  it('français : direction ltr et pile BD inchangée', () => {
    vi.stubGlobal('Path2D', class { ellipse() {} rect() {} moveTo() {} lineTo() {} closePath() {} });
    const { ctx, drawn } = fakeContext();
    renderEditedPage(new LayerSurface(undefined, ctx, 200, 200, 'fr'), { bubbles: [{ ...doc.bubbles[0]!, text: 'Bonjour le monde' }] }, 'fr');
    expect(ctx.direction).toBe('ltr');
    for (const d of drawn) {
      expect(d.direction).toBe('ltr');
      expect(d.font).toContain(FONT_STACKS.comic);
    }
  });

  it('thaï sans espaces : lettré par mots dans la forme', () => {
    vi.stubGlobal('Path2D', class { ellipse() {} rect() {} moveTo() {} lineTo() {} closePath() {} });
    const { ctx, drawn } = fakeContext();
    const thai = 'สวัสดีครับพี่น้องทุกคน';
    const reports = renderEditedPage(
      new LayerSurface(undefined, ctx, 200, 200, 'th'),
      { bubbles: [{ ...doc.bubbles[0]!, text: thai }] },
      'th',
    );
    expect(reports[0]?.fit.fits).toBe(true);
    expect(drawn.map((d) => d.text).join('')).toBe(thai);
    for (const d of drawn) expect(d.font).toContain('Noto Sans Thai');
  });
});

describe('overlay DOM : dir="rtl"', () => {
  const layout = computeOverlayLayout(
    { left: 0, top: 0, width: 400, height: 400 },
    [{ bbox: { x: 0.1, y: 0.1, w: 0.4, h: 0.2 }, sourceText: 'こんにちは', translatedText: 'مرحبا' }],
    { width: 1000, height: 800 },
  );
  const block = layout.blocks[0]!;

  it('langue rtl : dir="rtl" et lang posés sur le bloc', () => {
    const el = createBubbleElement(document, block, 'ar');
    expect(el.getAttribute('dir')).toBe('rtl');
    expect(el.lang).toBe('ar');
  });

  it('langue ltr ou absente : pas de dir', () => {
    expect(createBubbleElement(document, block, 'fr').hasAttribute('dir')).toBe(false);
    expect(createBubbleElement(document, block).hasAttribute('dir')).toBe(false);
  });
});
