import { describe, expect, it } from 'vitest';
import pg from 'pg';
import { PLANS } from '@manga/shared';
import { EmailTakenError } from '../src/errors.js';
import type { Store } from '../src/repositories/types.js';

/** Tests propres à Postgres (schéma, contraintes, concurrence réelle). Le store vient de setup.ts. */
const store = (): Store => {
  const s = globalThis.__mangaTestStore;
  if (!s) throw new Error('store Postgres non initialisé');
  return s;
};

const newUser = async (email = 'a@example.com') =>
  store().users.create({ email, passwordHash: 'h', termsAcceptedAt: new Date(), termsVersion: 'v1' });

const PERIOD = '2026-12-01';

describe('schéma et migrations', () => {
  it('toutes les tables attendues existent, migrations enregistrées une seule fois', async () => {
    const client = new pg.Client({ connectionString: globalThis.__mangaTestUrl });
    await client.connect();
    try {
      const tables = await client.query<{ table_name: string }>(
        "SELECT table_name FROM information_schema.tables WHERE table_schema = current_schema() ORDER BY table_name",
      );
      const names = tables.rows.map((r) => r.table_name);
      for (const t of [
        'users', 'sessions', 'quota_usage', 'ai_cost_logs', 'series_owners', 'chapter_pages',
        'sm_series', 'sm_characters', 'sm_glossary', 'sm_expressions', 'schema_migrations',
      ]) {
        expect(names).toContain(t);
      }
      const applied = await client.query<{ name: string }>('SELECT name FROM schema_migrations ORDER BY name');
      expect(applied.rows.map((r) => r.name)).toEqual([...new Set(applied.rows.map((r) => r.name))]);
      expect(applied.rows.length).toBeGreaterThanOrEqual(2);
    } finally {
      await client.end();
    }
  });
});

describe('langue cible du compte (migration 007)', () => {
  it("défaut 'fr', mise à jour persistée, format borné par le CHECK", async () => {
    const u = await newUser();
    expect(u.targetLanguage).toBe('fr');
    await store().users.setTargetLanguage(u.id, 'pt-BR');
    expect((await store().users.findById(u.id))?.targetLanguage).toBe('pt-BR');

    const client = new pg.Client({ connectionString: globalThis.__mangaTestUrl });
    await client.connect();
    try {
      const col = await client.query<{ column_default: string; is_nullable: string }>(
        "SELECT column_default, is_nullable FROM information_schema.columns WHERE table_schema = current_schema() AND table_name = 'users' AND column_name = 'target_language'",
      );
      expect(col.rows[0]?.column_default).toContain("'fr'");
      expect(col.rows[0]?.is_nullable).toBe('NO');
      await expect(client.query("UPDATE users SET target_language = 'pas valide!' WHERE id = $1", [u.id])).rejects.toThrow();
    } finally {
      await client.end();
    }
  });
});

describe('utilisateurs et sessions', () => {
  it('crée, retrouve, refuse le doublon (EmailTakenError) et supprime en cascade', async () => {
    const u = await newUser();
    expect(u).toMatchObject({ email: 'a@example.com', plan: 'free', credits: 0 });
    expect(u.createdAt).toBeInstanceOf(Date);
    expect(await store().users.findByEmail('a@example.com')).toMatchObject({ id: u.id });
    expect(await store().users.findById(u.id)).toMatchObject({ email: 'a@example.com' });
    await expect(newUser()).rejects.toBeInstanceOf(EmailTakenError);

    await store().sessions.create('tok', u.id, new Date(Date.now() + 60_000));
    expect(await store().sessions.findUserId('tok', new Date())).toBe(u.id);
    expect(await store().sessions.findUserId('tok', new Date(Date.now() + 120_000))).toBeUndefined();
    await store().sessions.delete('tok');
    expect(await store().sessions.findUserId('tok', new Date())).toBeUndefined();
  });

  it('la suppression de l\'utilisateur vide sessions, quotas, coûts, propriétés et pages de chapitre', async () => {
    const u = await newUser();
    const other = await newUser('b@example.com');
    await store().sessions.create('tok', u.id, new Date(Date.now() + 60_000));
    await store().quotas.consumePage(u.id, PERIOD, 5);
    await store().costs.add({ userId: u.id, provider: 'p', model: 'm', inputUnits: 1, outputUnits: 1, costMicroEur: 5, createdAt: new Date() });
    await store().seriesMemory.upsertSeries({ id: 's1', name: 'S' });
    await store().seriesOwners.add(u.id, 's1');
    await store().chapterPages.append(u.id, 's1', 'c1', [{ source: 'a', translation: 'b', sourceLang: 'ja' }], new Date());
    await store().costs.add({ userId: other.id, provider: 'p', model: 'm', inputUnits: 1, outputUnits: 1, costMicroEur: 7, createdAt: new Date() });

    await store().seriesMemory.deleteSeries('s1');
    await store().users.delete(u.id);

    expect(await store().users.findById(u.id)).toBeUndefined();
    expect(await store().sessions.findUserId('tok', new Date())).toBeUndefined();
    expect(await store().quotas.pagesUsed(u.id, PERIOD)).toBe(0);
    expect(await store().costs.listForUser(u.id, 10)).toHaveLength(0);
    expect(await store().seriesOwners.listIds(u.id)).toEqual([]);
    expect(await store().chapterPages.listForUser(u.id)).toEqual([]);
    expect(await store().costs.totalMicroEur(other.id)).toBe(7);
  });
});

