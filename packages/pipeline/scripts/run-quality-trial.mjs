#!/usr/bin/env node
// Essai RÉEL du pipeline (Haiku) sur les 10 pages synthétiques « qualité » (fixtures/quality, CC0) : détection, OCR, voix, boîtes
// serrées, complétude de la traduction, puis rendu « original | résultat » avec le nettoyage et le lettrage de l'extension.
//
//   env -u ANTHROPIC_BASE_URL node packages/pipeline/scripts/run-quality-trial.mjs     (clé : CLAUDE_API_KEY, repli ANTHROPIC_API_KEY)
//
// Prérequis : `npm run build -w @manga/shared -w @manga/lettering -w @manga/client-core -w @manga/pipeline`.
// Budget : plafond DUR de 80 000 micro-EUR (0,08 €) pour l'ensemble ; avant chaque page, on projette le coût (estimation prudente)
// et on s'arrête sans appeler si cumul + projection dépassent le plafond. Aucune relance du SDK (maxRetries 0) : la seule
// relance est celle du pipeline (traduction des régions manquantes). La clé vient de l'environnement ; elle n'est ni affichée,
// ni journalisée, ni écrite. Résultats committés : scores et coûts uniquement (fixtures/results/quality-haiku.json).
// Images (non committées) : OUT_DIR (défaut : ./quality306-out), une par page. QUALITY_CACHE=1 : rendu seul à partir des
// résultats déjà enregistrés dans OUT_DIR (aucun appel, aucune écriture des scores committés si OUT_JSON est défini).
import { readFile, writeFile, mkdir } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createPipeline, parseModelRouting, resolvePricing, CostMeter } from '@manga/pipeline';
import { renderLocalized, writeSideBySide, loadPanel, specFromPixels } from './quality-render.mjs';

const HARD_CAP_MICRO_EUR = 80_000;
const BASE_URL = 'https://api.anthropic.com';
const TARGET = 'fr';
const IOU_MIN = 0.3;
const here = path.dirname(fileURLToPath(import.meta.url));
const fixturesDir = path.join(here, '..', 'fixtures');
const qualityDir = path.join(fixturesDir, 'quality');
const OUT = process.env.OUT_JSON || path.join(fixturesDir, 'results', 'quality-haiku.json');
const IMG_DIR = process.env.OUT_DIR || path.join(process.cwd(), 'quality306-out');

const key = (process.env.CLAUDE_API_KEY || process.env.ANTHROPIC_API_KEY || '').trim();
if (key === '') {
  console.error('Clé absente (CLAUDE_API_KEY ou ANTHROPIC_API_KEY)');
  process.exit(2);
}
if (process.env.ANTHROPIC_BASE_URL) {
  console.error('Lancez avec `env -u ANTHROPIC_BASE_URL` (base https://api.anthropic.com).');
  process.exit(2);
}

const routing = parseModelRouting(process.env);
const model = routing.beta;
const pricing = resolvePricing(model);
const meter = new CostMeter();
const pipeline = createPipeline({ mode: 'real', anthropicApiKey: key, baseUrl: BASE_URL, maxRetries: 0, targetLang: 'es', modelRouting: routing, model, onCost: meter.onCost });

/** Estimation prudente (x1,5) du coût d'une page : vision + traduction (+ relance éventuelle), 10 régions supposées. */
function projectMicroEur(width, height) {
  const n = 10;
  const input = Math.min(1600, Math.ceil((width * height) / 750)) + 900 + 2 * (600 + n * 40 + 300);
  const output = 700 + 2 * (n * 40 + 60);
  return Math.ceil(1.5 * ((input * pricing.inputMicroEurPerMTok + output * pricing.outputMicroEurPerMTok) / 1_000_000));
}

// ---------------------------------------------------------------------------------------------------------------------
// Mesures

