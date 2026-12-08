import { expect, it } from 'vitest';
import { MAX_ACTIVE_API_KEYS } from '../src/services/api-keys.js';

it('clés d’API : créations concurrentes → jamais plus de 10 clés actives par compte', async () => {
  const store = globalThis.__mangaTestStore;
  if (!store) throw new Error('store Postgres non initialisé');
  const u = await store.users.create({ email: 'a@example.com', passwordHash: 'h', termsAcceptedAt: new Date(), termsVersion: 'v1' });
  const results = await Promise.all(
    Array.from({ length: 16 }, (_, i) =>
      store.apiKeys.create({ userId: u.id, name: `k${i}`, prefix: `mk_test_${String(i).padStart(16, '0')}`, keyHash: 'h'.repeat(64), now: new Date() }, MAX_ACTIVE_API_KEYS),
    ),
  );
  expect(results.filter((r) => r !== null)).toHaveLength(MAX_ACTIVE_API_KEYS);
  expect(await store.apiKeys.listForUser(u.id)).toHaveLength(MAX_ACTIVE_API_KEYS);
});
