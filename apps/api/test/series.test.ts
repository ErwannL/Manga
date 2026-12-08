import { describe, expect, it } from 'vitest';
import { PASSWORD, makeApp, postTranslate, register } from './helpers.js';

type App = Awaited<ReturnType<typeof makeApp>>;
type Json = Record<string, any>; // eslint-disable-line @typescript-eslint/no-explicit-any -- corps de réponse de test

const call = async (app: App, cookie: string | undefined, method: 'GET' | 'POST' | 'PUT' | 'DELETE', url: string, payload?: unknown) => {
  const res = await app.inject({ method, url, ...(cookie ? { headers: { cookie } } : {}), ...(payload !== undefined ? { payload: payload as object } : {}) });
  return { status: res.statusCode, body: (res.body ? res.json() : undefined) as Json };
};

async function twoUsers(): Promise<{ app: App; a: string; b: string; aId: string; seriesId: string }> {
  const app = await makeApp();
  const a = await register(app, 'a@example.com');
  const b = await register(app, 'b@example.com');
  const created = await call(app, a.cookie, 'POST', '/series', { name: 'Série A', sourceLang: 'ja' });
  expect(created.status).toBe(201);
  return { app, a: a.cookie, b: b.cookie, aId: a.id, seriesId: created.body.series.id };
}

describe('CRUD /series', () => {
  it('exige l’authentification', async () => {
    const app = await makeApp();
    for (const [m, u] of [['GET', '/series'], ['POST', '/series'], ['GET', '/series/x/glossary']] as const) {
      expect((await call(app, undefined, m, u, m === 'POST' ? { name: 'x' } : undefined)).status).toBe(401);
    }
  });

  it('crée, lit, met à jour, liste et supprime une série', async () => {
    const { app, a, seriesId } = await twoUsers();
    expect((await call(app, a, 'GET', `/series/${seriesId}`)).body.series).toMatchObject({ id: seriesId, name: 'Série A', sourceLang: 'ja' });
    const put = await call(app, a, 'PUT', `/series/${seriesId}`, { name: 'Renommée' });
    expect(put.body.series.name).toBe('Renommée');
    expect((await call(app, a, 'GET', '/series')).body.series).toHaveLength(1);
    expect((await call(app, a, 'DELETE', `/series/${seriesId}`)).status).toBe(204);
    expect((await call(app, a, 'GET', `/series/${seriesId}`)).status).toBe(404);
    expect((await call(app, a, 'GET', '/series')).body.series).toHaveLength(0);
  });

  it('valide les entrées (zod) et rejette les champs inconnus', async () => {
    const { app, a, seriesId } = await twoUsers();
    expect((await call(app, a, 'POST', '/series', { name: '   ' })).status).toBe(400);
    expect((await call(app, a, 'POST', '/series', { name: 'ok', id: 'imposé' })).status).toBe(400);
    expect((await call(app, a, 'POST', `/series/${seriesId}/characters`, { sourceName: '' })).status).toBe(400);
    expect((await call(app, a, 'POST', `/series/${seriesId}/glossary`, { sourceTerm: 'x' })).status).toBe(400);
    expect((await call(app, a, 'POST', `/series/${seriesId}/glossary`, { sourceTerm: 'x', translations: { fr: 'y' }, seriesId: 'autre' })).status).toBe(400);
    expect((await call(app, a, 'POST', `/series/${seriesId}/expressions`, { source: 'x' })).status).toBe(400);
    expect((await call(app, a, 'GET', '/series/pas-un-uuid')).status).toBe(404);
  });

  it('gère personnages, glossaire (terme unique par série) et expressions', async () => {
    const { app, a, seriesId } = await twoUsers();
    const base = `/series/${seriesId}`;

    const ch = await call(app, a, 'POST', `${base}/characters`, { sourceName: 'ナルト', names: { fr: 'Naruto' }, aliases: ['ナル'], register: 'tutoiement' });
    expect(ch.status).toBe(201);
    expect(ch.body.character).toMatchObject({ seriesId, sourceName: 'ナルト', names: { fr: 'Naruto' } });
    const chId = ch.body.character.id as string;
    expect((await call(app, a, 'PUT', `${base}/characters/${chId}`, { sourceName: 'ナルト', names: { fr: 'Naruto U.' } })).body.character.names.fr).toBe('Naruto U.');
    expect((await call(app, a, 'GET', `${base}/characters`)).body.characters).toHaveLength(1);
    expect((await call(app, a, 'DELETE', `${base}/characters/${chId}`)).status).toBe(204);
    expect((await call(app, a, 'DELETE', `${base}/characters/${chId}`)).status).toBe(404);

    const g1 = await call(app, a, 'POST', `${base}/glossary`, { sourceTerm: '霊力', translations: { fr: 'puissance spirituelle' }, locked: true });
    const g1b = await call(app, a, 'POST', `${base}/glossary`, { sourceTerm: '霊力', translations: { fr: 'énergie' } });
    expect(g1b.body.entry.id).toBe(g1.body.entry.id); // même terme : mise à jour
    expect((await call(app, a, 'GET', `${base}/glossary`)).body.glossary).toHaveLength(1);
    const g2 = await call(app, a, 'POST', `${base}/glossary`, { sourceTerm: '結界', translations: { fr: 'barrière' } });
    const clash = await call(app, a, 'PUT', `${base}/glossary/${g2.body.entry.id}`, { sourceTerm: '霊力', translations: { fr: 'x' } });
    expect(clash.status).toBe(409);
    expect((await call(app, a, 'DELETE', `${base}/glossary/${g2.body.entry.id}`)).status).toBe(204);

    const ex = await call(app, a, 'POST', `${base}/expressions`, { source: 'やれやれ', renderings: { fr: 'Pfff…' } });
    expect(ex.status).toBe(201);
    const exId = ex.body.expression.id as string;
    expect((await call(app, a, 'PUT', `${base}/expressions/${exId}`, { source: 'やれやれ', renderings: { fr: 'Soupir…' } })).body.expression.renderings.fr).toBe('Soupir…');
    expect((await call(app, a, 'GET', `${base}/expressions`)).body.expressions).toHaveLength(1);
    expect((await call(app, a, 'DELETE', `${base}/expressions/${exId}`)).status).toBe(204);
  });
});

