import Stripe from 'stripe';
import { afterEach, describe, expect, it } from 'vitest';
import type { FastifyInstance } from 'fastify';
import { buildApp } from '../src/app.js';
import { loadConfig } from '../src/config.js';
import type { StripeConfig } from '../src/config.js';
import { FakePaymentProvider } from '../src/services/payments/fake.js';
import { makeStore, postTranslate, register, testConfig, exhaustPlanQuota } from './helpers.js';

const WEBHOOK_SECRET = 'whsec_local_test_secret';
const STRIPE: StripeConfig = {
  secretKey: 'sk_test_local_only',
  webhookSecret: WEBHOOK_SECRET,
  priceMonthly: 'price_test_monthly',
  priceAnnual: 'price_test_annual',
  creditPrices: { pack_50: 'price_test_pack_50', pack_200: 'price_test_pack_200' },
  siteUrl: 'http://localhost:4321',
};

const stripeClient = new Stripe('sk_test_local_only');

/** Corps d'événement Stripe minimal (les champs lus par l'API) ; la signature est calculée pour de vrai. */
let evtSeq = 0;
function stripeEvent(type: string, object: Record<string, unknown>, created = 1_800_000_000 + evtSeq): { id: string; payload: string } {
  const id = `evt_test_${++evtSeq}`;
  return { id, payload: JSON.stringify({ id, object: 'event', type, created, api_version: '2026-01-01', data: { object } }) };
}

function sign(payload: string, secret = WEBHOOK_SECRET): string {
  return stripeClient.webhooks.generateTestHeaderString({ payload, secret });
}

async function postWebhook(app: FastifyInstance, evt: { payload: string }, header: string | null = sign(evt.payload)) {
  return app.inject({
    method: 'POST',
    url: '/billing/webhook',
    headers: { 'content-type': 'application/json', ...(header ? { 'stripe-signature': header } : {}) },
    payload: evt.payload,
  });
}

const checkoutCompleted = (userId: string, session: string, extra: Record<string, unknown>, created?: number) =>
  stripeEvent(
    'checkout.session.completed',
    { id: session, object: 'checkout.session', payment_status: 'paid', customer: 'cus_test_1', metadata: { userId }, ...extra },
    created,
  );

const subscriptionEvent = (
  type: 'customer.subscription.created' | 'customer.subscription.updated' | 'customer.subscription.deleted',
  o: { id?: string; status: string; price: string; userId?: string; cancelAtPeriodEnd?: boolean; created?: number },
) =>
  stripeEvent(
    type,
    {
      id: o.id ?? 'sub_test_1',
      object: 'subscription',
      customer: 'cus_test_1',
      status: o.status,
      cancel_at_period_end: o.cancelAtPeriodEnd ?? false,
      metadata: o.userId ? { userId: o.userId } : {},
      items: { object: 'list', data: [{ id: 'si_1', current_period_end: 1_900_000_000, price: { id: o.price } }] },
    },
    o.created,
  );

let app: FastifyInstance | undefined;
afterEach(async () => {
  await app?.close();
  app = undefined;
});

async function makeBillingApp(stripe: StripeConfig | null = STRIPE): Promise<{ app: FastifyInstance; provider: FakePaymentProvider }> {
  const provider = new FakePaymentProvider(WEBHOOK_SECRET);
  app = await buildApp({ config: testConfig({ stripe: stripe ?? undefined }), store: makeStore(), paymentProvider: provider });
  return { app, provider };
}

