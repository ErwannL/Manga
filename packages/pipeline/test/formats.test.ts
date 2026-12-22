import { readFileSync, readdirSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { StagedPipeline } from '../src/pipeline.js';
import { NoopCleaner, NoopLetterer } from '../src/adapters/noop.js';
import { AnthropicVisionAdapter } from '../src/adapters/anthropic-vision.js';
import { TRANSLATOR_SYSTEM_PROMPT } from '../src/adapters/anthropic-translator.js';
import { pageReadingDirection, sortReadingOrder } from '../src/reading-order.js';
import type { Bubble, BubbleDetector, OcrEngine, Translator } from '../src/types.js';
import type { ReadingMode } from '@manga/shared';
import { pngSize } from '../src/fixtures/png.js';
import { makePage, mockClient, systemText } from './helpers.js';

interface Truth {
  name: string;
  format: string;
  sourceLang: 'ja' | 'ko' | 'zh' | 'en';
  readingDirection: 'rtl' | 'ltr' | 'ttb';
  width: number;
  height: number;
  bubbles: Array<{ id: string; order: number; text: string; bbox: { x: number; y: number; width: number; height: number } }>;
}

const TRUTH = JSON.parse(
  readFileSync(fileURLToPath(new URL('../fixtures/formats/formats.json', import.meta.url)), 'utf8'),
) as Truth[];

/** Pipeline dont le détecteur renvoie les bulles de la vérité terrain (mélangées) : seul l'ordre de lecture est testé. */
function pipelineFor(t: Truth, lang: 'ja' | 'ko' | 'zh' | 'en' = t.sourceLang): StagedPipeline {
  const shuffled = [...t.bubbles].reverse();
  const detector: BubbleDetector = {
    detect: () =>
      Promise.resolve(shuffled.map((b): Bubble => ({ id: b.id, bbox: b.bbox, readingOrder: 0 }))),
  };
  const ocr: OcrEngine = {
    recognize: (_p, bubbles) =>
      Promise.resolve(bubbles.map((b) => ({ bubbleId: b.id, text: t.bubbles.find((x) => x.id === b.id)?.text ?? '', sourceLang: lang, confidence: 1 }))),
  };
  const translator: Translator = {
    translate: (req) => Promise.resolve(req.items.map((i) => ({ bubbleId: i.bubbleId, text: `fr:${i.text}`, targetLang: 'fr' as const }))),
  };
  return new StagedPipeline({ detector, ocr, translator, cleaner: new NoopCleaner(), letterer: new NoopLetterer() });
}

const run = async (t: Truth, mode?: ReadingMode, lang?: 'ja' | 'ko' | 'zh' | 'en'): Promise<string[]> => {
  // `sourceLang` de la page absent comme dans l'extension (l'API applique « ja » par défaut) : on le passe explicitement.
  const page = makePage(0, { sourceLang: t.sourceLang, width: t.width, height: t.height });
  const res = await pipelineFor(t, lang).processPage(page, { targetLang: 'fr', previousPages: [], ...(mode ? { readingMode: mode } : {}) });
  return res.bubbles.map((b) => b.id);
};

const byFormat = (f: string): Truth => {
  const t = TRUTH.find((x) => x.format === f);
  if (!t) throw new Error(`fixture ${f} absente`);
  return t;
};

describe('ordre de lecture par format (fixtures du projet)', () => {
  it('manga japonais : droite → gauche puis haut → bas (auto)', async () => {
    const t = byFormat('manga');
    expect(await run(t)).toEqual(t.bubbles.map((b) => b.id));
  });

  it('webtoon coréen : haut → bas (auto, bande verticale)', async () => {
    const t = byFormat('webtoon');
    expect(await run(t)).toEqual(t.bubbles.map((b) => b.id));
  });

  it('manhua chinois : rangées gauche → droite (auto)', async () => {
    const t = byFormat('manhua');
    expect(await run(t)).toEqual(t.bubbles.map((b) => b.id));
  });

  it('comics anglais : gauche → droite (auto)', async () => {
    const t = byFormat('comics');
    expect(await run(t)).toEqual(t.bubbles.map((b) => b.id));
  });

  it('réglage explicite « manga » sur une page de comics : droite → gauche', async () => {
    const t = byFormat('comics');
    const ids = await run(t, 'manga');
    expect(ids).not.toEqual(t.bubbles.map((b) => b.id));
    // Rangée du haut : b1 seul ; rangée 2 : b2 (gauche), b3 (droite) → en rtl b3 avant b2.
    expect(ids.indexOf('b3')).toBeLessThan(ids.indexOf('b2'));
  });

  it('réglage explicite « comics » sur une page de manga : gauche → droite', async () => {
    const t = byFormat('manga');
    const ids = await run(t, 'comics');
    expect(ids.indexOf('b2')).toBeLessThan(ids.indexOf('b1'));
  });

  it('réglage « webtoon » : strictement de haut en bas', async () => {
    const t = byFormat('manga');
    const ids = await run(t, 'webtoon');
    const centers = ids.map((id) => {
      const b = t.bubbles.find((x) => x.id === id);
      return (b?.bbox.y ?? 0) + (b?.bbox.height ?? 0) / 2;
    });
    expect([...centers].sort((a, b) => a - b)).toEqual(centers);
  });

  it('auto : une page déclarée ja mais lue en coréen se lit gauche → droite, sauf bande verticale ou réglage imposé', async () => {
    const t = byFormat('comics');
    // Langue lue : ko (le sens de lecture de la langue lue remplace celui de l'indice « ja »).
    const page = makePage(0, { sourceLang: 'ja', width: t.width, height: t.height });
    const res = await pipelineFor(t, 'ko').processPage(page, { targetLang: 'fr', previousPages: [] });
    expect(res.bubbles.map((b) => b.id)).toEqual(t.bubbles.map((b) => b.id));
    // Réglage « manga » : la langue lue ne le change pas.
    const forced = await pipelineFor(t, 'ko').processPage(page, { targetLang: 'fr', previousPages: [], readingMode: 'manga' });
    expect(forced.bubbles.map((b) => b.id).indexOf('b3')).toBeLessThan(forced.bubbles.map((b) => b.id).indexOf('b2'));
  });
});

describe('pageReadingDirection : défauts', () => {
  const page = { width: 800, height: 1200 };
  const strip = { width: 800, height: 6000 };
  it('ja → rtl, ko/zh/en → ltr (pages)', () => {
    expect(pageReadingDirection(page, 'ja', undefined)).toBe('rtl');
    expect(pageReadingDirection(page, 'ko', 'auto')).toBe('ltr');
    expect(pageReadingDirection(page, 'zh', undefined)).toBe('ltr');
    expect(pageReadingDirection(page, 'en', undefined)).toBe('ltr');
  });
  it('bande verticale → ttb, quelle que soit la langue', () => {
    for (const lang of ['ja', 'ko', 'zh', 'en'] as const) expect(pageReadingDirection(strip, lang, undefined)).toBe('ttb');
  });
  it('réglage explicite prioritaire', () => {
    expect(pageReadingDirection(strip, 'ko', 'manga')).toBe('rtl');
    expect(pageReadingDirection(page, 'ja', 'comics')).toBe('ltr');
    expect(pageReadingDirection(page, 'en', 'webtoon')).toBe('ttb');
  });
});

describe('sortReadingOrder : ttb', () => {
  it('centre vertical croissant, même si une bulle plus à droite commence plus haut', () => {
    const mk = (id: string, x: number, y: number, h: number): Bubble => ({ id, bbox: { x, y, width: 100, height: h }, readingOrder: 0 });
    // « tall » commence plus haut mais son centre est plus bas : en ttb elle passe après « short ».
    const sorted = sortReadingOrder([mk('tall', 500, 0, 400), mk('short', 0, 50, 100)], 'ttb');
    expect(sorted.map((b) => b.id)).toEqual(['short', 'tall']);
    expect(sorted.map((b) => b.readingOrder)).toEqual([0, 1]);
  });
});

describe('texte vertical et tranches dans les prompts', () => {
  const reply = JSON.stringify({
    bubbles: [{ id: 'b1', bbox: { x: 0.1, y: 0.1, width: 0.2, height: 0.3 }, text: 'おはよう', lang: 'ja', confidence: 0.9 }],
  });

  it('le prompt de détection / OCR décrit le texte vertical (tategaki), les colonnes et les bulles colorées', async () => {
    const client = mockClient([{ text: reply }]);
    const vision = new AnthropicVisionAdapter({ client });
    await vision.detect(makePage(0, { sourceLang: 'ja' }));
    const system = systemText(client.calls[0]);
    expect(system).toMatch(/VERTICAL \(tategaki\)/);
    expect(system).toMatch(/colonne de droite d'abord/);
    expect(system).toMatch(/en couleur/);
    expect(system).toMatch(/webtoon/);
  });

  it('une tranche de bande verticale est signalée au modèle vision', async () => {
    const client = mockClient([{ text: reply }]);
    const vision = new AnthropicVisionAdapter({ client });
    await vision.detect(makePage(0, { tile: { index: 1, count: 6 } }));
    const user = JSON.stringify(client.calls[0]?.messages[0]?.content);
    expect(user).toContain('tranche 2 sur 6');
    const plain = mockClient([{ text: reply }]);
    await new AnthropicVisionAdapter({ client: plain }).detect(makePage(0));
    expect(JSON.stringify(plain.calls[0]?.messages[0]?.content)).not.toContain('tranche');
  });

  it('le prompt de traduction mentionne texte vertical, ordre de lecture du format et tranches précédentes', () => {
    expect(TRANSLATOR_SYSTEM_PROMPT).toMatch(/tategaki/);
    expect(TRANSLATOR_SYSTEM_PROMPT).toMatch(/manga : droite→gauche/);
    expect(TRANSLATOR_SYSTEM_PROMPT).toMatch(/webtoon : haut→bas/);
    expect(TRANSLATOR_SYSTEM_PROMPT).toMatch(/tranches précédentes/);
  });
});

describe('fixtures « formats » créées par le projet (CC0)', () => {
  const dir = fileURLToPath(new URL('../fixtures/formats/', import.meta.url));

  it('quatre pages aux dimensions annoncées, aucune autre œuvre', () => {
    expect(readdirSync(dir).sort()).toEqual([
      'format-comics-en.png',
      'format-manga-ja-vertical.png',
      'format-manhua-zh.png',
      'format-webtoon-ko.png',
      'formats.json',
    ]);
    for (const t of TRUTH) {
      expect(pngSize(new Uint8Array(readFileSync(`${dir}${t.name}.png`)))).toEqual({ width: t.width, height: t.height });
    }
  });

  it('webtoon 800×6000 avec 6 bulles coréennes ; manga japonais vertical ; manhua chinois ; comics anglais', () => {
    const webtoon = byFormat('webtoon');
    expect([webtoon.width, webtoon.height, webtoon.sourceLang, webtoon.bubbles.length]).toEqual([800, 6000, 'ko', 6]);
    expect(webtoon.bubbles.every((b) => /[\uAC00-\uD7AF]/.test(b.text))).toBe(true);
    const manga = byFormat('manga');
    expect(manga.sourceLang).toBe('ja');
    expect(manga.readingDirection).toBe('rtl');
    expect(manga.bubbles.every((b) => /[\u3040-\u30FF\u4E00-\u9FFF]/.test(b.text))).toBe(true);
    expect(byFormat('manhua').bubbles.some((b) => /[\u4E00-\u9FFF]/.test(b.text))).toBe(true);
    expect(byFormat('comics').bubbles.every((b) => /^[\x20-\x7E]+$/.test(b.text))).toBe(true);
  });

  it('la vérité terrain est dans l’ordre de lecture attendu', () => {
    for (const t of TRUTH) {
      const sorted = sortReadingOrder(
        t.bubbles.map((b): Bubble => ({ id: b.id, bbox: b.bbox, readingOrder: 0 })),
        t.readingDirection,
      );
      expect(sorted.map((b) => b.id), t.name).toEqual(t.bubbles.map((b) => b.id));
    }
  });
});
