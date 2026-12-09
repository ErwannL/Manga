import { createHash } from 'node:crypto';
import { randomUUID } from 'node:crypto';
import pg from 'pg';
import { expect, it } from 'vitest';
import type { Store } from '../src/repositories/types.js';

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

const h = (c: string): string => c.repeat(64);
const newUser = (store: Store, email: string) =>
  store.users.create({ email, passwordHash: 'h', termsAcceptedAt: new Date(), termsVersion: 'v1' });

async function seedPage(store: Store, ownerId: string, bubbleCount = 2) {
  const seriesId = randomUUID();
  await store.seriesMemory.upsertSeries({ id: seriesId, name: 'S' });
  await store.seriesOwners.add(ownerId, seriesId);
  const page = await store.workflow.commit({
    seriesId, chapterId: 'c1', pageIndex: 0, expectedStatus: null, status: 'in_review',
    bubbles: Array.from({ length: bubbleCount }, (_, i) => ({ sourceText: `s${i}`, translatedText: `t${i}` })),
    authorId: ownerId, events: [], now: new Date(),
  });
  if (!page) throw new Error('création refusée');
  return { seriesId, page };
}

it('bubble_reviews : une seule revue par (page, bulle), statut et empreinte contraints par la base', async () => {
  const store = getStore();
  const owner = await newUser(store, 'o@example.com');
  const { page } = await seedPage(store, owner.id);
  const base = { workPageId: page.id, bubbleIndex: 0, status: 'validated' as const, textHash: h('a'), reviewerId: owner.id, updatedAt: new Date() };
  await store.bubbleReviews.upsert(base);
  await store.bubbleReviews.upsert({ ...base, status: 'changes_requested', textHash: h('b') });
  const rows = await store.bubbleReviews.list(page.id);
  expect(rows).toHaveLength(1);
  expect(rows[0]).toMatchObject({ status: 'changes_requested', textHash: h('b'), reviewerId: owner.id });

  expect(await store.bubbleReviews.remove(page.id, 0)).toBe(true);
  expect(await store.bubbleReviews.remove(page.id, 0)).toBe(false);
  expect(await store.bubbleReviews.list(page.id)).toEqual([]);
  await store.bubbleReviews.upsert(base);

  await withClient(async (c) => {
    const ins = (status: string, hash: string, index = 1) =>
      c.query('INSERT INTO bubble_reviews (work_page_id, bubble_index, status, text_hash) VALUES ($1, $2, $3, $4)', [page.id, index, status, hash]);
    await expect(ins('approved', h('a'))).rejects.toThrow(/check/i);
    await expect(ins('validated', 'xyz')).rejects.toThrow(/check/i);
    await expect(ins('validated', h('a'), -1)).rejects.toThrow(/check/i);
    await ins('validated', h('a'));
    await expect(ins('validated', h('a'))).rejects.toThrow(/unique|duplicate/i);
  });
});

it('approbation : la transition et la validation de toutes les bulles sont atomiques', async () => {
  const store = getStore();
  const owner = await newUser(store, 'o@example.com');
  const { seriesId, page } = await seedPage(store, owner.id, 3);
  await store.bubbleReviews.upsert({ workPageId: page.id, bubbleIndex: 1, status: 'changes_requested', textHash: h('0'), reviewerId: null, updatedAt: new Date() });

  // Conflit de version : rien n'est validé (rollback).
  const refused = await store.workflow.commit({
    seriesId, chapterId: 'c1', pageIndex: 0, expectedStatus: 'in_review', expectedVersion: 99, status: 'approved',
    bubbles: page.bubbles, authorId: owner.id, events: [], validateAll: { reviewerId: owner.id, textHashes: [h('1'), h('2'), h('3')] }, now: new Date(),
  });
  expect(refused).toBeNull();
  expect((await store.bubbleReviews.list(page.id)).map((r) => r.status)).toEqual(['changes_requested']);

  const ok = await store.workflow.commit({
    seriesId, chapterId: 'c1', pageIndex: 0, expectedStatus: 'in_review', expectedVersion: 1, status: 'approved',
    bubbles: page.bubbles, authorId: owner.id, events: [], validateAll: { reviewerId: owner.id, textHashes: [h('1'), h('2'), h('3')] }, now: new Date(),
  });
  expect(ok?.status).toBe('approved');
  const rows = await store.bubbleReviews.list(page.id);
  expect(rows.map((r) => [r.bubbleIndex, r.status, r.textHash, r.reviewerId])).toEqual([
    [0, 'validated', h('1'), owner.id],
    [1, 'validated', h('2'), owner.id],
    [2, 'validated', h('3'), owner.id],
  ]);
});

