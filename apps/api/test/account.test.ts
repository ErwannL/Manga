import { describe, expect, it } from 'vitest';
import { PASSWORD, makeApp, register, translate } from './helpers.js';

describe('journal des coûts IA', () => {
  it('enregistre les coûts et les expose via /me/usage', async () => {
    const app = await makeApp();
    const { cookie, id } = await register(app);
    await app.services.costs.record({ userId: id, provider: 'anthropic', model: 'claude-sonnet', inputUnits: 1200, outputUnits: 300, costMicroEur: 4500 });
    await app.services.costs.record({ userId: id, provider: 'google', model: 'vision-ocr', inputUnits: 1, outputUnits: 0, costMicroEur: 1500 });
    await expect(
      app.services.costs.record({ userId: id, provider: 'x', model: 'y', inputUnits: 0, outputUnits: 0, costMicroEur: -1 }),
    ).rejects.toThrow(RangeError);

    const res = await app.inject({ method: 'GET', url: '/me/usage', headers: { cookie } });
    expect(res.statusCode).toBe(200);
    const body = res.json<{ totalCostMicroEur: number; costLogs: { provider: string; costMicroEur: number }[] }>();
    expect(body.totalCostMicroEur).toBe(6000);
    expect(body.costLogs).toHaveLength(2);
    expect(body.costLogs.map((l) => l.provider).sort()).toEqual(['anthropic', 'google']);
  });

  it('exige l\'authentification et isole les utilisateurs', async () => {
    const app = await makeApp();
    expect((await app.inject({ method: 'GET', url: '/me/usage' })).statusCode).toBe(401);
    const a = await register(app, 'a@example.com');
    const b = await register(app, 'b@example.com');
    await app.services.costs.record({ userId: a.id, provider: 'p', model: 'm', inputUnits: 1, outputUnits: 1, costMicroEur: 10 });
    const res = await app.inject({ method: 'GET', url: '/me/usage', headers: { cookie: b.cookie } });
    expect(res.json<{ costLogs: unknown[] }>().costLogs).toHaveLength(0);
  });
});

describe('RGPD', () => {
  it('exporte les données du compte', async () => {
    const app = await makeApp();
    const { cookie, id } = await register(app);
    await translate(app, cookie);
    await app.services.costs.record({ userId: id, provider: 'p', model: 'm', inputUnits: 1, outputUnits: 1, costMicroEur: 10 });
    expect((await app.inject({ method: 'GET', url: '/me/export' })).statusCode).toBe(401);
    const res = await app.inject({ method: 'GET', url: '/me/export', headers: { cookie } });
    expect(res.statusCode).toBe(200);
    const body = res.json<{ user: { email: string; termsAcceptedAt: string; termsVersion: string }; quota: { pagesUsed: number }; costLogs: unknown[] }>();
    expect(body.user.email).toBe('a@example.com');
    expect(body.user.termsAcceptedAt).toBeTruthy();
    expect(body.quota.pagesUsed).toBe(1);
    expect(body.costLogs).toHaveLength(1);
    expect(res.body).not.toContain('passwordHash');
    expect(res.body).not.toContain('argon2');
  });

  it('supprime le compte et toutes ses données', async () => {
    const app = await makeApp();
    const { cookie, id } = await register(app);
    await app.services.costs.record({ userId: id, provider: 'p', model: 'm', inputUnits: 1, outputUnits: 1, costMicroEur: 10 });

    const wrong = await app.inject({ method: 'DELETE', url: '/me', headers: { cookie }, payload: { password: 'wrong-password' } });
    expect(wrong.statusCode).toBe(401);
    const noBody = await app.inject({ method: 'DELETE', url: '/me', headers: { cookie } });
    expect(noBody.statusCode).toBe(400);

    const res = await app.inject({ method: 'DELETE', url: '/me', headers: { cookie }, payload: { password: PASSWORD } });
    expect(res.statusCode).toBe(204);
    expect((await app.inject({ method: 'GET', url: '/me', headers: { cookie } })).statusCode).toBe(401);
    expect(await app.store.users.findById(id)).toBeUndefined();
    expect(await app.store.costs.listForUser(id, 10)).toHaveLength(0);
    const login = await app.inject({ method: 'POST', url: '/auth/login', payload: { email: 'a@example.com', password: PASSWORD } });
    expect(login.statusCode).toBe(401);
  });
});