describe('isolation entre utilisateurs', () => {
  it('l’utilisateur B ne voit ni ne modifie rien de la série de A', async () => {
    const { app, a, b, seriesId } = await twoUsers();
    const base = `/series/${seriesId}`;
    const ch = (await call(app, a, 'POST', `${base}/characters`, { sourceName: 'A' })).body.character.id as string;
    const gl = (await call(app, a, 'POST', `${base}/glossary`, { sourceTerm: 'T', translations: { fr: 'a' } })).body.entry.id as string;
    const ex = (await call(app, a, 'POST', `${base}/expressions`, { source: 'E', renderings: { fr: 'a' } })).body.expression.id as string;

    expect((await call(app, b, 'GET', '/series')).body.series).toEqual([]);
    const forbidden: Array<['GET' | 'POST' | 'PUT' | 'DELETE', string, unknown?]> = [
      ['GET', base],
      ['PUT', base, { name: 'pirate' }],
      ['DELETE', base],
      ['GET', `${base}/characters`],
      ['POST', `${base}/characters`, { sourceName: 'pirate' }],
      ['PUT', `${base}/characters/${ch}`, { sourceName: 'pirate' }],
      ['DELETE', `${base}/characters/${ch}`],
      ['GET', `${base}/glossary`],
      ['POST', `${base}/glossary`, { sourceTerm: 'p', translations: { fr: 'p' } }],
      ['PUT', `${base}/glossary/${gl}`, { sourceTerm: 'p', translations: { fr: 'p' } }],
      ['DELETE', `${base}/glossary/${gl}`],
      ['GET', `${base}/expressions`],
      ['POST', `${base}/expressions`, { source: 'p', renderings: { fr: 'p' } }],
      ['PUT', `${base}/expressions/${ex}`, { source: 'p', renderings: { fr: 'p' } }],
      ['DELETE', `${base}/expressions/${ex}`],
    ];
    for (const [m, u, p] of forbidden) {
      const r = await call(app, b, m, u, p);
      expect(r.status, `${m} ${u}`).toBe(404);
    }
    // Données de A intactes.
    expect((await call(app, a, 'GET', base)).body.series.name).toBe('Série A');
    expect((await call(app, a, 'GET', `${base}/characters`)).body.characters).toHaveLength(1);
    expect((await call(app, a, 'GET', `${base}/glossary`)).body.glossary).toHaveLength(1);
    expect((await call(app, a, 'GET', `${base}/expressions`)).body.expressions).toHaveLength(1);
  });

  it('B ne peut pas écraser l’entrée de A en passant par sa propre série', async () => {
    const { app, a, b, seriesId } = await twoUsers();
    const gl = (await call(app, a, 'POST', `/series/${seriesId}/glossary`, { sourceTerm: 'T', translations: { fr: 'a' } })).body.entry.id as string;
    const mine = (await call(app, b, 'POST', '/series', { name: 'B' })).body.series.id as string;
    expect((await call(app, b, 'PUT', `/series/${mine}/glossary/${gl}`, { sourceTerm: 'T', translations: { fr: 'pirate' } })).status).toBe(404);
    expect((await call(app, b, 'DELETE', `/series/${mine}/glossary/${gl}`)).status).toBe(404);
    expect((await call(app, a, 'GET', `/series/${seriesId}/glossary`)).body.glossary[0].translations.fr).toBe('a');
  });
});

