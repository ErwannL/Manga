import { expect, it } from 'vitest';

const store = () => {
  const s = globalThis.__mangaTestStore;
  if (!s) throw new Error('store Postgres non initialisé');
  return s;
};

async function newUser(email: string): Promise<string> {
  const u = await store().users.create({ email, passwordHash: 'x', termsAcceptedAt: new Date(), termsVersion: 't' });
  return u.id;
}

it('billing : 20 réclamations concurrentes du même événement, une seule gagne ; libération puis nouvelle réclamation', async () => {
  const results = await Promise.all(Array.from({ length: 20 }, () => store().billing.claimEvent('evt_race', 'checkout.completed')));
  expect(results.filter(Boolean)).toHaveLength(1);
  await store().billing.releaseEvent('evt_race');
  expect(await store().billing.claimEvent('evt_race', 'checkout.completed')).toBe(true);
});

it('billing : le premier client Stripe associé gagne, même en concurrence, et il est unique', async () => {
  const id = await newUser('race@example.com');
  const winners = await Promise.all(Array.from({ length: 10 }, (_, i) => store().billing.setCustomerIfAbsent(id, `cus_${i}`)));
  expect(new Set(winners).size).toBe(1);
  expect((await store().billing.get(id))?.customerId).toBe(winners[0]);
  const other = await newUser('other@example.com');
  await expect(store().billing.setCustomerIfAbsent(other, winners[0] ?? '')).rejects.toThrow(/unique|duplicate/i);
});

it('billing : état d’abonnement conservé, recherche par abonnement, suppression en cascade avec le compte', async () => {
  const id = await newUser('sub@example.com');
  await store().billing.setCustomerIfAbsent(id, 'cus_sub');
  const end = new Date('2030-01-01T00:00:00Z');
  await store().billing.saveSubscription(id, {
    subscriptionId: 'sub_1',
    subscriptionStatus: 'active',
    subscriptionPriceId: 'price_1',
    currentPeriodEnd: end,
    cancelAtPeriodEnd: true,
    subscriptionEventAt: new Date('2029-01-01T00:00:00Z'),
  });
  const found = await store().billing.findBySubscriptionId('sub_1');
  expect(found).toMatchObject({ userId: id, customerId: 'cus_sub', subscriptionStatus: 'active', cancelAtPeriodEnd: true });
  expect(found?.currentPeriodEnd?.getTime()).toBe(end.getTime());
  await store().users.setPlan(id, 'annual');
  expect((await store().users.findById(id))?.plan).toBe('annual');
  await store().users.delete(id);
  expect(await store().billing.get(id)).toBeUndefined();
  expect(await store().billing.findByCustomerId('cus_sub')).toBeUndefined();
});
