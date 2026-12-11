import { afterEach, describe, expect, it } from 'vitest';
import type { FastifyInstance } from 'fastify';
import { buildApp } from '../src/app.js';
import { PASSWORD, makeStore, postTranslate, register, testConfig } from './helpers.js';

let app: FastifyInstance | undefined;
afterEach(async () => {
  await app?.close();
  app = undefined;
});

const parseLines = (lines: string[]): Array<Record<string, unknown>> =>
  lines.flatMap((l) => l.split('\n').filter(Boolean)).map((l) => JSON.parse(l) as Record<string, unknown>);

describe('journaux de production', () => {
  it('émet du JSON sans secret, sans e-mail, sans query string, avec statut, durée et id de requête', async () => {
    const lines: string[] = [];
    app = await buildApp({
      config: testConfig({ nodeEnv: 'production', logLevel: 'info' }),
      store: makeStore(),
      logStream: { write: (c) => void lines.push(c) },
    });
    const email = 'jane.private@example.com';
    const { cookie } = await register(app, email);
    const sid = cookie.slice('sid='.length);
    await app.inject({
      method: 'GET',
      url: '/me?token=QUERYSECRET&email=' + email,
      headers: { authorization: 'Bearer BEARERSECRET0123456789', 'x-api-key': 'APIKEYSECRET', cookie },
    });

    const all = lines.join('');
    const records = parseLines(lines);
    expect(records.length).toBeGreaterThan(0);
    for (const secret of ['BEARERSECRET', 'APIKEYSECRET', sid, 'QUERYSECRET', email, PASSWORD]) {
      expect(all).not.toContain(secret);
    }
    const incoming = records.find((r) => r['msg'] === 'incoming request' && (r['req'] as { url: string }).url === '/me');
    expect(incoming?.['req']).toEqual({ method: 'GET', url: '/me' });
    const done = records.find((r) => r['msg'] === 'request completed' && r['reqId'] === incoming?.['reqId']);
    expect(done).toBeDefined();
    expect(done?.['res']).toEqual({ statusCode: expect.any(Number) });
    expect(typeof done?.['responseTime']).toBe('number');
    expect(done?.['reqId']).toBeDefined();
  });

  it('une erreur 500 est journalisée sans fuite dans la réponse', async () => {
    const lines: string[] = [];
    app = await buildApp({
      // Production exige une clé Anthropic : celle du serveur ici (le pipeline injecté n'appelle personne).
      config: testConfig({ nodeEnv: 'production', anthropicApiKey: `sk-ant-api03-${'s'.repeat(40)}` }),
      store: makeStore(),
      pipelineFactory: () => ({
        processPage: () => Promise.reject(new Error('SECRET-INTERNAL-DETAIL')),
        processChapter: () => Promise.reject(new Error('unused')),
      }),
      logStream: { write: (c) => void lines.push(c) },
    });
    const { cookie } = await register(app);
    const res = await postTranslate(app, cookie);
    expect(res.statusCode).toBeGreaterThanOrEqual(500);
    expect(res.body).not.toContain('SECRET-INTERNAL-DETAIL');
    expect(res.body).not.toContain('node_modules');
    expect(parseLines(lines).some((r) => (r['level'] as number) >= 50)).toBe(true);
  });

  it('respecte LOG_LEVEL', async () => {
    const lines: string[] = [];
    app = await buildApp({
      config: testConfig({ nodeEnv: 'production', logLevel: 'error' }),
      store: makeStore(),
      logStream: { write: (c) => void lines.push(c) },
    });
    await app.inject({ method: 'GET', url: '/health' });
    expect(lines).toHaveLength(0);
  });
});
