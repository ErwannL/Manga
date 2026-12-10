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
const find = (label, id, prefix = true) => {
  for (const r of runs) if (r.label === label || (prefix && r.label.startsWith(`${label}-`))) {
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
  const pa = find(withoutLabel, id, false);
  const pb = find(withLabel, id);
  const ref = pa ?? pb;
  if (!ref) continue;
  const full = await readFile(path.join(pagesDir, `${id}.png`));
  const meta = await sharp(full).metadata();
  const H = ref.size.height;
  // Plage commune quand les deux sorties existent (sinon la plage de celle qui existe) ; sortie « seule » : plage complète du FR.
  const covers = [pa, pb].filter(Boolean).map((p) => p.coveredHeight);
  const variants = [{ suffix: '', crop0: Math.min(meta.height, Math.min(...covers)), pages: [pa, pb] }];
  if (pa && pb && pa.coveredHeight > pb.coveredHeight + 200) variants.push({ suffix: '-fr', crop0: Math.min(meta.height, pa.coveredHeight), pages: [pa] });
  for (const v of variants) {
    const annotated = v.pages.map((p) => (p ? annotate(p) : []));
    let crop = v.crop0;
    // Recadrage au-dessus de toute région coupée ou à cheval sur la limite (aucune demi-bulle montrée).
    for (let again = true; again; ) {
      again = false;
      for (const p of v.pages) for (const b of p?.bubbles ?? []) {
        const y0 = b.bbox.y * H;
        if (y0 < crop && (b.bbox.y + b.bbox.h) * H > crop + 2) { crop = Math.floor(y0) - 6; again = true; }
      }
      for (const list of annotated) for (const { b, partial } of list) if (partial && b.bbox.y * H < crop) { crop = Math.floor(b.bbox.y * H) - 6; again = true; }
    }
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
    const panels = [origin];
    for (let k = 0; k < v.pages.length; k++) panels.push(await panel(v.pages[k], annotated[k]));
    await writeSideBySide(panels, path.join(outDir, `real-${id}${v.suffix}.webp`));
    const untranslated = v.pages.map((p) => (p ? p.bubbles.filter((b) => b.status === 'untranslated').length : '-'));
    console.log(`real-${id}${v.suffix}.webp (${meta.width}x${crop}) régions ${v.pages.map((p) => p?.bubbles.length ?? '-').join('/')} non traduites ${untranslated.join('/')}`);
  }
}
