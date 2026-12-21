import { randomBytes } from 'node:crypto';
import Stripe from 'stripe';
import { afterEach, describe, expect, it } from 'vitest';
import type { FastifyInstance } from 'fastify';
import { createPipeline } from '@manga/pipeline';
import { PLANS } from '@manga/shared';
import { buildApp } from '../src/app.js';
import type { StripeConfig } from '../src/config.js';
import { FakePaymentProvider } from '../src/services/payments/fake.js';
import { PASSWORD, makeStore, pngWithSize, register, testConfig, translatePayload, png } from './helpers.js';

/**
 * Recette indépendante (carte 234) : vérifications transverses des règles communes (CLAUDE.md), rejouées
 * sur Postgres par `npm run test:integration`.
 */

let app: FastifyInstance | undefined;
afterEach(async () => {
  await app?.close();
  app = undefined;
});

const SECRET = 'whsec_recette_test_secret';
const STRIPE: StripeConfig = {
  secretKey: 'sk_test_local_only',
  webhookSecret: SECRET,
  priceMonthly: 'price_test_monthly',
  priceAnnual: 'price_test_annual',
  creditPrices: { pack_50: 'price_test_pack_50' },
  siteUrl: 'http://localhost:4321',
};
const stripeClient = new Stripe('sk_test_local_only');

async function build(overrides = {}, extra: Partial<Parameters<typeof buildApp>[0]> = {}): Promise<FastifyInstance> {
  app = await buildApp({ config: testConfig({ seriesRateLimitMax: 100_000, apiKeyRateLimitMax: 100_000, ...overrides }), store: makeStore(), ...extra });
  return app;
}

let seq = 0;
function signedEvent(type: string, object: Record<string, unknown>, id = `evt_recette_${++seq}`): { payload: string; signature: string } {
  const payload = JSON.stringify({ id, object: 'event', type, created: 1_800_200_000 + seq, api_version: '2026-01-01', data: { object } });
  return { payload, signature: stripeClient.webhooks.generateTestHeaderString({ payload, secret: SECRET }) };
}
const postWebhook = (a: FastifyInstance, e: { payload: string; signature: string }) =>
  a.inject({ method: 'POST', url: '/billing/webhook', headers: { 'content-type': 'application/json', 'stripe-signature': e.signature }, payload: e.payload });

async function createApiKey(a: FastifyInstance, cookie: string): Promise<string> {
  const res = await a.inject({ method: 'POST', url: '/me/api-keys', headers: { cookie }, payload: { name: 'recette' } });
  expect(res.statusCode).toBe(201);
  return res.json<{ key: string }>().key;
}

const UUID = '11111111-1111-4111-8111-111111111111';
const fill = (url: string): string => url.replace(/:chapterId/g, 'ch1').replace(/:pageIndex/g, '0').replace(/:(id|userId|itemId)\b/g, UUID);

/** Routes volontairement accessibles sans identifiants (tout le reste exige une session ou une clé d'API). */
const PUBLIC_ROUTES = new Set([
  'GET /health',
  'POST /auth/register',
  'POST /auth/login',
  'POST /auth/token',
  'POST /billing/webhook', // protégé par la signature Stripe
  'GET /v1/openapi.json',
  'GET /v1/openapi.yaml',
]);

