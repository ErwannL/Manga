import { readFileSync } from 'node:fs';
import { afterEach, describe, expect, it } from 'vitest';
import type { FastifyInstance } from 'fastify';
import { parse } from 'yaml';
import { Validator } from '@seriousme/openapi-schema-validator';
import { buildApp } from '../src/app.js';
import type { PipelineFactory } from '../src/app.js';
import { PRODUCT_NAME, PRODUCT_NAME_TOKEN } from '@manga/shared';
import { OPENAPI_PATH } from '../src/routes/v1.js';
import { MAX_ACTIVE_API_KEYS } from '../src/services/api-keys.js';
import { PASSWORD, exhaustPlanQuota, makeStore, register, testConfig, translatePayload, png } from './helpers.js';

const KEY_RE = /^mk_test_[a-f0-9]{16}_[A-Za-z0-9_-]{43}$/;

let app: FastifyInstance | undefined;
afterEach(async () => {
  await app?.close();
  app = undefined;
});

interface CreatedKey {
  apiKey: { id: string; name: string; prefix: string; lastUsedAt: string | null; revokedAt: string | null };
  key: string;
}

async function setup(overrides = {}, extra: Partial<Parameters<typeof buildApp>[0]> = {}) {
  app = await buildApp({ config: testConfig(overrides), store: makeStore(), ...extra });
  return app;
}

async function createKey(a: FastifyInstance, cookie: string, name = 'prod'): Promise<CreatedKey> {
  const res = await a.inject({ method: 'POST', url: '/me/api-keys', headers: { cookie }, payload: { name } });
  expect(res.statusCode).toBe(201);
  return res.json<CreatedKey>();
}

const bearer = (key: string) => ({ authorization: `Bearer ${key}` });
const v1Translate = (a: FastifyInstance, key: string, extra: Record<string, unknown> = {}) =>
  a.inject({ method: 'POST', url: '/v1/pages/translate', headers: bearer(key), payload: translatePayload({ image: png(), ...extra }) });

describe('gestion des clés (/me/api-keys)', () => {
  it('affiche le secret une seule fois, jamais relisible ; liste sans secret ni empreinte', async () => {
    const a = await setup();
    const { cookie } = await register(a);
    const created = await createKey(a, cookie, 'Studio A');
    expect(created.key).toMatch(KEY_RE);
    expect(created.key.startsWith(created.apiKey.prefix)).toBe(true);
    const secret = created.key.slice(created.apiKey.prefix.length + 1);

    const list = await a.inject({ method: 'GET', url: '/me/api-keys', headers: { cookie } });
    expect(list.statusCode).toBe(200);
    expect(list.body).not.toContain(secret);
    expect(list.body).not.toContain('keyHash');
    const keys = list.json<{ apiKeys: CreatedKey['apiKey'][] }>().apiKeys;
    expect(keys).toHaveLength(1);
    expect(keys[0]).toMatchObject({ name: 'Studio A', prefix: created.apiKey.prefix, lastUsedAt: null, revokedAt: null });

    // Stockage : seule l'empreinte SHA-256, jamais la clé.
    const stored = await a.store.apiKeys.findByPrefix(created.apiKey.prefix);
    expect(stored?.keyHash).toMatch(/^[a-f0-9]{64}$/);
    expect(JSON.stringify(stored)).not.toContain(secret);
  });

  it('exige une session, valide le nom et plafonne à 10 clés actives', async () => {
    const a = await setup();
    const { cookie } = await register(a);
    expect((await a.inject({ method: 'POST', url: '/me/api-keys', payload: { name: 'x' } })).statusCode).toBe(401);
    expect((await a.inject({ method: 'POST', url: '/me/api-keys', headers: { cookie }, payload: { name: '' } })).statusCode).toBe(400);
    const first = await createKey(a, cookie, 'k0');
    for (let i = 1; i < MAX_ACTIVE_API_KEYS; i++) await createKey(a, cookie, `k${i}`);
    const over = await a.inject({ method: 'POST', url: '/me/api-keys', headers: { cookie }, payload: { name: 'trop' } });
    expect(over.statusCode).toBe(403);
    expect(over.json<{ error: string }>().error).toBe('API_KEY_LIMIT');
    // Révoquer libère une place.
    expect((await a.inject({ method: 'DELETE', url: `/me/api-keys/${first.apiKey.id}`, headers: { cookie } })).statusCode).toBe(204);
    expect((await a.inject({ method: 'POST', url: '/me/api-keys', headers: { cookie }, payload: { name: 'ok' } })).statusCode).toBe(201);
  });

  it("une clé d'API ne peut pas gérer les clés ; la clé d'un autre compte n'est pas révocable", async () => {
    const a = await setup();
    const alice = await register(a, 'alice@example.com');
    const bob = await register(a, 'bob@example.com');
    const k = await createKey(a, alice.cookie);
    expect((await a.inject({ method: 'GET', url: '/me/api-keys', headers: bearer(k.key) })).statusCode).toBe(401);
    expect((await a.inject({ method: 'DELETE', url: `/me/api-keys/${k.apiKey.id}`, headers: { cookie: bob.cookie } })).statusCode).toBe(404);
    expect((await v1Translate(a, k.key)).statusCode).toBe(200);
  });
});

