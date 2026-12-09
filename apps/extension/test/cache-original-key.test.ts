import { describe, expect, it } from 'vitest';
import { IDBFactory } from 'fake-indexeddb';
import { NO_SERIES_MEMORY_VERSION } from '@manga/shared';
import type { Size } from '@manga/client-core';
import { translateWithCache } from '../src/cached-translate.js';
import type { TranslateClient } from '../src/cached-translate.js';
import { MemoryVersionTracker } from '../src/memory-version.js';
import { TranslationCache, buildCacheKey } from '../src/translation-cache.js';

describe('clé du cache local : calculée sur les octets d’ORIGINE', () => {
  const quota = { plan: 'free' as const, pagesPerPeriod: 10, pagesUsed: 1, pagesRemaining: 9, credits: 0, periodStart: '2026-12-01', periodEnd: '2027-01-01' };
  const make = () => {
    const sent: Array<{ data: string; originalSize?: Size | undefined }> = [];
    const client: TranslateClient = {
      memoryVersion: () => Promise.resolve('v'),
      translate: (req) => {
        sent.push({ data: req.image.data, originalSize: req.originalSize });
        return Promise.resolve({ jobId: 'j', source: 'plan', quota, memoryVersion: NO_SERIES_MEMORY_VERSION, bubbles: [] });
      },
    };
    const cache = new TranslationCache({ indexedDB: new IDBFactory() });
    const versions = new MemoryVersionTracker({ storage: { get: () => Promise.resolve(undefined), set: () => Promise.resolve() } });
    const run = (reduced: string, withOriginal = true) =>
      translateWithCache({
        client,
        cache,
        versions,
        image: { mimeType: 'image/webp', data: btoa(reduced) },
        ...(withOriginal ? { original: { mimeType: 'image/png' as const, data: btoa('octets-origine') }, originalSize: { width: 1600, height: 2400 } } : {}),
        targetLang: 'fr',
        user: 'a@x.fr',
        seriesId: undefined,
      });
    return { sent, cache, run };
  };

  it('transmet l’image réduite et les dimensions d’origine, et écrit sous la clé de l’original', async () => {
    const { sent, cache, run } = make();
    expect((await run('octets-reduits')).cached).toBe(false);
    expect(sent).toEqual([{ data: btoa('octets-reduits'), originalSize: { width: 1600, height: 2400 } }]);
    const bytes = (s: string): Uint8Array => new TextEncoder().encode(s);
    const original = await buildCacheKey({ imageBytes: bytes('octets-origine'), targetLang: 'fr', user: 'a@x.fr' });
    const reduced = await buildCacheKey({ imageBytes: bytes('octets-reduits'), targetLang: 'fr', user: 'a@x.fr' });
    expect(await cache.get(original.key)).toBeDefined();
    expect(await cache.get(reduced.key)).toBeUndefined();
  });

  it('une réduction différente (autre réglage) retrouve la même entrée de cache', async () => {
    const { sent, run } = make();
    expect((await run('reduit-1568')).cached).toBe(false);
    expect((await run('reduit-1000')).cached).toBe(true);
    expect(sent).toHaveLength(1);
  });

  it('sans réduction, la clé reste celle de l’image envoyée', async () => {
    const { sent, run } = make();
    await run('octets-non-reduits', false);
    expect(sent).toEqual([{ data: btoa('octets-non-reduits'), originalSize: undefined }]);
  });
});
