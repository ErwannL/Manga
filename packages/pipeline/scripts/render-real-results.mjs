#!/usr/bin/env node
// Rend « original | traduction seule | traduction avec contexte » à partir des résultats de `run-real-trial.mjs` : zéro appel API.
// Les pages et les images restent locales (hors dépôt).
//
//   node packages/pipeline/scripts/render-real-results.mjs <pagesDir> <resultsDir> <outDir> [labelSans=fr] [labelAvec=fr-ctx]
//
// <pagesDir>/<id>.png : bande entière ; <resultsDir>/*.json : sorties de run-real-trial.mjs (le résultat d'une page est cherché dans
// tous les fichiers dont l'étiquette commence par labelSans / labelAvec). Sortie : <outDir>/real-<id>.webp.
// Plage traduite : les tranches déjà traitées. Une région qui touche le bas de la plage alors qu'il reste des tranches non traitées est
// COUPÉE (demi-bulle) : elle n'est ni nettoyée ni lettrée, et la sortie est recadrée juste au-dessus d'elle (aucune demi-bulle montrée).
import { readFile, readdir, mkdir } from 'node:fs/promises';
import path from 'node:path';
import sharp from 'sharp';
import { renderLocalized, writeSideBySide, loadPanel } from './quality-render.mjs';

const [pagesDir, resultsDir, outDir, withoutLabel = 'fr', withLabel = 'fr-ctx'] = process.argv.slice(2);
if (!pagesDir || !resultsDir || !outDir) {
  console.error('usage : render-real-results.mjs <pagesDir> <resultsDir> <outDir> [labelSans] [labelAvec]');
  process.exit(2);
}
await mkdir(outDir, { recursive: true });

const files = (await readdir(resultsDir)).filter((f) => f.endsWith('.json') && f !== 'spend.json');
const runs = [];
for (const f of files) runs.push(JSON.parse(await readFile(path.join(resultsDir, f), 'utf8')));
const find = (label, id) => {
  for (const r of runs) if (r.label === label || r.label.startsWith(`${label}-`)) {
    const p = r.pages.find((q) => q.id === id);
    if (p) return p;
  }
  return undefined;
};

/** Marge (px) sous laquelle le bas d'une région est « au bord » de la plage traduite. */
const EDGE = 6;
/** Bulles de la page (relatives à la bande) avec leur drapeau « coupée ». */
function annotate(page) {
  const H = page.size.height;
  const more = page.tilesDone < page.tilesTotal;
  return page.bubbles.map((b) => ({ b, partial: more && (b.bbox.y + b.bbox.h) * H >= page.coveredHeight - EDGE }));
}

const ids = new Set();
for (const r of runs) for (const p of r.pages) ids.add(p.id);
for (const id of [...ids].sort()) {
  const pa = find(withoutLabel, id);
  const pb = find(withLabel, id);
  const ref = pa ?? pb;
  if (!ref) continue;
  const full = await readFile(path.join(pagesDir, `${id}.png`));
  const meta = await sharp(full).metadata();
  const H = ref.size.height;
  let crop = Math.min(meta.height, Math.max(pa?.coveredHeight ?? 0, pb?.coveredHeight ?? 0));
  const annotated = [pa, pb].map((p) => (p ? annotate(p) : []));
  // Recadrage juste au-dessus de la première région coupée (de l'une ou l'autre sortie).
  for (const list of annotated) for (const { b, partial } of list) if (partial) crop = Math.min(crop, Math.floor(b.bbox.y * H) - 6);
  const cropped = await sharp(full).extract({ left: 0, top: 0, width: meta.width, height: crop }).png().toBuffer();
  const tmp = path.join(outDir, `.orig-${id}.png`);
  await sharp(cropped).toFile(tmp);
  const origin = await loadPanel(tmp);
  const panel = async (page, list) => {
    if (!page) return origin;
    const relY = (r) => (r.y * H) / crop;
    const relH = (r) => (r.h * H) / crop;
    const specs = list
      .filter(({ b, partial }) => b.translatedText && b.status !== 'untranslated' && !partial && (b.bbox.y + b.bbox.h) * H <= crop + 2)
      .map(({ b }) => {
        const rel = (r) => ({ x: r.x, y: relY(r), w: r.w, h: relH(r) });
        return {
          bbox: rel(b.bbox),
          text: b.translatedText,
          sourceText: b.sourceText,
          ...(b.textBox ? { textBox: rel(b.textBox) } : {}),
          ...(b.style ? { style: b.style } : {}),
          ...(b.kind ? { kind: b.kind } : {}),
          ...(b.shape ? { shape: b.shape } : {}),
          ...(b.voice ? { voice: b.voice } : {}),
          ...(b.fill ? { fill: b.fill } : {}),
          ...(b.ink ? { ink: b.ink } : {}),
          ...(b.orientation === 'vertical' ? { vertical: true } : {}),
        };
      });
    return (await renderLocalized(cropped, specs, { lang: 'fr' })).canvas;
  };
  const left = await panel(pa, annotated[0]);
  const right = await panel(pb, annotated[1]);
  await writeSideBySide([origin, left, right], path.join(outDir, `real-${id}.webp`));
  const untranslated = [pa, pb].map((p) => (p ? p.bubbles.filter((b) => b.status === 'untranslated').length : '-'));
  console.log(`real-${id}.webp (${meta.width}x${crop}) régions ${pa?.bubbles.length ?? '-'}/${pb?.bubbles.length ?? '-'} non traduites ${untranslated.join('/')}`);
}
