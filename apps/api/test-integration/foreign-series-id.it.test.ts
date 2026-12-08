import { expect, it } from 'vitest';

it("mémoire de série : un id déjà pris par une autre série est refusé (pas de faux succès), rien n'est écrasé", async () => {
  const m = globalThis.__mangaTestStore?.seriesMemory;
  if (!m) throw new Error('store Postgres non initialisé');
  await m.upsertSeries({ id: 's1', name: 'Un' });
  await m.upsertSeries({ id: 's2', name: 'Deux' });
  const c = await m.upsertCharacter({ seriesId: 's1', sourceName: 'A', names: { fr: 'A' } });
  await expect(m.upsertCharacter({ id: c.id, seriesId: 's2', sourceName: 'B', names: { fr: 'B' } })).rejects.toThrow(/autre série/);
  const e = await m.upsertExpression({ seriesId: 's1', source: 'x', renderings: { fr: 'x' } });
  await expect(m.upsertExpression({ id: e.id, seriesId: 's2', source: 'y', renderings: { fr: 'y' } })).rejects.toThrow(/autre série/);
  expect(await m.listCharacters('s2')).toEqual([]);
  expect(await m.listExpressions('s2')).toEqual([]);
  expect((await m.listCharacters('s1'))[0]?.sourceName).toBe('A');
});
