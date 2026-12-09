import { mkdir, readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';
import type { Lang } from '../langs.js';
import type {
  Bubble,
  ChapterContext,
  CostReport,
  Page,
  PipelineResult,
  TargetLang,
  TranslatedPage,
  TranslationPipeline,
} from '../types.js';
import { FIXTURE_PAGES, OVERLAY_FIXTURES, overlayFixturePolygon } from './pages.js';
import { pngSize } from './png.js';

export interface TruthBubble {
  text: string;
  cx: number;
  cy: number;
  rx: number;
  ry: number;
}

export interface TruthPage {
  name: string;
  sourceLang: Lang;
  width: number;
  height: number;
  bubbles: TruthBubble[];
}

/** Vérité terrain (texte attendu par bulle et par langue source), dérivée des définitions de pages. */
export function fixtureTruth(): TruthPage[] {
  return FIXTURE_PAGES.map((p) => ({
    name: p.name,
    sourceLang: p.sourceLang,
    width: p.width,
    height: p.height,
    bubbles: p.bubbles.map((b) => ({ text: b.text, cx: b.cx, cy: b.cy, rx: b.rx, ry: b.ry })),
  }));
}

export interface OverlayTruth {
  name: string;
  sourceLang: Lang;
  width: number;
  height: number;
  style: 'thought';
  text: string;
  expectedFr: string;
  literalFr: string;
  bbox: { x: number; y: number; width: number; height: number };
  /** Contour de la bulle en pixels. */
  polygon: Array<{ x: number; y: number }>;
}

/** Vérité terrain des pages de qualité d'affichage (contour de la bulle, texte source, traduction attendue). */
export function overlayFixtureTruth(): OverlayTruth[] {
  return OVERLAY_FIXTURES.map((f) => {
    const polygon = overlayFixturePolygon(f);
    const xs = polygon.map((p) => p.x);
    const ys = polygon.map((p) => p.y);
    const x = Math.floor(Math.min(...xs));
    const y = Math.floor(Math.min(...ys));
    return {
      name: f.name,
      sourceLang: f.sourceLang,
      width: f.width,
      height: f.height,
      style: f.style,
      text: f.text,
      expectedFr: f.expectedFr,
      literalFr: f.literalFr,
      bbox: { x, y, width: Math.ceil(Math.max(...xs)) - x, height: Math.ceil(Math.max(...ys)) - y },
      polygon,
    };
  });
}

export async function writeFixtureTruth(fixturesDir: string): Promise<void> {
  await mkdir(fixturesDir, { recursive: true });
  await writeFile(path.join(fixturesDir, 'pages.json'), `${JSON.stringify(fixtureTruth(), null, 2)}\n`);
  for (const t of overlayFixtureTruth()) {
    await writeFile(path.join(fixturesDir, `${t.name}.json`), `${JSON.stringify(t, null, 2)}\n`);
  }
}

export interface LoadedFixture {
  truth: TruthPage;
  page: Page;
}

/** Charge les fixtures (dans l'ordre de `pages.json`, ou de `names` si fourni). */
export async function loadFixtures(fixturesDir: string, names?: string[]): Promise<LoadedFixture[]> {
  const all = JSON.parse(await readFile(path.join(fixturesDir, 'pages.json'), 'utf8')) as TruthPage[];
  let selected = all;
  if (names !== undefined) {
    const unknown = names.filter((n) => !all.some((t) => t.name === n));
    if (unknown.length > 0) {
      throw new Error(`Page(s) inconnue(s) : ${unknown.join(', ')} (disponibles : ${all.map((t) => t.name).join(', ')})`);
    }
    selected = all.filter((t) => names.includes(t.name));
  }
  return await Promise.all(
    selected.map(async (truth, index) => {
      const image = new Uint8Array(await readFile(path.join(fixturesDir, `${truth.name}.png`)));
      const page: Page = { index, image, mediaType: 'image/png', ...pngSize(image), sourceLang: truth.sourceLang };
      return { truth, page };
    }),
  );
}

export async function loadFixturePages(fixturesDir: string, names?: string[]): Promise<Page[]> {
  return (await loadFixtures(fixturesDir, names)).map((f) => f.page);
}

function levenshtein(a: string[], b: string[]): number {
  let prev = Array.from({ length: b.length + 1 }, (_, j) => j);
  for (let i = 1; i <= a.length; i++) {
    const cur = [i];
    for (let j = 1; j <= b.length; j++) {
      cur[j] = Math.min((prev[j] ?? 0) + 1, (cur[j - 1] ?? 0) + 1, (prev[j - 1] ?? 0) + (a[i - 1] === b[j - 1] ? 0 : 1));
    }
    prev = cur;
  }
  return prev[b.length] ?? 0;
}

/** Similarité 0..1 (1 − distance d'édition normalisée) après NFKC, minuscules, sans espaces. */
export function textSimilarity(expected: string, actual: string): number {
  const norm = (s: string): string[] => [...s.normalize('NFKC').toLowerCase().replace(/\s+/g, '')];
  const a = norm(expected);
  const b = norm(actual);
  const max = Math.max(a.length, b.length);
  if (max === 0) return 1;
  return Math.round((1 - levenshtein(a, b) / max) * 1000) / 1000;
}

export interface BubbleEvaluation {
  expectedIndex: number;
  expected: string;
  /** Bulle détectée la plus proche du centre attendu (absente si rien n'a été détecté pour cette bulle). */
  bubbleId: string | null;
  ocr: string;
  similarity: number;
}

/** Apparie chaque bulle attendue à la bulle détectée la plus proche (appariement glouton, un-pour-un). */
export function evaluatePage(truth: TruthPage, result: PipelineResult): BubbleEvaluation[] {
  const center = (b: Bubble): [number, number] => [b.bbox.x + b.bbox.width / 2, b.bbox.y + b.bbox.height / 2];
  const pairs: Array<{ e: number; bubble: Bubble; d: number }> = [];
  truth.bubbles.forEach((t, e) => {
    for (const bubble of result.bubbles) {
      const [x, y] = center(bubble);
      pairs.push({ e, bubble, d: Math.hypot(x - t.cx, y - t.cy) });
    }
  });
  pairs.sort((p, q) => p.d - q.d);
  const matched = new Map<number, Bubble>();
  const used = new Set<string>();
  for (const p of pairs) {
    if (matched.has(p.e) || used.has(p.bubble.id)) continue;
    matched.set(p.e, p.bubble);
    used.add(p.bubble.id);
  }
  const ocrById = new Map(result.ocr.map((o) => [o.bubbleId, o.text]));
  return truth.bubbles.map((t, e) => {
    const bubble = matched.get(e);
    const ocr = bubble ? (ocrById.get(bubble.id) ?? '') : '';
    return { expectedIndex: e, expected: t.text, bubbleId: bubble?.id ?? null, ocr, similarity: textSimilarity(t.text, ocr) };
  });
}

/** Cumule les coûts rapportés par les adaptateurs ; `take()` renvoie ceux de la page en cours. */
export class CostMeter {
  private pending: CostReport[] = [];
  private total = 0;

  readonly onCost = (report: CostReport): void => {
    this.pending.push(report);
    this.total += report.costMicroEur;
  };

  get totalMicroEur(): number {
    return this.total;
  }

  take(): CostReport[] {
    const out = this.pending;
    this.pending = [];
    return out;
  }
}

export interface PageUsage {
  calls: number;
  inputTokens: number;
  outputTokens: number;
  costMicroEur: number;
}

function sumUsage(reports: CostReport[]): PageUsage {
  return {
    calls: reports.length,
    inputTokens: reports.reduce((n, r) => n + r.inputUnits, 0),
    outputTokens: reports.reduce((n, r) => n + r.outputUnits, 0),
    costMicroEur: reports.reduce((n, r) => n + r.costMicroEur, 0),
  };
}

/** Résultat sérialisable : sans octets d'image. */
export function toSnapshot(result: PipelineResult, name: string): Record<string, unknown> {
  const { output, ...rest } = result;
  return { name, ...rest, output: { width: output.width, height: output.height, mediaType: output.mediaType } };
}

export interface SnapshotOptions {
  fixturesDir: string;
  resultsDir: string;
  pipeline: TranslationPipeline;
  targetLang: TargetLang;
  /** Suffixe du fichier de résultats (ex. `fake`, `anthropic`). */
  label: string;
  /** Sous-ensemble de pages (noms de `pages.json`) ; défaut : toutes. */
  pages?: string[];
  /** Plafond de coût cumulé : on s'arrête avant la page suivante dès qu'il est dépassé. */
  maxCostMicroEur?: number;
  /** Compteur branché sur `onCost` du pipeline (sans lui, les coûts valent 0). */
  meter?: CostMeter;
}

export interface SnapshotReport {
  file: string;
  totals: PageUsage & { pages: number; meanSimilarity: number };
  skipped: string[];
  error?: string;
}

/**
 * Passe les fixtures dans le pipeline page par page (contexte de chapitre propagé), puis sauvegarde
 * `results/<label>-<lang>.json` : bulles détectées, OCR vs attendu, traduction, tokens et coût par page, total.
 * Une erreur de page n'efface pas les pages déjà traitées : elle est consignée et le run s'arrête.
 */
export async function runSnapshot(options: SnapshotOptions): Promise<SnapshotReport> {
  const fixtures = await loadFixtures(options.fixturesDir, options.pages);
  const meter = options.meter ?? new CostMeter();
  const cap = options.maxCostMicroEur;
  const previousPages: TranslatedPage[] = [];
  const pages: Array<Record<string, unknown>> = [];
  const allReports: CostReport[] = [];
  const similarities: number[] = [];
  const skipped: string[] = [];
  let error: string | undefined;

  for (const [i, { truth, page }] of fixtures.entries()) {
    if (cap !== undefined && meter.totalMicroEur > cap) {
      skipped.push(...fixtures.slice(i).map((f) => f.truth.name));
      break;
    }
    const context: ChapterContext = { targetLang: options.targetLang, chapterId: 'fixtures', previousPages: [...previousPages] };
    try {
      const result = await options.pipeline.processPage(page, context);
      const reports = meter.take();
      allReports.push(...reports);
      const evaluation = evaluatePage(truth, result);
      similarities.push(...evaluation.map((e) => e.similarity));
      const sourceById = new Map(result.ocr.map((r) => [r.bubbleId, r]));
      previousPages.push({
        pageIndex: page.index,
        entries: result.translations.flatMap((t) => {
          const src = sourceById.get(t.bubbleId);
          return src === undefined ? [] : [{ source: src.text, translation: t.text, sourceLang: src.sourceLang }];
        }),
      });
      pages.push({
        ...toSnapshot(result, truth.name),
        sourceLang: truth.sourceLang,
        detectedBubbles: result.bubbles.length,
        expectedBubbles: truth.bubbles.length,
        evaluation,
        usage: sumUsage(reports),
      });
    } catch (e) {
      const reports = meter.take();
      allReports.push(...reports);
      error = `${truth.name} : ${e instanceof Error ? e.message : String(e)}`;
      pages.push({ name: truth.name, sourceLang: truth.sourceLang, error, usage: sumUsage(reports) });
      skipped.push(...fixtures.slice(i + 1).map((f) => f.truth.name));
      break;
    }
  }

  const mean =
    similarities.length === 0 ? 0 : Math.round((similarities.reduce((a, b) => a + b, 0) / similarities.length) * 1000) / 1000;
  const totals = { pages: pages.length, ...sumUsage(allReports), meanSimilarity: mean };
  const models = [...new Set(allReports.map((r) => r.model))];
  const body = {
    pipeline: options.label,
    targetLang: options.targetLang,
    ...(models.length > 0 ? { models } : {}),
    ...(cap !== undefined ? { maxCostMicroEur: cap } : {}),
    totals,
    ...(skipped.length > 0 ? { skipped } : {}),
    pages,
  };
  await mkdir(options.resultsDir, { recursive: true });
  const file = path.join(options.resultsDir, `${options.label}-${options.targetLang}.json`);
  await writeFile(file, `${JSON.stringify(body, null, 2)}\n`);
  return { file, totals, skipped, ...(error !== undefined ? { error } : {}) };
}
