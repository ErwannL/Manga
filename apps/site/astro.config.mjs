import { fileURLToPath } from 'node:url';
import { defineConfig } from 'astro/config';

// Site 100 % statique et portable : aucune configuration propre à un hébergeur.
// PUBLIC_SITE_URL (optionnelle) sert aux URL canoniques ; PUBLIC_API_URL à l'API (voir README).
export default defineConfig({
  output: 'static',
  ...(process.env.PUBLIC_SITE_URL ? { site: process.env.PUBLIC_SITE_URL } : {}),
  // Aucun script ni style inline généré : permet une CSP stricte (script-src 'self').
  build: { inlineStylesheets: 'never' },
  devToolbar: { enabled: false },
  // Pages préchargées au survol ou au toucher : la navigation suivante part du cache.
  prefetch: { prefetchAll: true, defaultStrategy: 'hover' },
  vite: {
    build: { assetsInlineLimit: 0 },
    resolve: {
      alias: {
        '@manga/shared': fileURLToPath(new URL('../../packages/shared/src/index.ts', import.meta.url)),
      },
    },
  },
});
