import { describe, expect, it, vi } from 'vitest';
import { CREDIT_PACKS } from '@manga/shared';
import type { BillingStatus } from '@manga/shared';
import type { FetchLike } from '../src/lib/account';
import { AccountClient, isPaymentsDisabled } from '../src/lib/account';
import { buildBillingView, parseReturnState, PAYMENTS_UNAVAILABLE_MESSAGE } from '../src/lib/billing';

const json = (status: number, body: unknown): Response => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });

const status = (over: Partial<BillingStatus> = {}): BillingStatus => ({
  plan: 'free',
  credits: 0,
  subscription: null,
  canManage: false,
  available: { monthly: true, annual: true, credits: CREDIT_PACKS.map((p) => p.id) },
  ...over,
});

describe('buildBillingView', () => {
  it('désactive tout avec un message quand le paiement est indisponible (503)', () => {
    const v = buildBillingView(null);
    expect(v.message).toBe(PAYMENTS_UNAVAILABLE_MESSAGE);
    expect(v.subscribe).toEqual({ monthly: false, annual: false });
    expect(Object.values(v.packs).every((on) => !on)).toBe(true);
    expect(Object.keys(v.packs)).toEqual(CREDIT_PACKS.map((p) => p.id));
  });
  it('active ce qui est configuré, n’affiche jamais de prix', () => {
    const v = buildBillingView(status({ available: { monthly: true, annual: false, credits: ['pack_50'] } }));
    expect(v.subscribe).toEqual({ monthly: true, annual: false });
    expect(v.packs['pack_50']).toBe(true);
    expect(v.packs['pack_200']).toBe(false);
    expect(v.message).toMatch(/à venir/i);
    expect(v.message).not.toMatch(/[€$]|\d+\s?(eur|euros)/i);
  });
  it('abonné : pas de nouvel abonnement, portail disponible', () => {
    const v = buildBillingView(status({ subscription: { status: 'active', currentPeriodEnd: null, cancelAtPeriodEnd: false }, canManage: true }));
    expect(v.subscribe).toEqual({ monthly: false, annual: false });
    expect(v.canManage).toBe(true);
  });
});

describe('parseReturnState', () => {
  it('lit le statut de retour de Checkout', () => {
    expect(parseReturnState('?statut=succes')).toBe('succes');
    expect(parseReturnState('?statut=annule')).toBe('annule');
    expect(parseReturnState('?statut=autre')).toBe('inconnu');
    expect(parseReturnState('')).toBe('inconnu');
  });
});

describe('AccountClient (paiement)', () => {
  it('checkout n’envoie que le type et le pack, renvoie l’URL', async () => {
    const fetchFn = vi.fn<FetchLike>(() => Promise.resolve(json(200, { url: 'https://checkout.stripe.com/c/x' })));
    const client = new AccountClient('https://api.test', fetchFn);
    await expect(client.checkout({ kind: 'credits', pack: 'pack_50' })).resolves.toBe('https://checkout.stripe.com/c/x');
    const [url, init] = fetchFn.mock.calls[0] ?? [];
    expect(url).toBe('https://api.test/billing/checkout');
    expect(init?.credentials).toBe('include');
    expect(JSON.parse(String(init?.body))).toEqual({ kind: 'credits', pack: 'pack_50' });
  });
  it('reconnaît 503 PAYMENTS_DISABLED', async () => {
    const client = new AccountClient('https://api.test', () => Promise.resolve(json(503, { error: 'PAYMENTS_DISABLED', message: 'x' })));
    const err = await client.billingStatus().catch((e: unknown) => e);
    expect(isPaymentsDisabled(err)).toBe(true);
    expect(isPaymentsDisabled(new Error('x'))).toBe(false);
  });
});