describe('configuration Stripe', () => {
  const base = { NODE_ENV: 'test', SESSION_SECRET: 'x'.repeat(40) };
  it('est absente sans clé (paiement désactivé)', () => {
    expect(loadConfig(base).stripe).toBeUndefined();
  });
  it('lit les prix, y compris un prix par pack de CREDIT_PACKS', () => {
    const c = loadConfig({
      ...base,
      STRIPE_SECRET_KEY: 'sk_test_abc',
      STRIPE_WEBHOOK_SECRET: 'whsec_abc',
      SITE_URL: 'https://www.exemple.com',
      STRIPE_PRICE_MONTHLY: 'price_m',
      STRIPE_PRICE_CREDITS_PACK_50: 'price_p50',
    });
    expect(c.stripe).toMatchObject({ priceMonthly: 'price_m', priceAnnual: undefined, creditPrices: { pack_50: 'price_p50' } });
  });
  it('refuse une clé sk_live_ sans STRIPE_ALLOW_LIVE, l’accepte avec', () => {
    const live = { ...base, STRIPE_SECRET_KEY: 'sk_live_abc', STRIPE_WEBHOOK_SECRET: 'whsec_abc', SITE_URL: 'https://www.exemple.com' };
    expect(() => loadConfig(live)).toThrow(/live/);
    expect(() => loadConfig({ ...live, STRIPE_ALLOW_LIVE: 'false' })).toThrow(/live/);
    expect(loadConfig({ ...live, STRIPE_ALLOW_LIVE: 'true' }).stripe?.secretKey).toBe('sk_live_abc');
  });
  it('exige le secret de webhook et l’URL du site avec une clé, et valide les identifiants', () => {
    expect(() => loadConfig({ ...base, STRIPE_SECRET_KEY: 'sk_test_abc', SITE_URL: 'https://a.fr' })).toThrow(/STRIPE_WEBHOOK_SECRET/);
    expect(() => loadConfig({ ...base, STRIPE_SECRET_KEY: 'sk_test_abc', STRIPE_WEBHOOK_SECRET: 'whsec_a' })).toThrow(/SITE_URL/);
    expect(() => loadConfig({ ...base, STRIPE_PRICE_MONTHLY: 'monthly' })).toThrow(/price_/);
    expect(() => loadConfig({ ...base, STRIPE_PRICE_CREDITS_PACK_50: 'nope' })).toThrow(/PACK_50/);
  });
});

describe('routes /billing sans configuration', () => {
  it('renvoient 503 PAYMENTS_DISABLED (webhook compris), 401 sans session', async () => {
    const { app: a } = await makeBillingApp(null);
    const { cookie } = await register(a);
    for (const [method, url] of [
      ['POST', '/billing/checkout'],
      ['POST', '/billing/portal'],
      ['GET', '/billing/status'],
    ] as const) {
      const res = await a.inject({ method, url, headers: { cookie }, ...(method === 'POST' ? { payload: { kind: 'monthly' } } : {}) });
      expect(res.statusCode, url).toBe(503);
      expect(res.json()).toMatchObject({ error: 'PAYMENTS_DISABLED' });
      expect((await a.inject({ method, url })).statusCode, `${url} sans auth`).toBe(401);
    }
    const hook = await a.inject({ method: 'POST', url: '/billing/webhook', headers: { 'content-type': 'application/json' }, payload: '{}' });
    expect(hook.statusCode).toBe(503);
    expect(hook.json()).toMatchObject({ error: 'PAYMENTS_DISABLED' });
  });
});

