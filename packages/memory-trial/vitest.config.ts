import { fileURLToPath } from 'node:url';
import { defineConfig } from 'vitest/config';

const src = (p: string): string => fileURLToPath(new URL(`../../packages/${p}/src/index.ts`, import.meta.url));

export default defineConfig({
  resolve: {
    alias: {
      '@manga/shared': src('shared'),
      '@manga/lettering': src('lettering'),
      '@manga/pipeline': src('pipeline'),
      '@manga/series-memory': src('series-memory'),
    },
  },
  test: { include: ['test/**/*.test.ts'] },
});