describe('authentification /v1', () => {
  it('accepte Bearer et X-Api-Key, met à jour lastUsedAt', async () => {
    const a = await setup();
    const { cookie } = await register(a);
    const k = await createKey(a, cookie);
    expect((await a.inject({ method: 'GET', url: '/v1/usage', headers: bearer(k.key) })).statusCode).toBe(200);
    expect((await a.inject({ method: 'GET', url: '/v1/usage', headers: { 'x-api-key': k.key } })).statusCode).toBe(200);
    const list = await a.inject({ method: 'GET', url: '/me/api-keys', headers: { cookie } });
    expect(list.json<{ apiKeys: CreatedKey['apiKey'][] }>().apiKeys[0]?.lastUsedAt).not.toBeNull();
  });

  it('refuse absente, malformée, au secret erroné (401 générique sans écho de la clé)', async () => {
    const a = await setup();
    const { cookie } = await register(a);
    const k = await createKey(a, cookie);
    const wrong = `${k.apiKey.prefix}_${'A'.repeat(43)}`;
    for (const headers of [{}, bearer('mk_test_nope'), bearer(wrong), { 'x-api-key': wrong }, { authorization: 'Basic abc' }]) {
      const res = await a.inject({ method: 'GET', url: '/v1/usage', headers });
      expect(res.statusCode).toBe(401);
      expect(res.json<{ error: string }>().error).toBe('INVALID_API_KEY');
      expect(res.body).not.toContain('mk_test_');
    }
    // Un jeton de session n'ouvre pas /v1.
    expect((await a.inject({ method: 'GET', url: '/v1/usage', headers: { cookie } })).statusCode).toBe(401);
  });

  it('une clé révoquée répond 401', async () => {
    const a = await setup();
    const { cookie } = await register(a);
    const k = await createKey(a, cookie);
    expect((await a.inject({ method: 'GET', url: '/v1/usage', headers: bearer(k.key) })).statusCode).toBe(200);
    expect((await a.inject({ method: 'DELETE', url: `/me/api-keys/${k.apiKey.id}`, headers: { cookie } })).statusCode).toBe(204);
    const res = await a.inject({ method: 'GET', url: '/v1/usage', headers: bearer(k.key) });
    expect(res.statusCode).toBe(401);
    const list = await a.inject({ method: 'GET', url: '/me/api-keys', headers: { cookie } });
    expect(list.json<{ apiKeys: CreatedKey['apiKey'][] }>().apiKeys[0]?.revokedAt).not.toBeNull();
  });
});

