import { describe, expect, it } from 'vitest';
import { IDBFactory } from 'fake-indexeddb';
import { NO_SERIES_MEMORY_VERSION } from '@manga/shared';
import type { TranslatePageRequest } from '@manga/shared';
import { translateWithCache } from '../src/cached-translate.js';
import type { TranslateClient } from '../src/cached-translate.js';
import { MemoryVersionTracker } from '../src/memory-version.js';
import { TranslationCache, buildCacheKey } from '../src/translation-cache.js';

const quota = { plan: 'free' as const, pagesPerPeriod: 10, pagesUsed: 1, pagesRemaining: 9, credits: 0, periodStart: '2026-12-01', periodEnd: '2027-01-01' };
const bytes = (s: string): Uint8Array => new TextEncoder().encode(s);

function make() {
  const sent: TranslatePageRequest[] = [];
  const client: TranslateClient = {
    memoryVersion: () => Promise.resolve('v'),
    translate: (req) => {
      sent.push(req);
      return Promise.resolve({ jobId: 'j', source: 'plan', quota, memoryVersion: NO_SERIES_MEMORY_VERSION, bubbles: [] });
    },
  };
  const cache = new TranslationCache({ indexedDB: new IDBFactory() });
  const versions = new MemoryVersionTracker({ storage: { get: () => Promise.resolve(undefined), set: () => Promise.resolve() } });
  const run = (extra: Partial<Parameters<typeof translateWithCache>[0]> = {}) =>
    translateWithCache({ client, cache, versions, image: { mimeType: 'image/png', data: btoa('tranche') }, targetLang: 'fr', user: 'a@x.fr', seriesId: undefined, ...extra });
  return { sent, run };
}

describe('sens de lecture et tranches dans le cache local et la requête', () => {
  it('la clé de cache change avec un sens explicite, pas avec « auto » ni sans réglage (clés historiques inchangées)', async () => {
    const base = { imageBytes: bytes('p'), targetLang: 'fr', user: 'u' };
    const none = await buildCacheKey(base);
    expect((await buildCacheKey({ ...base, readingMode: 'auto' })).key).toBe(none.key);
    const manga = await buildCacheKey({ ...base, readingMode: 'manga' });
    const webtoon = await buildCacheKey({ ...base, readingMode: 'webtoon' });
    expect(new Set([none.key, manga.key, webtoon.key]).size).toBe(3);
  });

  it('un changement de sens de lecture ne réutilise pas l’ordre mis en cache', async () => {
    const { sent, run } = make();
    expect((await run({ readingMode: 'manga' })).cached).toBe(false);
    expect((await run({ readingMode: 'manga' })).cached).toBe(true);
    expect((await run({ readingMode: 'comics' })).cached).toBe(false);
    expect(sent.map((s) => s.readingMode)).toEqual(['manga', 'comics']);
  });

  it('« auto » n’envoie aucun sens (le serveur déduit)', async () => {
    const { sent, run } = make();
    await run({ readingMode: 'auto' });
    expect(sent[0]).not.toHaveProperty('readingMode');
  });

  it('une tranche transmet tileIndex, tileCount et chapterId ; une tranche en cache ne rappelle pas l’API', async () => {
    const { sent, run } = make();
    const tile = { index: 2, count: 6, chapterId: 'strip-abc' };
    expect((await run({ readingMode: 'webtoon', tile })).cached).toBe(false);
    expect(sent[0]).toMatchObject({ readingMode: 'webtoon', tileIndex: 2, tileCount: 6, chapterId: 'strip-abc' });
    expect((await run({ readingMode: 'webtoon', tile })).cached).toBe(true);
    expect(sent).toHaveLength(1);
  });

  it('une image entière transmet le contexte du chapitre, sans changer la clé de cache', async () => {
    const { sent, run } = make();
    expect((await run({ chapterId: 'page-1' })).cached).toBe(false);
    expect(sent[0]).toMatchObject({ chapterId: 'page-1' });
    expect(sent[0]).not.toHaveProperty('tileIndex');
    expect((await run({ chapterId: 'page-2' })).cached).toBe(true);
  });
});