describe('quotas (verrou de ligne réel)', () => {
  it('N+15 consommations concurrentes du même utilisateur : exactement N acceptées', async () => {
    const u = await newUser();
    const n = PLANS.free.pagesPerPeriod;
    const results = await Promise.all(Array.from({ length: n + 15 }, () => store().quotas.consumePage(u.id, PERIOD, n)));
    expect(results.filter((r) => r === 'plan')).toHaveLength(n);
    expect(results.filter((r) => r === null)).toHaveLength(15);
    expect(await store().quotas.pagesUsed(u.id, PERIOD)).toBe(n);
  });

  it('plan puis crédits sous concurrence : jamais de crédit négatif ni de sur-consommation', async () => {
    const u = await newUser();
    await store().users.addCredits(u.id, 4);
    const results = await Promise.all(Array.from({ length: 20 }, () => store().quotas.consumePage(u.id, PERIOD, 6)));
    expect(results.filter((r) => r === 'plan')).toHaveLength(6);
    expect(results.filter((r) => r === 'credit')).toHaveLength(4);
    expect(results.filter((r) => r === null)).toHaveLength(10);
    expect((await store().users.findById(u.id))?.credits).toBe(0);
  });

  it('rembourse plan et crédit sans passer sous zéro', async () => {
    const u = await newUser();
    expect(await store().quotas.consumePage(u.id, PERIOD, 1)).toBe('plan');
    await store().quotas.refundPage(u.id, PERIOD, 'plan');
    await store().quotas.refundPage(u.id, PERIOD, 'plan');
    expect(await store().quotas.pagesUsed(u.id, PERIOD)).toBe(0);
    await store().users.addCredits(u.id, 1);
    expect(await store().quotas.consumePage(u.id, PERIOD, 0)).toBe('credit');
    await store().quotas.refundPage(u.id, PERIOD, 'credit');
    expect((await store().users.findById(u.id))?.credits).toBe(1);
  });

  it('les périodes sont indépendantes', async () => {
    const u = await newUser();
    expect(await store().quotas.consumePage(u.id, PERIOD, 1)).toBe('plan');
    expect(await store().quotas.consumePage(u.id, PERIOD, 1)).toBeNull();
    expect(await store().quotas.consumePage(u.id, '2027-01-01', 1)).toBe('plan');
  });
});

describe('journal des coûts', () => {
  it('ordonne du plus récent au plus ancien, limite et additionne (bigint)', async () => {
    const u = await newUser();
    const t = (s: number): Date => new Date(Date.UTC(2026, 11, 1, 0, 0, s));
    for (const [i, cost] of [10, 20, 30].entries()) {
      await store().costs.add({ userId: u.id, provider: `p${i}`, model: 'm', inputUnits: 1, outputUnits: 2, costMicroEur: cost, createdAt: t(i) });
    }
    const list = await store().costs.listForUser(u.id, 2);
    expect(list.map((l) => l.provider)).toEqual(['p2', 'p1']);
    expect(list[0]).toMatchObject({ userId: u.id, costMicroEur: 30, createdAt: t(2).toISOString() });
    expect(await store().costs.totalMicroEur(u.id)).toBe(60);
    expect(await store().costs.totalMicroEur('00000000-0000-0000-0000-000000000000')).toBe(0);
  });
});

