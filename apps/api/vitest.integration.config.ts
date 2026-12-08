import { fileURLToPath } from 'node:url';
import { defineConfig } from 'vitest/config';

const url = process.env['DATABASE_URL_TEST'];
if (!url) console.warn("[integration] DATABASE_URL_TEST non défini : tests d'intégration Postgres IGNORÉS (skip explicite).");

/**
 * Tests d'intégration Postgres : rejoue les suites existantes (`test/`) sur le vrai store Postgres
 * (store injecté par test-integration/setup.ts) + des tests propres à Postgres (`*.it.test.ts`).
 * Sans DATABASE_URL_TEST, seul un fichier « skip » est exécuté.
 */
export default defineConfig({
  resolve: {
    alias: {
      '@manga/shared': fileURLToPath(new URL('../../packages/shared/src/index.ts', import.meta.url)),
      '@manga/lettering': fileURLToPath(new URL('../../packages/lettering/src/index.ts', import.meta.url)),
      '@manga/pipeline': fileURLToPath(new URL('../../packages/pipeline/src/index.ts', import.meta.url)),
      '@manga/series-memory': fileURLToPath(new URL('../../packages/series-memory/src/index.ts', import.meta.url)),
    },
  },
  test: {
    include: url ? ['test/**/*.test.ts', 'test-integration/**/*.it.test.ts'] : ['test-integration/skipped.test.ts'],
    ...(url ? { setupFiles: ['test-integration/setup.ts'] } : {}),
    testTimeout: 30_000,
    hookTimeout: 30_000,
  },
});
