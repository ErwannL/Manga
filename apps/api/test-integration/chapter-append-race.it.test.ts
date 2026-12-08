import { expect, it } from 'vitest';

it('chapitre : ajouts concurrents → index de page tous distincts et contigus', async () => {
  const store = globalThis.__mangaTestStore;
  if (!store) throw new Error('store Postgres non initialisé');
  const u = await store.users.create({ email: 'a@example.com', passwordHash: 'h', termsAcceptedAt: new Date(), termsVersion: 'v1' });
  const entry = (n: number) => [{ source: `s${n}`, translation: `t${n}`, sourceLang: 'ja' }];
  await Promise.all(Array.from({ length: 12 }, (_, i) => store.chapterPages.append(u.id, null, 'c1', entry(i), new Date())));
  const pages = await store.chapterPages.list(u.id, null, 'c1', 100);
  expect(pages.map((p) => p.pageIndex)).toEqual(Array.from({ length: 12 }, (_, i) => i));
});
