import { describe, expect, it } from 'vitest';
import { loadConfig } from '../src/config.js';
import { PASSWORD, cookieOf, makeApp, register } from './helpers.js';

describe('auth', () => {
  it('inscrit, authentifie via /me, puis déconnecte', async () => {
    const app = await makeApp();
    const res = await app.inject({
      method: 'POST',
      url: '/auth/register',
      payload: { email: 'Alice@Example.com', password: PASSWORD, acceptTerms: true },
    });
    expect(res.statusCode).toBe(201);
    const sid = res.cookies.find((c) => c.name === 'sid');
    expect(sid?.httpOnly).toBe(true);
    expect(sid?.sameSite).toBe('Strict');
    expect(JSON.stringify(res.json())).not.toContain('passwordHash');
    const cookie = cookieOf(res);

    const me = await app.inject({ method: 'GET', url: '/me', headers: { cookie } });
    expect(me.statusCode).toBe(200);
    expect(me.json<{ user: { email: string; plan: string } }>().user).toMatchObject({ email: 'alice@example.com', plan: 'free' });

    const out = await app.inject({ method: 'POST', url: '/auth/logout', headers: { cookie } });
    expect(out.statusCode).toBe(204);
    const after = await app.inject({ method: 'GET', url: '/me', headers: { cookie } });
    expect(after.statusCode).toBe(401);
  });

  it('refuse l\'inscription sans consentement CGU ou avec mot de passe trop court', async () => {
    const app = await makeApp();
    const noTerms = await app.inject({
      method: 'POST',
      url: '/auth/register',
      payload: { email: 'a@example.com', password: PASSWORD, acceptTerms: false },
    });
    expect(noTerms.statusCode).toBe(400);
    const missing = await app.inject({
      method: 'POST',
      url: '/auth/register',
      payload: { email: 'a@example.com', password: PASSWORD },
    });
    expect(missing.statusCode).toBe(400);
    const short = await app.inject({
      method: 'POST',
      url: '/auth/register',
      payload: { email: 'a@example.com', password: 'short', acceptTerms: true },
    });
    expect(short.statusCode).toBe(400);
  });

  it('refuse un email déjà inscrit', async () => {
    const app = await makeApp();
    await register(app);
    const res = await app.inject({
      method: 'POST',
      url: '/auth/register',
      payload: { email: 'a@example.com', password: PASSWORD, acceptTerms: true },
    });
    expect(res.statusCode).toBe(409);
  });

  it('connecte avec le bon mot de passe, refuse le mauvais et l\'email inconnu', async () => {
    const app = await makeApp();
    await register(app);
    const ok = await app.inject({ method: 'POST', url: '/auth/login', payload: { email: 'a@example.com', password: PASSWORD } });
    expect(ok.statusCode).toBe(200);
    expect(ok.cookies.some((c) => c.name === 'sid')).toBe(true);

    const bad = await app.inject({ method: 'POST', url: '/auth/login', payload: { email: 'a@example.com', password: 'wrong-password' } });
    expect(bad.statusCode).toBe(401);
    expect(bad.cookies).toHaveLength(0);
    const unknown = await app.inject({ method: 'POST', url: '/auth/login', payload: { email: 'nobody@example.com', password: PASSWORD } });
    expect(unknown.statusCode).toBe(401);
    expect(unknown.json()).toEqual(bad.json());
  });

  it('refuse /me sans cookie, avec cookie falsifié ou non signé', async () => {
    const app = await makeApp();
    const { cookie } = await register(app);
    expect((await app.inject({ method: 'GET', url: '/me' })).statusCode).toBe(401);
    expect((await app.inject({ method: 'GET', url: '/me', headers: { cookie: 'sid=forged' } })).statusCode).toBe(401);
    const token = cookie.split('=')[1]?.split('.')[0] ?? '';
    expect((await app.inject({ method: 'GET', url: '/me', headers: { cookie: `sid=${token}` } })).statusCode).toBe(401);
  });

  it('expire les sessions', async () => {
    let now = new Date('2026-12-08T10:00:00Z');
    const app = await makeApp({ sessionTtlMs: 1000 }, () => now);
    const { cookie } = await register(app);
    expect((await app.inject({ method: 'GET', url: '/me', headers: { cookie } })).statusCode).toBe(200);
    now = new Date('2026-12-08T10:00:05Z');
    expect((await app.inject({ method: 'GET', url: '/me', headers: { cookie } })).statusCode).toBe(401);
  });

  it('applique le rate limiting sur les routes auth', async () => {
    const app = await makeApp({ authRateLimitMax: 3 });
    const statuses: number[] = [];
    for (let i = 0; i < 5; i++) {
      const res = await app.inject({ method: 'POST', url: '/auth/login', payload: { email: 'a@example.com', password: 'wrong-password' } });
      statuses.push(res.statusCode);
    }
    expect(statuses).toEqual([401, 401, 401, 429, 429]);
  });
});

