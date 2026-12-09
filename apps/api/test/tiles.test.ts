import { describe, expect, it, vi } from 'vitest';
import { FakeBubbleDetector, FakeOcrEngine, FakeTranslator, NoopCleaner, NoopLetterer, StagedPipeline } from '@manga/pipeline';
import type { ChapterContext, Page, TranslationPipeline } from '@manga/pipeline';
import { MAX_STRIP_TILES, translatePageRequestSchema } from '@manga/shared';
import type { TranslatePageResponse } from '@manga/shared';
import { buildApp } from '../src/app.js';
import type { PipelineFactory } from '../src/app.js';
import { makeApp, makeStore, png, postTranslate, register, testConfig } from './helpers.js';

/** Pipeline factice qui enregistre la page et le contexte reçus, puis délègue au pipeline factice habituel. */
function recorder(): { factory: PipelineFactory; seen: Array<{ page: Page; context: ChapterContext }> } {
  const seen: Array<{ page: Page; context: ChapterContext }> = [];
  const inner = new StagedPipeline({
    detector: new FakeBubbleDetector(),
    ocr: new FakeOcrEngine(),
    translator: new FakeTranslator(),
    cleaner: new NoopCleaner(),
    letterer: new NoopLetterer(),
  });
  const pipeline: TranslationPipeline = {
    processPage: (page, context) => {
      seen.push({ page, context: { ...context, previousPages: [...context.previousPages] } });
      return inner.processPage(page, context);
    },
    processChapter: (pages, options) => inner.processChapter(pages, options),
  };
  return { factory: () => pipeline, seen };
}

const tile = (extra: Record<string, unknown> = {}): Record<string, unknown> => ({ image: png(800, 1120), tileIndex: 0, tileCount: 6, ...extra });
const used = async (app: Awaited<ReturnType<typeof makeApp>>, cookie: string): Promise<number> =>
  (await app.inject({ method: 'GET', url: '/me/usage', headers: { cookie } })).json<{ quota: { pagesUsed: number } }>().quota.pagesUsed;

describe('schéma : tileIndex / tileCount / readingMode', () => {
  const base = { image: { mimeType: 'image/png' as const, data: 'AAAA' } };
  it('accepte une tranche valide et un sens de lecture connu', () => {
    expect(translatePageRequestSchema.safeParse({ ...base, tileIndex: 2, tileCount: 6, readingMode: 'webtoon' }).success).toBe(true);
    expect(translatePageRequestSchema.safeParse({ ...base }).success).toBe(true);
    for (const readingMode of ['auto', 'manga', 'webtoon', 'comics']) {
      expect(translatePageRequestSchema.safeParse({ ...base, readingMode }).success).toBe(true);
    }
  });
  it('refuse les valeurs incohérentes', () => {
    const bad = (v: Record<string, unknown>): boolean => translatePageRequestSchema.safeParse({ ...base, ...v }).success;
    expect(bad({ tileIndex: 1 })).toBe(false); // sans tileCount
    expect(bad({ tileCount: 3 })).toBe(false); // sans tileIndex
    expect(bad({ tileIndex: 3, tileCount: 3 })).toBe(false);
    expect(bad({ tileIndex: -1, tileCount: 3 })).toBe(false);
    expect(bad({ tileIndex: 0, tileCount: 1 })).toBe(false);
    expect(bad({ tileIndex: 0, tileCount: MAX_STRIP_TILES + 1 })).toBe(false);
    expect(bad({ tileIndex: 1.5, tileCount: 3 })).toBe(false);
    expect(bad({ readingMode: 'rtl' })).toBe(false);
  });
});

