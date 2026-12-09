import { mkdir, readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';
import {
  CostMeter,
  createPipeline,
  pngSize,
  resolvePricing,
  selectModel,
  tierOf,
  DEFAULT_MODEL_ROUTING,
  type ModelRouting,
  PRICING_SOURCE_DATE,
  type ChapterContext,
  type CostReport,
  type MessagesClient,
  type Page,
  type Pricing,
  type SeriesMemory,
  type TargetLanguageCode,
  type TranslatedPage,
} from '@manga/pipeline';
import { InMemorySeriesMemoryStore, SeriesMemoryService, parseGlossaryEntry } from '@manga/series-memory';
import { CHARACTERS, GLOSSARY, SERIES_ID, TARGET_LANG, TRIAL_CHAPTERS, type TruthChapter } from './chapters.js';
import { assertWithinCap, costMicroEur, guardClient } from './guard.js';
import { computeVerdict, type TrialChapterResult, type TrialPage, type Verdict } from './verdict.js';

export interface Usage {
  calls: number;
  inputTokens: number;
  outputTokens: number;
  costMicroEur: number;
}

export interface TrialChapterReport extends TrialChapterResult {
  usage: Usage;
  error?: string;
}

export interface TrialReport {
  trial: 'memory-trial';
  targetLang: string;
  tier?: string;
  model: string;
  pricing: Pricing & { sourceDate: string };
  maxCostMicroEur: number;
  /** Estimation faite avant le premier appel. */
  estimate: RunEstimate;
  totals: Usage & { pages: number };
  chapters: TrialChapterReport[];
  skipped: string[];
  error?: string;
  verdict: Verdict;
}

export interface RunEstimate {
  calls: number;
  inputTokens: number;
  outputTokens: number;
  costMicroEur: number;
}

export interface TrialOptions {
  fixturesDir: string;
  /** Fichier JSON de résultats (`fixtures/results/memory-trial.json`). */
  resultsFile: string;
  /** Client fournisseur (le vrai SDK en production, un mock en test). Jamais la clé. */
  client: MessagesClient;
  model?: string;
  /** Langue cible (défaut `fr`) : choisit le modèle par palier si `model` est absent. */
  targetLang?: TargetLanguageCode;
  modelRouting?: ModelRouting;
  /** Plafond de coût en micro-EUR (1 EUR = 1 000 000). */
  maxCostMicroEur: number;
  /** Valeurs sensibles à masquer dans les messages d'erreur écrits (la clé). */
  secrets?: string[];
  /** Tarif ; défaut : grille `pricing.ts` du modèle. */
  pricing?: Pricing;
}

/** Charge les chapitres de test (`chapters.json` + PNG). */
export async function loadTrialChapters(fixturesDir: string): Promise<Array<{ chapterId: string; pages: Array<{ name: string; page: Page }> }>> {
  const truth = JSON.parse(await readFile(path.join(fixturesDir, 'chapters.json'), 'utf8')) as TruthChapter[];
  return await Promise.all(
    truth.map(async (c) => ({
      chapterId: c.chapterId,
      pages: await Promise.all(
        c.pages.map(async (p, index) => {
          const image = new Uint8Array(await readFile(path.join(fixturesDir, `${p.name}.png`)));
          const page: Page = { index, image, mediaType: 'image/png', ...pngSize(image), sourceLang: p.sourceLang };
          return { name: p.name, page };
        }),
      ),
    })),
  );
}

/**
 * Estimation approximative (heuristique, sans appel réseau) : par page, 1 appel vision (image ~ w*h/750 tokens,
 * consigne ~ 450, ~ 40 tokens de sortie par bulle ×3 + JSON) et 1 appel de traduction (consigne + contexte
 * croissant + mémoire, ~ 30 tokens de sortie par bulle). Sert de garde-fou avant le premier appel.
 */
export function estimateRun(pages: Array<{ page: Page }[]>, pricing: Pricing): RunEstimate {
  let input = 0;
  let output = 0;
  let calls = 0;
  for (const chapter of pages) {
    chapter.forEach(({ page }, i) => {
      input += Math.min(1600, Math.ceil((page.width * page.height) / 750)) + 450; // vision
      output += 3 * 40 + 60;
      input += 600 + 250 * i + 3 * 40 + 300; // traduction : consigne, contexte, bulles, mémoire rappelée
      output += 3 * 30 + 40;
      calls += 2;
    });
  }
  return { calls, inputTokens: input, outputTokens: output, costMicroEur: costMicroEur(input, output, pricing) };
}

function sum(reports: CostReport[]): Usage {
  return {
    calls: reports.length,
    inputTokens: reports.reduce((n, r) => n + r.inputUnits, 0),
    outputTokens: reports.reduce((n, r) => n + r.outputUnits, 0),
    costMicroEur: reports.reduce((n, r) => n + r.costMicroEur, 0),
  };
}

function redact(message: string, secrets: string[]): string {
  let out = message;
  for (const s of secrets) if (s.length >= 8) out = out.split(s).join('***');
  return out.replace(/sk-[A-Za-z0-9_-]{8,}/g, '***');
}

/**
 * Traduit les 3 chapitres dans l'ordre, en un seul passage et sans réessai, avec contexte de chapitre et
 * mémoire de série (rappel seul : AUCUNE correction automatique, pour mesurer ce que la mémoire apporte
 * réellement). Écrit `resultsFile` même en cas d'arrêt (erreur ou plafond de coût).
 */
export async function runMemoryTrial(options: TrialOptions): Promise<TrialReport> {
  const targetLang = options.targetLang ?? TARGET_LANG;
  const routing = options.modelRouting ?? DEFAULT_MODEL_ROUTING;
  const model = options.model ?? selectModel(targetLang, routing).model;
  const pricing = options.pricing ?? resolvePricing(model);
  const secrets = options.secrets ?? [];
  const chapters = await loadTrialChapters(options.fixturesDir);
  const chapterIds = chapters.map((c) => c.chapterId);

  const store = new InMemorySeriesMemoryStore();
  await store.upsertSeries({ id: SERIES_ID, name: 'Essai mémoire de série', sourceLang: 'ja' });
  for (const c of CHARACTERS) await store.upsertCharacter(c);
  for (const g of GLOSSARY) await store.upsertGlossaryEntry(g);
  const service = new SeriesMemoryService({ store, seriesId: SERIES_ID });
  const glossary = await store.listGlossary(SERIES_ID);
  // Rappel seul (pas de `enforce`) : le pipeline ne re-traduit jamais, donc aucun appel caché.
  const series: SeriesMemory = { recall: (q) => service.recall(q) };

  const meter = new CostMeter();
  const guarded = guardClient({
    inner: options.client,
    pricing,
    capMicroEur: options.maxCostMicroEur,
    spentMicroEur: () => meter.totalMicroEur,
  });
  const pipeline = createPipeline({
    mode: 'real',
    client: guarded,
    model,
    targetLang,
    modelRouting: routing,
    pricing,
    onCost: meter.onCost,
    series,
  });

  const estimate = estimateRun(
    chapters.map((c) => c.pages),
    pricing,
  );
  const reports: TrialChapterReport[] = [];
  const skipped: string[] = [];
  const allCosts: CostReport[] = [];
  let error: string | undefined;

  if (estimate.costMicroEur > options.maxCostMicroEur) {
    error = `Abandon avant appel : estimation ${estimate.costMicroEur} micro-EUR > plafond ${options.maxCostMicroEur} micro-EUR`;
    skipped.push(...chapters.flatMap((c) => c.pages.map((p) => p.name)));
  } else {
    outer: for (const [ci, chapter] of chapters.entries()) {
      const previousPages: TranslatedPage[] = [];
      const done: TrialPage[] = [];
      let chapterError: string | undefined;
      for (const [pi, { name, page }] of chapter.pages.entries()) {
        const context: ChapterContext = { targetLang, chapterId: chapter.chapterId, previousPages: [...previousPages], series };
        try {
          const result = await pipeline.processPage(page, context);
          const sourceById = new Map(result.ocr.map((r) => [r.bubbleId, r]));
          const bubbles = result.translations.flatMap((t) => {
            const src = sourceById.get(t.bubbleId);
            return src === undefined ? [] : [{ bubbleId: t.bubbleId, source: src.text, translation: t.text }];
          });
          previousPages.push({
            pageIndex: page.index,
            entries: bubbles.map((b) => ({ source: b.source, translation: b.translation, sourceLang: sourceById.get(b.bubbleId)?.sourceLang ?? 'ja' })),
          });
          done.push({ name, pageIndex: page.index, bubbles });
          assertWithinCap(meter.totalMicroEur, options.maxCostMicroEur);
        } catch (e) {
          chapterError = `${name} : ${redact(e instanceof Error ? e.message : String(e), secrets)}`;
          error = chapterError;
          skipped.push(...chapter.pages.slice(pi + 1).map((p) => p.name), ...chapters.slice(ci + 1).flatMap((c) => c.pages.map((p) => p.name)));
          break;
        }
      }
      const costs = meter.take();
      allCosts.push(...costs);
      reports.push({ chapterId: chapter.chapterId, pages: done, usage: sum(costs), ...(chapterError !== undefined ? { error: chapterError } : {}) });
      if (chapterError !== undefined) break outer;
    }
  }

  const verdict = await computeVerdict(glossary, targetLang, reports, chapterIds);
  const totals = { ...sum(allCosts), pages: reports.reduce((n, r) => n + r.pages.length, 0) };
  const report: TrialReport = {
    trial: 'memory-trial',
    targetLang,
    tier: tierOf(targetLang),
    model,
    pricing: { ...pricing, sourceDate: PRICING_SOURCE_DATE },
    maxCostMicroEur: options.maxCostMicroEur,
    estimate,
    totals,
    chapters: reports,
    skipped,
    ...(error !== undefined ? { error } : {}),
    verdict,
  };
  await mkdir(path.dirname(options.resultsFile), { recursive: true });
  await writeFile(options.resultsFile, `${JSON.stringify(report, null, 2)}\n`);
  return report;
}

/**
 * Rejoue le verdict à partir d'un JSON de résultats déjà enregistré (essai réel ou mock) : aucun appel réseau,
 * seulement le glossaire du projet et `ConsistencyChecker`. Les tests s'en servent pour valider le JSON réel.
 */
export async function replayVerdict(report: Pick<TrialReport, 'chapters' | 'targetLang'>): Promise<Verdict> {
  return await computeVerdict(
    GLOSSARY.map((g) => parseGlossaryEntry(g)),
    report.targetLang,
    report.chapters,
    TRIAL_CHAPTERS.map((c) => c.chapterId),
  );
}