const area = (b) => Math.max(0, b.width) * Math.max(0, b.height);
function inter(a, b) {
  const x0 = Math.max(a.x, b.x);
  const y0 = Math.max(a.y, b.y);
  const x1 = Math.min(a.x + a.width, b.x + b.width);
  const y1 = Math.min(a.y + a.height, b.y + b.height);
  return Math.max(0, x1 - x0) * Math.max(0, y1 - y0);
}
const iou = (a, b) => {
  const i = inter(a, b);
  const u = area(a) + area(b) - i;
  return u > 0 ? i / u : 0;
};
const norm = (s) => s.normalize('NFKC').toLowerCase().replace(/[\s\p{P}\p{S}]+/gu, '');
/** Similarité de texte (1 - distance de Levenshtein normalisée). */
function similarity(a, b) {
  const x = [...norm(a)];
  const y = [...norm(b)];
  if (x.length === 0 && y.length === 0) return 1;
  const prev = Array.from({ length: y.length + 1 }, (_, j) => j);
  for (let i = 1; i <= x.length; i++) {
    let diag = prev[0];
    prev[0] = i;
    for (let j = 1; j <= y.length; j++) {
      const tmp = prev[j];
      prev[j] = Math.min(prev[j] + 1, prev[j - 1] + 1, diag + (x[i - 1] === y[j - 1] ? 0 : 1));
      diag = tmp;
    }
  }
  return 1 - prev[y.length] / Math.max(x.length, y.length);
}
const kindGroup = (k) => (k === 'sfx' || k === 'free_text' ? 'on-art' : (k ?? 'bubble'));
const mean = (xs) => (xs.length === 0 ? null : Math.round((xs.reduce((a, b) => a + b, 0) / xs.length) * 1000) / 1000);
const ratio = (n, d) => (d === 0 ? null : Math.round((n / d) * 1000) / 1000);

/** Appariement glouton un-pour-un (IoU de la bulle ou de la boîte de texte >= IOU_MIN). */
function match(truthRegions, detected) {
  const pairs = [];
  truthRegions.forEach((t, i) =>
    detected.forEach((d, j) => {
      const s = Math.max(iou(d.bbox, t.bbox), d.textBox ? iou(d.textBox, t.textBox) : 0);
      if (s >= IOU_MIN) pairs.push({ i, j, s });
    }),
  );
  pairs.sort((a, b) => b.s - a.s);
  const usedT = new Set();
  const usedD = new Set();
  const out = [];
  for (const p of pairs) {
    if (usedT.has(p.i) || usedD.has(p.j)) continue;
    usedT.add(p.i);
    usedD.add(p.j);
    out.push(p);
  }
  return out;
}

// ---------------------------------------------------------------------------------------------------------------------

const truthAll = JSON.parse(await readFile(path.join(qualityDir, 'quality.json'), 'utf8'));
await mkdir(IMG_DIR, { recursive: true });
let totalMicro = 0;
let stopped;
const pageRows = [];

for (const t of truthAll) {
  const file = path.join(qualityDir, `${t.name}.webp`);
  const bytes = await readFile(file);
  const page = { index: 0, image: new Uint8Array(bytes), mediaType: 'image/webp', width: t.width, height: t.height };
  const projected = process.env.QUALITY_CACHE === '1' ? 0 : projectMicroEur(t.width, t.height);
  if (stopped || totalMicro + projected > HARD_CAP_MICRO_EUR) {
    stopped ??= `${t.name} : plafond ${HARD_CAP_MICRO_EUR} µ€ — cumul ${totalMicro} + projection ${projected} dépassent ; aucun appel`;
    pageRows.push({ name: t.name, processed: false });
    continue;
  }
  let res;
  let error;
  const cacheFile = path.join(IMG_DIR, `${t.name}.result.json`);
  if (process.env.QUALITY_CACHE === '1') {
    // Mode rendu seul (zéro appel) : rejoue une détection déjà obtenue lors d'un essai réel (OUT_DIR).
    try {
      res = JSON.parse(await readFile(cacheFile, 'utf8'));
    } catch {
      error = 'pas de résultat en cache';
    }
  } else {
    try {
      res = await pipeline.processPage(page, { targetLang: TARGET, chapterId: t.name, previousPages: [] });
      await writeFile(cacheFile, JSON.stringify(res));
    } catch (e) {
      error = e instanceof Error ? e.message : String(e);
    }
  }
  const reports = meter.take();
  const usage = {
    calls: reports.length,
    inputTokens: reports.reduce((n, r) => n + r.inputUnits, 0),
    outputTokens: reports.reduce((n, r) => n + r.outputUnits, 0),
    costMicroEur: reports.reduce((n, r) => n + r.costMicroEur, 0),
  };
  totalMicro += usage.costMicroEur;
  if (!res) {
    // Une page en erreur (sortie du modèle inexploitable) est comptée comme non traitée ; les suivantes continuent.
    pageRows.push({ name: t.name, processed: false, error: error?.split('\n')[0]?.slice(0, 160), usage });
    continue;
  }

  const ocrById = new Map(res.ocr.map((o) => [o.bubbleId, o]));
  const trById = new Map(res.translations.map((x) => [x.bubbleId, x]));
  const detected = res.bubbles.map((b) => ({ ...b, ocr: ocrById.get(b.id)?.text ?? '', translation: trById.get(b.id) }));
  const pairs = match(t.regions, detected);
  const rows = pairs.map((p) => ({ truth: t.regions[p.i], det: detected[p.j], score: p.s }));
  const translated = detected.filter((d) => d.translation && d.translation.status !== 'untranslated').length;
  const withText = detected.filter((d) => d.ocr.trim() !== '').length;
  pageRows.push({
    name: t.name,
    processed: true,
    expected: t.regions.length,
    detected: detected.length,
    matched: pairs.length,
    recall: ratio(pairs.length, t.regions.length),
    precision: ratio(pairs.length, detected.length),
    // Une page sans texte doit rendre zéro région.
    noTextOk: t.regions.length === 0 ? detected.length === 0 : undefined,
    voiceOk: rows.filter((r) => (r.det.voice ?? 'normal') === r.truth.voice).length,
    kindOk: rows.filter((r) => kindGroup(r.det.kind) === kindGroup(r.truth.kind)).length,
    shapeOk: rows.filter((r) => (r.det.shape ?? 'none') === r.truth.shape || (r.det.shape === 'cloud' && r.truth.shape === 'jagged')).length,
    orientationOk: rows.filter((r) => (r.det.orientation ?? 'horizontal') === r.truth.dir).length,
    textBoxCoverage: mean(rows.map((r) => inter(r.det.textBox ?? r.det.bbox, r.truth.textBox) / area(r.truth.textBox))),
    textBoxIoU: mean(rows.filter((r) => r.det.textBox).map((r) => iou(r.det.textBox, r.truth.textBox))),
    hasTextBox: rows.filter((r) => r.det.textBox).length,
    ocrSimilarity: mean(rows.map((r) => similarity(r.det.ocr, r.truth.text))),
    translated,
    untranslated: detected.length - translated,
    withText,
    usage,
  });

  // Rendu « original | résultat » : nettoyage + lettrage de l'extension sur la détection réelle.
  const specs = detected
    .filter((d) => d.translation && d.translation.status !== 'untranslated')
    .map((d) => specFromPixels(d, d.translation.text, { width: t.width, height: t.height }, d.ocr));
  const { canvas } = await renderLocalized(bytes, specs, { lang: TARGET });
  await writeSideBySide([await loadPanel(file), canvas], path.join(IMG_DIR, `${t.name}.webp`));
}

