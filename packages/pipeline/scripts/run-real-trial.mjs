#!/usr/bin/env node
// Essai RÉEL (Haiku) du pipeline complet sur de longues bandes verticales découpées en tranches, comme l'extension : mêmes tranches
// (`prepareStrip`), les N premières seulement, contexte de série optionnel, fusion des tranches (`mergeTileBubbles`). Les pages et les
// résultats restent hors dépôt (pages sous droits : jamais committées) ; seul ce script l'est.
//
//   env -u ANTHROPIC_BASE_URL node packages/pipeline/scripts/run-real-trial.mjs <dataDir> <label> <targetLang> <ctxFile|none> <id,id,...> [maxTiles]
//
// <dataDir>/pages/<id>.png + <dataDir>/pages/pages.json ([{ id, lang, width, height }]) ; résultats : <dataDir>/results307/<label>.json.
// Budget : plafond DUR cumulé HARD_CAP_MICRO_EUR (défaut 60 000 µ€ = 0,06 €), suivi dans <dataDir>/results307/spend.json ; avant chaque
// tranche on projette le coût (estimation prudente) et on s'arrête sans appeler si cumul + projection dépassent le plafond.
// RESULTS_DIR (défaut results307) change le dossier de résultats ; chaque tranche obtenue est mise en cache (<résultats>/tiles/<label>/) : une relance rejoue sans appel ni coût.
// Aucune relance du SDK (maxRetries 0). La clé (CLAUDE_API_KEY, repli ANTHROPIC_API_KEY) n'est ni affichée ni écrite.
import { readFile, writeFile, mkdir } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import { Blob } from 'node:buffer';
import path from 'node:path';
import sharp from 'sharp';
import { createPipeline, parseModelRouting, resolvePricing, CostMeter } from '@manga/pipeline';
import { prepareStrip, mergeTileBubbles, DEFAULT_MAX_IMAGE_LONG_SIDE } from '@manga/client-core';

const [dataDir, label, TARGET, ctxFile, pageList, maxTilesArg] = process.argv.slice(2);
if (!dataDir || !label || !TARGET || !ctxFile || !pageList) {
  console.error('usage : run-real-trial.mjs <dataDir> <label> <targetLang> <ctxFile|none> <id,id,...> [maxTiles]');
  process.exit(2);
}
const CAP = Number(process.env.HARD_CAP_MICRO_EUR ?? 60_000);
const MAX_TILES = Number(maxTilesArg ?? 2);
const key = (process.env.CLAUDE_API_KEY || process.env.ANTHROPIC_API_KEY || '').trim();
if (!key) {
  console.error('Clé absente (CLAUDE_API_KEY ou ANTHROPIC_API_KEY)');
  process.exit(2);
}
if (process.env.ANTHROPIC_BASE_URL && process.env.ANTHROPIC_BASE_URL !== 'https://api.anthropic.com') {
  console.error('Lancez avec `env -u ANTHROPIC_BASE_URL` (base https://api.anthropic.com).');
  process.exit(2);
}

const routing = parseModelRouting(process.env);
const model = routing.beta;
const pricing = resolvePricing(model);
const meter = new CostMeter();
const pipeline = createPipeline({ mode: 'real', anthropicApiKey: key, baseUrl: 'https://api.anthropic.com', maxRetries: 0, targetLang: 'es', modelRouting: routing, model, onCost: meter.onCost });

const resultsDir = path.join(dataDir, process.env.RESULTS_DIR ?? 'results307');
// Cache par tranche : une relance rejoue les tranches déjà obtenues sans appel ni coût.
const tilesDir = path.join(resultsDir, 'tiles', label);
await mkdir(tilesDir, { recursive: true });
await mkdir(resultsDir, { recursive: true });
const spendPath = path.join(resultsDir, 'spend.json');
const spend = existsSync(spendPath) ? JSON.parse(await readFile(spendPath, 'utf8')) : { totalMicroEur: 0, runs: [] };

