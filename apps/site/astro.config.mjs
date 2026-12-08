import { fileURLToPath } from 'node:url';
import { defineConfig } from 'astro/config';

// Site 100 % statique et portable : aucune configuration propre à un hébergeur.
// PUBLIC_SITE_URL (optionnelle) sert aux URL canoniques ; PUBLIC_API_URL à l'API (voir README).
export default defineConfig({
  output: 'static',
  ...(process.env.PUBLIC_SITE_URL ? { site: process.env.PUBLIC_SITE_URL } : {}),
  devToolbar: { enabled: false },
  vite: {
    resolve: {
      alias: {
        '@manga/shared': fileURLToPath(new URL('../../packages/shared/src/index.ts', import.meta.url)),
      },
    },
  },
});
