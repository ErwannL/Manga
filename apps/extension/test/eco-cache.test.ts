import { describe, expect, it } from 'vitest';
import { IDBFactory } from 'fake-indexeddb';
import { NO_SERIES_MEMORY_VERSION } from '@manga/shared';
import { translateWithCache } from '../src/cached-translate.js';
import type { TranslateClient } from '../src/cached-translate.js';
import { MemoryVersionTracker } from '../src/memory-version.js';
import { TranslationCache } from '../src/translation-cache.js';

const quota = { plan: 'free' as const, pagesPerPeriod: 10, pagesUsed: 1, pagesRemaining: 9, credits: 0, periodStart: '2026-12-01', periodEnd: '2027-01-01' };

describe('mode éco : clé de cache distincte et requête translate:false', () => {
  it('envoie translate:false, met en cache les bulles source (+ langue lue) sous une clé distincte du mode normal', async () => {
    const requests: Array<{ translate?: boolean | undefined }> = [];
    const client: TranslateClient = {
      memoryVersion: () => Promise.resolve('v'),
      translate: (req) => {
        requests.push({ translate: req.translate });
        return Promise.resolve({
          jobId: 'j',
          source: 'plan',
          quota,
          memoryVersion: NO_SERIES_MEMORY_VERSION,
          translated: false,
          sourceLang: 'ko',
          bubbles: [{ bbox: { x: 0, y: 0, w: 1, h: 1 }, sourceText: '안녕', translatedText: '안녕', status: 'untranslated' }],
        });
      },
    };
    const cache = new TranslationCache({ indexedDB: new IDBFactory() });
    const versions = new MemoryVersionTracker({ storage: { get: () => Promise.resolve(undefined), set: () => Promise.resolve() } });
    const run = (eco: boolean) =>
      translateWithCache({ client, cache, versions, image: { mimeType: 'image/png', data: btoa('img') }, targetLang: 'fr', user: 'u', seriesId: undefined, eco });

    const first = await run(true);
    expect(first.cached).toBe(false);
    expect(requests).toEqual([{ translate: false }]);
    const again = await run(true); // même page en mode éco : cache, aucun appel
    expect(again).toMatchObject({ cached: true, result: { sourceLang: 'ko' } });
    expect(requests).toHaveLength(1);
    const normal = await run(false); // le mode normal ne réutilise pas le résultat éco
    expect(normal.cached).toBe(false);
    expect(requests[1]).toEqual({ translate: undefined });
  });
});
