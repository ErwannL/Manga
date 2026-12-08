import type { Lang } from './langs.js';
import { readingDirectionFor, sortReadingOrder, type ReadingDirection } from './reading-order.js';
import type {
  BubbleDetector,
  ChapterContext,
  Cleaner,
  Letterer,
  OcrEngine,
  OcrResult,
  Page,
  PipelineResult,
  Translator,
  TranslatedPage,
  TranslationPipeline,
} from './types.js';

export interface PipelineStages {
  detector: BubbleDetector;
  ocr: OcrEngine;
  translator: Translator;
  cleaner: Cleaner;
  letterer: Letterer;
}

export interface PipelineOptions {
  /** Langue supposée quand la page n'en déclare pas (détermine le sens de lecture initial). */
  defaultSourceLang?: Lang;
  /** Surcharge du sens de lecture par langue. */
  readingDirections?: Partial<Record<Lang, ReadingDirection>>;
}

function dominantLang(results: OcrResult[]): Lang | undefined {
  const counts = new Map<Lang, number>();
  for (const r of results) counts.set(r.sourceLang, (counts.get(r.sourceLang) ?? 0) + 1);
  let best: Lang | undefined;
  let bestCount = 0;
  for (const [lang, n] of counts) {
    if (n > bestCount) {
      best = lang;
      bestCount = n;
    }
  }
  return best;
}

/** Enchaîne détection → OCR → traduction → nettoyage → lettrage. */
export class StagedPipeline implements TranslationPipeline {
  constructor(
    private readonly stages: PipelineStages,
    private readonly options: PipelineOptions = {},
  ) {}

  async processPage(page: Page, context: ChapterContext): Promise<PipelineResult> {
    const { detector, ocr, translator, cleaner, letterer } = this.stages;
    const dirs = this.options.readingDirections;
    const hint = page.sourceLang ?? this.options.defaultSourceLang ?? 'ja';

    const detected = await detector.detect(page);
    let bubbles = sortReadingOrder(detected, readingDirectionFor(hint, dirs));

    let ocrResults = await ocr.recognize(page, bubbles);
    // La langue réellement lue peut changer le sens de lecture (ex. page déclarée ja mais en coréen).
    const actual = dominantLang(ocrResults);
    if (actual !== undefined && readingDirectionFor(actual, dirs) !== readingDirectionFor(hint, dirs)) {
      bubbles = sortReadingOrder(bubbles, readingDirectionFor(actual, dirs));
    }
    const rank = new Map(bubbles.map((b) => [b.id, b.readingOrder]));
    ocrResults = ocrResults
      .filter((r) => rank.has(r.bubbleId) && r.text.trim() !== '')
      .sort((a, b) => (rank.get(a.bubbleId) ?? 0) - (rank.get(b.bubbleId) ?? 0));

    const translations =
      ocrResults.length === 0
        ? []
        : await translator.translate({
            page,
            items: ocrResults.map((r) => ({ bubbleId: r.bubbleId, text: r.text, sourceLang: r.sourceLang })),
            context,
          });

    const cleaned = await cleaner.clean(page, bubbles);
    const byId = new Map(bubbles.map((b) => [b.id, b]));
    const placements = translations.flatMap((translation) => {
      const bubble = byId.get(translation.bubbleId);
      return bubble === undefined ? [] : [{ bubble, translation }];
    });
    const output = await letterer.letter(cleaned, placements);

    return { pageIndex: page.index, bubbles, ocr: ocrResults, translations, output };
  }

  async processChapter(
    pages: Page[],
    options: Pick<ChapterContext, 'targetLang' | 'chapterId' | 'series'>,
  ): Promise<PipelineResult[]> {
    const previousPages: TranslatedPage[] = [];
    const results: PipelineResult[] = [];
    for (const page of pages) {
      // Copie : le contexte vu par une page ne change pas après coup.
      const context: ChapterContext = { ...options, previousPages: [...previousPages] };
      const result = await this.processPage(page, context);
      results.push(result);
      const sourceById = new Map(result.ocr.map((r) => [r.bubbleId, r]));
      previousPages.push({
        pageIndex: page.index,
        entries: result.translations.flatMap((t) => {
          const src = sourceById.get(t.bubbleId);
          return src === undefined ? [] : [{ source: src.text, translation: t.text, sourceLang: src.sourceLang }];
        }),
      });
    }
    return results;
  }
}