describe('accès aux séries via /v1', () => {
  it("une clé agit comme son propriétaire : la clé d'un autre utilisateur n'ouvre pas ses séries", async () => {
    const a = await setup();
    const alice = await register(a, 'alice@example.com');
    const bob = await register(a, 'bob@example.com');
    const ka = await createKey(a, alice.cookie);
    const kb = await createKey(a, bob.cookie);

    const created = await a.inject({ method: 'POST', url: '/v1/series', headers: bearer(ka.key), payload: { name: 'Ma série', sourceLang: 'ja' } });
    expect(created.statusCode).toBe(201);
    const id = created.json<{ series: { id: string } }>().series.id;

    expect((await a.inject({ method: 'GET', url: `/v1/series/${id}`, headers: bearer(ka.key) })).statusCode).toBe(200);
    expect((await a.inject({ method: 'GET', url: `/v1/series/${id}`, headers: bearer(kb.key) })).statusCode).toBe(404);
    expect((await a.inject({ method: 'DELETE', url: `/v1/series/${id}`, headers: bearer(kb.key) })).statusCode).toBe(404);
    expect((await a.inject({ method: 'GET', url: '/v1/series', headers: bearer(kb.key) })).json<{ series: unknown[] }>().series).toHaveLength(0);
    expect((await v1Translate(a, kb.key, { seriesId: id })).statusCode).toBe(404);

    // Glossaire et personnages.
    const g = await a.inject({
      method: 'POST',
      url: `/v1/series/${id}/glossary`,
      headers: bearer(ka.key),
      payload: { sourceTerm: '先輩', translations: { fr: 'senpai' }, locked: true },
    });
    expect(g.statusCode).toBe(201);
    const c = await a.inject({ method: 'POST', url: `/v1/series/${id}/characters`, headers: bearer(ka.key), payload: { sourceName: '太郎', names: { fr: 'Taro' } } });
    expect(c.statusCode).toBe(201);
    expect((await a.inject({ method: 'GET', url: `/v1/series/${id}/glossary`, headers: bearer(kb.key) })).statusCode).toBe(404);
    // La série créée via la clé est visible dans la session du propriétaire (mêmes données).
    expect((await a.inject({ method: 'GET', url: `/series/${id}`, headers: { cookie: alice.cookie } })).statusCode).toBe(200);

    // Mémoire de série appliquée à la traduction.
    const ok = await v1Translate(a, ka.key, { seriesId: id, chapterId: 'ch-1' });
    expect(ok.statusCode).toBe(200);
    expect(ok.json<{ warnings?: unknown[] }>().warnings).toBeDefined();
  });
});

describe('translate via /v1 : quota, crédits et coûts du propriétaire', () => {
  it('consomme le quota du propriétaire, journalise le coût, supporte le contexte de chapitre', async () => {
    const factory: PipelineFactory = (cfg) => ({
      processPage: async (_page, opts) => {
        await cfg.onCost?.({ provider: 'anthropic', model: 'claude-test', inputUnits: 10, outputUnits: 5, costMicroEur: 777 });
        return {
          pageIndex: 0,
          bubbles: [{ id: 'b1', bbox: { x: 10, y: 10, width: 100, height: 100 }, readingOrder: 0 }],
          ocr: [{ bubbleId: 'b1', text: `ctx:${opts.previousPages?.length ?? 0}`, sourceLang: 'ja' }],
          translations: [{ bubbleId: 'b1', text: `ctx:${opts.previousPages?.length ?? 0}` }],
        } as never;
      },
      processChapter: () => Promise.reject(new Error('unused')),
    });
    const a = await setup({}, { pipelineFactory: factory });
    const { cookie, id } = await register(a);
    const k = await createKey(a, cookie);

    const r1 = await v1Translate(a, k.key, { chapterId: 'c1' });
    expect(r1.statusCode).toBe(200);
    expect(r1.headers['x-ratelimit-limit']).toBeDefined();
    expect(r1.json<{ quota: { pagesUsed: number }; bubbles: Array<{ translatedText: string }> }>().quota.pagesUsed).toBe(1);
    const r2 = await v1Translate(a, k.key, { chapterId: 'c1' });
    expect(r2.json<{ bubbles: Array<{ translatedText: string }> }>().bubbles[0]?.translatedText).toBe('ctx:1');

    const usage = (await a.inject({ method: 'GET', url: '/v1/usage', headers: bearer(k.key) })).json<{
      quota: { pagesUsed: number };
      totalCostMicroEur: number;
      costLogs: Array<{ userId: string; costMicroEur: number }>;
    }>();
    expect(usage.quota.pagesUsed).toBe(2);
    expect(usage.totalCostMicroEur).toBe(1554);
    expect(usage.costLogs[0]).toMatchObject({ userId: id, costMicroEur: 777 });
    // Même compteur côté session (/me/usage).
    const me = (await a.inject({ method: 'GET', url: '/me/usage', headers: { cookie } })).json<{ quota: { pagesUsed: number } }>();
    expect(me.quota.pagesUsed).toBe(2);
  });

  it('402 quand le quota et les crédits du propriétaire sont épuisés', async () => {
    const a = await setup();
    const { cookie, id } = await register(a);
    const k = await createKey(a, cookie);
    await exhaustPlanQuota(a, id);
    const res = await v1Translate(a, k.key);
    expect(res.statusCode).toBe(402);
    expect(res.json<{ error: string }>().error).toBe('QUOTA_EXCEEDED');
  });
});

