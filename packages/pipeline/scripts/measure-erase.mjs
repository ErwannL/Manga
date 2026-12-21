#!/usr/bin/env node
// Mesure l'effacement des textes posés sur un dessin chargé, sans aucun appel de modèle : les pages de `fixtures/art/` existent avec et sans
// leurs textes, on compare donc le dessin reconstruit au vrai dessin.
//
//   npm run build -w @manga/shared -w @manga/lettering -w @manga/client-core
//   node packages/pipeline/scripts/measure-erase.mjs [exact|shift|big|shiftbig] [dossier de sortie]
//
// `exact` : boîtes justes ; les autres imitent un modèle imprécis (décalées, 45 % trop grandes, les deux). Par texte : issue, reste (part des
// pixels de lettre encore loin du dessin) et dégât (pixels du dessin abîmés hors des lettres). Avec un dossier : image effacée | localisée.
import { mkdir, readFile } from 'node:fs/promises';
import path from 'node:path';
import { performance } from 'node:perf_hooks';
import sharp from 'sharp';
import { renderLocalized, specFromPixels } from './quality-render.mjs';

/** Décalage (part de la boîte) en x et y, puis agrandissement. */
const VARIANTS = { exact: [0, 0, 0], shift: [0.18, -0.22, 0.05], big: [0, 0, 0.45], shiftbig: [-0.15, 0.3, 0.3] };
const [variant = 'exact', out] = process.argv.slice(2);
const jitter = VARIANTS[variant];
if (!jitter) throw new Error(`Variante inconnue : ${variant} (${Object.keys(VARIANTS).join(', ')})`);

const dir = new URL('../fixtures/art/', import.meta.url);
const { pages } = JSON.parse(await readFile(new URL('art.json', dir), 'utf8'));
const rgba = async (bytes) => sharp(bytes).ensureAlpha().raw().toBuffer();
const gap = (a, b, o) => Math.max(Math.abs(a[o] - b[o]), Math.abs(a[o + 1] - b[o + 1]), Math.abs(a[o + 2] - b[o + 2]));

for (const page of pages) {
  const { width: W, height: H } = page;
  const bytes = await readFile(new URL(`${page.name}.webp`, dir));
  const art = await rgba(await readFile(new URL(`${page.name}-art.webp`, dir)));
  const full = await rgba(bytes);
  const specs = page.regions.map(({ box, kind, fr, text }) => {
    const [dx, dy, g] = jitter;
    const x = Math.max(0, box.x + (dx - g / 2) * box.width);
    const y = Math.max(0, box.y + (dy - g / 2) * box.height);
    const b = { x, y, width: Math.min(W - x, box.width * (1 + g)), height: Math.min(H - y, box.height * (1 + g)) };
    const style = kind === 'sfx' ? 'sfx' : 'shout';
    return specFromPixels({ bbox: b, textBox: b, kind, shape: 'none', style, ...(kind === 'sfx' ? {} : { voice: 'shout' }) }, fr, { width: W, height: H }, text);
  });
  const start = performance.now();
  const { canvas, reports } = await renderLocalized(bytes, specs, { lang: 'fr' });
  const ms = performance.now() - start;

  const erased = Buffer.from(full);
  for (const { patch, mode } of reports) {
    if (!patch || mode === 'caption' || mode === 'skip') continue;
    for (let y = 0; y < patch.rect.height; y++)
      for (let x = 0; x < patch.rect.width; x++) {
        const o = (y * patch.rect.width + x) * 4;
        const a = patch.rgba[o + 3] / 255;
        const q = ((y + patch.rect.y) * W + x + patch.rect.x) * 4;
        for (let c = 0; a > 0 && c < 3; c++) erased[q + c] = Math.round(erased[q + c] * (1 - a) + patch.rgba[o + c] * a);
      }
  }
  console.log(`${page.name} (${variant}) : ${ms.toFixed(0)} ms`);
  for (const r of reports) {
    const { box, text } = page.regions[r.index];
    let letters = 0;
    let left = 0;
    let damage = 0;
    for (let y = box.y; y < box.y + box.height; y++)
      for (let x = box.x; x < box.x + box.width; x++) {
        const o = (y * W + x) * 4;
        if (gap(full, art, o) <= 24) continue;
        letters++;
        if (gap(erased, art, o) > 60) left++;
      }
    const { rect } = r.patch ?? { rect: { x: 0, y: 0, width: 0, height: 0 } };
    for (let y = rect.y; y < rect.y + rect.height; y++)
      for (let x = rect.x; x < rect.x + rect.width; x++) {
        const o = (y * W + x) * 4;
        if (gap(full, art, o) <= 24 && gap(erased, art, o) > 24) damage++;
      }
    console.log(`  ${text.slice(0, 14).padEnd(16)} ${r.mode.padEnd(8)} reste ${((100 * left) / letters).toFixed(0).padStart(3)} %  dégât ${String(damage).padStart(6)} px`);
  }
  if (out) {
    await mkdir(out, { recursive: true });
    const left = await sharp(erased, { raw: { width: W, height: H, channels: 4 } }).png().toBuffer();
    await sharp({ create: { width: 2 * W + 10, height: H, channels: 3, background: '#888' } })
      .composite([{ input: left, left: 0, top: 0 }, { input: canvas.toBuffer('image/png'), left: W + 10, top: 0 }])
      .jpeg({ quality: 88 })
      .toFile(path.join(out, `${page.name}-${variant}.jpg`));
  }
}