/** Estimation prudente (x1,5) du coût d'une tranche : vision + traduction + relance de complétude éventuelle. */
function projectMicroEur(width, height) {
  const n = 10;
  const input = Math.min(1600, Math.ceil((width * height) / 750)) + 900 + 2 * (600 + n * 40 + 300);
  const output = 700 + 2 * (n * 40 + 60);
  return Math.ceil(1.5 * ((input * pricing.inputMicroEurPerMTok + output * pricing.outputMicroEurPerMTok) / 1_000_000));
}

const rasterizer = {
  async decode(img) {
    const m = await sharp(Buffer.from(img.data, 'base64')).metadata();
    return { width: m.width, height: m.height };
  },
  async encode(img, size, types, crop) {
    let s = sharp(Buffer.from(img.data, 'base64'));
    if (crop) s = s.extract({ left: crop.x, top: crop.y, width: crop.width, height: crop.height });
    s = s.resize(size.width, size.height);
    return Promise.all(
      types.map(async (t) => {
        const q = Math.round((t.quality ?? 0.9) * 100);
        const f = t.type === 'image/webp' ? s.clone().webp({ quality: q }) : t.type === 'image/jpeg' ? s.clone().jpeg({ quality: q }) : s.clone().png();
        return { blob: new Blob([await f.toBuffer()], { type: t.type }) };
      }),
    );
  },
  async toBase64(blob) {
    return Buffer.from(await blob.arrayBuffer()).toString('base64');
  },
};

let series;
if (ctxFile !== 'none') {
  const mem = JSON.parse(await readFile(ctxFile, 'utf8'));
  series = { recall: async () => mem };
}

