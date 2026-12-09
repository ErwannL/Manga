import { describe, expect, it, vi } from 'vitest';
import { buildApp } from '../src/app.js';
import { loadConfig } from '../src/config.js';
import { NoopSharedTranslationStore } from '../src/services/shared-cache.js';
import type {
  RightsAgreement,
  RightsAgreementProvider,
  SharedTranslation,
  SharedTranslationStore,
} from '../src/services/shared-cache.js';
import { makeApp, makeStore, postTranslate, register, testConfig } from './helpers.js';

const NOW = new Date('2026-12-10T12:00:00Z');

/** Store espion : mémorise ce qu'on lui écrit pour vérifier qu'une lecture/écriture a (ou non) eu lieu. */
function spyStore(): SharedTranslationStore & { get: ReturnType<typeof vi.fn>; put: ReturnType<typeof vi.fn> } {
  const data = new Map<string, SharedTranslation>();
  return {
    get: vi.fn((k: object) => Promise.resolve(data.get(JSON.stringify(k)))),
    put: vi.fn((k: object, v: SharedTranslation) => {
      data.set(JSON.stringify(k), v);
      return Promise.resolve();
    }),
  };
}

const agreement = (workId: string, over: Partial<RightsAgreement> = {}): RightsAgreement => ({
  id: 'ag-1',
  partnerId: 'partner-1',
  workId,
  scope: 'translation_cache',
  startsAt: new Date('2026-01-01T00:00:00Z'),
  endsAt: new Date('2027-01-01T00:00:00Z'),
  languages: ['fr'],
  revokedAt: null,
  ...over,
});

async function setup(opts: { enabled: boolean; agreements?: (workId: string) => RightsAgreement[] }) {
  const store = spyStore();
  const provider: RightsAgreementProvider = {
    listForWork: (id) => Promise.resolve(opts.agreements ? opts.agreements(id) : []),
  };
  const app = await buildApp({
    config: testConfig({ sharedCacheEnabled: opts.enabled }),
    store: makeStore(),
    clock: () => NOW,
    sharedTranslationStore: store,
    rightsAgreements: provider,
  });
  const { cookie } = await register(app);
  const created = await app.inject({ method: 'POST', url: '/series', headers: { cookie }, payload: { name: 'Œuvre', sourceLang: 'ja' } });
  const workId = (created.json() as { series: { id: string } }).series.id;
  return { app, cookie, store, workId };
}