it('RGPD : le relecteur supprimé est mis à NULL (revue conservée) ; la suppression de la série emporte les revues', async () => {
  const store = getStore();
  const owner = await newUser(store, 'o@example.com');
  const reviewer = await newUser(store, 'r@example.com');
  const { seriesId, page } = await seedPage(store, owner.id);
  await store.bubbleReviews.upsert({ workPageId: page.id, bubbleIndex: 0, status: 'validated', textHash: h('a'), reviewerId: reviewer.id, updatedAt: new Date() });
  expect((await store.bubbleReviews.listForUser(reviewer.id)).map((r) => r.bubbleIndex)).toEqual([0]);
  expect(await store.bubbleReviews.listForUser(owner.id)).toHaveLength(1); // page de sa série

  await store.users.delete(reviewer.id);
  expect((await store.bubbleReviews.list(page.id))[0]?.reviewerId).toBeNull();

  await store.workflow.deleteForSeries(seriesId);
  expect(await store.bubbleReviews.list(page.id)).toEqual([]);
});

it('revue atomique : une mise à jour concurrente du texte ne laisse jamais une revue de l\'ancien texte', async () => {
  const store = getStore();
  const owner = await newUser(store, 'o@example.com');
  const { seriesId, page } = await seedPage(store, owner.id, 2);
  const sha = (t: string) => createHash('sha256').update(t, 'utf8').digest('hex');
  const review = { workPageId: page.id, bubbleIndex: 0, status: 'validated' as const, textHash: sha('t0'), reviewerId: owner.id, updatedAt: new Date() };

  // Cas 1 : le texte a changé en base avant la revue -> refus, rien d'écrit.
  const edited = await store.workflow.commit({
    seriesId, chapterId: 'c1', pageIndex: 0, expectedStatus: 'in_review', status: 'in_review',
    bubbles: [{ sourceText: 's0', translatedText: 'nouveau' }, { sourceText: 's1', translatedText: 't1' }],
    authorId: owner.id, events: [], now: new Date(),
  });
  expect(edited).not.toBeNull();
  expect(await store.bubbleReviews.upsertIfCurrent(review, sha)).toBe('stale');
  expect(await store.bubbleReviews.list(page.id)).toEqual([]);

  // Cas 2 : vraie course. Une transaction tient le verrou de la page et change le texte ; la revue (empreinte du texte
  // courant au moment de la lecture) démarre pendant ce temps, doit attendre le verrou, puis être refusée.
  const result = await withClient(async (c) => {
    await c.query('BEGIN');
    await c.query('SELECT 1 FROM work_pages WHERE id = $1 FOR UPDATE', [page.id]);
    let settled = false;
    const pending = store.bubbleReviews.upsertIfCurrent({ ...review, textHash: sha('nouveau') }, sha).then((r) => {
      settled = true;
      return r;
    });
    await new Promise((r) => setTimeout(r, 300));
    expect(settled).toBe(false); // bloquée par le verrou de la page : aucune lecture périmée
    await c.query('UPDATE work_pages SET bubbles = $2::jsonb, version = version + 1 WHERE id = $1', [
      page.id,
      JSON.stringify([{ sourceText: 's0', translatedText: 'encore' }, { sourceText: 's1', translatedText: 't1' }]),
    ]);
    await c.query('COMMIT');
    return pending;
  });
  expect(result).toBe('stale');
  expect(await store.bubbleReviews.list(page.id)).toEqual([]);

  // Cas 3 : texte courant -> enregistrée ; bulle inexistante -> 'no_bubble'.
  expect(await store.bubbleReviews.upsertIfCurrent({ ...review, textHash: sha('encore') }, sha)).toMatchObject({ bubbleIndex: 0, status: 'validated' });
  expect(await store.bubbleReviews.upsertIfCurrent({ ...review, bubbleIndex: 9 }, sha)).toBe('no_bubble');
});
