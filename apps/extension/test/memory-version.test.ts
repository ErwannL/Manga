import { IDBFactory } from 'fake-indexeddb';
import { describe, expect, it, vi } from 'vitest';
import { NO_SERIES_MEMORY_VERSION } from '@manga/shared';
import type { TranslatePageResponse } from '@manga/shared';
import { translateWithCache } from '../src/cached-translate.js';
import type { TranslateClient } from '../src/cached-translate.js';
import { MemoryVersionTracker } from '../src/memory-version.js';
import type { MemoryVersionStorage } from '../src/memory-version.js';
import { MEMORY_VERSION_FALLBACK, TranslationCache } from '../src/translation-cache.js';

const SERIES = '5f6f2b7e-7b6a-4d6e-8f55-0a1b2c3d4e5f';
const IMAGE = { mimeType: 'image/png' as const, data: btoa('page-1') };
const quota = {
  plan: 'free' as const,
  pagesPerPeriod: 10,
  pagesUsed: 1,
  pagesRemaining: 9,
  credits: 0,
  periodStart: '2026-12-01',
  periodEnd: '2027-01-01',
};

function memoryStorage(): MemoryVersionStorage & { data: Map<string, string> } {
  const data = new Map<string, string>();
  return { data, get: (id) => Promise.resolve(data.get(id)), set: (id, v) => {
      data.set(id, v);
      return Promise.resolve();
    },
  };
}

/** API simulée : la « mémoire » est une chaîne modifiable ; sa version est celle que renvoient les deux routes. */
function fakeApi() {
  const state = { memory: 'glossaire-v1', translateCalls: 0, versionCalls: 0, versionDown: false };
  const client: TranslateClient = {
    memoryVersion: vi.fn(() => {
      state.versionCalls++;
      return state.versionDown ? Promise.reject(new Error('réseau')) : Promise.resolve(`mem:${state.memory}`);
    }),
    translate: vi.fn((): Promise<TranslatePageResponse> => {
      state.translateCalls++;
      return Promise.resolve({
        jobId: 'j',
        source: 'plan',
        quota,
        memoryVersion: `mem:${state.memory}`,
        bubbles: [{ bbox: { x: 0, y: 0, w: 1, h: 1 }, sourceText: 'a', translatedText: state.memory }],
      });
    }),
  };
  return { state, client };
}

function setup() {
  let now = 1_000_000;
  const storage = memoryStorage();
  const versions = new MemoryVersionTracker({ storage, now: () => now });
  const cache = new TranslationCache({ indexedDB: new IDBFactory() });
  const api = fakeApi();
  const run = (seriesId: string | null = SERIES) =>
    translateWithCache({ client: api.client, cache, versions, image: IMAGE, targetLang: 'fr', user: 'a@x.fr', seriesId: seriesId ?? undefined });
  return { ...api, storage, cache, run, advance: (ms: number) => void (now += ms) };
}

describe('MemoryVersionTracker', () => {
  it('garde la version 60 s en mémoire puis la redemande', async () => {
    const t = setup();
    const v = new MemoryVersionTracker({ storage: memoryStorage(), now: () => 0 });
    const fetchVersion = vi.fn().mockResolvedValue('a');
    expect(await v.current(SERIES, fetchVersion)).toBe('a');
    expect(await v.current(SERIES, fetchVersion)).toBe('a');
    expect(fetchVersion).toHaveBeenCalledTimes(1);
    expect(t.state.versionCalls).toBe(0);
  });

  it('retombe sur la dernière version connue si la route est injoignable, sinon undefined', async () => {
    let now = 0;
    const storage = memoryStorage();
    const v = new MemoryVersionTracker({ storage, now: () => now });
    const down = vi.fn().mockRejectedValue(new Error('hors ligne'));
    expect(await v.current(SERIES, down)).toBeUndefined();
    await v.observe(SERIES, 'v-connue');
    now += 120_000;
    expect(await v.current(SERIES, down)).toBe('v-connue');
    // redémarrage du service worker : seule la persistance reste
    const fresh = new MemoryVersionTracker({ storage, now: () => now });
    expect(await fresh.current(SERIES, down)).toBe('v-connue');
  });
});

describe('translateWithCache : invalidation par la version de mémoire', () => {
  it('sans série : clé de repli, un seul appel puis cache, aucune requête de version', async () => {
    const t = setup();
    expect(MEMORY_VERSION_FALLBACK).toBe(NO_SERIES_MEMORY_VERSION);
    expect((await t.run(null)).cached).toBe(false);
    expect((await t.run(null)).cached).toBe(true);
    expect(t.state.translateCalls).toBe(1);
    expect(t.state.versionCalls).toBe(0);
    expect(vi.mocked(t.client.translate).mock.calls[0]?.[0]).not.toHaveProperty('seriesId');
  });

  it('avec série : envoie seriesId, puis sert le cache tant que la mémoire ne change pas', async () => {
    const t = setup();
    expect((await t.run()).cached).toBe(false);
    expect(vi.mocked(t.client.translate).mock.calls[0]?.[0]).toMatchObject({ seriesId: SERIES });
    expect((await t.run()).cached).toBe(true);
    expect(t.state.translateCalls).toBe(1);
    expect(t.storage.data.get(SERIES)).toBe('mem:glossaire-v1');
  });

  it('glossaire modifié : la route légère invalide le cache dès l’expiration des 60 s', async () => {
    const t = setup();
    await t.run();
    t.state.memory = 'glossaire-v2';
    t.advance(61_000);
    const second = await t.run();
    expect(second.cached).toBe(false);
    expect(t.state.translateCalls).toBe(2);
    expect(second.result.bubbles[0]?.translatedText).toBe('glossaire-v2');
    // écrit sous la nouvelle clé : l'appel suivant est servi par le cache
    expect((await t.run()).cached).toBe(true);
    expect(t.state.translateCalls).toBe(2);
    expect(await t.cache.count()).toBe(1); // l'ancienne version a été purgée
  });

  it('mémoire modifiée dans la fenêtre de 60 s : la réponse porte la nouvelle version et corrige la clé', async () => {
    const t = setup();
    await t.run(); // version connue : v1
    t.state.memory = 'glossaire-v2';
    t.advance(1_000); // encore dans le cache mémoire de 60 s : recherche sous v1
    expect((await t.run()).cached).toBe(true); // périmé toléré 60 s
    t.advance(60_000);
    expect((await t.run()).cached).toBe(false); // la route légère voit v2
    expect(t.storage.data.get(SERIES)).toBe('mem:glossaire-v2');
  });

  it('route de version injoignable : utilise la dernière version connue, sans bloquer la traduction', async () => {
    const t = setup();
    await t.run();
    t.state.versionDown = true;
    t.advance(120_000);
    expect((await t.run()).cached).toBe(true);
    t.state.memory = 'glossaire-v2'; // changement invisible hors ligne : l'appel de traduction le corrigera
    await t.cache.clear();
    const res = await t.run();
    expect(res.cached).toBe(false);
    expect(t.storage.data.get(SERIES)).toBe('mem:glossaire-v2');
  });
});
