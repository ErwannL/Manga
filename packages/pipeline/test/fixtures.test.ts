import { mkdtemp, readFile, readdir, stat } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { createPipeline } from '../src/factory.js';
import { FIXTURE_PAGES, OVERLAY_FIXTURES, overlayFixturePolygon, renderFixtureHtml, renderOverlayFixtureHtml } from '../src/fixtures/pages.js';
import { pngSize } from '../src/fixtures/png.js';
import {
  CostMeter,
  evaluatePage,
  fixtureTruth,
  overlayFixtureTruth,
  loadFixturePages,
  runSnapshot,
  textSimilarity,
} from '../src/fixtures/snapshot.js';
import type { MessageParams, MessageResponse, MessagesClient } from '../src/adapters/anthropic-common.js';
import { systemText } from './helpers.js';

const fixturesDir = fileURLToPath(new URL('../fixtures', import.meta.url));

describe('fixtures CJK', () => {
  it('4 pages, une par langue source, avec de vrais kana / hangul / hanzi', () => {
    expect(FIXTURE_PAGES.map((p) => p.sourceLang)).toEqual(['ja', 'ko', 'zh', 'en']);
    const text = (lang: string): string => FIXTURE_PAGES.find((p) => p.sourceLang === lang)!.bubbles.map((b) => b.text).join('');
    expect(text('ja')).toMatch(/[぀-ゟ]/);
    expect(text('ja')).toMatch(/[一-鿿]/);
    expect(text('ko')).toMatch(/[가-힯]/);
    expect(text('zh')).toMatch(/[一-鿿]/);
    expect(text('en')).toMatch(/^[\x20-\x7e]+$/);
  });

  it('les lignes dessinées redonnent le texte attendu', () => {
    for (const p of FIXTURE_PAGES) {
      for (const b of p.bubbles) expect(b.lines.join('').replace(/\s+/g, '')).toBe(b.text.replace(/\s+/g, ''));
    }
  });

  it('pages.json correspond aux définitions, les PNG commités sont valides et légers', async () => {
    const committed = JSON.parse(await readFile(path.join(fixturesDir, 'pages.json'), 'utf8')) as unknown;
    expect(committed).toEqual(fixtureTruth());
    const pages = await loadFixturePages(fixturesDir);
    expect(pages).toHaveLength(4);
    for (const [i, p] of pages.entries()) {
      expect(pngSize(p.image)).toEqual({ width: FIXTURE_PAGES[i]!.width, height: FIXTURE_PAGES[i]!.height });
      expect((await stat(path.join(fixturesDir, `${FIXTURE_PAGES[i]!.name}.png`))).size).toBeLessThan(300_000);
    }
  });

  it('le HTML de rendu est déterministe et contient le texte', () => {
    const a = renderFixtureHtml(FIXTURE_PAGES[1]!);
    expect(renderFixtureHtml(FIXTURE_PAGES[1]!)).toBe(a);
    expect(a).toContain('안녕! 오늘');
    expect(a).toContain('Noto Sans CJK KR');
  });

  it('le dossier ne contient que les pages, pages.json, la licence et les résultats', async () => {
    expect((await readdir(fixturesDir)).sort()).toEqual([
      'LICENSE.md',
      'art',
      'formats',
      'make-art-fixtures.mjs',
      'make-format-fixtures.mjs',
      'make-quality-fixtures.mjs',
      'overlay-ko-thought.json',
      'overlay-ko-thought.png',
      'page-01-ja.png',
      'page-02-ko.png',
      'page-03-zh.png',
      'page-04-en.png',
      'pages.json',
      'quality',
      'results',
    ]);
  });
});