describe('rate limiting par clé', () => {
  it('429 propre avec en-têtes X-RateLimit-* et Retry-After, indépendant par clé', async () => {
    const a = await setup({ apiKeyRateLimitMax: 3, apiKeyRateLimitWindowSeconds: 60 });
    const { cookie } = await register(a);
    const k1 = await createKey(a, cookie, 'un');
    const k2 = await createKey(a, cookie, 'deux');
    const get = (key: string) => a.inject({ method: 'GET', url: '/v1/usage', headers: { ...bearer(key), 'x-forwarded-for': '1.2.3.4' } });
    const r1 = await get(k1.key);
    expect(r1.headers['x-ratelimit-limit']).toBe('3');
    expect(r1.headers['x-ratelimit-remaining']).toBe('2');
    expect(Number(r1.headers['x-ratelimit-reset'])).toBeGreaterThan(0);
    await get(k1.key);
    await get(k1.key);
    const blocked = await get(k1.key);
    expect(blocked.statusCode).toBe(429);
    expect(blocked.json<{ error: string }>().error).toBe('RATE_LIMITED');
    expect(blocked.headers['retry-after']).toBeDefined();
    expect(blocked.headers['x-ratelimit-remaining']).toBe('0');
    // Une autre clé (même IP) n'est pas affectée.
    expect((await get(k2.key)).statusCode).toBe(200);
  });
});

describe('CORS de /v1 (serveur à serveur)', () => {
  const preflight = (a: FastifyInstance, origin: string) =>
    a.inject({
      method: 'OPTIONS',
      url: '/v1/pages/translate',
      headers: { origin, 'access-control-request-method': 'POST', 'access-control-request-headers': 'authorization' },
    });

  it('aucune origine navigateur autorisée par défaut, même celles du site et de l’extension', async () => {
    const a = await setup({ siteOrigins: ['https://site.example.com'], extensionOrigins: [`chrome-extension://${'a'.repeat(32)}`] });
    for (const origin of ['https://evil.example.org', 'https://site.example.com']) {
      const res = await preflight(a, origin);
      expect(res.headers['access-control-allow-origin']).toBeUndefined();
    }
    const real = await a.inject({ method: 'GET', url: '/v1/openapi.json', headers: { origin: 'https://site.example.com' } });
    expect(real.headers['access-control-allow-origin']).toBeUndefined();
    // Le CORS du reste de l'API est inchangé.
    const me = await a.inject({ method: 'OPTIONS', url: '/me', headers: { origin: 'https://site.example.com', 'access-control-request-method': 'GET' } });
    expect(me.headers['access-control-allow-origin']).toBe('https://site.example.com');
  });

  it('autorise explicitement V1_CORS_ORIGINS, sans credentials', async () => {
    const a = await setup({ v1CorsOrigins: ['https://partner.example.com'] });
    const res = await preflight(a, 'https://partner.example.com');
    expect(res.headers['access-control-allow-origin']).toBe('https://partner.example.com');
    expect(res.headers['access-control-allow-credentials']).toBeUndefined();
    expect((await preflight(a, 'https://other.example.com')).headers['access-control-allow-origin']).toBeUndefined();
  });
});

describe('aucune clé dans les journaux', () => {
  it("n'écrit ni la clé ni les en-têtes d'authentification, y compris sur échec et erreur interne", async () => {
    const lines: string[] = [];
    const boom: PipelineFactory = () => ({
      processPage: () => Promise.reject(new Error('provider down')),
      processChapter: () => Promise.reject(new Error('unused')),
    });
    const a = await setup({}, { logStream: { write: (c) => void lines.push(c) }, pipelineFactory: boom });
    const { cookie } = await register(a);
    const k = await createKey(a, cookie);
    const secret = k.key.slice(k.apiKey.prefix.length + 1);
    const bad = `${k.apiKey.prefix}_${'B'.repeat(43)}`;

    await a.inject({ method: 'GET', url: '/v1/usage', headers: bearer(k.key) });
    await a.inject({ method: 'GET', url: '/v1/usage', headers: { 'x-api-key': k.key } });
    await a.inject({ method: 'GET', url: '/v1/usage', headers: bearer(bad) });
    expect((await v1Translate(a, k.key)).statusCode).toBe(502); // journalise l'erreur du pipeline
    // La redaction masque les en-têtes même si un code futur les journalise.
    a.log.info({ headers: { authorization: `Bearer ${k.key}`, 'x-api-key': k.key } }, 'probe');

    const all = lines.join('');
    expect(all.length).toBeGreaterThan(0);
    expect(all).toContain('[Redacted]');
    for (const forbidden of [k.key, secret, bad, 'B'.repeat(43)]) expect(all).not.toContain(forbidden);
    expect(all).not.toContain(PASSWORD);
  });
});

