// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { PENDING_BATCH_KEY, PENDING_BATCH_TTL_MS, imageOriginsToRequest, requestImageAccess, takePendingBatch, unreadableImageOrigins } from '../src/image-access.js';

const store = new Map<string, unknown>();
const permissions = { contains: vi.fn<(p: unknown) => Promise<boolean>>(), request: vi.fn<(p: { origins: string[] }) => Promise<boolean>>() };
const executeScript = vi.fn<() => Promise<Array<{ result: string[] }>>>();

beforeEach(() => {
  store.clear();
  permissions.contains.mockReset().mockResolvedValue(false);
  permissions.request.mockReset().mockResolvedValue(true);
  executeScript.mockReset().mockResolvedValue([{ result: ['https://img.test'] }]);
  vi.stubGlobal('chrome', {
    permissions,
    scripting: { executeScript },
    storage: {
      session: {
        get: (key: string) => Promise.resolve(store.has(key) ? { [key]: store.get(key) } : {}),
        set: (o: Record<string, unknown>) => Promise.resolve(Object.entries(o).forEach(([k, v]) => store.set(k, v))),
        remove: (key: string) => Promise.resolve(void store.delete(key)),
      },
    },
  });
});
afterEach(() => vi.unstubAllGlobals());

const flush = (): Promise<void> => new Promise((r) => setTimeout(r, 0));

describe('accès aux images', () => {
  it('ne vise que le domaine des images illisibles, une seule fois, et retient la traduction demandée', async () => {
    expect(await imageOriginsToRequest(7)).toEqual(['https://img.test']);
    expect(await requestImageAccess(['https://img.test'], 7)).toBe(true);
    expect(permissions.request).toHaveBeenCalledWith({ origins: ['https://img.test/*'] });
    await flush();
    expect(store.get(PENDING_BATCH_KEY)).toMatchObject({ tabId: 7 });
    // Refusé ou accordé : la question n'est pas reposée.
    expect(await imageOriginsToRequest(7)).toEqual([]);
  });

  it('ne demande rien si l’accès est déjà là, si tout est lisible ou si la page est protégée', async () => {
    permissions.contains.mockResolvedValue(true);
    expect(await imageOriginsToRequest(7)).toEqual([]);
    permissions.contains.mockResolvedValue(false);
    executeScript.mockResolvedValue([{ result: [] }]);
    expect(await imageOriginsToRequest(7)).toEqual([]);
    executeScript.mockRejectedValue(new Error('chrome://'));
    expect(await imageOriginsToRequest(7)).toEqual([]);
    expect(await requestImageAccess([], 7)).toBe(true);
    expect(permissions.request).not.toHaveBeenCalled();
  });

  it('la traduction en attente ne sert qu’une fois, et pas longtemps après', async () => {
    store.set(PENDING_BATCH_KEY, { tabId: 7, at: 1000 });
    expect(await takePendingBatch(1000 + PENDING_BATCH_TTL_MS - 1)).toBe(7);
    expect(await takePendingBatch(1000)).toBeUndefined();
    store.set(PENDING_BATCH_KEY, { tabId: 7, at: 1000 });
    expect(await takePendingBatch(1000 + PENDING_BATCH_TTL_MS)).toBeUndefined();
  });

  it('dans la page : grandes images https d’un autre domaine que la page ne peut pas relire', async () => {
    const add = (src: string, side: number): void => {
      const img = document.createElement('img');
      img.src = src;
      img.getBoundingClientRect = () => new DOMRect(0, 0, side, side);
      document.body.append(img);
    };
    vi.stubGlobal('DOMRect', class { constructor(readonly x: number, readonly y: number, readonly width: number, readonly height: number) {} });
    add('https://img.test/1.png', 800);
    add('https://img.test/2.png', 800);
    add('https://open.test/1.png', 800);
    add('https://icons.test/i.png', 24);
    add(`${location.origin}/same.png`, 800);
    const fetchMock = vi.fn((src: string) => (src.startsWith('https://open.test') ? Promise.resolve({ ok: true }) : Promise.reject(new TypeError('CORS'))));
    vi.stubGlobal('fetch', fetchMock);
    expect(await unreadableImageOrigins()).toEqual(['https://img.test']);
    expect(fetchMock).toHaveBeenCalledTimes(2); // une image par domaine
  });
});