describe('POST /billing/checkout', () => {
  it('rejette sans authentification', async () => {
    const { app: a, provider } = await makeBillingApp();
    const res = await a.inject({ method: 'POST', url: '/billing/checkout', payload: { kind: 'monthly' } });
    expect(res.statusCode).toBe(401);
    expect(provider.checkouts).toHaveLength(0);
  });

  it('crée une session d’abonnement liée au client Stripe de l’utilisateur (réutilisé ensuite)', async () => {
    const { app: a, provider } = await makeBillingApp();
    const { cookie, id } = await register(a);
    const res = await a.inject({ method: 'POST', url: '/billing/checkout', headers: { cookie }, payload: { kind: 'annual' } });
    expect(res.statusCode).toBe(200);
    expect((res.json() as { url: string }).url).toMatch(/^https:\/\/checkout\.stripe\.test\//);
    expect(provider.customers).toEqual([expect.objectContaining({ userId: id, email: 'a@example.com' })]);
    const session = provider.checkouts[0];
    expect(session).toMatchObject({
      mode: 'subscription',
      priceId: 'price_test_annual',
      customerId: provider.customers[0]?.id,
      metadata: { userId: id, kind: 'annual' },
      successUrl: 'http://localhost:4321/paiement/?statut=succes',
      cancelUrl: 'http://localhost:4321/paiement/?statut=annule',
    });
    await a.inject({ method: 'POST', url: '/billing/checkout', headers: { cookie }, payload: { kind: 'credits', pack: 'pack_50' } });
    expect(provider.customers).toHaveLength(1);
    expect(provider.checkouts[1]).toMatchObject({ mode: 'payment', priceId: 'price_test_pack_50', metadata: { userId: id, kind: 'credits', pack: 'pack_50' } });
  });

  it('ne laisse jamais le client choisir un prix, une quantité ou un pack inconnu', async () => {
    const { app: a, provider } = await makeBillingApp();
    const { cookie } = await register(a);
    const post = (payload: unknown) => a.inject({ method: 'POST', url: '/billing/checkout', headers: { cookie }, payload: payload as object });
    expect((await post({ kind: 'monthly', priceId: 'price_evil' })).statusCode).toBe(400);
    expect((await post({ kind: 'credits', pack: 'pack_50', pages: 99999 })).statusCode).toBe(400);
    expect((await post({ kind: 'credits' })).statusCode).toBe(400);
    expect((await post({ kind: 'lifetime' })).statusCode).toBe(400);
    expect((await post({ kind: 'credits', pack: 'pack_inconnu' })).json()).toMatchObject({ error: 'UNKNOWN_PACK' });
    expect(provider.checkouts).toHaveLength(0);
  });

  it('503 pour un pack ou un abonnement sans prix configuré', async () => {
    const { app: a } = await makeBillingApp({ ...STRIPE, priceAnnual: undefined });
    const { cookie } = await register(a);
    const post = (payload: object) => a.inject({ method: 'POST', url: '/billing/checkout', headers: { cookie }, payload });
    expect((await post({ kind: 'annual' })).statusCode).toBe(503);
    expect((await post({ kind: 'credits', pack: 'pack_1000' })).json()).toMatchObject({ error: 'PAYMENTS_DISABLED' });
    expect((await post({ kind: 'monthly' })).statusCode).toBe(200);
  });
});

describe('POST /billing/webhook : signature et idempotence', () => {
  it('refuse une signature invalide, absente, mauvais secret ou corps modifié (400, aucun effet)', async () => {
    const { app: a } = await makeBillingApp();
    const { id } = await register(a);
    const evt = checkoutCompleted(id, 'cs_test_sig', { mode: 'payment', metadata: { userId: id, kind: 'credits', pack: 'pack_50' } });
    expect((await postWebhook(a, evt, sign(evt.payload, 'whsec_autre_secret'))).statusCode).toBe(400);
    expect((await postWebhook(a, evt, null)).statusCode).toBe(400);
    expect((await postWebhook(a, evt, 't=1,v1=deadbeef')).statusCode).toBe(400);
    const tampered = { payload: evt.payload.replace('pack_50', 'pack_1000') };
    const res = await postWebhook(a, tampered, sign(evt.payload));
    expect(res.statusCode).toBe(400);
    expect(res.json()).toMatchObject({ error: 'INVALID_SIGNATURE' });
    expect((await a.store.users.findById(id))?.credits).toBe(0);
  });

  it('applique un événement signé une seule fois (rejeu : aucun double crédit)', async () => {
    const { app: a } = await makeBillingApp();
    const { id } = await register(a);
    const evt = checkoutCompleted(id, 'cs_test_pack', { mode: 'payment', metadata: { userId: id, kind: 'credits', pack: 'pack_50' } });
    const first = await postWebhook(a, evt);
    expect(first.statusCode).toBe(200);
    expect(first.json()).toMatchObject({ received: true, result: 'processed' });
    expect((await a.store.users.findById(id))?.credits).toBe(50);
    const replay = await postWebhook(a, evt);
    expect(replay.statusCode).toBe(200);
    expect(replay.json()).toMatchObject({ result: 'duplicate' });
    expect((await a.store.users.findById(id))?.credits).toBe(50);
  });

  it('ne crédite pas deux fois la même session payée via deux événements différents', async () => {
    const { app: a } = await makeBillingApp();
    const { id } = await register(a);
    const meta = { userId: id, kind: 'credits', pack: 'pack_200' };
    await postWebhook(a, checkoutCompleted(id, 'cs_test_dup', { mode: 'payment', metadata: meta }));
    await postWebhook(a, stripeEvent('checkout.session.async_payment_succeeded', { id: 'cs_test_dup', object: 'checkout.session', mode: 'payment', payment_status: 'paid', customer: 'cus_test_1', metadata: meta }));
    expect((await a.store.users.findById(id))?.credits).toBe(200);
  });

  it('ne crédite rien tant que le paiement n’est pas encaissé', async () => {
    const { app: a } = await makeBillingApp();
    const { id } = await register(a);
    const evt = checkoutCompleted(id, 'cs_test_unpaid', { mode: 'payment', payment_status: 'unpaid', metadata: { userId: id, kind: 'credits', pack: 'pack_50' } });
    expect((await postWebhook(a, evt)).json()).toMatchObject({ result: 'ignored' });
    expect((await a.store.users.findById(id))?.credits).toBe(0);
  });

  it('prend la quantité dans la configuration, jamais dans l’événement (pack inconnu ou sans prix : ignoré)', async () => {
    const { app: a } = await makeBillingApp();
    const { id } = await register(a);
    const bad = checkoutCompleted(id, 'cs_test_bad', { mode: 'payment', metadata: { userId: id, kind: 'credits', pack: 'pack_9999', pages: '100000' } });
    expect((await postWebhook(a, bad)).json()).toMatchObject({ result: 'ignored' });
    const noPrice = checkoutCompleted(id, 'cs_test_np', { mode: 'payment', metadata: { userId: id, kind: 'credits', pack: 'pack_1000' } });
    expect((await postWebhook(a, noPrice)).json()).toMatchObject({ result: 'ignored' });
    expect((await a.store.users.findById(id))?.credits).toBe(0);
  });

  it('un échec de traitement libère l’événement : la reprise par Stripe est appliquée', async () => {
    const { app: a } = await makeBillingApp();
    const { id } = await register(a);
    const evt = checkoutCompleted(id, 'cs_test_retry', { mode: 'payment', metadata: { userId: id, kind: 'credits', pack: 'pack_50' } });
    const original = a.store.users.addCredits;
    a.store.users.addCredits = () => Promise.reject(new Error('db down'));
    expect((await postWebhook(a, evt)).statusCode).toBe(500);
    a.store.users.addCredits = original;
    expect((await postWebhook(a, evt)).json()).toMatchObject({ result: 'processed' });
    expect((await a.store.users.findById(id))?.credits).toBe(50);
  });

  it('ignore les types non gérés et les comptes inconnus (200)', async () => {
    const { app: a } = await makeBillingApp();
    expect((await postWebhook(a, stripeEvent('charge.refunded', { id: 'ch_1' }))).json()).toMatchObject({ result: 'ignored' });
    const ghost = '00000000-0000-4000-8000-000000000000';
    const evt = checkoutCompleted(ghost, 'cs_test_ghost', { mode: 'payment', metadata: { userId: ghost, kind: 'credits', pack: 'pack_50' } });
    expect((await postWebhook(a, evt)).statusCode).toBe(200);
  });
});

describe('parcours complet (webhooks réellement signés)', () => {
  it('abonnement : checkout -> completed -> plan actif et quota relevé -> mise à jour -> payment_failed -> deleted -> free', async () => {
    const { app: a, provider } = await makeBillingApp();
    const { cookie, id } = await register(a);
    const quota = async () => (await a.services.quota.status(id)).pagesPerPeriod;
    expect(await quota()).toBe(10);

    // 1. checkout
    const co = await a.inject({ method: 'POST', url: '/billing/checkout', headers: { cookie }, payload: { kind: 'monthly' } });
    expect(co.statusCode).toBe(200);
    const customerId = provider.customers[0]?.id ?? '';

    // 2. Stripe notifie la fin du paiement
    const completed = checkoutCompleted(id, 'cs_test_sub', { mode: 'subscription', customer: customerId, subscription: 'sub_test_1', metadata: { userId: id, kind: 'monthly' } });
    expect((await postWebhook(a, completed)).statusCode).toBe(200);
    expect((await a.store.users.findById(id))?.plan).toBe('monthly');
    expect(await quota()).toBe(300);
    let status = (await a.inject({ method: 'GET', url: '/billing/status', headers: { cookie } })).json() as {
      plan: string; subscription: { status: string } | null; canManage: boolean; available: { monthly: boolean; credits: string[] };
    };
    expect(status).toMatchObject({ plan: 'monthly', subscription: { status: 'active' }, canManage: true, available: { monthly: true, credits: ['pack_50', 'pack_200'] } });

    // Déjà abonné : nouvelle souscription refusée, portail disponible.
    expect((await a.inject({ method: 'POST', url: '/billing/checkout', headers: { cookie }, payload: { kind: 'annual' } })).statusCode).toBe(409);
    const portal = await a.inject({ method: 'POST', url: '/billing/portal', headers: { cookie } });
    expect(portal.statusCode).toBe(200);
    expect(provider.portals[0]).toEqual({ customerId, returnUrl: 'http://localhost:4321/compte/' });

    // 3. changement de prix (mensuel -> annuel), puis échec de paiement
    await postWebhook(a, subscriptionEvent('customer.subscription.updated', { status: 'active', price: 'price_test_annual', cancelAtPeriodEnd: true, created: 1_800_001_000 }));
    expect((await a.store.users.findById(id))?.plan).toBe('annual');
    status = (await a.inject({ method: 'GET', url: '/billing/status', headers: { cookie } })).json();
    expect(status).toMatchObject({ subscription: { status: 'active', cancelAtPeriodEnd: true, currentPeriodEnd: '2030-03-17T17:46:40.000Z' } });

    const failed = stripeEvent('invoice.payment_failed', { id: 'in_1', object: 'invoice', customer: customerId, parent: { subscription_details: { subscription: 'sub_test_1' } } }, 1_800_002_000);
    expect((await postWebhook(a, failed)).json()).toMatchObject({ result: 'processed' });
    expect((await a.store.billing.get(id))?.subscriptionStatus).toBe('past_due');
    expect((await a.store.users.findById(id))?.plan).toBe('annual');

    // 4. fin d'abonnement : retour au plan gratuit
    const deleted = subscriptionEvent('customer.subscription.deleted', { status: 'canceled', price: 'price_test_annual', created: 1_800_003_000 });
    expect((await postWebhook(a, deleted)).statusCode).toBe(200);
    expect((await a.store.users.findById(id))?.plan).toBe('free');
    expect(await quota()).toBe(10);
    status = (await a.inject({ method: 'GET', url: '/billing/status', headers: { cookie } })).json();
    expect(status).toMatchObject({ plan: 'free', subscription: null });

    // Un événement en retard (antérieur à la suppression) ne ressuscite pas l'abonnement.
    const late = subscriptionEvent('customer.subscription.updated', { status: 'active', price: 'price_test_monthly', created: 1_800_000_500 });
    expect((await postWebhook(a, late)).json()).toMatchObject({ result: 'ignored' });
    expect((await a.store.users.findById(id))?.plan).toBe('free');
  });

  it('abonnement : le quota relevé est réellement appliqué à la traduction (blocage 402 puis déblocage)', async () => {
    const { app: a } = await makeBillingApp();
    const { cookie, id } = await register(a);
    await exhaustPlanQuota(a, id);
    expect((await postTranslate(a, cookie)).statusCode).toBe(402);
    await postWebhook(a, checkoutCompleted(id, 'cs_test_q', { mode: 'subscription', subscription: 'sub_q', metadata: { userId: id, kind: 'monthly' } }));
    expect((await postTranslate(a, cookie)).statusCode).toBe(200);
  });

  it('abonnement identifié par le client Stripe quand les métadonnées manquent (abonnement créé depuis le portail)', async () => {
    const { app: a } = await makeBillingApp();
    const { id } = await register(a);
    await a.store.billing.setCustomerIfAbsent(id, 'cus_test_1');
    await postWebhook(a, subscriptionEvent('customer.subscription.created', { status: 'active', price: 'price_test_monthly' }));
    expect((await a.store.users.findById(id))?.plan).toBe('monthly');
    // prix inconnu : plan inchangé
    await postWebhook(a, subscriptionEvent('customer.subscription.updated', { status: 'active', price: 'price_inconnu', created: 1_800_009_000 }));
    expect((await a.store.users.findById(id))?.plan).toBe('monthly');
  });

  it('pack : checkout -> completed -> crédits ajoutés -> consommés par le quota (sans double comptage)', async () => {
    const { app: a, provider } = await makeBillingApp();
    const { cookie, id } = await register(a);
    await exhaustPlanQuota(a, id);
    expect((await postTranslate(a, cookie)).statusCode).toBe(402);

    const co = await a.inject({ method: 'POST', url: '/billing/checkout', headers: { cookie }, payload: { kind: 'credits', pack: 'pack_50' } });
    expect(co.statusCode).toBe(200);
    const session = provider.checkouts[0];
    expect(session?.metadata).toMatchObject({ userId: id, pack: 'pack_50' });

    const evt = checkoutCompleted(id, session?.id ?? '', { mode: 'payment', customer: session?.customerId, metadata: session?.metadata });
    await postWebhook(a, evt);
    await postWebhook(a, evt); // rejeu
    expect((await a.store.users.findById(id))?.credits).toBe(50);

    const res = await postTranslate(a, cookie);
    expect(res.statusCode).toBe(200);
    expect((res.json() as { quota: { credits: number } }).quota.credits).toBe(49);
    expect((await a.store.users.findById(id))?.credits).toBe(49);
    expect((await a.store.users.findById(id))?.plan).toBe('free');
  });
});

describe('rate limiting', () => {
  it('limite les routes authentifiées de /billing mais jamais le webhook', async () => {
    const provider = new FakePaymentProvider(WEBHOOK_SECRET);
    app = await buildApp({ config: testConfig({ stripe: STRIPE, billingRateLimitMax: 3 }), store: makeStore(), paymentProvider: provider });
    const { cookie } = await register(app);
    const codes: number[] = [];
    for (let i = 0; i < 5; i++) codes.push((await app.inject({ method: 'GET', url: '/billing/status', headers: { cookie } })).statusCode);
    expect(codes).toEqual([200, 200, 200, 429, 429]);
    for (let i = 0; i < 10; i++) {
      expect((await postWebhook(app, stripeEvent('charge.refunded', { id: `ch_${i}` }))).statusCode).toBe(200);
    }
  });
});
