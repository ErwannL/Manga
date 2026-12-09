import { fileURLToPath } from 'node:url';
import { defineConfig } from 'vitest/config';

export default defineConfig({
  resolve: {
    alias: {
      '@manga/shared': fileURLToPath(new URL('../shared/src/index.ts', import.meta.url)),
      '@manga/lettering': fileURLToPath(new URL('../lettering/src/index.ts', import.meta.url)),
      '@manga/client-core': fileURLToPath(new URL('./src/index.ts', import.meta.url)),
    },
  },
  test: { include: ['test/**/*.test.ts'] },
});
