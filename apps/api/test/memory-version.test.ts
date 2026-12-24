import { createHash } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import type { SeriesMemoryStore } from '@manga/series-memory';
import { NO_SERIES_MEMORY_VERSION, translatePageResponseSchema } from '@manga/shared';
import type { FastifyInstance } from 'fastify';
import { makeApp, postTranslate, register } from './helpers.js';
import { memoryVersion } from '../src/services/shared-cache.js';

const HEX64 = /^[0-9a-f]{64}$/;

async function createSeries(app: FastifyInstance, cookie: string): Promise<string> {
  const res = await app.inject({ method: 'POST', url: '/series', headers: { cookie }, payload: { name: 'Œuvre', sourceLang: 'ja' } });
  return (res.json() as { series: { id: string } }).series.id;
}

const getVersion = (app: FastifyInstance, cookie: string | undefined, id: string) =>
  app.inject({ method: 'GET', url: `/series/${id}/memory-version`, ...(cookie ? { headers: { cookie } } : {}) });

const versionOf = async (app: FastifyInstance, cookie: string, id: string): Promise<string> =>
  ((await getVersion(app, cookie, id)).json() as { memoryVersion: string }).memoryVersion;

const addTerm = (app: FastifyInstance, cookie: string, id: string, fr: string) =>
  app.inject({
    method: 'POST',
    url: `/series/${id}/glossary`,
    headers: { cookie },
    payload: { sourceTerm: '霊力', translations: { fr } },
  });

describe('memoryVersion', () => {
  it('sans série : valeur fixe documentée dans la réponse de traduction', async () => {
    const app = await makeApp();
    const { cookie } = await register(app);
    const res = await postTranslate(app, cookie);
    expect(res.statusCode).toBe(200);
    expect(translatePageResponseSchema.parse(res.json()).memoryVersion).toBe(NO_SERIES_MEMORY_VERSION);
  });

  it('avec série : empreinte stable, identique entre traduction et route légère, et elle change avec le glossaire', async () => {
    const app = await makeApp();
    const { cookie } = await register(app);
    const id = await createSeries(app, cookie);

    const v0 = await versionOf(app, cookie, id);
    expect(v0).toMatch(HEX64);
    expect(await versionOf(app, cookie, id)).toBe(v0);
    const t0 = (await postTranslate(app, cookie, { seriesId: id })).json() as { memoryVersion: string };
    expect(t0.memoryVersion).toBe(v0);

    expect((await addTerm(app, cookie, id, 'puissance spirituelle')).statusCode).toBe(201);
    const v1 = await versionOf(app, cookie, id);
    expect(v1).toMatch(HEX64);
    expect(v1).not.toBe(v0);
    const t1 = (await postTranslate(app, cookie, { seriesId: id })).json() as { memoryVersion: string };
    expect(t1.memoryVersion).toBe(v1);
  });

  it('avec série : la version de pipeline (NO_SERIES_MEMORY_VERSION) entre dans l’empreinte, donc la bumper invalide les caches', async () => {
    const memory = {
      listCharacters: () => Promise.resolve([]),
      listGlossary: () => Promise.resolve([]),
      listExpressions: () => Promise.resolve([]),
    } as unknown as SeriesMemoryStore;
    const sha = (o: object) => createHash('sha256').update(JSON.stringify(o)).digest('hex');
    const body = { characters: [], glossary: [], expressions: [] };
    const v = await memoryVersion(memory, 's');
    expect(v).toBe(sha({ pipeline: NO_SERIES_MEMORY_VERSION, ...body }));
    // Avec une autre version de pipeline (suffixe incrémenté), l'empreinte serait différente.
    expect(v).not.toBe(sha({ pipeline: `${NO_SERIES_MEMORY_VERSION}-suivante`, ...body }));
    expect(v).not.toBe(sha(body));
  });

  it("refuse l'accès à la série d'un autre (404, rien révélé) et exige une session", async () => {
    const app = await makeApp();
    const owner = await register(app, 'owner@example.com');
    const other = await register(app, 'other@example.com');
    const id = await createSeries(app, owner.cookie);

    const denied = await getVersion(app, other.cookie, id);
    expect(denied.statusCode).toBe(404);
    expect(denied.body).not.toMatch(HEX64);
    expect((await postTranslate(app, other.cookie, { seriesId: id })).statusCode).toBe(404);
    expect((await getVersion(app, undefined, id)).statusCode).toBe(401);
    expect((await getVersion(app, owner.cookie, 'pas-un-uuid')).statusCode).toBe(404);
  });

  it('est limitée en débit', async () => {
    const app = await makeApp({ seriesRateLimitMax: 3 });
    const { cookie } = await register(app);
    const id = await createSeries(app, cookie);
    const codes: number[] = [];
    for (let i = 0; i < 5; i++) codes.push((await getVersion(app, cookie, id)).statusCode);
    expect(codes).toContain(429);
  });
});