describe('contrôle d’accès côté serveur : chaque route', () => {
  it('exige une authentification (401) sauf la liste blanche, et ne mélange pas sessions et clés d’API', async () => {
    const routes: Array<{ method: string; url: string }> = [];
    const a = await build({}, { onRoute: (r) => void (r.method !== 'HEAD' && r.method !== 'OPTIONS' && routes.push(r)) });
    const { cookie } = await register(a);
    const key = await createApiKey(a, cookie);
    expect(routes.length).toBeGreaterThan(50);

    const seen = new Set<string>();
    for (const r of routes) {
      const label = `${r.method} ${r.url}`;
      seen.add(label);
      const url = fill(r.url);
      const send = (headers: Record<string, string>) =>
        a.inject({ method: r.method as 'GET', url, headers, ...(r.method === 'GET' || r.method === 'DELETE' ? {} : { payload: {} }) });
      const isV1 = r.url.startsWith('/v1/');
      if (PUBLIC_ROUTES.has(label)) {
        if (label === 'POST /billing/webhook') expect((await send({})).statusCode, label).toBeGreaterThanOrEqual(400);
        continue;
      }
      // Sans aucun identifiant.
      expect((await send({})).statusCode, `${label} sans identifiants`).toBe(401);
      // Mauvais type d'identifiant : une clé d'API n'ouvre pas les routes de session, une session n'ouvre pas /v1.
      if (isV1) expect((await send({ cookie })).statusCode, `${label} avec cookie de session`).toBe(401);
      else expect((await send({ authorization: `Bearer ${key}` })).statusCode, `${label} avec clé d'API`).toBe(401);
    }
    // La liste blanche ne contient que des routes qui existent (pas de dérive silencieuse).
    for (const p of PUBLIC_ROUTES) expect(seen.has(p), `${p} absente des routes`).toBe(true);
  });

  it('une clé révoquée ou d’un compte supprimé est refusée', async () => {
    const a = await build();
    const { cookie } = await register(a);
    const key = await createApiKey(a, cookie);
    const id = (await a.inject({ method: 'GET', url: '/me/api-keys', headers: { cookie } })).json<{ apiKeys: Array<{ id: string }> }>().apiKeys[0]?.id;
    expect((await a.inject({ method: 'GET', url: '/v1/usage', headers: { authorization: `Bearer ${key}` } })).statusCode).toBe(200);
    expect((await a.inject({ method: 'DELETE', url: `/me/api-keys/${id}`, headers: { cookie } })).statusCode).toBe(204);
    expect((await a.inject({ method: 'GET', url: '/v1/usage', headers: { authorization: `Bearer ${key}` } })).statusCode).toBe(401);

    const second = await createApiKey(a, cookie);
    expect((await a.inject({ method: 'DELETE', url: '/me', headers: { cookie }, payload: { password: PASSWORD } })).statusCode).toBe(204);
    expect((await a.inject({ method: 'GET', url: '/v1/usage', headers: { authorization: `Bearer ${second}` } })).statusCode).toBe(401);
  });
});

describe('rate limiting des routes sensibles', () => {
  it('auth, clés d’API, export, suppression, paiement et traduction répondent 429 au-delà de la limite', async () => {
    const a = await build({ authRateLimitMax: 3, billingRateLimitMax: 3, pagesRateLimitMax: 5 });
    const sensitive: Array<[string, string, number]> = [
      ['POST', '/auth/register', 3],
      ['POST', '/auth/login', 3],
      ['POST', '/auth/token', 3],
      ['POST', '/auth/logout', 3],
      ['GET', '/me/api-keys', 3],
      ['POST', '/me/api-keys', 3],
      ['DELETE', `/me/api-keys/${UUID}`, 3],
      ['GET', '/me/export', 3],
      ['DELETE', '/me', 3],
      ['POST', '/billing/checkout', 3],
      ['POST', '/billing/portal', 3],
      ['GET', '/billing/status', 3],
      ['POST', '/pages/translate', 5],
    ];
    for (const [method, url, max] of sensitive) {
      const statuses: number[] = [];
      for (let i = 0; i < max + 1; i++) {
        statuses.push((await a.inject({ method: method as 'GET', url, ...(method === 'GET' ? {} : { payload: {} }) })).statusCode);
      }
      expect(statuses.at(-1), `${method} ${url}`).toBe(429);
      expect(statuses.slice(0, max).includes(429), `${method} ${url} : limite atteinte trop tôt`).toBe(false);
    }
  });
});

describe('quota bloquant en concurrence', () => {
  it('requêtes simultanées par session ET par clé d’API : jamais plus que le quota (et les crédits)', async () => {
    const a = await build();
    const { cookie, id } = await register(a);
    const key = await createApiKey(a, cookie);
    const n = PLANS.free.pagesPerPeriod;
    await a.store.users.addCredits(id, 5);
    const viaSession = () =>
      a.inject({ method: 'POST', url: '/pages/translate', headers: { cookie }, payload: translatePayload({ image: png() }) });
    const viaKey = () =>
      a.inject({ method: 'POST', url: '/v1/pages/translate', headers: { authorization: `Bearer ${key}` }, payload: translatePayload({ image: png() }) });
    const results = await Promise.all(Array.from({ length: 2 * (n + 10) }, (_, i) => (i % 2 === 0 ? viaSession() : viaKey())));
    expect(results.filter((r) => r.statusCode === 200)).toHaveLength(n + 5);
    expect(results.filter((r) => r.statusCode === 402)).toHaveLength(2 * (n + 10) - (n + 5));
    expect((await a.store.users.findById(id))?.credits).toBe(0);
    expect(await a.store.quotas.pagesUsed(id, `${new Date().getUTCFullYear()}-${String(new Date().getUTCMonth() + 1).padStart(2, '0')}-01`)).toBe(n);
  });
});