describe('fixture de qualité d’affichage : bulle de pensée à bord hérissé', () => {
  const f = OVERLAY_FIXTURES[0]!;

  it('texte coréen exact, contour hérissé (picots alternés) et vérité terrain commitée à jour', async () => {
    expect(f.text).toBe('이거 심상치 않은데…');
    expect(f.lines.join(' ')).toBe(f.text);
    const polygon = overlayFixturePolygon(f);
    expect(polygon).toHaveLength(f.spikes * 2);
    expect(overlayFixturePolygon(f)).toEqual(polygon); // déterministe
    const committed = JSON.parse(await readFile(path.join(fixturesDir, `${f.name}.json`), 'utf8')) as unknown;
    expect(committed).toEqual(JSON.parse(JSON.stringify(overlayFixtureTruth()[0])));
    const png = new Uint8Array(await readFile(path.join(fixturesDir, `${f.name}.png`)));
    expect(pngSize(png)).toEqual({ width: f.width, height: f.height });
    expect(png.byteLength).toBeLessThan(300_000);
  });

  it('le HTML de rendu est déterministe et contient le texte et le contour', () => {
    const html = renderOverlayFixtureHtml(f);
    expect(renderOverlayFixtureHtml(f)).toBe(html);
    expect(html).toContain('이거 심상치');
    expect(html).toContain('<polygon');
    expect(html).toContain('Noto Sans CJK KR');
  });
});

describe('similarité et évaluation', () => {
  it('textSimilarity : identique = 1, ignore espaces et casse, sinon proportionnelle', () => {
    expect(textSimilarity('Good morning!', 'good  morning!')).toBe(1);
    expect(textSimilarity('今日はいい天気', '今日はいい天気')).toBe(1);
    expect(textSimilarity('abcd', 'abxd')).toBe(0.75);
    expect(textSimilarity('abc', '')).toBe(0);
  });

  it('evaluatePage apparie par proximité du centre attendu', () => {
    const truth = fixtureTruth()[0]!;
    const [b0, b1] = truth.bubbles;
    const result = {
      pageIndex: 0,
      bubbles: [
        { id: 'x', bbox: { x: b1!.cx - 50, y: b1!.cy - 20, width: 100, height: 40 }, readingOrder: 1 },
        { id: 'y', bbox: { x: b0!.cx - 50, y: b0!.cy - 20, width: 100, height: 40 }, readingOrder: 0 },
      ],
      ocr: [
        { bubbleId: 'x', text: 'zzz', sourceLang: 'ja' as const, confidence: 1 },
        { bubbleId: 'y', text: b0!.text, sourceLang: 'ja' as const, confidence: 1 },
      ],
      translations: [],
      output: { index: 0, image: new Uint8Array(), mediaType: 'image/png' as const, width: 1, height: 1 },
    };
    const ev = evaluatePage(truth, result);
    expect(ev[0]).toMatchObject({ bubbleId: 'y', similarity: 1 });
    expect(ev[1]).toMatchObject({ bubbleId: 'x', ocr: 'zzz' });
    expect(ev[2]).toMatchObject({ bubbleId: null, ocr: '', similarity: 0 });
  });
});

