#!/usr/bin/env node
// Essai RÉEL de la lecture et de la traduction vers le français avec le modèle des langues recommandées (Sonnet) : temps de chaque appel,
// réponses coupées, répliques oubliées, précision des boîtes. Sert à comparer deux versions du code ou deux réglages d'effort.
//
//   env -u ANTHROPIC_BASE_URL node packages/pipeline/scripts/run-reading-trial.mjs [fichier de sortie .json]
//   ANTHROPIC_EFFORT_READING=medium ANTHROPIC_EFFORT_TRANSLATION=low … : autre réglage (voir .env.example)
//
// Prérequis : `npm run build -w @manga/shared -w @manga/lettering -w @manga/client-core -w @manga/pipeline`. Clé : CLAUDE_API_KEY, repli
// ANTHROPIC_API_KEY ; ni affichée ni écrite. Plafond DUR de 0,25 € par lancement, vérifié avant chaque page ; aucune relance du SDK.
// Pages : fixtures du projet (CC0), plus une page chargée assemblée à partir de quatre d'entre elles.
import { readFile, writeFile } from 'node:fs/promises';
import { performance } from 'node:perf_hooks';
import Anthropic from '@anthropic-ai/sdk';
import sharp from 'sharp';
import { createPipeline, parseModelRouting } from '@manga/pipeline';

const HARD_CAP_MICRO_EUR = 250_000;
/** Pire cas raisonnable d'une page : deux appels longs. */
const PAGE_WORST_MICRO_EUR = 60_000;
const IOU_MIN = 0.3;

const key = (process.env.CLAUDE_API_KEY || process.env.ANTHROPIC_API_KEY || '').trim();
if (key === '') {
  console.error('Clé absente (CLAUDE_API_KEY ou ANTHROPIC_API_KEY)');
  process.exit(2);
}

const calls = [];
const sdk = new Anthropic({ apiKey: key, baseURL: 'https://api.anthropic.com', maxRetries: 0 });
const client = {
  messages: {
    async create(params, options) {
      const start = performance.now();
      const response = await sdk.messages.create(params, options);
      calls.push({ ms: Math.round(performance.now() - start), stop: response.stop_reason, usage: response.usage });
      return response;
    },
  },
};
let spent = 0;
const routing = parseModelRouting(process.env);
const pipeline = createPipeline({ mode: 'real', client, targetLang: 'fr', modelRouting: routing, onCost: (r) => void (spent += r.costMicroEur) });

const fixture = (name) => new URL(`../fixtures/${name}`, import.meta.url);
const json = async (name) => JSON.parse(await readFile(fixture(name), 'utf8'));
const quality = new Map((await json('quality/quality.json')).map((p) => [p.name, p]));
const pages = [];
for (const p of (await json('art/art.json')).pages) {
  pages.push({ name: p.name, width: p.width, height: p.height, image: await readFile(fixture(`art/${p.name}.webp`)), truth: p.regions.map((r) => r.box) });
}
for (const name of ['q04-narration-colour', 'q09-vertical-ja']) {
  const p = quality.get(name);
  pages.push({ name, width: p.width, height: p.height, image: await readFile(fixture(`quality/${name}.webp`)), truth: p.regions.map((r) => r.textBox) });
}
{
  // Page chargée : quatre pages en damier, ramenées au côté long que l'extension envoie.
  const parts = ['q01-small-bubbles', 'q10-mixed-ko-zh', 'q08-robotic-monitor', 'q09-vertical-ja'].map((name) => quality.get(name));
  const [w, h] = [parts[0].width, parts[0].height];
  const scale = 1568 / (2 * h);
  const at = (i) => ({ left: (i % 2) * w, top: Math.floor(i / 2) * h });
  const sheet = await sharp({ create: { width: 2 * w, height: 2 * h, channels: 3, background: '#ffffff' } })
    .composite(parts.map((p, i) => ({ input: new URL(`../fixtures/quality/${p.name}.webp`, import.meta.url).pathname, ...at(i) })))
    .png()
    .toBuffer();
  const width = Math.round(2 * w * scale);
  const truth = parts.flatMap((p, i) =>
    p.regions.map(({ textBox: b }) => ({ x: (b.x + at(i).left) * scale, y: (b.y + at(i).top) * scale, width: b.width * scale, height: b.height * scale })),
  );
  pages.push({ name: 'page-chargee', width, height: 1568, image: await sharp(sheet).resize(width, 1568).webp({ quality: 92 }).toBuffer(), truth });
}

const iou = (a, b) => {
  const w = Math.max(0, Math.min(a.x + a.width, b.x + b.width) - Math.max(a.x, b.x));
  const h = Math.max(0, Math.min(a.y + a.height, b.y + b.height) - Math.max(a.y, b.y));
  return (w * h) / (a.width * a.height + b.width * b.height - w * h || 1);
};
const round = (v) => Math.round(v * 100) / 100;

const rows = [];
for (const p of pages) {
  if (spent + PAGE_WORST_MICRO_EUR > HARD_CAP_MICRO_EUR) {
    console.log(`Arrêt avant ${p.name} : plafond de ${HARD_CAP_MICRO_EUR} µ€ (déjà ${spent})`);
    process.exitCode = 1;
    break;
  }
  calls.length = 0;
  const before = spent;
  const start = performance.now();
  const page = { index: 0, image: new Uint8Array(p.image), mediaType: 'image/webp', width: p.width, height: p.height };
  const result = await pipeline.processPage(page, { targetLang: 'fr', previousPages: [] }).catch((e) => e);
  const ms = Math.round(performance.now() - start);
  const failed = result instanceof Error;
  const boxes = failed ? [] : result.bubbles.map((b) => b.textBox ?? b.bbox);
  const best = p.truth.map((t) => Math.max(0, ...boxes.map((b) => iou(b, t))));
  const found = best.filter((v) => v >= IOU_MIN);
  const row = {
    page: p.name,
    ms,
    appels: calls.map((c) => `${c.ms} ms ${c.usage.output_tokens} tok${c.stop === 'end_turn' ? '' : ` ${c.stop}`}`),
    trouvees: `${found.length}/${p.truth.length}`,
    justesseBoites: found.length ? round(found.reduce((a, b) => a + b, 0) / found.length) : 0,
    nonTraduites: failed ? null : result.translations.filter((t) => t.status === 'untranslated').length,
    coutMicroEur: spent - before,
    ...(failed ? { erreur: result.message.slice(0, 160) } : { textes: result.translations.map((t) => [result.ocr.find((o) => o.bubbleId === t.bubbleId)?.text, t.text]) }),
  };
  rows.push(row);
  console.log(JSON.stringify({ ...row, textes: undefined }));
}
const total = { ms: rows.reduce((n, r) => n + r.ms, 0), coutMicroEur: spent, modele: routing.recommended, effort: [routing.effortReading, routing.effortTranslation] };
console.log(JSON.stringify(total));
if (process.argv[2]) await writeFile(process.argv[2], `${JSON.stringify({ total, pages: rows }, null, 2)}\n`);
