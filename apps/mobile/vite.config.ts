import { createHash } from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { defineConfig, loadEnv } from 'vite';
import type { Plugin } from 'vite';

/** Fichiers de `public/` qui font partie de la coquille (le reste du build est listé par le bundle). */
const PUBLIC_SHELL = ['/', '/manifest.webmanifest', '/icon.svg', '/icon-192.png', '/icon-512.png'];

/** Origine de l'API (sans chemin) pour la CSP ; chaîne vide si l'URL est invalide. */
export function apiOrigin(apiUrl: string): string {
  try {
    return new URL(apiUrl).origin;
  } catch {
    return '';
  }
}

/** Remplace `__API_ORIGIN__` de la CSP par l'origine de VITE_API_URL. */
function cspPlugin(origin: string): Plugin {
  return { name: 'manga-csp', transformIndexHtml: (html) => html.replace('__API_ORIGIN__', origin) };
}

/**
 * Émet `sw.js` : service worker qui ne met en cache QUE la coquille de l'application (HTML, JS, CSS, polices,
 * icônes, manifeste), listée au build. Rien d'autre n'est jamais stocké : ni images de l'utilisateur, ni
 * réponses de l'API. Le nom du cache dépend du contenu, donc chaque déploiement purge l'ancien.
 */
function serviceWorkerPlugin(): Plugin {
  return {
    name: 'manga-sw',
    apply: 'build',
    async generateBundle(_options, bundle) {
      const shell = [...new Set([...PUBLIC_SHELL, ...Object.keys(bundle).map((f) => `/${f}`)])].sort();
      const version = createHash('sha256').update(shell.join('\n')).digest('hex').slice(0, 12);
      const template = (await this.fs.readFile(fileURLToPath(new URL('./sw.template.js', import.meta.url)), { encoding: 'utf8' })) as string;
      const source = template.replace('__SHELL__', JSON.stringify(shell)).replace('__VERSION__', JSON.stringify(version));
      this.emitFile({ type: 'asset', fileName: 'sw.js', source });
    },
  };
}

export default defineConfig(({ mode }) => {
  const env = loadEnv(mode, process.cwd(), 'VITE_');
  const apiUrl = env['VITE_API_URL'] ?? 'http://localhost:3000';
  return {
    plugins: [cspPlugin(apiOrigin(apiUrl)), serviceWorkerPlugin()],
    resolve: {
      alias: {
        '@manga/shared': fileURLToPath(new URL('../../packages/shared/src/index.ts', import.meta.url)),
        '@manga/lettering': fileURLToPath(new URL('../../packages/lettering/src/index.ts', import.meta.url)),
        '@manga/client-core': fileURLToPath(new URL('../../packages/client-core/src/index.ts', import.meta.url)),
      },
    },
    build: { target: 'es2022', sourcemap: false },
  };
});