describe('snapshot fake', () => {
  it('reproduit exactement les résultats commités (fake-fr.json)', async () => {
    const out = await mkdtemp(path.join(tmpdir(), 'pipeline-snap-'));
    const report = await runSnapshot({
      fixturesDir,
      resultsDir: out,
      pipeline: createPipeline({ mode: 'fake' }),
      targetLang: 'fr',
      label: 'fake',
    });
    const fresh = await readFile(report.file, 'utf8');
    const committed = await readFile(path.join(fixturesDir, 'results', 'fake-fr.json'), 'utf8');
    expect(fresh).toBe(committed);
    const parsed = JSON.parse(fresh) as {
      totals: { pages: number; costMicroEur: number };
      pages: Array<{ name: string; translations: unknown[]; evaluation: unknown[]; usage: { costMicroEur: number } }>;
    };
    expect(parsed.pages.map((p) => p.name)).toEqual(FIXTURE_PAGES.map((p) => p.name));
    expect(parsed.totals).toMatchObject({ pages: 4, costMicroEur: 0 });
    expect(parsed.pages.every((p) => p.translations.length > 0 && p.evaluation.length === 3)).toBe(true);
  });

  it('--pages : sous-ensemble ; nom inconnu rejeté', async () => {
    const out = await mkdtemp(path.join(tmpdir(), 'pipeline-snap-'));
    const base = { fixturesDir, resultsDir: out, pipeline: createPipeline({ mode: 'fake' }), targetLang: 'fr' as const, label: 'fake' };
    const report = await runSnapshot({ ...base, pages: ['page-02-ko', 'page-04-en'] });
    const parsed = JSON.parse(await readFile(report.file, 'utf8')) as { pages: Array<{ name: string }> };
    expect(parsed.pages.map((p) => p.name)).toEqual(['page-02-ko', 'page-04-en']);
    await expect(runSnapshot({ ...base, pages: ['nope'] })).rejects.toThrow(/inconnue/);
  });
});

describe('snapshot avec client simulé (aucun appel réseau)', () => {
  function mockClient(): MessagesClient {
    return {
      messages: {
        create(params: MessageParams): Promise<MessageResponse> {
          const wantsDetection = systemText(params).toLowerCase().includes('bulle') && !systemText(params).toLowerCase().includes('traduct');
          void wantsDetection;
          throw new Error('non utilisé');
        },
      },
    };
  }

  it('plafond de coût : arrêt avant la page suivante, pages restantes listées', async () => {
    // Pipeline simulé : chaque page coûte 600 micro-EUR (rapportés via le compteur).
    const meter = new CostMeter();
    const fake = createPipeline({ mode: 'fake' });
    const pipeline = {
      ...fake,
      processPage: async (...args: Parameters<typeof fake.processPage>) => {
        meter.onCost({ provider: 'anthropic', model: 'm', inputUnits: 100, outputUnits: 10, costMicroEur: 600 });
        return await fake.processPage(...args);
      },
      processChapter: fake.processChapter.bind(fake),
    };
    void mockClient;
    const out = await mkdtemp(path.join(tmpdir(), 'pipeline-cap-'));
    const report = await runSnapshot({
      fixturesDir,
      resultsDir: out,
      pipeline,
      targetLang: 'fr',
      label: 'anthropic',
      meter,
      maxCostMicroEur: 1000,
    });
    expect(report.totals).toMatchObject({ pages: 2, costMicroEur: 1200, inputTokens: 200, outputTokens: 20, calls: 2 });
    expect(report.skipped).toEqual(['page-03-zh', 'page-04-en']);
    const parsed = JSON.parse(await readFile(report.file, 'utf8')) as {
      maxCostMicroEur: number;
      models: string[];
      pages: Array<{ usage: { costMicroEur: number } }>;
    };
    expect(parsed.maxCostMicroEur).toBe(1000);
    expect(parsed.models).toEqual(['m']);
    expect(parsed.pages.map((p) => p.usage.costMicroEur)).toEqual([600, 600]);
  });

  it('une erreur de page est consignée sans perdre les pages précédentes', async () => {
    const fake = createPipeline({ mode: 'fake' });
    let n = 0;
    const pipeline = {
      ...fake,
      processPage: async (...args: Parameters<typeof fake.processPage>) => {
        if (++n === 2) throw new Error('boom');
        return await fake.processPage(...args);
      },
      processChapter: fake.processChapter.bind(fake),
    };
    const out = await mkdtemp(path.join(tmpdir(), 'pipeline-err-'));
    const report = await runSnapshot({ fixturesDir, resultsDir: out, pipeline, targetLang: 'fr', label: 'anthropic' });
    expect(report.error).toBe('page-02-ko : boom');
    expect(report.skipped).toEqual(['page-03-zh', 'page-04-en']);
    expect(report.totals.pages).toBe(2);
  });
});
