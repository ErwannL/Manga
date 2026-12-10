#!/usr/bin/env node
// Rejoue le nettoyage et le lettrage actuels sur des résultats de pipeline DÉJÀ obtenus (essai réel antérieur) : zéro appel API.
// Sert à comparer visuellement avant/après sur de vraies pages (hors dépôt : les pages et les images restent locales).
//
//   node packages/pipeline/scripts/render-cached-results.mjs <pagesDir> <resultsDir> <outDir>
//
// <pagesDir>/<id>.png : page entière (bande) ; <resultsDir>/<fichier>.json : { pages: [{ id, size, coveredHeight, bubbles: [{ bbox (relatif),
// sourceText, translatedText, style?, textBox?, kind?, shape?, voice?, fill?, ink? }] }] }. Sortie : <outDir>/real-<id>.webp
// (original | traduction seule | traduction avec contexte), recadré sur la hauteur couverte par les résultats.
import { readFile, mkdir } from 'node:fs/promises';
import path from 'node:path';
import sharp from 'sharp';
import { renderLocalized, writeSideBySide, loadPanel } from './quality-render.mjs';

const [pagesDir, resultsDir, outDir] = process.argv.slice(2);
if (!pagesDir || !resultsDir || !outDir) {
  console.error('usage : render-cached-results.mjs <pagesDir> <resultsDir> <outDir>');
  process.exit(2);
}
// Même correspondance que l'essai d'origine : [résultat sans contexte, résultat avec contexte].
const SOURCES = { 'ko-A': ['a-fr-all', 'b-fr-ko'], 'ko-B': ['a-fr-ko-B', 'b-fr-ko'], 'en-A': ['a-fr-all', 'b-fr-en'], 'en-B': ['a-fr-all', 'b-fr-en'], 'zh-A': ['a-fr-all', 'b-fr-zh'], 'zh-B': ['a-fr-zhB', 'b-fr-zhB'] };
const load = async (f) => JSON.parse(await readFile(path.join(resultsDir, `${f}.json`), 'utf8'));
await mkdir(outDir, { recursive: true });

for (const [id, [fa, fb]] of Object.entries(SOURCES)) {
  const pa = (await load(fa)).pages.find((p) => p.id === id);
  const pb = (await load(fb)).pages.find((p) => p.id === id);
  const full = await readFile(path.join(pagesDir, `${id}.png`));
  const meta = await sharp(full).metadata();
  const covered = Math.min(meta.height, Math.max(pa?.coveredHeight ?? 0, pb?.coveredHeight ?? 0) || 1700);
  const crop = await sharp(full).extract({ left: 0, top: 0, width: meta.width, height: covered }).png().toBuffer();
  const fullH = pa?.size?.height ?? pb?.size?.height ?? meta.height;
  const panel = async (page) => {
    if (!page) return loadPanel(path.join(pagesDir, `${id}.png`));
    // Les boîtes sont relatives à la bande entière : on les ramène à la hauteur recadrée, et on ne garde que celles qui y tiennent.
    const specs = page.bubbles
      .filter((b) => b.translatedText && (b.bbox.y + b.bbox.h) * fullH <= covered + 2)
      .map((b) => {
        const rel = (r) => ({ x: r.x, y: (r.y * fullH) / covered, w: r.w, h: (r.h * fullH) / covered });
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
        };
      });
    return (await renderLocalized(crop, specs, { lang: 'fr' })).canvas;
  };
  const origin = await (async () => {
    const tmp = path.join(outDir, `.orig-${id}.png`);
    await sharp(crop).toFile(tmp);
    return loadPanel(tmp);
  })();
  await writeSideBySide([origin, await panel(pa), await panel(pb)], path.join(outDir, `real-${id}.webp`));
  console.log(`real-${id}.webp (${meta.width}x${covered})`);
}