describe('webhooks Stripe : idempotence sous concurrence', () => {
  it('20 livraisons simultanées du même événement signé : un seul crédit', async () => {
    const provider = new FakePaymentProvider(SECRET);
    const a = await build({ stripe: STRIPE }, { paymentProvider: provider });
    const { id } = await register(a);
    const evt = signedEvent('checkout.session.completed', {
      id: 'cs_recette_pack',
      object: 'checkout.session',
      mode: 'payment',
      payment_status: 'paid',
      customer: 'cus_recette',
      metadata: { userId: id, kind: 'credits', pack: 'pack_50' },
    });
    const results = await Promise.all(Array.from({ length: 20 }, () => postWebhook(a, evt)));
    expect(results.every((r) => r.statusCode === 200)).toBe(true);
    expect(results.filter((r) => r.json<{ result: string }>().result === 'processed')).toHaveLength(1);
    expect((await a.store.users.findById(id))?.credits).toBe(50);
  });
});

describe('RGPD : export complet', () => {
  it('exporte pages de travail (créées ou possédées) et état de paiement ; jamais de secret', async () => {
    const provider = new FakePaymentProvider(SECRET);
    const a = await build({ stripe: STRIPE }, { paymentProvider: provider });
    const owner = await register(a, 'owner@example.com');
    const translator = await register(a, 'translator@example.com');
    const series = (await a.inject({ method: 'POST', url: '/series', headers: { cookie: owner.cookie }, payload: { name: 'S', sourceLang: 'ja' } })).json<{ series: { id: string } }>().series.id;
    expect(
      (await a.inject({ method: 'POST', url: `/series/${series}/members`, headers: { cookie: owner.cookie }, payload: { email: 'translator@example.com', role: 'translator' } })).statusCode,
    ).toBe(201);
    const put = await a.inject({
      method: 'PUT',
      url: `/series/${series}/chapters/ch1/pages/0`,
      headers: { cookie: translator.cookie },
      payload: { bubbles: [{ sourceText: '原文', translatedText: 'Texte traduit unique' }] },
    });
    expect(put.statusCode).toBe(201);
    const sub = signedEvent('checkout.session.completed', {
      id: 'cs_recette_sub',
      object: 'checkout.session',
      mode: 'subscription',
      payment_status: 'paid',
      customer: 'cus_recette_sub',
      subscription: 'sub_recette',
      metadata: { userId: owner.id, kind: 'monthly' },
    });
    expect((await postWebhook(a, sub)).statusCode).toBe(200);

    const exportOf = async (cookie: string) =>
      (await a.inject({ method: 'GET', url: '/me/export', headers: { cookie } })).json<{
        workPages: Array<{ seriesId: string; bubbles: Array<{ translatedText: string }> }>;
        billing: { customerId: string; subscriptionId: string; subscriptionStatus: string } | null;
      }>();
    const ownerExport = await exportOf(owner.cookie);
    expect(ownerExport.workPages).toHaveLength(1);
    expect(ownerExport.workPages[0]?.bubbles[0]?.translatedText).toBe('Texte traduit unique');
    expect(ownerExport.billing).toMatchObject({ customerId: 'cus_recette_sub', subscriptionId: 'sub_recette', subscriptionStatus: 'active' });
    const translatorExport = await exportOf(translator.cookie);
    expect(translatorExport.workPages).toHaveLength(1); // créée par lui dans une série d'autrui
    expect(translatorExport.billing).toBeNull();
    const raw = JSON.stringify(ownerExport);
    for (const forbidden of ['passwordHash', 'argon2', 'keyHash', 'tokenHash', SECRET, STRIPE.secretKey]) expect(raw).not.toContain(forbidden);
  });

  it('la suppression annule l’abonnement Stripe puis efface export, pages de travail et paiement', async () => {
    const provider = new FakePaymentProvider(SECRET);
    const a = await build({ stripe: STRIPE }, { paymentProvider: provider });
    const owner = await register(a, 'owner@example.com');
    const series = (await a.inject({ method: 'POST', url: '/series', headers: { cookie: owner.cookie }, payload: { name: 'S', sourceLang: 'ja' } })).json<{ series: { id: string } }>().series.id;
    await a.inject({
      method: 'PUT',
      url: `/series/${series}/chapters/ch1/pages/0`,
      headers: { cookie: owner.cookie },
      payload: { bubbles: [{ sourceText: '原文', translatedText: 'x' }] },
    });
    const sub = signedEvent('checkout.session.completed', {
      id: 'cs_recette_del',
      object: 'checkout.session',
      mode: 'subscription',
      payment_status: 'paid',
      customer: 'cus_recette_del',
      subscription: 'sub_recette_del',
      metadata: { userId: owner.id, kind: 'annual' },
    });
    await postWebhook(a, sub);
    expect((await a.inject({ method: 'DELETE', url: '/me', headers: { cookie: owner.cookie }, payload: { password: PASSWORD } })).statusCode).toBe(204);
    expect(provider.cancelled).toEqual(['sub_recette_del']);
    expect(await a.store.billing.get(owner.id)).toBeUndefined();
    expect(await a.store.workflow.listPagesForUser(owner.id)).toHaveLength(0);
    expect(await a.store.workflow.listPages(series, 'ch1')).toHaveLength(0);
    expect(await a.store.seriesOwners.listIds(owner.id)).toHaveLength(0);
    expect(await a.store.apiKeys.listForUser(owner.id)).toHaveLength(0);
  });
});

