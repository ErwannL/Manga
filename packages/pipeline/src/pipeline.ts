import { isTargetLangTag } from './langs.js';
import type { Lang } from './langs.js';
import { directionForMode } from '@manga/shared';
import { snapOcrToGlossary } from './glossary-snap.js';
import { pageReadingDirection, readingDirectionFor, sortReadingOrder, type ReadingDirection } from './reading-order.js';
import type {
  BubbleDetector,
  ChapterContext,
  Cleaner,
  Letterer,
  OcrEngine,
  OcrResult,
  Page,
  PipelineResult,
  SeriesMemory,
  SeriesMemoryEntry,
  SeriesWarning,
  Translation,
  Translator,
  TranslatedPage,
  TranslateRequest,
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
  /** Mémoire de série par défaut, utilisée quand le contexte du chapitre n'en fournit pas. */
  series?: SeriesMemory;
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

/**
 * Traduction complète : toute région sans traduction exploitable (absente, invalide, doublon) est redemandée dans UN seul
 * appel groupé, limité à ces identifiants. Ce qui manque encore ensuite reste marqué `untranslated` (texte d'origine) :
 * jamais d'abandon silencieux. Une erreur du second appel laisse simplement les régions concernées non traduites.
 */
export async function translateComplete(translator: Translator, request: TranslateRequest): Promise<Translation[]> {
  const { items, context } = request;
  const first = await translator.translate(request);
  const byId = new Map(first.map((t) => [t.bubbleId, t]));
  const done = (t: Translation | undefined): boolean => t !== undefined && t.status !== 'untranslated';
  const missing = items.filter((i) => !done(byId.get(i.bubbleId)));
  if (missing.length > 0) {
    context.signal?.throwIfAborted();
    try {
      const again = await translator.translate({ ...request, items: missing });
      for (const t of again) if (done(t) && missing.some((m) => m.bubbleId === t.bubbleId)) byId.set(t.bubbleId, t);
    } catch (e) {
      if (context.signal?.aborted) throw e;
    }
  }
  // Ordre d'entrée conservé ; une région toujours sans traduction garde son texte d'origine.
  return items.map(
    (i): Translation => byId.get(i.bubbleId) ?? { bubbleId: i.bubbleId, text: i.text, targetLang: context.targetLang, status: 'untranslated' },
  );
}

/** Enchaîne détection → OCR → traduction → nettoyage → lettrage. */
export class StagedPipeline implements TranslationPipeline {
  constructor(
    private readonly stages: PipelineStages,
    private readonly options: PipelineOptions = {},
  ) {}

  async processPage(page: Page, inputContext: ChapterContext): Promise<PipelineResult> {
    const series = inputContext.series ?? this.options.series;
    const context: ChapterContext = series && !inputContext.series ? { ...inputContext, series } : inputContext;
    const { detector, ocr, translator, cleaner, letterer } = this.stages;
    const dirs = this.options.readingDirections;
    const hint = page.sourceLang ?? this.options.defaultSourceLang ?? 'ja';

    const signal = context.signal;
    const stage = signal ? { signal } : {};
    signal?.throwIfAborted();

    const detected = await detector.detect(page, stage);
    const mode = context.readingMode;
    let bubbles = sortReadingOrder(detected, pageReadingDirection(page, hint, mode, dirs));

    signal?.throwIfAborted();
    let ocrResults = await ocr.recognize(page, bubbles, stage);
    signal?.throwIfAborted();
    // La langue réellement lue peut changer le sens de lecture (ex. page déclarée ja mais en coréen).
    const actual = dominantLang(ocrResults);
    // Un sens imposé par l'utilisateur, ou une bande verticale (ttb), ne dépend pas de la langue lue.
    const langDriven = directionForMode(mode) === undefined && pageReadingDirection(page, hint, mode, dirs) !== 'ttb';
    if (langDriven && actual !== undefined && readingDirectionFor(actual, dirs) !== readingDirectionFor(hint, dirs)) {
      bubbles = sortReadingOrder(bubbles, readingDirectionFor(actual, dirs));
    }
    const rank = new Map(bubbles.map((b) => [b.id, b.readingOrder]));
    ocrResults = ocrResults
      .filter((r) => rank.has(r.bubbleId) && r.text.trim() !== '')
      .sort((a, b) => (rank.get(a.bubbleId) ?? 0) - (rank.get(b.bubbleId) ?? 0));

    // Mémoire de série : les confusions d'OCR proches d'un terme du glossaire sont rapprochées de ce terme (consigné dans `corrections`).
    if (series && ocrResults.length > 0) {
      const lang = dominantLang(ocrResults) ?? hint;
      const known = series.sourceTerms
        ? (await series.sourceTerms()).map((source): SeriesMemoryEntry => ({ source, target: '' }))
        : await series.recall({ sourceLang: lang, targetLang: context.targetLang, texts: ocrResults.map((r) => r.text) });
      ocrResults = snapOcrToGlossary(ocrResults, known);
      signal?.throwIfAborted();
    }

    const byBubble = new Map(bubbles.map((b) => [b.id, b]));
    const items = ocrResults.map((r) => {
      const b = byBubble.get(r.bubbleId);
      return {
        bubbleId: r.bubbleId,
        text: r.text,
        sourceLang: r.sourceLang,
        ...(b?.style ? { style: b.style } : {}),
        ...(b?.voice && b.voice !== 'normal' ? { voice: b.voice } : {}),
      };
    });
    // Région par région : un texte déjà dans la langue cible (ou illisible comme langue) n'est pas traduit, il reste tel quel dans l'image.
    const detectedById = new Map(ocrResults.map((r) => [r.bubbleId, r.detectedLang ?? r.sourceLang]));
    const keep = (id: string): Translation => ({ bubbleId: id, text: items.find((i) => i.bubbleId === id)?.text ?? '', targetLang: context.targetLang, status: 'untranslated' });
    const toTranslate = items.filter((i) => !isTargetLangTag(detectedById.get(i.bubbleId), context.targetLang));
    let translations: Translation[] = context.skipTranslation
      ? items.map((i) => keep(i.bubbleId))
      : ocrResults.length === 0
        ? []
        : await (async () => {
            const done = toTranslate.length === 0 ? [] : await translateComplete(translator, { page, items: toTranslate, context });
            const byId = new Map(done.map((t) => [t.bubbleId, t]));
            return items.map((i) => byId.get(i.bubbleId) ?? keep(i.bubbleId));
          })();

    signal?.throwIfAborted();

    let warnings: SeriesWarning[] | undefined;
    const isTranslated = (t: Translation): boolean => t.status !== 'untranslated';
    if (!context.skipTranslation && series?.enforce && translations.some(isTranslated)) {
      const sourceById = new Map(items.map((i) => [i.bubbleId, i]));
      const enforced = await series.enforce({
        targetLang: context.targetLang,
        items: translations.filter(isTranslated).flatMap((t) => {
          const src = sourceById.get(t.bubbleId);
          return src === undefined ? [] : [{ id: t.bubbleId, source: src.text, target: t.text }];
        }),
        retranslate: async (ids, hints) => {
          signal?.throwIfAborted();
          const wanted = new Set(ids);
          // Le traducteur reçoit les termes verrouillés comme glossaire prioritaire.
          const forced: SeriesMemory = {
            recall: async (q) => {
              const base = await series.recall(q);
              const known = new Set(hints.map((h) => h.source.toLowerCase()));
              return [...hints, ...base.filter((b) => !known.has(b.source.toLowerCase()))];
            },
          };
          const fresh = await translator.translate({
            page,
            items: items.filter((i) => wanted.has(i.bubbleId)),
            context: { ...context, series: forced },
          });
          return fresh.map((t) => ({ id: t.bubbleId, text: t.text }));
        },
      });
      signal?.throwIfAborted();
      const fixed = new Map(enforced.items.map((i) => [i.id, i.target]));
      translations = translations.map((t) => ({ ...t, text: fixed.get(t.bubbleId) ?? t.text }));
      warnings = enforced.warnings;
    }

    signal?.throwIfAborted();
    const cleaned = await cleaner.clean(page, bubbles, stage);
    signal?.throwIfAborted();
    const byId = new Map(bubbles.map((b) => [b.id, b]));
    // Une bulle non traduite garde son texte d'origine dans l'image : on ne la nettoie ni ne la reletter.
    const placements = translations.filter(isTranslated).flatMap((translation) => {
      const bubble = byId.get(translation.bubbleId);
      return bubble === undefined ? [] : [{ bubble, translation }];
    });
    const output = await letterer.letter(cleaned, placements, stage);
    signal?.throwIfAborted();

    return {
      pageIndex: page.index,
      bubbles,
      ocr: ocrResults,
      translations,
      output,
      ...(warnings ? { warnings } : {}),
    };
  }

  async processChapter(
    pages: Page[],
    options: Pick<ChapterContext, 'targetLang' | 'chapterId' | 'series' | 'signal' | 'readingMode'>,
  ): Promise<PipelineResult[]> {
    const previousPages: TranslatedPage[] = [];
    const results: PipelineResult[] = [];
    for (const page of pages) {
      options.signal?.throwIfAborted();
      // Copie : le contexte vu par une page ne change pas après coup.
      const context: ChapterContext = { ...options, previousPages: [...previousPages] };
      const result = await this.processPage(page, context);
      results.push(result);
      const sourceById = new Map(result.ocr.map((r) => [r.bubbleId, r]));
      previousPages.push({
        pageIndex: page.index,
        entries: result.translations.flatMap((t) => {
          const src = sourceById.get(t.bubbleId);
          return src === undefined || t.status === 'untranslated' ? [] : [{ source: src.text, translation: t.text, sourceLang: src.sourceLang }];
        }),
      });
    }
    return results;
  }
}