describe('rate limiting', () => {
  it('limite les routes /series', async () => {
    const app = await makeApp({ seriesRateLimitMax: 3 });
    const { cookie } = await register(app);
    const statuses: number[] = [];
    for (let i = 0; i < 5; i++) statuses.push((await call(app, cookie, 'GET', '/series')).status);
    expect(statuses).toEqual([200, 200, 200, 429, 429]);
  });
});

describe('RGPD : export et suppression incluent les séries', () => {
  it('exporte séries, mémoire et pages traduites du chapitre ; seulement les siennes', async () => {
    const { app, a, b, seriesId } = await twoUsers();
    await call(app, a, 'POST', `/series/${seriesId}/glossary`, { sourceTerm: '霊力', translations: { fr: 'puissance' } });
    await call(app, a, 'POST', `/series/${seriesId}/characters`, { sourceName: 'ナルト' });
    await call(app, a, 'POST', `/series/${seriesId}/expressions`, { source: 'やれやれ', renderings: { fr: 'Pfff' } });
    expect((await postTranslate(app, a, { seriesId, chapterId: 'ch1' })).statusCode).toBe(200);
    await call(app, b, 'POST', '/series', { name: 'Série B' });

    const exp = (await call(app, a, 'GET', '/me/export')).body;
    expect(exp.series).toHaveLength(1);
    expect(exp.series[0]).toMatchObject({ id: seriesId, name: 'Série A' });
    expect(exp.series[0].glossary).toHaveLength(1);
    expect(exp.series[0].characters).toHaveLength(1);
    expect(exp.series[0].expressions).toHaveLength(1);
    expect(exp.chapterPages).toHaveLength(1);
    expect(exp.chapterPages[0]).toMatchObject({ seriesId, chapterId: 'ch1', pageIndex: 0 });
    expect(JSON.stringify(exp)).not.toContain('Série B');
  });

  it('la suppression du compte efface séries, mémoire et contexte de chapitre, et seulement les siens', async () => {
    const { app, a, b, aId, seriesId } = await twoUsers();
    await call(app, a, 'POST', `/series/${seriesId}/glossary`, { sourceTerm: 'T', translations: { fr: 'a' } });
    await postTranslate(app, a, { seriesId, chapterId: 'ch1' });
    const bSeries = (await call(app, b, 'POST', '/series', { name: 'Série B' })).body.series.id as string;
    await call(app, b, 'POST', `/series/${bSeries}/glossary`, { sourceTerm: 'U', translations: { fr: 'b' } });

    const del = await app.inject({ method: 'DELETE', url: '/me', headers: { cookie: a }, payload: { password: PASSWORD } });
    expect(del.statusCode).toBe(204);

    expect(await app.store.seriesMemory.getSeries(seriesId)).toBeUndefined();
    expect(await app.store.seriesMemory.listGlossary(seriesId)).toEqual([]);
    expect(await app.store.seriesOwners.listIds(aId)).toEqual([]);
    expect(await app.store.chapterPages.listForUser(aId)).toEqual([]);
    // Série de B intacte.
    expect((await call(app, b, 'GET', `/series/${bSeries}/glossary`)).body.glossary).toHaveLength(1);
  });
});