describe('pages traitées non conservées (D6) et journaux', () => {
  it('ni la page envoyée ni la clé Anthropic de l’utilisateur n’apparaissent dans les journaux, l’export ou le contexte de chapitre', async () => {
    const lines: string[] = [];
    // Production : une clé est exigée ; celle de l'utilisateur part au pipeline (forcé en factice : aucun appel réseau).
    const userKey = `sk-ant-api03-${'k'.repeat(48)}`;
    const a = await build(
      { nodeEnv: 'production', logLevel: 'trace' },
      { logStream: { write: (c) => void lines.push(c) }, pipelineFactory: (cfg) => createPipeline({ ...cfg, mode: 'fake' }) },
    );
    const { cookie, id } = await register(a);
    const series = (await a.inject({ method: 'POST', url: '/series', headers: { cookie }, payload: { name: 'S', sourceLang: 'ja' } })).json<{ series: { id: string } }>().series.id;
    // Image distinctive : en-tête PNG (dimensions lisibles) + octets aléatoires (le pipeline factice ne la décode pas).
    const bytes = Buffer.concat([Buffer.from(pngWithSize(800, 1200), 'base64'), randomBytes(4096)]);
    const data = bytes.toString('base64');
    const probe = data.slice(2000, 2064);
    const res = await a.inject({
      method: 'POST',
      url: '/pages/translate',
      headers: { cookie, 'x-anthropic-key': userKey },
      payload: translatePayload({ image: { mimeType: 'image/png', data }, chapterId: 'c1', seriesId: series }),
    });
    expect(res.statusCode).toBe(200);
    expect(res.body).not.toContain(probe);
    expect(res.body).not.toContain(userKey);

    const exported = (await a.inject({ method: 'GET', url: '/me/export', headers: { cookie } })).body;
    expect(exported).not.toContain(probe);
    expect(JSON.stringify(await a.store.chapterPages.listForUser(id))).not.toContain(probe);
    expect(lines.join('')).not.toContain(probe);
    expect(lines.join('')).not.toContain(PASSWORD);
    expect(lines.join('')).not.toContain(userKey);
    expect(JSON.stringify(await a.store.costs.listForUser(id, 100))).not.toContain(userKey);
  });
});

describe('en-têtes des réponses de l’API', () => {
  it('pas de mise en cache des données personnelles, pas de sniffing de type', async () => {
    const a = await build();
    const { cookie } = await register(a);
    const res = await a.inject({ method: 'GET', url: '/me', headers: { cookie } });
    expect(res.headers['cache-control']).toBe('no-store');
    expect(res.headers['x-content-type-options']).toBe('nosniff');
    const err = await a.inject({ method: 'GET', url: '/me' });
    expect(err.headers['cache-control']).toBe('no-store');
  });
});
