import { randomBytes } from 'node:crypto';
import { expect, it } from 'vitest';
import pg from 'pg';
import { buildApp } from '../src/app.js';
import { PASSWORD, register, testConfig, translatePayload } from '../test/helpers.js';

/**
 * Recette (carte 234) sur la vraie base : suppression RGPD complète (TOUTES les tables) et absence de
 * page conservée (D6), vérifiées en lisant directement chaque table du schéma isolé.
 */

const url = (): string => {
  const u = globalThis.__mangaTestUrl;
  if (!u) throw new Error('URL Postgres non initialisée');
  return u;
};

async function withClient<T>(fn: (c: pg.Client) => Promise<T>): Promise<T> {
  const c = new pg.Client({ connectionString: url() });
  await c.connect();
  try {
    return await fn(c);
  } finally {
    await c.end();
  }
}

/** Contenu textuel de chaque table du schéma courant. */
async function dumpTables(): Promise<Record<string, string[]>> {
  return withClient(async (c) => {
    const { rows } = await c.query<{ table_name: string }>(
      `SELECT table_name FROM information_schema.tables WHERE table_schema = current_schema() AND table_type = 'BASE TABLE' ORDER BY 1`,
    );
    const out: Record<string, string[]> = {};
    for (const { table_name } of rows) {
      const r = await c.query<{ t: string }>(`SELECT t::text AS t FROM "${table_name}" t`);
      out[table_name] = r.rows.map((x) => x.t);
    }
    return out;
  });
}

async function populate() {
  const store = globalThis.__mangaTestStore;
  if (!store) throw new Error('store Postgres non initialisé');
  const app = await buildApp({ config: testConfig({ seriesRateLimitMax: 100_000, apiKeyRateLimitMax: 100_000 }), store });
  const owner = await register(app, 'owner@example.com');
  const member = await register(app, 'member@example.com');
  const call = (cookie: string, method: 'GET' | 'POST' | 'PUT' | 'DELETE', path: string, payload?: object) =>
    app.inject({ method, url: path, headers: { cookie }, ...(payload ? { payload } : {}) });

  const seriesId = (await call(owner.cookie, 'POST', '/series', { name: 'S', sourceLang: 'ja' })).json<{ series: { id: string } }>().series.id;
  await call(owner.cookie, 'POST', `/series/${seriesId}/characters`, { name: 'Perso', description: 'd', speechStyle: 'direct' });
  await call(owner.cookie, 'POST', `/series/${seriesId}/glossary`, { sourceTerm: '刃', targetTerm: 'Lame', locked: true });
  await call(owner.cookie, 'POST', `/series/${seriesId}/expressions`, { source: 'やれやれ', translation: 'Quelle galère', notes: '' });
  await call(owner.cookie, 'POST', `/series/${seriesId}/members`, { email: 'member@example.com', role: 'translator' });
  const bytes = Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), randomBytes(4096)]);
  const data = bytes.toString('base64');
  const translated = await call(owner.cookie, 'POST', '/pages/translate', translatePayload({ image: { mimeType: 'image/png', data }, chapterId: 'c1', seriesId }));
  expect(translated.statusCode).toBe(200);
  await call(member.cookie, 'PUT', `/series/${seriesId}/chapters/c1/pages/0`, { bubbles: [{ sourceText: '原文', translatedText: 'Traduit' }] });
  await call(member.cookie, 'POST', `/series/${seriesId}/chapters/c1/pages/0/comments`, { text: 'Un commentaire' });
  await call(owner.cookie, 'POST', '/me/api-keys', { name: 'k' });
  await store.billing.setCustomerIfAbsent(owner.id, 'cus_it');
  await store.billing.saveSubscription(owner.id, {
    subscriptionId: 'sub_it',
    subscriptionStatus: 'active',
    subscriptionPriceId: 'price_it',
    currentPeriodEnd: new Date('2030-01-01'),
    cancelAtPeriodEnd: false,
    subscriptionEventAt: new Date(),
  });
  await app.services.costs.record({ userId: owner.id, provider: 'p', model: 'm', inputUnits: 1, outputUnits: 1, costMicroEur: 5 });
  return { app, owner, member, seriesId, probe: data.slice(2000, 2064), call };
}

it('D6 : après une traduction, aucune table ne contient la page envoyée', async () => {
  const { app, probe } = await populate();
  const dump = await dumpTables();
  const nonEmpty = Object.entries(dump).filter(([, rows]) => rows.length > 0).map(([t]) => t);
  expect(nonEmpty).toEqual(expect.arrayContaining(['users', 'chapter_pages', 'work_pages', 'work_page_history', 'api_keys', 'billing_accounts']));
  for (const [table, rows] of Object.entries(dump)) {
    expect(rows.join('\n').includes(probe), `${table} contient la page`).toBe(false);
  }
  await app.close();
});

it('RGPD : DELETE /me ne laisse aucune ligne du compte dans AUCUNE table (le membre et son compte restent)', async () => {
  const { app, owner, member, call } = await populate();
  const res = await app.inject({ method: 'DELETE', url: '/me', headers: { cookie: owner.cookie }, payload: { password: PASSWORD } });
  expect(res.statusCode).toBe(204);
  const dump = await dumpTables();
  const allowed = new Set(['users', 'sessions', 'schema_migrations', 'billing_events']);
  for (const [table, rows] of Object.entries(dump)) {
    if (allowed.has(table)) continue;
    expect(rows, `${table} devrait être vide`).toEqual([]);
  }
  expect(dump['users']).toHaveLength(1);
  expect(dump['users']?.[0]).toContain('member@example.com');
  expect(dump['sessions']).toHaveLength(1);
  expect((await call(member.cookie, 'GET', '/me')).statusCode).toBe(200);
  for (const rows of Object.values(dump)) expect(rows.join('\n')).not.toContain(owner.id);
  await app.close();
});

it('RGPD : la suppression d’un membre anonymise son historique dans la série des autres, sans autre trace', async () => {
  const { app, owner, member, seriesId, call } = await populate();
  expect((await app.inject({ method: 'DELETE', url: '/me', headers: { cookie: member.cookie }, payload: { password: PASSWORD } })).statusCode).toBe(204);
  const dump = await dumpTables();
  for (const [table, rows] of Object.entries(dump)) {
    if (table === 'billing_events') continue;
    expect(rows.join('\n'), `${table} référence encore le membre`).not.toContain(member.id);
  }
  const history = (await call(owner.cookie, 'GET', `/series/${seriesId}/history`)).json<{ history: Array<{ authorId: string | null; authorLabel: string }> }>().history;
  expect(history.length).toBeGreaterThan(0);
  expect(history.some((e) => e.authorId === null)).toBe(true);
  await app.close();
});
