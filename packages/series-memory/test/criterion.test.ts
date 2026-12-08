import { describe, expect, it } from 'vitest';
import {
  NoopCleaner,
  NoopLetterer,
  StagedPipeline,
  type Bubble,
  type Page,
  type TranslateRequest,
  type Translation,
  type Translator,
} from '@manga/pipeline';
import { InMemorySeriesMemoryStore, SeriesMemoryService } from '../src/index.js';

/** Critère de la carte 190 : un terme du glossaire reste constant sur 3 chapitres de test. */

const TERM = '霊力';
const IMPOSED = 'puissance spirituelle';
/** Rendu choisi par le traducteur factice, volontairement différent à chaque chapitre. */
const VARIANTS: Record<string, string> = { ch1: 'énergie spirituelle', ch2: 'reiryoku', ch3: 'force mystique' };

const CHAPTER_TEXTS: Record<string, string> = {
  ch1: `${TERM}が足りない`,
  ch2: `これが${TERM}だ`,
  ch3: `${TERM}を解放する`,
};

const page = (index: number): Page => ({ index, image: new Uint8Array([index]), mediaType: 'image/png', width: 100, height: 100, sourceLang: 'ja' });

/** Traducteur incohérent : ignore la mémoire et varie le rendu selon le chapitre. */
class InconsistentTranslator implements Translator {
  translate(req: TranslateRequest): Promise<Translation[]> {
    const variant = VARIANTS[req.context.chapterId ?? ''] ?? 'inconnu';
    return Promise.resolve(
      req.items.map((i) => ({ bubbleId: i.bubbleId, text: i.text.replace(TERM, variant), targetLang: req.context.targetLang })),
    );
  }
}

/** Traducteur qui applique le glossaire reçu via `recall` quand il existe (comme le ferait un LLM bien guidé). */
class MemoryAwareTranslator implements Translator {
  async translate(req: TranslateRequest): Promise<Translation[]> {
    const glossary = req.context.series
      ? await req.context.series.recall({ sourceLang: 'ja', targetLang: req.context.targetLang, texts: req.items.map((i) => i.text) })
      : [];
    const variant = VARIANTS[req.context.chapterId ?? ''] ?? 'inconnu';
    return req.items.map((i) => {
      let text = i.text;
      for (const g of glossary) text = text.replace(g.source, g.target);
      return { bubbleId: i.bubbleId, text: text.replace(TERM, variant), targetLang: req.context.targetLang };
    });
  }
}

async function translateThreeChapters(translator: Translator, series?: SeriesMemoryService): Promise<string[]> {
  const out: string[] = [];
  for (const chapterId of ['ch1', 'ch2', 'ch3']) {
    const text = CHAPTER_TEXTS[chapterId] ?? '';
    const bubbles: Bubble[] = [{ id: 'b1', bbox: { x: 0, y: 0, width: 10, height: 10 }, readingOrder: 0 }];
    const pipeline = new StagedPipeline(
      {
        detector: { detect: () => Promise.resolve(bubbles) },
        ocr: { recognize: (_p, b) => Promise.resolve(b.map((x) => ({ bubbleId: x.id, text, sourceLang: 'ja' as const, confidence: 1 }))) },
        translator,
        cleaner: new NoopCleaner(),
        letterer: new NoopLetterer(),
      },
      series ? { series } : {},
    );
    const [res] = await pipeline.processChapter([page(0)], { targetLang: 'fr', chapterId });
    out.push(res?.translations[0]?.text ?? '');
  }
  return out;
}

async function setup(locked: boolean): Promise<SeriesMemoryService> {
  const store = new InMemorySeriesMemoryStore();
  await store.upsertSeries({ id: 'demo', name: 'Démo', sourceLang: 'ja' });
  await store.upsertGlossaryEntry({
    seriesId: 'demo',
    sourceTerm: TERM,
    translations: { fr: IMPOSED },
    category: 'technique',
    locked,
    avoid: { fr: Object.values(VARIANTS) },
  });
  return new SeriesMemoryService({ store, seriesId: 'demo' });
}

const rendering = (text: string): string | undefined => [IMPOSED, ...Object.values(VARIANTS)].find((v) => text.includes(v));

describe('critère 190 : terme du glossaire constant sur 3 chapitres', () => {
  it('sans mémoire de série, le traducteur incohérent donne 3 rendus différents (témoin)', async () => {
    const texts = await translateThreeChapters(new InconsistentTranslator());
    expect(new Set(texts.map(rendering)).size).toBe(3);
  });

  it('avec la mémoire, un traducteur qui ignore le glossaire est corrigé (terme verrouillé)', async () => {
    const memory = await setup(true);
    const texts = await translateThreeChapters(new InconsistentTranslator(), memory);
    expect(texts.map(rendering)).toEqual([IMPOSED, IMPOSED, IMPOSED]);
    expect(texts).toEqual([`${IMPOSED}が足りない`, `これが${IMPOSED}だ`, `${IMPOSED}を解放する`]);
  });

  it('un traducteur qui lit recall() rend le terme à l\'identique, sans avertissement', async () => {
    const memory = await setup(true);
    const texts = await translateThreeChapters(new MemoryAwareTranslator(), memory);
    expect(texts.map(rendering)).toEqual([IMPOSED, IMPOSED, IMPOSED]);
  });

  it('terme non verrouillé : pas de correction automatique, mais un avertissement par chapitre', async () => {
    const memory = await setup(false);
    const bubbles: Bubble[] = [{ id: 'b1', bbox: { x: 0, y: 0, width: 10, height: 10 }, readingOrder: 0 }];
    const pipeline = new StagedPipeline(
      {
        detector: { detect: () => Promise.resolve(bubbles) },
        ocr: { recognize: (_p, b) => Promise.resolve(b.map((x) => ({ bubbleId: x.id, text: CHAPTER_TEXTS.ch1 ?? '', sourceLang: 'ja' as const, confidence: 1 }))) },
        translator: new InconsistentTranslator(),
        cleaner: new NoopCleaner(),
        letterer: new NoopLetterer(),
      },
      { series: memory },
    );
    const [res] = await pipeline.processChapter([page(0)], { targetLang: 'fr', chapterId: 'ch1' });
    expect(res?.translations[0]?.text).toContain('énergie spirituelle');
    expect(res?.warnings).toEqual([{ itemId: 'b1', term: TERM, expected: IMPOSED, locked: false, resolution: 'warned' }]);
  });
});