// Scores globaux (sur les pages traitées).
const done = pageRows.filter((p) => p.processed);
const sum = (k) => done.reduce((n, p) => n + (p[k] ?? 0), 0);
const matched = sum('matched');
const scores = {
  pagesProcessed: done.length,
  detectionRecall: ratio(matched, sum('expected')),
  detectionPrecision: ratio(matched, sum('detected')),
  voiceAccuracy: ratio(sum('voiceOk'), matched),
  kindAccuracy: ratio(sum('kindOk'), matched),
  shapeAccuracy: ratio(sum('shapeOk'), matched),
  orientationAccuracy: ratio(sum('orientationOk'), matched),
  textBoxReturned: ratio(sum('hasTextBox'), matched),
  textBoxCoverage: mean(done.filter((p) => p.textBoxCoverage !== null).map((p) => p.textBoxCoverage)),
  textBoxIoU: mean(done.filter((p) => p.textBoxIoU !== null).map((p) => p.textBoxIoU)),
  ocrSimilarity: mean(done.filter((p) => p.ocrSimilarity !== null).map((p) => p.ocrSimilarity)),
  completeness: ratio(sum('translated'), sum('detected')),
  noTextPageOk: done.find((p) => p.noTextOk !== undefined)?.noTextOk ?? null,
};
const body = {
  trial: 'quality-haiku',
  date: new Date().toISOString().slice(0, 10),
  targetLang: TARGET,
  model,
  effort: routing.effortBeta,
  maxRetries: 0,
  iouMin: IOU_MIN,
  hardCapMicroEur: HARD_CAP_MICRO_EUR,
  totals: {
    calls: pageRows.reduce((n, p) => n + (p.usage?.calls ?? 0), 0),
    inputTokens: pageRows.reduce((n, p) => n + (p.usage?.inputTokens ?? 0), 0),
    outputTokens: pageRows.reduce((n, p) => n + (p.usage?.outputTokens ?? 0), 0),
    costMicroEur: totalMicro,
  },
  scores,
  ...(stopped ? { stopped } : {}),
  pages: pageRows,
};
await mkdir(path.dirname(OUT), { recursive: true });
await writeFile(OUT, `${JSON.stringify(body, null, 2)}\n`);
console.log(`Écrit ${OUT} : ${body.totals.calls} appel(s), ${totalMicro} µ€${stopped ? ` — ARRÊT : ${stopped}` : ''}`);
console.log(JSON.stringify(scores));
if (stopped) process.exitCode = 1;
