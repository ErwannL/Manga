import Stripe from 'stripe';
import { afterEach, describe, expect, it } from 'vitest';
import type { FastifyInstance } from 'fastify';
import { buildApp } from '../src/app.js';
import type { StripeConfig } from '../src/config.js';
import { FakePaymentProvider } from '../src/services/payments/fake.js';
import { PASSWORD, makeStore, register, testConfig } from './helpers.js';

const SECRET = 'whsec_local_test_secret';
const STRIPE: StripeConfig = {
  secretKey: 'sk_test_local_only',
  webhookSecret: SECRET,
  priceMonthly: 'price_test_monthly',
  priceAnnual: 'price_test_annual',
  creditPrices: { pack_50: 'price_test_pack_50' },
  siteUrl: 'http://localhost:4321',
};
const stripeClient = new Stripe('sk_test_local_only');

let seq = 0;
async function webhook(app: FastifyInstance, type: string, object: Record<string, unknown>): Promise<{ statusCode: number; json: () => unknown }> {
  const payload = JSON.stringify({ id: `evt_del_${++seq}`, object: 'event', type, created: 1_800_100_000 + seq, api_version: '2026-01-01', data: { object } });
  const sig = stripeClient.webhooks.generateTestHeaderString({ payload, secret: SECRET });
  return app.inject({ method: 'POST', url: '/billing/webhook', headers: { 'content-type': 'application/json', 'stripe-signature': sig }, payload });
}

let app: FastifyInstance | undefined;
afterEach(async () => {
  await app?.close();
  app = undefined;
});

async function setup(stripe: StripeConfig | null = STRIPE) {
  const provider = new FakePaymentProvider(SECRET);
  app = await buildApp({ config: testConfig({ stripe: stripe ?? undefined }), store: makeStore(), paymentProvider: provider });
  return { app, provider };
}

const subscribe = (a: FastifyInstance, id: string) =>
  webhook(a, 'checkout.session.completed', {
    id: 'cs_test_del',
    object: 'checkout.session',
    mode: 'subscription',
    payment_status: 'paid',
    customer: 'cus_del',
    subscription: 'sub_del',
    metadata: { userId: id, kind: 'monthly' },
  });

const del = (a: FastifyInstance, cookie: string) => a.inject({ method: 'DELETE', url: '/me', headers: { cookie }, payload: { password: PASSWORD } });

describe('suppression de compte et abonnement Stripe', () => {
  it('annule l’abonnement actif puis supprime le compte ; les webhooks suivants sont ignorés (200)', async () => {
    const { app: a, provider } = await setup();
    const { cookie, id } = await register(a);
    await subscribe(a, id);
    expect((await a.store.users.findById(id))?.plan).toBe('monthly');
    expect((await del(a, cookie)).statusCode).toBe(204);
    expect(provider.cancelled).toEqual(['sub_del']);
    expect(await a.store.users.findById(id)).toBeUndefined();

    // Stripe notifie ensuite la fin de l'abonnement, puis un achat tardif : client inconnu, 200 sans effet.
    const ended = await webhook(a, 'customer.subscription.deleted', {
      id: 'sub_del',
      object: 'subscription',
      customer: 'cus_del',
      status: 'canceled',
      cancel_at_period_end: false,
      metadata: { userId: id },
      items: { object: 'list', data: [{ id: 'si_1', current_period_end: 1_900_000_000, price: { id: 'price_test_monthly' } }] },
    });
    expect(ended.statusCode).toBe(200);
    expect(ended.json()).toMatchObject({ result: 'ignored' });
    const late = await webhook(a, 'checkout.session.completed', {
      id: 'cs_test_late',
      object: 'checkout.session',
      mode: 'payment',
      payment_status: 'paid',
      customer: 'cus_unknown',
      metadata: { userId: id, kind: 'credits', pack: 'pack_50' },
    });
    expect(late.statusCode).toBe(200);
    expect(late.json()).toMatchObject({ result: 'ignored' });
  });

  it('échec de l’annulation : 502 générique, compte et abonnement intacts, réessai possible', async () => {
    const { app: a, provider } = await setup();
    const { cookie, id } = await register(a);
    await subscribe(a, id);
    provider.failCancel = true;
    const res = await del(a, cookie);
    expect(res.statusCode).toBe(502);
    expect(res.json()).toMatchObject({ error: 'PAYMENT_PROVIDER_ERROR' });
    expect(res.body).not.toMatch(/stripe|sub_del/i);
    expect((await a.store.users.findById(id))?.plan).toBe('monthly');
    provider.failCancel = false;
    expect((await del(a, cookie)).statusCode).toBe(204);
    expect(provider.cancelled).toEqual(['sub_del']);
  });

  it('sans abonnement : aucun appel au prestataire ; sans paiement configuré : comportement inchangé', async () => {
    const { app: a, provider } = await setup();
    const { cookie } = await register(a);
    expect((await del(a, cookie)).statusCode).toBe(204);
    expect(provider.cancelled).toEqual([]);
    await a.close();

    const off = await setup(null);
    const user = await register(off.app, 'b@example.com');
    expect((await del(off.app, user.cookie)).statusCode).toBe(204);
  });
});