describe('mémoire de série', () => {
  it('CRUD séries, personnages, expressions et cascade', async () => {
    const m = store().seriesMemory;
    await m.upsertSeries({ id: 's1', name: 'Un', sourceLang: 'ja', description: 'd' });
    await m.upsertSeries({ id: 's1', name: 'Un bis', sourceLang: 'ja' });
    expect(await m.getSeries('s1')).toMatchObject({ id: 's1', name: 'Un bis', sourceLang: 'ja' });
    expect((await m.getSeries('s1'))?.description).toBeUndefined();
    await m.upsertSeries({ id: 's2', name: 'Deux' });
    expect((await m.listSeries()).map((s) => s.id)).toEqual(['s1', 's2']);

    const c = await m.upsertCharacter({ seriesId: 's1', sourceName: 'タクミ', names: { fr: 'Takumi' } });
    expect(await m.listCharacters('s1')).toHaveLength(1);
    expect(await m.deleteCharacter('s2', c.id)).toBe(false);
    const e = await m.upsertExpression({ seriesId: 's1', source: 'やれやれ', renderings: { fr: 'Quelle galère' } });
    expect(await m.listExpressions('s1')).toHaveLength(1);
    expect(await m.deleteExpression('s1', e.id)).toBe(true);

    expect(await m.deleteSeries('s1')).toBe(true);
    expect(await m.deleteSeries('s1')).toBe(false);
    expect(await m.listCharacters('s1')).toEqual([]);
    expect(await m.getSeries('s1')).toBeUndefined();
  });

  it('glossaire : terme unique par série sans tenir compte de la casse, id conservé', async () => {
    const m = store().seriesMemory;
    await m.upsertSeries({ id: 's1', name: 'Un' });
    await m.upsertSeries({ id: 's2', name: 'Deux' });
    const a = await m.upsertGlossaryEntry({ seriesId: 's1', sourceTerm: 'Ken', translations: { fr: 'Ken' } });
    const b = await m.upsertGlossaryEntry({ seriesId: 's1', sourceTerm: 'KEN', translations: { fr: 'Kenji' }, locked: true });
    expect(b.id).toBe(a.id);
    const all = await m.listGlossary('s1');
    expect(all).toHaveLength(1);
    expect(all[0]).toMatchObject({ id: a.id, locked: true });
    expect(all[0]?.translations.fr).toBe('Kenji');
    // Même terme dans une autre série : autorisé.
    await m.upsertGlossaryEntry({ seriesId: 's2', sourceTerm: 'ken', translations: { fr: 'K' } });
    expect(await m.listGlossary('s2')).toHaveLength(1);
    // Mise à jour d'une entrée existante par id (changement de terme).
    const renamed = await m.upsertGlossaryEntry({ id: a.id, seriesId: 's1', sourceTerm: 'Kenshin', translations: { fr: 'Kenshin' } });
    expect(renamed.id).toBe(a.id);
    expect((await m.listGlossary('s1')).map((g) => g.sourceTerm)).toEqual(['Kenshin']);
    expect(await m.deleteGlossaryEntry('s2', a.id)).toBe(false);
  });

  it('glossaire : insertions concurrentes du même terme (casses différentes) → une seule entrée', async () => {
    const m = store().seriesMemory;
    await m.upsertSeries({ id: 's1', name: 'Un' });
    const terms = ['Ken', 'KEN', 'ken', 'kEn', 'Ken', 'KEN'];
    await Promise.all(terms.map((t, i) => m.upsertGlossaryEntry({ seriesId: 's1', sourceTerm: t, translations: { fr: `v${i}` } })));
    expect(await m.listGlossary('s1')).toHaveLength(1);
  });

  it('propriétaires de séries : owns / listIds ordonné par création', async () => {
    const u = await newUser();
    const other = await newUser('b@example.com');
    await store().seriesMemory.upsertSeries({ id: 'sa', name: 'A' });
    await store().seriesMemory.upsertSeries({ id: 'sb', name: 'B' });
    await store().seriesOwners.add(u.id, 'sa');
    await store().seriesOwners.add(u.id, 'sb');
    expect(await store().seriesOwners.owns(u.id, 'sa')).toBe(true);
    expect(await store().seriesOwners.owns(other.id, 'sa')).toBe(false);
    expect(await store().seriesOwners.listIds(u.id)).toEqual(['sa', 'sb']);
  });
});

describe('pages de chapitre', () => {
  const entry = (n: number) => [{ source: `s${n}`, translation: `t${n}`, sourceLang: 'ja' }];

  it('ajoute dans l\'ordre, liste les dernières pages, distingue série et sans série', async () => {
    const u = await newUser();
    await store().seriesMemory.upsertSeries({ id: 's1', name: 'S' });
    for (let i = 0; i < 4; i++) await store().chapterPages.append(u.id, 's1', 'c1', entry(i), new Date());
    await store().chapterPages.append(u.id, null, 'c1', entry(9), new Date());
    await store().chapterPages.append(u.id, null, 'c1', entry(10), new Date());

    const last = await store().chapterPages.list(u.id, 's1', 'c1', 2);
    expect(last.map((p) => p.pageIndex)).toEqual([2, 3]);
    expect(last[1]?.entries).toEqual(entry(3));
    const none = await store().chapterPages.list(u.id, null, 'c1', 10);
    expect(none.map((p) => [p.seriesId, p.pageIndex])).toEqual([[null, 0], [null, 1]]);
    expect(await store().chapterPages.listForUser(u.id)).toHaveLength(6);
    await store().chapterPages.deleteForSeries('s1');
    expect(await store().chapterPages.listForUser(u.id)).toHaveLength(2);
  });

});
