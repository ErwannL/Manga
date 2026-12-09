import { IDBFactory } from 'fake-indexeddb';
import { describe, expect, it } from 'vitest';
import { TranslationCache, buildCacheKey } from '../src/translation-cache.js';
import type { CachedTranslation } from '../src/translation-cache.js';

const bytes = (...n: number[]): Uint8Array => new Uint8Array(n);
const value = (text: string): CachedTranslation => ({
  bubbles: [{ bbox: { x: 0, y: 0, w: 0.5, h: 0.5 }, sourceText: 'テスト', translatedText: text }],
});

function setup(opts: { maxEntries?: number; maxBytes?: number } = {}) {
  let t = 0;
  return new TranslationCache({ indexedDB: new IDBFactory(), now: () => ++t, ...opts });
}

describe('plafonds par défaut', () => {
  it('500 entrées et 50 Mo', async () => {
    const { DEFAULT_MAX_ENTRIES, DEFAULT_MAX_BYTES } = await import('../src/translation-cache.js');
    expect(DEFAULT_MAX_ENTRIES).toBe(500);
    expect(DEFAULT_MAX_BYTES).toBe(50 * 1024 * 1024);
  });
});

describe('buildCacheKey', () => {
  it('est stable pour les mêmes entrées et change avec l’image, la langue, l’utilisateur et la version', async () => {
    const base = { imageBytes: bytes(1, 2, 3), targetLang: 'fr', user: 'a@x.fr' };
    const k = await buildCacheKey(base);
    expect(k.key).toMatch(/^[0-9a-f]{64}$/);
    expect(await buildCacheKey(base)).toEqual(k);
    for (const other of [
      { ...base, imageBytes: bytes(1, 2, 4) },
      { ...base, targetLang: 'en' },
      { ...base, targetLang: 'pt-BR' },
      { ...base, user: 'b@x.fr' },
      { ...base, seriesId: 'serie-1' },
    ]) {
      expect((await buildCacheKey(other)).key).not.toBe(k.key);
    }
    const v2 = await buildCacheKey({ ...base, memoryVersion: 'v2' });
    expect(v2.key).not.toBe(k.key);
    expect(v2.group).toBe(k.group);
  });
});

describe('TranslationCache', () => {
  it('miss puis hit après écriture', async () => {
    const cache = setup();
    const k = await buildCacheKey({ imageBytes: bytes(1), targetLang: 'fr' });
    expect(await cache.get(k.key)).toBeUndefined();
    await cache.put(k, value('Bonjour'));
    expect(await cache.get(k.key)).toEqual(value('Bonjour'));
  });

  it('invalide par version de mémoire : nouvelle version = miss, et l’ancienne entrée est purgée', async () => {
    const cache = setup();
    const v1 = await buildCacheKey({ imageBytes: bytes(1), targetLang: 'fr', memoryVersion: 'v1' });
    const v2 = await buildCacheKey({ imageBytes: bytes(1), targetLang: 'fr', memoryVersion: 'v2' });
    await cache.put(v1, value('ancien'));
    expect(await cache.get(v2.key)).toBeUndefined();
    await cache.put(v2, value('nouveau'));
    expect(await cache.get(v1.key)).toBeUndefined();
    expect(await cache.get(v2.key)).toEqual(value('nouveau'));
    expect(await cache.count()).toBe(1);
  });

  it('évince la moins récemment utilisée au-delà du plafond d’entrées', async () => {
    const cache = setup({ maxEntries: 2 });
    const [a, b, c] = await Promise.all([1, 2, 3].map((n) => buildCacheKey({ imageBytes: bytes(n), targetLang: 'fr' })));
    await cache.put(a!, value('A'));
    await cache.put(b!, value('B'));
    await cache.get(a!.key); // A redevient récente : B est la plus ancienne
    await cache.put(c!, value('C'));
    expect(await cache.count()).toBe(2);
    expect(await cache.get(b!.key)).toBeUndefined();
    expect(await cache.get(a!.key)).toEqual(value('A'));
    expect(await cache.get(c!.key)).toEqual(value('C'));
  });

  it('évince aussi selon le plafond d’octets', async () => {
    const big = value('x'.repeat(400));
    const size = JSON.stringify(big).length;
    const cache = setup({ maxBytes: size * 2 + 10 });
    const [a, b, c] = await Promise.all([1, 2, 3].map((n) => buildCacheKey({ imageBytes: bytes(n), targetLang: 'fr' })));
    await cache.put(a!, big);
    await cache.put(b!, big);
    await cache.put(c!, big);
    expect(await cache.count()).toBe(2);
    expect(await cache.get(a!.key)).toBeUndefined();
  });

  it('count() reflète les entrées et la série fait partie de la clé', async () => {
    const cache = setup();
    const a = await buildCacheKey({ imageBytes: bytes(1), targetLang: 'fr', seriesId: 's1' });
    const b = await buildCacheKey({ imageBytes: bytes(1), targetLang: 'fr', seriesId: 's2' });
    expect(a.key).not.toBe(b.key);
    await cache.put(a, value('A'));
    await cache.put(b, value('B'));
    expect(await cache.count()).toBe(2);
  });

  it('vide le cache', async () => {
    const cache = setup();
    const k = await buildCacheKey({ imageBytes: bytes(1), targetLang: 'fr' });
    await cache.put(k, value('Bonjour'));
    await cache.clear();
    expect(await cache.count()).toBe(0);
    expect(await cache.get(k.key)).toBeUndefined();
  });

  it('ne stocke que le résultat : aucune donnée d’image', async () => {
    const cache = setup();
    const img = bytes(9, 9, 9, 9);
    const k = await buildCacheKey({ imageBytes: img, targetLang: 'fr' });
    await cache.put(k, value('Salut'));
    const hit = await cache.get(k.key);
    expect(Object.keys(hit ?? {})).toEqual(['bubbles']);
  });
});
