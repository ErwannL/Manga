import { mkdtemp, readFile, readdir } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { createPipeline } from '../src/factory.js';
import { FIXTURE_PAGES, renderFixturePage } from '../src/fixtures/pages.js';
import { pngSize } from '../src/fixtures/png.js';
import { generateFixtures, loadFixturePages, runSnapshot } from '../src/fixtures/snapshot.js';

const fixturesDir = fileURLToPath(new URL('../fixtures', import.meta.url));

describe('fixtures générées', () => {
  it('3 pages PNG valides, aux dimensions déclarées', async () => {
    const pages = await loadFixturePages(fixturesDir);
    expect(pages).toHaveLength(3);
    pages.forEach((p, i) => {
      expect(p.width).toBe(FIXTURE_PAGES[i]?.width);
      expect(pngSize(p.image)).toEqual({ width: p.width, height: p.height });
    });
  });

  it('le générateur est déterministe (deux rendus identiques, mêmes dimensions que le fichier commité)', async () => {
    const a = renderFixturePage(FIXTURE_PAGES[0]!);
    expect(renderFixturePage(FIXTURE_PAGES[0]!).equals(a)).toBe(true);
    const committed = await readFile(path.join(fixturesDir, 'page-01-ja.png'));
    expect(pngSize(a)).toEqual(pngSize(committed));
  });
});

describe('snapshot fake', () => {
  it('reproduit exactement les résultats commités (fake-fr.json)', async () => {
    const out = await mkdtemp(path.join(tmpdir(), 'pipeline-snap-'));
    const file = await runSnapshot({
      fixturesDir,
      resultsDir: out,
      pipeline: createPipeline({ mode: 'fake' }),
      targetLang: 'fr',
      label: 'fake',
    });
    const fresh = await readFile(file, 'utf8');
    const committed = await readFile(path.join(fixturesDir, 'results', 'fake-fr.json'), 'utf8');
    expect(fresh).toBe(committed);
    const parsed = JSON.parse(fresh) as { pages: Array<{ translations: unknown[] }> };
    expect(parsed.pages).toHaveLength(3);
    expect(parsed.pages.every((p) => p.translations.length > 0)).toBe(true);
  });

  it('generateFixtures écrit les PNG et pages.json', async () => {
    const out = await mkdtemp(path.join(tmpdir(), 'pipeline-fx-'));
    await generateFixtures(out);
    expect((await readdir(out)).sort()).toEqual(['page-01-ja.png', 'page-02-ja.png', 'page-03-en.png', 'pages.json']);
  });
});
