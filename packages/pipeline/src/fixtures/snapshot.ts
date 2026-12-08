import { mkdir, readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';
import type { Lang } from '../langs.js';
import type { Page, PipelineResult, TargetLang, TranslationPipeline } from '../types.js';
import { FIXTURE_PAGES, renderFixturePage } from './pages.js';
import { pngSize } from './png.js';

/** Écrit les PNG et `pages.json` (vérité terrain) dans `fixturesDir`. */
export async function generateFixtures(fixturesDir: string): Promise<void> {
  await mkdir(fixturesDir, { recursive: true });
  for (const page of FIXTURE_PAGES) {
    await writeFile(path.join(fixturesDir, `${page.name}.png`), renderFixturePage(page));
  }
  const truth = FIXTURE_PAGES.map((p) => ({
    name: p.name,
    sourceLang: p.sourceLang,
    width: p.width,
    height: p.height,
    bubbles: p.bubbles.map((b) => ({ text: b.text, cx: b.cx, cy: b.cy, rx: b.rx, ry: b.ry })),
  }));
  await writeFile(path.join(fixturesDir, 'pages.json'), `${JSON.stringify(truth, null, 2)}\n`);
}

export async function loadFixturePages(fixturesDir: string): Promise<Page[]> {
  const truth = JSON.parse(await readFile(path.join(fixturesDir, 'pages.json'), 'utf8')) as Array<{
    name: string;
    sourceLang: Lang;
  }>;
  return await Promise.all(
    truth.map(async (t, index) => {
      const image = new Uint8Array(await readFile(path.join(fixturesDir, `${t.name}.png`)));
      return { index, image, mediaType: 'image/png' as const, ...pngSize(image), sourceLang: t.sourceLang };
    }),
  );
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
}

/** Passe les fixtures dans le pipeline comme un chapitre, sauvegarde `results/<label>.json`. */
export async function runSnapshot(options: SnapshotOptions): Promise<string> {
  const pages = await loadFixturePages(options.fixturesDir);
  const results = await options.pipeline.processChapter(pages, {
    targetLang: options.targetLang,
    chapterId: 'fixtures',
  });
  const names = FIXTURE_PAGES.map((p) => p.name);
  const body = {
    pipeline: options.label,
    targetLang: options.targetLang,
    pages: results.map((r, i) => toSnapshot(r, names[i] ?? `page-${i}`)),
  };
  await mkdir(options.resultsDir, { recursive: true });
  const file = path.join(options.resultsDir, `${options.label}-${options.targetLang}.json`);
  await writeFile(file, `${JSON.stringify(body, null, 2)}\n`);
  return file;
}