describe('config : routage des modèles IA (carte 266)', () => {
  const base = { NODE_ENV: 'test', SESSION_SECRET: 'x'.repeat(40) };
  it('défauts Sonnet / Haiku (effort low) et surcharges', () => {
    expect(loadConfig(base).models).toEqual({
      recommended: 'claude-sonnet-5-5',
      beta: 'claude-haiku-5-5',
      effortBeta: 'low',
      effortReading: 'low',
      effortTranslation: 'medium',
    });
    expect(loadConfig({ ...base, ANTHROPIC_MODEL_BETA: 'claude-opus-5-5', ANTHROPIC_EFFORT_BETA: 'medium' }).models).toMatchObject({
      beta: 'claude-opus-5-5',
      effortBeta: 'medium',
    });
  });
  it('modèle absent de la table de tarifs ou effort invalide : erreur au démarrage', () => {
    expect(() => loadConfig({ ...base, ANTHROPIC_MODEL_BETA: 'claude-inconnu' })).toThrow(/ANTHROPIC_MODEL_BETA/);
    expect(() => loadConfig({ ...base, ANTHROPIC_MODEL_RECOMMENDED: 'gpt-x' })).toThrow(/ANTHROPIC_MODEL_RECOMMENDED/);
    expect(() => loadConfig({ ...base, ANTHROPIC_EFFORT_BETA: 'turbo' })).toThrow(/ANTHROPIC_EFFORT_BETA/);
  });
});

describe('config', () => {
  it('refuse un SESSION_SECRET absent ou trop court', () => {
    expect(() => loadConfig({ NODE_ENV: 'test' })).toThrow(/SESSION_SECRET/);
    expect(() => loadConfig({ NODE_ENV: 'test', SESSION_SECRET: 'short' })).toThrow(/SESSION_SECRET/);
  });
  it('exige DATABASE_URL en production, pas en développement', () => {
    const secret = 'y'.repeat(40);
    expect(() => loadConfig({ NODE_ENV: 'production', SESSION_SECRET: secret })).toThrow(/DATABASE_URL/);
    expect(loadConfig({ NODE_ENV: 'development', SESSION_SECRET: secret }).databaseUrl).toBeUndefined();
    expect(loadConfig({ NODE_ENV: 'production', SESSION_SECRET: secret, DATABASE_URL: 'postgres://h/db?sslmode=require' }).cookieSecure).toBe(true);
  });
  it('exige sslmode sécurisé sur DATABASE_URL_DIRECT en production (sauf hôte local)', () => {
    const prod = { NODE_ENV: 'production', SESSION_SECRET: 'y'.repeat(40), DATABASE_URL: 'postgres://h/db?sslmode=require' };
    expect(() => loadConfig({ ...prod, DATABASE_URL_DIRECT: 'postgres://h/db' })).toThrow(/DATABASE_URL_DIRECT/);
    expect(() => loadConfig({ ...prod, DATABASE_URL_DIRECT: 'postgres://h/db?sslmode=disable' })).toThrow(/DATABASE_URL_DIRECT/);
    for (const mode of ['require', 'verify-ca', 'verify-full']) {
      expect(() => loadConfig({ ...prod, DATABASE_URL_DIRECT: `postgres://h/db?sslmode=${mode}` })).not.toThrow();
    }
    expect(() => loadConfig({ ...prod, DATABASE_URL_DIRECT: 'postgres://localhost/db' })).not.toThrow();
    expect(() => loadConfig({ ...prod })).not.toThrow();
    // Hors production : pas d'exigence.
    expect(() => loadConfig({ NODE_ENV: 'development', SESSION_SECRET: 'y'.repeat(40), DATABASE_URL_DIRECT: 'postgres://h/db' })).not.toThrow();
  });
  it('LOG_LEVEL : défaut info, valeurs pino uniquement', () => {
    const base = { NODE_ENV: 'test', SESSION_SECRET: 'y'.repeat(40) };
    expect(loadConfig(base).logLevel).toBe('info');
    expect(loadConfig({ ...base, LOG_LEVEL: 'warn' }).logLevel).toBe('warn');
    expect(() => loadConfig({ ...base, LOG_LEVEL: 'verbose' })).toThrow(/LOG_LEVEL/);
  });
});
