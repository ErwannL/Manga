#!/usr/bin/env node
// Essai RÉEL (une seule passe, sans relance) du pipeline avec Haiku sur les pages « formats » du projet (CC0).
//
//   env -u ANTHROPIC_BASE_URL node packages/pipeline/scripts/run-formats-trial.mjs     (clé : CLAUDE_API_KEY, repli ANTHROPIC_API_KEY)
//
// Prérequis : `npm run build -w @manga/shared -w @manga/lettering -w @manga/client-core -w @manga/pipeline`.
// Budget : plafond DUR de 20 000 micro-EUR (0,02 €) codé ci-dessous ; avant chaque appel de page/tranche, on projette le coût
// (estimation prudente) et on s'arrête sans appeler si cumul + projection dépasse le plafond. Aucune relance (maxRetries 0).
// Cible fr, modèle ANTHROPIC_MODEL_BETA (défaut claude-haiku-5-5), effort `low`. La clé vient de l'environnement ;
// elle n'est ni affichée, ni journalisée, ni écrite.
import { readFile, writeFile, mkdir } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { Blob } from 'node:buffer';
import sharp from 'sharp';
import { createPipeline, parseModelRouting, resolvePricing, CostMeter } from '@manga/pipeline';
import { prepareStrip, mergeTileBubbles, DEFAULT_MAX_IMAGE_LONG_SIDE, isTallStrip } from '@manga/client-core';

const HARD_CAP_MICRO_EUR = 20_000;
const BASE_URL = 'https://api.anthropic.com';
const TARGET = 'fr';
const here = path.dirname(fileURLToPath(import.meta.url));
const fixturesDir = path.join(here, '..', 'fixtures');
const formatsDir = path.join(fixturesDir, 'formats');
const OUT = path.join(fixturesDir, 'results', 'formats-haiku.json');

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
// Le mode « coût minimal » (effort low, max_tokens resserré, cache) est celui du palier bêta, choisi ici via une langue de
// routage bêta ; la langue cible du chapitre reste `fr` (contexte de chaque appel). Le modèle est forcé au modèle bêta.
const pipeline = createPipeline({
  mode: 'real',
  anthropicApiKey: key,
  baseUrl: BASE_URL,
  maxRetries: 0,
  targetLang: 'es',
  modelRouting: routing,
  model,
  onCost: meter.onCost,
});

/** Estimation prudente (x1,5) du coût d'une page/tranche : vision + traduction, 8 bulles supposées. */
function projectMicroEur(width, height) {
  const n = 8;
  const input = Math.min(1600, Math.ceil((width * height) / 750)) + 450 + (600 + n * 40 + 300);
  const output = n * 40 + 60 + n * 30 + 40;
  return Math.ceil(1.5 * ((input * pricing.inputMicroEurPerMTok + output * pricing.outputMicroEurPerMTok) / 1_000_000));
}

/** Rasterizer côté Node (sharp) pour le découpage en tranches de client-core. */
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

const truthAll = JSON.parse(await readFile(path.join(formatsDir, 'formats.json'), 'utf8'));
const order = ['format-webtoon-ko', 'format-manga-ja-vertical', 'format-manhua-zh', 'format-comics-en'];

let totalMicro = 0;
let stopped;
const calls = [];

/** Un appel de pipeline (vision + traduction) ; vérifie le plafond avant. Renvoie undefined si on s'arrête. */
async function callPipeline(label, page, context) {
  const projected = projectMicroEur(page.width, page.height);
  if (totalMicro + projected > HARD_CAP_MICRO_EUR) {
    stopped = `${label} : plafond ${HARD_CAP_MICRO_EUR} µ€ — cumul ${totalMicro} + projection ${projected} dépassent ; aucun appel`;
    return undefined;
  }
  try {
    return await pipeline.processPage(page, context);
  } catch (e) {
    stopped = `${label} : ${e instanceof Error ? e.message : String(e)}`;
    return undefined;
  } finally {
    const reports = meter.take();
    const usage = {
      label,
      calls: reports.length,
      inputTokens: reports.reduce((n, r) => n + r.inputUnits, 0),
      outputTokens: reports.reduce((n, r) => n + r.outputUnits, 0),
      costMicroEur: reports.reduce((n, r) => n + r.costMicroEur, 0),
    };
    totalMicro += usage.costMicroEur;
    calls.push(usage);
  }
}

