import { randomUUID } from 'node:crypto';
import pg from 'pg';
import { expect, it } from 'vitest';
import type { NewHistoryEvent, Store } from '../src/repositories/types.js';

const getStore = (): Store => {
  const store = globalThis.__mangaTestStore;
  if (!store) throw new Error('store Postgres non initialisé');
  return store;
};

async function withClient<T>(fn: (c: pg.Client) => Promise<T>): Promise<T> {
  const url = globalThis.__mangaTestUrl;
  if (!url) throw new Error('URL de test non initialisée');
  const c = new pg.Client({ connectionString: url });
  await c.connect();
  try {
    return await fn(c);
  } finally {
    await c.end();
  }
}

const newUser = (store: Store, email: string) =>
  store.users.create({ email, passwordHash: 'h', termsAcceptedAt: new Date(), termsVersion: 'v1' });

const event = (authorId: string, extra: Partial<NewHistoryEvent> = {}): NewHistoryEvent => ({
  type: 'comment', authorId, authorRole: 'translator', bubbleIndex: null, before: null, after: 'apres', fromStatus: null, toStatus: null,
  comment: 'original', ...extra,
});

async function seedPage(store: Store, ownerId: string, authorId: string) {
  const seriesId = randomUUID();
  await store.seriesMemory.upsertSeries({ id: seriesId, name: 'S' });
  await store.seriesOwners.add(ownerId, seriesId);
  const page = await store.workflow.commit({
    seriesId, chapterId: 'c1', pageIndex: 0, expectedStatus: null, status: 'draft', bubbles: [{ sourceText: 's', translatedText: 't' }],
    authorId, events: [event(authorId)], now: new Date(),
  });
  if (!page) throw new Error('création refusée');
  return { seriesId, page };
}

it('historique : le trigger refuse tout UPDATE de contenu ou de réattribution, mais laisse passer SET NULL', async () => {
  const store = getStore();
  const owner = await newUser(store, 'o@example.com');
  const other = await newUser(store, 'x@example.com');
  const { seriesId } = await seedPage(store, owner.id, owner.id);

  await withClient(async (c) => {
    await expect(c.query('UPDATE work_page_history SET before_text = $1 WHERE series_id = $2', ['piraté', seriesId])).rejects.toThrow(/immuable/);
    await expect(c.query('UPDATE work_page_history SET comment = $1 WHERE series_id = $2', ['piraté', seriesId])).rejects.toThrow(/immuable/);
    await expect(c.query('UPDATE work_page_history SET after_text = $1 WHERE series_id = $2', ['piraté', seriesId])).rejects.toThrow(/immuable/);
    await expect(c.query('UPDATE work_page_history SET author_id = $1 WHERE series_id = $2', [other.id, seriesId])).rejects.toThrow(/immuable/);
    // Même combiné avec un SET NULL, une modification de contenu reste refusée.
    await expect(c.query("UPDATE work_page_history SET author_id = NULL, comment = 'x' WHERE series_id = $1", [seriesId])).rejects.toThrow(/immuable/);
    const { rows } = await c.query('SELECT author_id, comment, after_text FROM work_page_history WHERE series_id = $1', [seriesId]);
    expect(rows).toEqual([{ author_id: owner.id, comment: 'original', after_text: 'apres' }]);
    // L'effacement de l'auteur (RGPD) est la seule mise à jour permise.
    await c.query('UPDATE work_page_history SET author_id = NULL WHERE series_id = $1', [seriesId]);
    const after = await c.query('SELECT author_id, comment FROM work_page_history WHERE series_id = $1', [seriesId]);
    expect(after.rows).toEqual([{ author_id: null, comment: 'original' }]);
  });
});

it('pages de travail : écritures concurrentes à la même version → une seule réussit, historique cohérent', async () => {
  const store = getStore();
  const owner = await newUser(store, 'o@example.com');
  const { seriesId, page } = await seedPage(store, owner.id, owner.id);
  expect(page.version).toBe(1);

  const attempt = (n: number) =>
    store.workflow.commit({
      seriesId, chapterId: 'c1', pageIndex: 0, expectedStatus: 'draft', expectedVersion: 1, status: 'draft',
      bubbles: [{ sourceText: 's', translatedText: `v${n}` }], authorId: owner.id,
      events: [event(owner.id, { type: 'bubble_edit', bubbleIndex: 0, before: 't', after: `v${n}`, comment: null })], now: new Date(),
    });
  const results = await Promise.all(Array.from({ length: 8 }, (_, i) => attempt(i)));
  const winners = results.filter((r) => r !== null);
  expect(winners).toHaveLength(1);
  expect(winners[0]?.version).toBe(2);

  const stored = await store.workflow.getPage(seriesId, 'c1', 0);
  expect(stored?.version).toBe(2);
  const hist = await store.workflow.listHistory({ seriesId }, 100);
  // Création (1 événement) + un seul événement d'édition : les écritures perdantes n'ont rien historisé (rollback).
  expect(hist).toHaveLength(2);
  expect(hist[1]?.after).toBe(stored?.bubbles[0]?.translatedText);
});

it('suppression de compte : atomique (séries, adhésions, compte) ; un échec ne laisse rien à moitié supprimé', async () => {
  const store = getStore();
  const owner = await newUser(store, 'o@example.com');
  const member = await newUser(store, 'm@example.com');
  const { seriesId } = await seedPage(store, owner.id, member.id);
  await store.seriesMembers.upsert(seriesId, member.id, 'translator', owner.id, new Date());
  await store.chapterPages.append(owner.id, seriesId, 'c1', [{ source: 's', translation: 't', sourceLang: 'ja' }], new Date());

  // Échec forcé au dernier DELETE du compte : toute la transaction (dont la suppression des séries) doit être annulée.
  await withClient(async (c) => {
    await c.query(`CREATE FUNCTION fail_user_delete() RETURNS trigger AS $$ BEGIN RAISE EXCEPTION 'échec forcé'; END; $$ LANGUAGE plpgsql`);
    await c.query('CREATE TRIGGER fail_user_delete BEFORE DELETE ON users FOR EACH ROW EXECUTE FUNCTION fail_user_delete()');
  });
  await expect(store.users.delete(owner.id)).rejects.toThrow(/échec forcé/);
  expect(await store.seriesMemory.getSeries(seriesId)).toBeDefined();
  expect(await store.workflow.getPage(seriesId, 'c1', 0)).toBeDefined();
  expect(await store.seriesMembers.listForSeries(seriesId)).toHaveLength(1);
  expect(await store.users.findById(owner.id)).toBeDefined();
  await withClient((c) => c.query('DROP TRIGGER fail_user_delete ON users'));

  // Succès : tout part d'un coup ; le membre et son compte restent.
  await store.users.delete(owner.id);
  expect(await store.users.findById(owner.id)).toBeUndefined();
  expect(await store.seriesMemory.getSeries(seriesId)).toBeUndefined();
  expect(await store.workflow.getPage(seriesId, 'c1', 0)).toBeUndefined();
  expect(await store.workflow.listHistory({ seriesId }, 10)).toEqual([]);
  expect(await store.seriesMembers.listForSeries(seriesId)).toEqual([]);
  expect(await store.chapterPages.listForUser(owner.id)).toEqual([]);
  expect(await store.users.findById(member.id)).toBeDefined();
});
