import { IDBFactory } from 'fake-indexeddb';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { EditDoc } from '../src/editor/state.js';
import { MAX_EDIT_ENTRIES, clearAllEditorData, editsKey, loadEdits, loadLink, loadValidated, saveEdits, saveLink, saveValidated, clearEdits } from '../src/editor/storage.js';
import { clearLocalReadingData } from '../src/local-data.js';
import { TranslationCache, buildCacheKey } from '../src/translation-cache.js';

const store = new Map<string, unknown>();

function fakeChrome() {
  return {
    storage: {
      local: {
        get: (keys: string | string[] | null) => {
          if (keys === null) return Promise.resolve(Object.fromEntries(store));
          const list = typeof keys === 'string' ? [keys] : keys;
          return Promise.resolve(Object.fromEntries(list.filter((k) => store.has(k)).map((k) => [k, store.get(k)])));
        },
        set: (items: Record<string, unknown>) => {
          for (const [k, v] of Object.entries(items)) store.set(k, v);
          return Promise.resolve();
        },
        remove: (keys: string | string[]) => {
          for (const k of typeof keys === 'string' ? [keys] : keys) store.delete(k);
          return Promise.resolve();
        },
      },
    },
  };
}

const doc = (text: string): EditDoc => ({
  bubbles: [{ id: 'b0', bbox: { x: 0, y: 0, w: 0.5, h: 0.5 }, text, sourceText: 'テスト', fontSize: 1 }] as unknown as EditDoc['bubbles'],
});

beforeEach(() => {
  store.clear();
  vi.stubGlobal('chrome', fakeChrome());
});
afterEach(() => vi.unstubAllGlobals());

describe('corrections de l’éditeur (A1)', () => {
  const url = 'https://exemple.test/lecteur/chapitre-12/page-3.jpg?token=secret';

  it('ne stocke l’URL ni dans la clé ni dans la valeur, seulement son SHA-256', async () => {
    await saveEdits(url, doc('Bonjour'));
    await saveLink(url, { seriesId: 's1', chapterId: 'c1', pageIndex: 2 });
    const dump = JSON.stringify([...store.entries()]);
    expect(dump).not.toContain('exemple.test');
    expect(dump).not.toContain('secret');
    expect(await editsKey(url)).toMatch(/^edits:[0-9a-f]{64}$/);
    expect([...store.keys()].every((k) => /^(edits|workflow):[0-9a-f]{64}$/.test(k))).toBe(true);
  });

  it('relit les corrections et le lien par URL', async () => {
    await saveEdits(url, doc('Bonjour'));
    await saveLink(url, { seriesId: 's1', chapterId: 'c1', pageIndex: 2 });
    expect((await loadEdits(url))?.bubbles[0]?.text).toBe('Bonjour');
    expect(await loadLink(url)).toEqual({ seriesId: 's1', chapterId: 'c1', pageIndex: 2 });
    expect(await loadEdits(`${url}x`)).toBeUndefined();
  });

  it('réécrit sans URL une ancienne entrée qui contenait l’URL en clair', async () => {
    store.set(await editsKey(url), { url, bubbles: doc('Ancien').bubbles });
    expect((await loadEdits(url))?.bubbles[0]?.text).toBe('Ancien');
    expect(JSON.stringify(store.get(await editsKey(url)))).not.toContain('exemple.test');
  });

  it('plafonne le nombre d’entrées et évince les plus anciennes', async () => {
    for (let i = 0; i < MAX_EDIT_ENTRIES + 5; i++) await saveEdits(`https://x.test/${i}.png`, doc(`t${i}`), 1000 + i);
    const keys = [...store.keys()].filter((k) => k.startsWith('edits:'));
    expect(keys).toHaveLength(MAX_EDIT_ENTRIES);
    expect(await loadEdits('https://x.test/0.png')).toBeUndefined();
    expect(await loadEdits('https://x.test/4.png')).toBeUndefined();
    expect((await loadEdits('https://x.test/5.png'))?.bubbles[0]?.text).toBe('t5');
    expect((await loadEdits(`https://x.test/${MAX_EDIT_ENTRIES + 4}.png`))?.bubbles[0]?.text).toBe(`t${MAX_EDIT_ENTRIES + 4}`);
  });

  it('plafonne aussi les liens de page', async () => {
    for (let i = 0; i < MAX_EDIT_ENTRIES + 2; i++) await saveLink(`https://x.test/${i}.png`, { seriesId: 's', chapterId: 'c', pageIndex: i }, 1000 + i);
    expect([...store.keys()].filter((k) => k.startsWith('workflow:'))).toHaveLength(MAX_EDIT_ENTRIES);
    expect(await loadLink('https://x.test/0.png')).toBeUndefined();
  });

  it('validations de bulles : stockées sans URL, relues, effacées avec les corrections', async () => {
    await saveValidated(url, { b0: 'Bonjour' });
    expect(JSON.stringify([...store.entries()])).not.toContain('exemple.test');
    expect(await loadValidated(url)).toEqual({ b0: 'Bonjour' });
    expect(await loadValidated(`${url}x`)).toEqual({});
    await saveEdits(url, doc('a'));
    await clearEdits(url);
    expect(await loadValidated(url)).toEqual({});
    expect([...store.keys()]).toEqual([]);
  });

  it('valeur de validations corrompue : ignorée', async () => {
    await saveValidated(url, { b0: 'x' });
    const key = [...store.keys()][0] as string;
    store.set(key, { validated: { b0: 42 } });
    expect(await loadValidated(url)).toEqual({});
  });

  it('clearAllEditorData efface corrections et liens, pas les réglages', async () => {
    await saveEdits(url, doc('a'));
    await saveValidated(url, { b0: 'a' });
    await saveLink(url, { seriesId: 's1', chapterId: 'c1', pageIndex: 0 });
    store.set('targetLang', 'fr');
    await clearAllEditorData();
    expect([...store.keys()]).toEqual(['targetLang']);
  });
});

describe('« Vider le cache » et déconnexion (A2)', () => {
  it('vide le cache IndexedDB et les corrections de l’éditeur', async () => {
    const cache = new TranslationCache({ indexedDB: new IDBFactory() });
    const k = await buildCacheKey({ imageBytes: new Uint8Array([1]), targetLang: 'fr' });
    await cache.put(k, { bubbles: [] });
    await saveEdits('https://x.test/a.png', doc('a'));
    store.set('targetLang', 'fr');

    await clearLocalReadingData(cache);

    expect(await cache.count()).toBe(0);
    expect([...store.keys()]).toEqual(['targetLang']);
  });

  it('efface les corrections même si le cache IndexedDB échoue, puis signale l’erreur', async () => {
    await saveEdits('https://x.test/a.png', doc('a'));
    const failing = { clear: () => Promise.reject(new Error('idb')) };
    await expect(clearLocalReadingData(failing)).rejects.toThrow('idb');
    expect([...store.keys()]).toEqual([]);
  });
});
