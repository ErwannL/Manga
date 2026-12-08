import { describe, expect, it } from 'vitest';
import { PLANS } from '@manga/shared';
import { makeApp, register, translate, translatePayload } from './helpers.js';

describe('quota bloquant', () => {
  it('le plan free accepte N pages puis bloque à N+1 (402)', async () => {
    const app = await makeApp();
    const { cookie } = await register(app);
    const n = PLANS.free.pagesPerPeriod;
    for (let i = 0; i < n; i++) {
      const res = await translate(app, cookie);
      expect(res.statusCode).toBe(200);
    }
    const blocked = await translate(app, cookie);
    expect(blocked.statusCode).toBe(402);
    expect(blocked.json()).toMatchObject({ error: 'QUOTA_EXCEEDED' });

    const usage = await app.inject({ method: 'GET', url: '/me/usage', headers: { cookie } });
    expect(usage.json<{ quota: { pagesUsed: number; pagesRemaining: number } }>().quota).toMatchObject({
      pagesUsed: n,
      pagesRemaining: 0,
    });
  });

  it('les crédits prolongent le quota, puis blocage à nouveau', async () => {
    const app = await makeApp();
    const { cookie, id } = await register(app);
    for (let i = 0; i < PLANS.free.pagesPerPeriod; i++) await translate(app, cookie);
    expect((await translate(app, cookie)).statusCode).toBe(402);

    await app.store.users.addCredits(id, 3);
    for (let i = 0; i < 3; i++) {
      const res = await translate(app, cookie);
      expect(res.statusCode).toBe(200);
      expect(res.json<{ source: string }>().source).toBe('credit');
    }
    expect((await translate(app, cookie)).statusCode).toBe(402);
    expect((await app.store.users.findById(id))?.credits).toBe(0);
  });

  it('la consommation est atomique sous concurrence', async () => {
    const app = await makeApp();
    const { cookie } = await register(app);
    const n = PLANS.free.pagesPerPeriod;
    const results = await Promise.all(Array.from({ length: n + 15 }, () => translate(app, cookie)));
    expect(results.filter((r) => r.statusCode === 200)).toHaveLength(n);
    expect(results.filter((r) => r.statusCode === 402)).toHaveLength(15);
  });

  it('le quota se renouvelle à la période suivante', async () => {
    let now = new Date('2026-12-15T10:00:00Z');
    const app = await makeApp({ sessionTtlMs: 90 * 86_400_000 }, () => now);
    const { cookie } = await register(app);
    for (let i = 0; i < PLANS.free.pagesPerPeriod; i++) await translate(app, cookie);
    expect((await translate(app, cookie)).statusCode).toBe(402);
    now = new Date('2027-01-02T10:00:00Z');
    expect((await translate(app, cookie)).statusCode).toBe(200);
  });

  it('le plan mensuel a un quota plus large', async () => {
    const app = await makeApp();
    const { cookie, id } = await register(app);
    const user = await app.store.users.findById(id);
    expect(user).toBeDefined();
    const reservation = await app.services.quota.reserve({ ...user!, plan: 'monthly' });
    expect(reservation?.source).toBe('plan');
    expect(PLANS.monthly.pagesPerPeriod).toBeGreaterThan(PLANS.free.pagesPerPeriod);
    expect((await translate(app, cookie)).statusCode).toBe(200);
  });

  it('rembourse une page réservée', async () => {
    const app = await makeApp();
    const { id } = await register(app);
    const user = await app.store.users.findById(id);
    const r = await app.services.quota.reserve(user!);
    expect(r).not.toBeNull();
    expect((await app.services.quota.status(id)).pagesUsed).toBe(1);
    await app.services.quota.refund(r!);
    expect((await app.services.quota.status(id)).pagesUsed).toBe(0);
  });

  it('refuse sans authentification et valide l\'entrée', async () => {
    const app = await makeApp();
    const anon = await app.inject({ method: 'POST', url: '/pages/translate', payload: translatePayload() });
    expect(anon.statusCode).toBe(401);
    const { cookie } = await register(app);
    const bad = await app.inject({ method: 'POST', url: '/pages/translate', headers: { cookie }, payload: translatePayload({ targetLang: 'xx' }) });
    expect(bad.statusCode).toBe(400);
  });
});
