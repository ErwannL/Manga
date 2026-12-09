import { fileURLToPath } from 'node:url';
import { defineConfig } from 'vitest/config';

export default defineConfig({
  resolve: {
    alias: {
      '@manga/shared': fileURLToPath(new URL('../../packages/shared/src/index.ts', import.meta.url)),
      '@manga/lettering': fileURLToPath(new URL('../../packages/lettering/src/index.ts', import.meta.url)),
      '@manga/client-core': fileURLToPath(new URL('../../packages/client-core/src/index.ts', import.meta.url)),
    },
  },
  test: { include: ['test/**/*.test.ts'] },
});