describe('RGPD', () => {
  it("l'export contient les métadonnées des clés, jamais le secret ; la suppression du compte supprime les clés", async () => {
    const a = await setup();
    const { cookie, id } = await register(a);
    const k = await createKey(a, cookie, 'export-me');
    const revoked = await createKey(a, cookie, 'old');
    await a.inject({ method: 'DELETE', url: `/me/api-keys/${revoked.apiKey.id}`, headers: { cookie } });
    const secret = k.key.slice(k.apiKey.prefix.length + 1);

    const exp = await a.inject({ method: 'GET', url: '/me/export', headers: { cookie } });
    expect(exp.statusCode).toBe(200);
    expect(exp.body).not.toContain(secret);
    expect(exp.body).not.toContain('keyHash');
    const keys = exp.json<{ apiKeys: Array<{ name: string; prefix: string; revokedAt: string | null }> }>().apiKeys;
    expect(keys.map((x) => x.name)).toEqual(['export-me', 'old']);
    expect(keys[1]?.revokedAt).not.toBeNull();

    const del = await a.inject({ method: 'DELETE', url: '/me', headers: { cookie }, payload: { password: PASSWORD } });
    expect(del.statusCode).toBe(204);
    expect(await a.store.apiKeys.listForUser(id)).toHaveLength(0);
    expect(await a.store.apiKeys.findByPrefix(k.apiKey.prefix)).toBeUndefined();
    expect((await a.inject({ method: 'GET', url: '/v1/usage', headers: bearer(k.key) })).statusCode).toBe(401);
  });
});

describe('documentation OpenAPI', () => {
  interface Spec {
    openapi: string;
    paths: Record<string, Record<string, { operationId?: string }>>;
  }

  it('est du OpenAPI 3.1 valide, servie en JSON et YAML, et documente toutes les routes /v1', async () => {
    const routes: Array<{ method: string; url: string }> = [];
    const a = await setup({}, { onRoute: (r) => void (r.method !== 'HEAD' && routes.push(r)) });
    const json = await a.inject({ method: 'GET', url: '/v1/openapi.json' });
    expect(json.statusCode).toBe(200);
    const spec = json.json<Spec>();
    expect(spec.openapi).toMatch(/^3\.1\./);

    // Validation stricte contre le méta-schéma OpenAPI 3.1 (hors réseau : schémas embarqués).
    const verdict = await new Validator().validate(readFileSync(OPENAPI_PATH, 'utf8'));
    expect(verdict.errors).toBeUndefined();
    expect(verdict.valid).toBe(true);

    const fromFile = parse(readFileSync(OPENAPI_PATH, 'utf8').replaceAll(PRODUCT_NAME_TOKEN, PRODUCT_NAME)) as Spec;
    expect(spec).toEqual(fromFile);
    expect(JSON.stringify(spec)).not.toContain(PRODUCT_NAME_TOKEN);
    expect((spec as unknown as { info: { title: string } }).info.title.startsWith(PRODUCT_NAME)).toBe(true);
    expect((await a.inject({ method: 'GET', url: '/v1/openapi.yaml' })).headers['content-type']).toContain('yaml');

    const v1 = routes.filter((r) => r.url.startsWith('/v1/'));
    expect(v1.length).toBeGreaterThan(15);
    const missing = v1
      .filter((r) => {
        const oasPath = r.url.replace(/:(\w+)/g, '{$1}');
        return !spec.paths[oasPath]?.[r.method.toLowerCase()];
      })
      .map((r) => `${r.method} ${r.url}`);
    expect(missing).toEqual([]);

    // Inversement : chaque opération documentée existe, et les operationId sont uniques.
    const implemented = new Set(v1.map((r) => `${r.method.toLowerCase()} ${r.url.replace(/:(\w+)/g, '{$1}')}`));
    const ids: string[] = [];
    for (const [p, ops] of Object.entries(spec.paths)) {
      for (const [m, op] of Object.entries(ops)) {
        if (!['get', 'post', 'put', 'delete'].includes(m)) continue;
        expect(implemented.has(`${m} ${p}`), `${m} ${p} documentée mais absente`).toBe(true);
        ids.push(op.operationId ?? '');
      }
    }
    expect(ids.every((i) => i !== '')).toBe(true);
    expect(new Set(ids).size).toBe(ids.length);
  });
});