describe('POST /pages/translate : tranches d’une bande verticale', () => {
  it('traduit une tranche : 200, 1 page décomptée, la page porte la tranche, sens webtoon par défaut', async () => {
    const { factory, seen } = recorder();
    const app = await buildApp({ config: testConfig(), store: makeStore(), pipelineFactory: factory });
    const { cookie } = await register(app);
    const res = await postTranslate(app, cookie, tile({ tileIndex: 2 }));
    expect(res.statusCode).toBe(200);
    expect(res.json<TranslatePageResponse>().quota.pagesUsed).toBe(1);
    expect(seen[0]?.page.tile).toEqual({ index: 2, count: 6 });
    expect(seen[0]?.context.readingMode).toBe('webtoon');
  });

  it('une page ordinaire n’a ni tranche ni sens imposé ; un sens explicite est transmis', async () => {
    const { factory, seen } = recorder();
    const app = await buildApp({ config: testConfig(), store: makeStore(), pipelineFactory: factory });
    const { cookie } = await register(app);
    await postTranslate(app, cookie);
    await postTranslate(app, cookie, { readingMode: 'manga' });
    await postTranslate(app, cookie, tile({ readingMode: 'comics' }));
    expect(seen[0]?.page.tile).toBeUndefined();
    expect(seen[0]?.context.readingMode).toBeUndefined();
    expect(seen[1]?.context.readingMode).toBe('manga');
    expect(seen[2]?.context.readingMode).toBe('comics');
  });

  it('quota : une page par tranche (6 tranches = 6 pages), pas de remise sur la bande', async () => {
    const app = await makeApp();
    const { cookie } = await register(app);
    for (let i = 0; i < 6; i++) {
      const res = await postTranslate(app, cookie, tile({ tileIndex: i, chapterId: 'strip-1' }));
      expect(res.statusCode).toBe(200);
      expect(res.json<TranslatePageResponse>().quota.pagesUsed).toBe(i + 1);
    }
    expect(await used(app, cookie)).toBe(6);
  });

  it('quota bloquant en cours de bande : 402 sur la tranche suivante, rien de plus décompté', async () => {
    const app = await makeApp(); // plan gratuit : 10 pages
    const { cookie } = await register(app);
    for (let i = 0; i < 6; i++) await postTranslate(app, cookie, tile({ tileIndex: i, chapterId: 'strip-a' }));
    for (let i = 0; i < 4; i++) {
      expect((await postTranslate(app, cookie, tile({ tileIndex: i, chapterId: 'strip-b' }))).statusCode).toBe(200);
    }
    const blocked = await postTranslate(app, cookie, tile({ tileIndex: 4, chapterId: 'strip-b' }));
    expect(blocked.statusCode).toBe(402);
    expect(blocked.json()).toMatchObject({ error: 'QUOTA_EXCEEDED' });
    expect(await used(app, cookie)).toBe(10);
  });

  it('échec du pipeline sur une tranche : la page est remboursée, les tranches précédentes restent décomptées', async () => {
    let n = 0;
    const flaky: TranslationPipeline = {
      processPage: () => (++n === 3 ? Promise.reject(new Error('boom')) : recorderless()),
      processChapter: () => Promise.reject(new Error('unused')),
    };
    function recorderless(): ReturnType<TranslationPipeline['processPage']> {
      return Promise.resolve({ pageIndex: 0, bubbles: [], ocr: [], translations: [], output: { index: 0, image: new Uint8Array(), mediaType: 'image/png', width: 1, height: 1 } });
    }
    const app = await buildApp({ config: testConfig(), store: makeStore(), pipelineFactory: () => flaky });
    const { cookie } = await register(app);
    expect((await postTranslate(app, cookie, tile({ tileIndex: 0 }))).statusCode).toBe(200);
    expect((await postTranslate(app, cookie, tile({ tileIndex: 1 }))).statusCode).toBe(200);
    expect((await postTranslate(app, cookie, tile({ tileIndex: 2 }))).statusCode).toBe(502);
    expect(await used(app, cookie)).toBe(2);
  });

  it('chaque tranche garde la limite MAX_IMAGE_LONG_SIDE_PX (413 sans quota ni appel au pipeline)', async () => {
    const processPage = vi.fn();
    const app = await buildApp({
      config: testConfig({ maxImageLongSidePx: 2000 }),
      store: makeStore(),
      pipelineFactory: () => ({ processPage, processChapter: () => Promise.reject(new Error('unused')) }),
    });
    const { cookie } = await register(app);
    const res = await postTranslate(app, cookie, tile({ image: png(800, 2001) }));
    expect(res.statusCode).toBe(413);
    expect(processPage).not.toHaveBeenCalled();
    expect(await used(app, cookie)).toBe(0);
    // Une bande entière non découpée est refusée de même : seul le client la découpe.
    expect((await postTranslate(app, cookie, { image: png(800, 6000) })).statusCode).toBe(413);
    // Une tranche de 1120 px passe le garde-fou (le pipeline factice de ce test ne renvoie rien : 502, mais pas 413).
    expect((await postTranslate(app, cookie, tile({ image: png(800, 1120) }))).statusCode).not.toBe(413);
    expect(processPage).toHaveBeenCalledTimes(1);
  });

  it('refuse tileIndex/tileCount incohérents (400) sans quota', async () => {
    const app = await makeApp();
    const { cookie } = await register(app);
    expect((await postTranslate(app, cookie, { tileIndex: 4, tileCount: 4 })).statusCode).toBe(400);
    expect((await postTranslate(app, cookie, { tileIndex: 1 })).statusCode).toBe(400);
    expect((await postTranslate(app, cookie, { tileIndex: 0, tileCount: MAX_STRIP_TILES + 1 })).statusCode).toBe(400);
    expect(await used(app, cookie)).toBe(0);
  });

  it('les tranches d’une même bande partagent le contexte du chapitre, dans l’ordre', async () => {
    const { factory, seen } = recorder();
    const app = await buildApp({ config: testConfig(), store: makeStore(), pipelineFactory: factory });
    const { cookie } = await register(app);
    for (let i = 0; i < 3; i++) {
      await postTranslate(app, cookie, tile({ tileIndex: i, tileCount: 3, chapterId: 'strip-ctx' }));
    }
    expect(seen.map((s) => s.context.previousPages.length)).toEqual([0, 1, 2]);
    // Une autre bande (autre chapterId) repart de zéro.
    await postTranslate(app, cookie, tile({ tileIndex: 0, tileCount: 3, chapterId: 'strip-other' }));
    expect(seen[3]?.context.previousPages).toHaveLength(0);
  });
});