describe('cache partagé serveur', () => {
  it('est désactivé par défaut (configuration)', () => {
    expect(loadConfig({ NODE_ENV: 'test', SESSION_SECRET: 'x'.repeat(40) }).sharedCacheEnabled).toBe(false);
    expect(loadConfig({ NODE_ENV: 'test', SESSION_SECRET: 'x'.repeat(40), SHARED_CACHE_ENABLED: 'true' }).sharedCacheEnabled).toBe(true);
  });

  it('par défaut, le store par défaut ne stocke ni ne retourne rien', async () => {
    const app = await makeApp();
    expect(app.sharedCache.store).toBeInstanceOf(NoopSharedTranslationStore);
    const key = { imageHash: 'h', targetLang: 'fr', memoryVersion: 'm', workId: 'w' };
    await app.sharedCache.store.put(key, { bubbles: [] });
    expect(await app.sharedCache.store.get(key)).toBeUndefined();
    expect(await app.sharedCache.policy.isSharingAllowed({ workId: 'w', targetLang: 'fr' })).toBe(false);
  });

  it('configuration par défaut : aucune lecture ni écriture n’atteint le store', async () => {
    const store = spyStore();
    const app = await buildApp({ config: testConfig(), store: makeStore(), sharedTranslationStore: store });
    const { cookie } = await register(app);
    const created = await app.inject({ method: 'POST', url: '/series', headers: { cookie }, payload: { name: 'Œuvre', sourceLang: 'ja' } });
    const seriesId = (created.json() as { series: { id: string } }).series.id;
    expect((await postTranslate(app, cookie, { seriesId })).statusCode).toBe(200);
    expect((await postTranslate(app, cookie)).statusCode).toBe(200);
    expect(store.get).not.toHaveBeenCalled();
    expect(store.put).not.toHaveBeenCalled();
  });

  it('drapeau activé mais aucun accord : le store n’est pas consulté', async () => {
    const { app, cookie, store, workId } = await setup({ enabled: true });
    expect((await postTranslate(app, cookie, { seriesId: workId })).statusCode).toBe(200);
    expect(store.get).not.toHaveBeenCalled();
    expect(store.put).not.toHaveBeenCalled();
  });

  it('accord valide mais drapeau désactivé : le store n’est pas consulté', async () => {
    const { app, cookie, store, workId } = await setup({ enabled: false, agreements: (id) => [agreement(id)] });
    expect((await postTranslate(app, cookie, { seriesId: workId })).statusCode).toBe(200);
    expect(store.get).not.toHaveBeenCalled();
    expect(store.put).not.toHaveBeenCalled();
  });

  it('accord valide et drapeau activé : le store est consulté, écrit, puis réutilisé', async () => {
    const { app, cookie, store, workId } = await setup({ enabled: true, agreements: (id) => [agreement(id)] });
    const first = await postTranslate(app, cookie, { seriesId: workId });
    expect(first.statusCode).toBe(200);
    expect(store.get).toHaveBeenCalledTimes(1);
    expect(store.put).toHaveBeenCalledTimes(1);
    expect(store.put.mock.calls[0]?.[0]).toMatchObject({ workId, targetLang: 'fr' });
    const second = await postTranslate(app, cookie, { seriesId: workId });
    expect(second.statusCode).toBe(200);
    expect(store.get).toHaveBeenCalledTimes(2);
    expect(store.put).toHaveBeenCalledTimes(1);
    expect((second.json() as { bubbles: unknown }).bubbles).toEqual((first.json() as { bubbles: unknown }).bubbles);
  });

  it.each([
    ['accord expiré', { endsAt: new Date('2026-12-01T00:00:00Z') }],
    ['accord pas encore commencé', { startsAt: new Date('2026-12-11T00:00:00Z'), endsAt: null }],
    ['accord révoqué', { revokedAt: new Date('2026-06-01T00:00:00Z') }],
    ['langue hors périmètre', { languages: ['en'] }],
    ['autre œuvre', { workId: 'autre-oeuvre' }],
  ] as Array<[string, Partial<RightsAgreement>]>)('%s : le store n’est pas consulté', async (_name, over) => {
    const { app, cookie, store, workId } = await setup({ enabled: true, agreements: () => [agreement(workId, over)] });
    expect((await postTranslate(app, cookie, { seriesId: workId })).statusCode).toBe(200);
    expect(store.get).not.toHaveBeenCalled();
    expect(store.put).not.toHaveBeenCalled();
  });

  it('une requête sans identifiant d’œuvre n’atteint jamais le store', async () => {
    const { app, cookie, store } = await setup({ enabled: true, agreements: (id) => [agreement(id)] });
    expect((await postTranslate(app, cookie)).statusCode).toBe(200);
    expect(store.get).not.toHaveBeenCalled();
  });

  it('un store défaillant ne casse pas la traduction', async () => {
    const store = spyStore();
    store.get.mockRejectedValue(new Error('boom'));
    const app = await buildApp({
      config: testConfig({ sharedCacheEnabled: true }),
      store: makeStore(),
      sharedTranslationStore: store,
      rightsAgreements: { listForWork: (id) => Promise.resolve([agreement(id, { endsAt: null })]) },
    });
    const { cookie } = await register(app);
    const created = await app.inject({ method: 'POST', url: '/series', headers: { cookie }, payload: { name: 'Œuvre', sourceLang: 'ja' } });
    const seriesId = (created.json() as { series: { id: string } }).series.id;
    expect((await postTranslate(app, cookie, { seriesId })).statusCode).toBe(200);
    expect(store.put).not.toHaveBeenCalled();
  });
});