const formats = [];
for (const name of order) {
  const truth = truthAll.find((t) => t.name === name);
  const bytes = await readFile(path.join(formatsDir, `${name}.png`));
  const image = { mimeType: 'image/png', data: bytes.toString('base64') };
  const size = { width: truth.width, height: truth.height };
  const before = calls.length;
  let detected = []; // bulles en pixels de l'image entière, dans l'ordre de lecture rendu
  let tiles;
  let ran = false;

  if (stopped === undefined && isTallStrip(size)) {
    const strip = await prepareStrip(image, size, DEFAULT_MAX_IMAGE_LONG_SIDE, rasterizer);
    tiles = strip.plan.tiles.map((t) => ({ y: t.y, height: t.height }));
    const results = [];
    const previousPages = [];
    for (const pt of strip.tiles) {
      const data = Buffer.from(pt.image.data, 'base64');
      const page = {
        index: pt.tile.index,
        image: new Uint8Array(data),
        mediaType: pt.image.mimeType,
        width: pt.sentSize.width,
        height: pt.sentSize.height,
        sourceLang: truth.sourceLang,
        tile: { index: pt.tile.index, count: strip.tiles.length },
      };
      const res = await callPipeline(`${name}#tile${pt.tile.index}`, page, { targetLang: TARGET, chapterId: name, previousPages: [...previousPages] });
      if (!res) break;
      ran = true;
      const ocrById = new Map(res.ocr.map((o) => [o.bubbleId, o.text]));
      const trById = new Map(res.translations.map((t) => [t.bubbleId, t.text]));
      previousPages.push({
        pageIndex: pt.tile.index,
        entries: res.bubbles.flatMap((b) => (ocrById.has(b.id) ? [{ source: ocrById.get(b.id), translation: trById.get(b.id) ?? '', sourceLang: truth.sourceLang }] : [])),
      });
      results.push({
        tile: pt.tile,
        bubbles: res.bubbles.map((b) => ({
          bbox: { x: b.bbox.x / page.width, y: b.bbox.y / page.height, w: b.bbox.width / page.width, h: b.bbox.height / page.height },
          sourceText: ocrById.get(b.id) ?? '',
          translatedText: trById.get(b.id) ?? '',
        })),
      });
    }
    const merged = mergeTileBubbles(size.height, results, { direction: 'ttb' });
    detected = merged.map((b) => ({
      bbox: { x: Math.round(b.bbox.x * size.width), y: Math.round(b.bbox.y * size.height), width: Math.round(b.bbox.w * size.width), height: Math.round(b.bbox.h * size.height) },
      sourceText: b.sourceText,
      translatedText: b.translatedText,
    }));
  } else if (stopped === undefined) {
    const page = { index: 0, image: new Uint8Array(bytes), mediaType: 'image/png', width: size.width, height: size.height, sourceLang: truth.sourceLang };
    const res = await callPipeline(name, page, { targetLang: TARGET, chapterId: name, previousPages: [] });
    if (res) {
      ran = true;
      const ocrById = new Map(res.ocr.map((o) => [o.bubbleId, o.text]));
      const trById = new Map(res.translations.map((t) => [t.bubbleId, t.text]));
      detected = [...res.bubbles]
        .sort((a, b) => a.readingOrder - b.readingOrder)
        .map((b) => ({ bbox: b.bbox, sourceText: ocrById.get(b.id) ?? '', translatedText: trById.get(b.id) ?? '' }));
    }
  }
  const rows = calls.slice(before);
  formats.push({
    name,
    format: truth.format,
    sourceLang: truth.sourceLang,
    size,
    ...(tiles ? { tiles } : {}),
    processed: ran,
    expectedBubbles: truth.bubbles.length,
    detected,
    usage: {
      calls: rows.reduce((n, r) => n + r.calls, 0),
      inputTokens: rows.reduce((n, r) => n + r.inputTokens, 0),
      outputTokens: rows.reduce((n, r) => n + r.outputTokens, 0),
      costMicroEur: rows.reduce((n, r) => n + r.costMicroEur, 0),
    },
  });
}

const body = {
  trial: 'formats-haiku',
  date: new Date().toISOString().slice(0, 10),
  targetLang: TARGET,
  model,
  effort: routing.effortBeta,
  maxRetries: 0,
  hardCapMicroEur: HARD_CAP_MICRO_EUR,
  totals: {
    calls: calls.reduce((n, r) => n + r.calls, 0),
    inputTokens: calls.reduce((n, r) => n + r.inputTokens, 0),
    outputTokens: calls.reduce((n, r) => n + r.outputTokens, 0),
    costMicroEur: totalMicro,
  },
  ...(stopped ? { stopped } : {}),
  formats,
};
await mkdir(path.dirname(OUT), { recursive: true });
await writeFile(OUT, `${JSON.stringify(body, null, 2)}\n`);
console.log(`Écrit ${OUT} : ${body.totals.calls} appel(s), ${totalMicro} µ€${stopped ? ` — ARRÊT : ${stopped}` : ''}`);
if (stopped) process.exitCode = 1;