const rel = (r, w, h) => ({ x: r.x / w, y: r.y / h, w: r.width / w, h: r.height / h });
const pages = JSON.parse(await readFile(path.join(dataDir, 'pages', 'pages.json'), 'utf8'));
const out = { label, targetLang: TARGET, model, withContext: !!series, pages: [] };
let stopped;
for (const id of pageList.split(',')) {
  const meta = pages.find((p) => p.id === id);
  if (!meta) throw new Error(`page inconnue : ${id}`);
  const bytes = await readFile(path.join(dataDir, 'pages', `${id}.png`));
  const image = { mimeType: 'image/png', data: bytes.toString('base64') };
  const size = { width: meta.width, height: meta.height };
  const strip = await prepareStrip(image, size, DEFAULT_MAX_IMAGE_LONG_SIDE, rasterizer);
  const results = [];
  const previousPages = [];
  const tileLog = [];
  for (const pt of strip.tiles.slice(0, MAX_TILES)) {
    const data = Buffer.from(pt.image.data, 'base64');
    const page = { index: pt.tile.index, image: new Uint8Array(data), mediaType: pt.image.mimeType, width: pt.sentSize.width, height: pt.sentSize.height, sourceLang: meta.lang, tile: { index: pt.tile.index, count: strip.tiles.length } };
    const tileCache = path.join(tilesDir, `${id}-${pt.tile.index}.json`);
    const cached = existsSync(tileCache) ? JSON.parse(await readFile(tileCache, 'utf8')) : undefined;
    const projected = cached ? 0 : projectMicroEur(page.width, page.height);
    if (spend.totalMicroEur + projected > CAP) {
      stopped = `${id}#${pt.tile.index} : plafond ${CAP} µ€ (cumul ${spend.totalMicroEur} + projection ${projected}), aucun appel`;
      break;
    }
    const t0 = Date.now();
    let res;
    let err;
    try {
      res = cached?.res ?? await pipeline.processPage(page, { targetLang: TARGET, chapterId: id, previousPages: [...previousPages], ...(series ? { series } : {}) });
    } catch (e) {
      err = e instanceof Error ? e.message.split('\n')[0] : String(e);
    }
    const reports = cached ? [] : meter.take();
    if (res && !cached) await writeFile(tileCache, JSON.stringify({ res }));
    const cost = reports.reduce((n, r) => n + r.costMicroEur, 0);
    spend.totalMicroEur += cost;
    tileLog.push({ tile: pt.tile.index, calls: reports.length, inputTokens: reports.reduce((n, r) => n + r.inputUnits, 0), outputTokens: reports.reduce((n, r) => n + r.outputUnits, 0), costMicroEur: cost, latencyMs: Date.now() - t0, ...(err ? { error: err } : {}) });
    await writeFile(spendPath, JSON.stringify(spend));
    if (!res) {
      stopped = `${id}#${pt.tile.index} : ${err}`;
      break;
    }
    const ocrById = new Map(res.ocr.map((o) => [o.bubbleId, o]));
    const trById = new Map(res.translations.map((t) => [t.bubbleId, t]));
    previousPages.push({
      pageIndex: pt.tile.index,
      entries: res.bubbles.flatMap((b) => {
        const t = trById.get(b.id);
        return ocrById.has(b.id) && t && t.status !== 'untranslated' ? [{ source: ocrById.get(b.id).text, translation: t.text, sourceLang: meta.lang }] : [];
      }),
    });
    results.push({
      tile: pt.tile,
      bubbles: res.bubbles.map((b) => {
        const t = trById.get(b.id);
        return {
          bbox: rel(b.bbox, page.width, page.height),
          ...(b.textBox ? { textBox: rel(b.textBox, page.width, page.height) } : {}),
          sourceText: ocrById.get(b.id)?.text ?? '',
          translatedText: t?.text ?? '',
          ...(t?.status === 'untranslated' ? { status: 'untranslated' } : {}),
          ...(b.style ? { style: b.style } : {}),
          ...(b.kind ? { kind: b.kind } : {}),
          ...(b.shape ? { shape: b.shape } : {}),
          ...(b.voice ? { voice: b.voice } : {}),
          ...(b.fill ? { fill: b.fill } : {}),
          ...(b.ink ? { ink: b.ink } : {}),
          ...(b.orientation ? { orientation: b.orientation } : {}),
          ...(ocrById.get(b.id)?.detectedLang ? { detectedLang: ocrById.get(b.id).detectedLang } : {}),
        };
      }),
    });
  }
  const merged = results.length ? mergeTileBubbles(size.height, results, { direction: 'ttb' }) : [];
  const covered = results.length ? Math.min(size.height, results.map((r) => r.tile.y + r.tile.height).reduce((a, b) => Math.max(a, b), 0)) : 0;
  out.pages.push({
    id,
    sourceLang: meta.lang,
    size,
    coveredHeight: covered,
    tilesTotal: strip.tiles.length,
    tilesDone: results.length,
    bubbles: merged,
    usage: {
      calls: tileLog.reduce((n, r) => n + r.calls, 0),
      inputTokens: tileLog.reduce((n, r) => n + r.inputTokens, 0),
      outputTokens: tileLog.reduce((n, r) => n + r.outputTokens, 0),
      costMicroEur: tileLog.reduce((n, r) => n + r.costMicroEur, 0),
      tiles: tileLog,
    },
  });
  if (stopped) break;
}
out.stopped = stopped;
spend.runs.push({ label, cost: out.pages.reduce((n, p) => n + p.usage.costMicroEur, 0) });
await writeFile(spendPath, JSON.stringify(spend));
await writeFile(path.join(resultsDir, `${label}.json`), JSON.stringify(out, null, 1));
console.log(`${label} : ${out.pages.map((p) => `${p.id} ${p.bubbles.length} régions ${p.usage.costMicroEur} µ€`).join(' | ')} | cumul ${spend.totalMicroEur} µ€${stopped ? ` | ARRÊT : ${stopped}` : ''}`);
if (stopped) process.exitCode = 1;
