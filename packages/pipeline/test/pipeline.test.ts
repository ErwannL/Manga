import { describe, expect, it, vi } from 'vitest';
import { StagedPipeline } from '../src/pipeline.js';
import { FakeBubbleDetector, FakeOcrEngine, FakeTranslator } from '../src/adapters/fake.js';
import { NoopCleaner, NoopLetterer } from '../src/adapters/noop.js';
import type {
  Bubble,
  BubbleDetector,
  ChapterContext,
  Cleaner,
  Letterer,
  OcrEngine,
  SeriesMemory,
  TranslateRequest,
  Translator,
} from '../src/types.js';
import { makePage } from './helpers.js';

const bubble = (id: string, x: number, y: number): Bubble => ({
  id,
  bbox: { x, y, width: 100, height: 100 },
  readingOrder: 0,
});

describe('StagedPipeline', () => {
  it('enchaîne détection → OCR → traduction → nettoyage → lettrage dans l\'ordre', async () => {
    const log: string[] = [];
    const bubbles = [bubble('left', 0, 0), bubble('right', 500, 0)];
    const detector: BubbleDetector = { detect: () => (log.push('detect'), Promise.resolve(bubbles)) };
    const ocr: OcrEngine = {
      recognize: (_p, b) => {
        log.push(`ocr:${b.map((x) => x.id).join(',')}`);
        return Promise.resolve(b.map((x) => ({ bubbleId: x.id, text: `t-${x.id}`, sourceLang: 'ja' as const, confidence: 1 })));
      },
    };
    const translator: Translator = {
      translate: (req) => {
        log.push(`translate:${req.items.map((i) => i.bubbleId).join(',')}`);
        return Promise.resolve(req.items.map((i) => ({ bubbleId: i.bubbleId, text: `fr-${i.text}`, targetLang: 'fr' as const })));
      },
    };
    const cleaner: Cleaner = { clean: (p) => (log.push('clean'), Promise.resolve(p)) };
    const letterer: Letterer = {
      letter: (p, placements) => (log.push(`letter:${placements.map((x) => x.translation.text).join(',')}`), Promise.resolve(p)),
    };

    const pipeline = new StagedPipeline({ detector, ocr, translator, cleaner, letterer });
    const res = await pipeline.processPage(makePage(0, { sourceLang: 'ja' }), { targetLang: 'fr', previousPages: [] });

    // ja = rtl : « right » se lit avant « left ».
    expect(log).toEqual(['detect', 'ocr:right,left', 'translate:right,left', 'clean', 'letter:fr-t-right,fr-t-left']);
    expect(res.bubbles.map((b) => b.id)).toEqual(['right', 'left']);
    expect(res.translations.map((t) => t.text)).toEqual(['fr-t-right', 'fr-t-left']);
  });

  it('transmet le contexte du chapitre (pages précédentes traduites) d\'une page à l\'autre', async () => {
    const seen: ChapterContext[] = [];
    const translator: Translator = {
      translate: (req: TranslateRequest) => {
        seen.push({ ...req.context, previousPages: [...req.context.previousPages] });
        return Promise.resolve(req.items.map((i) => ({ bubbleId: i.bubbleId, text: `fr:${i.text}`, targetLang: 'fr' as const })));
      },
    };
    const pipeline = new StagedPipeline({
      detector: new FakeBubbleDetector(),
      ocr: new FakeOcrEngine(),
      translator,
      cleaner: new NoopCleaner(),
      letterer: new NoopLetterer(),
    });
    const series: SeriesMemory = { recall: () => Promise.resolve([]) };
    const results = await pipeline.processChapter([makePage(0), makePage(1), makePage(2)], {
      targetLang: 'fr',
      chapterId: 'c1',
      series,
    });

    expect(results).toHaveLength(3);
    expect(seen.map((c) => c.previousPages.length)).toEqual([0, 1, 2]);
    expect(seen.every((c) => c.chapterId === 'c1' && c.series === series)).toBe(true);
    const page1Context = seen[1]?.previousPages[0];
    expect(page1Context?.pageIndex).toBe(0);
    expect(page1Context?.entries[0]?.translation).toMatch(/^fr:/);
    expect(page1Context?.entries[0]?.source).toMatch(/^\[fake-ocr/);
  });

  it('un langue lue différente du hint corrige le sens de lecture', async () => {
    const bubbles = [bubble('left', 0, 0), bubble('right', 500, 0)];
    const detector: BubbleDetector = { detect: () => Promise.resolve(bubbles) };
    const ocr: OcrEngine = {
      recognize: (_p, b) => Promise.resolve(b.map((x) => ({ bubbleId: x.id, text: x.id, sourceLang: 'ko' as const, confidence: 1 }))),
    };
    const pipeline = new StagedPipeline({
      detector,
      ocr,
      translator: new FakeTranslator(),
      cleaner: new NoopCleaner(),
      letterer: new NoopLetterer(),
    });
    const res = await pipeline.processPage(makePage(0, { sourceLang: 'ja' }), { targetLang: 'fr', previousPages: [] });
    expect(res.bubbles.map((b) => b.id)).toEqual(['left', 'right']);
    expect(res.ocr.map((o) => o.bubbleId)).toEqual(['left', 'right']);
  });

  it('ignore les bulles sans texte et n\'appelle pas le traducteur s\'il n\'y a rien', async () => {
    let called = false;
    const pipeline = new StagedPipeline({
      detector: { detect: () => Promise.resolve([bubble('a', 0, 0)]) },
      ocr: { recognize: () => Promise.resolve([{ bubbleId: 'a', text: '  ', sourceLang: 'en', confidence: 0.1 }]) },
      translator: { translate: () => ((called = true), Promise.resolve([])) },
      cleaner: new NoopCleaner(),
      letterer: new NoopLetterer(),
    });
    const res = await pipeline.processPage(makePage(0), { targetLang: 'en', previousPages: [] });
    expect(called).toBe(false);
    expect(res.ocr).toEqual([]);
  });
});

describe('StagedPipeline : annulation', () => {
  it("rejette avec AbortError quand le signal est annulé pendant une étape et n'appelle pas les suivantes", async () => {
    const controller = new AbortController();
    const calls: string[] = [];
    let seenSignal: AbortSignal | undefined;
    const pipeline = new StagedPipeline({
      detector: {
        detect: () => {
          calls.push('detect');
          return Promise.resolve([bubble('a', 0, 0)]);
        },
      },
      ocr: {
        recognize: (_p, _b, opts) =>
          new Promise((_resolve, reject) => {
            calls.push('ocr');
            seenSignal = opts?.signal;
            opts?.signal?.addEventListener('abort', () => reject(opts.signal?.reason), { once: true });
          }),
      },
      translator: {
        translate: () => {
          calls.push('translate');
          return Promise.resolve([]);
        },
      },
      cleaner: {
        clean: (p) => {
          calls.push('clean');
          return Promise.resolve(p);
        },
      },
      letterer: {
        letter: (p) => {
          calls.push('letter');
          return Promise.resolve(p);
        },
      },
    });
    const run = pipeline.processPage(makePage(0), { targetLang: 'fr', previousPages: [], signal: controller.signal });
    await Promise.resolve();
    controller.abort();
    await expect(run).rejects.toMatchObject({ name: 'AbortError' });
    expect(seenSignal).toBe(controller.signal);
    expect(calls).toEqual(['detect', 'ocr']);
  });

  it('un signal annulé arrête processChapter entre deux pages et processPage avant toute étape', async () => {
    const controller = new AbortController();
    let detects = 0;
    const pipeline = new StagedPipeline({
      detector: {
        detect: () => {
          detects++;
          controller.abort();
          return Promise.resolve([]);
        },
      },
      ocr: { recognize: () => Promise.resolve([]) },
      translator: new FakeTranslator(),
      cleaner: new NoopCleaner(),
      letterer: new NoopLetterer(),
    });
    await expect(
      pipeline.processChapter([makePage(0), makePage(1)], { targetLang: 'fr', signal: controller.signal }),
    ).rejects.toMatchObject({ name: 'AbortError' });
    expect(detects).toBe(1);
    await expect(
      pipeline.processPage(makePage(2), { targetLang: 'fr', previousPages: [], signal: controller.signal }),
    ).rejects.toMatchObject({ name: 'AbortError' });
    expect(detects).toBe(1);
  });
});

describe('StagedPipeline : skipTranslation (mode éco)', () => {
  it('n’appelle pas le traducteur et rend les bulles `untranslated` avec le texte source', async () => {
    const translate = vi.fn<Translator['translate']>(() => Promise.resolve([]));
    const pipeline = new StagedPipeline({
      detector: new FakeBubbleDetector(),
      ocr: new FakeOcrEngine(),
      translator: { translate },
      cleaner: new NoopCleaner(),
      letterer: new NoopLetterer(),
    });
    const result = await pipeline.processPage(makePage(0, { sourceLang: 'ja' }), { targetLang: 'fr', previousPages: [], skipTranslation: true });
    expect(translate).not.toHaveBeenCalled();
    expect(result.translations.length).toBeGreaterThan(0);
    for (const t of result.translations) {
      expect(t.status).toBe('untranslated');
      expect(result.ocr.find((o) => o.bubbleId === t.bubbleId)?.text).toBe(t.text);
    }
  });
});
