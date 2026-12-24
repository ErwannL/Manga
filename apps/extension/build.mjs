// Build de l'extension MV3 vers dist/ (chargeable « unpacked »).
import { build } from 'esbuild';
import { cpSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { applyProductName, applyProductNameText, buildManifest, parseBuildApiUrl } from './scripts/manifest.mjs';

// Nom commercial : source unique `PRODUCT_NAME` (packages/shared/src/brand.ts), chargé via esbuild.
const brand = await build({
  entryPoints: [fileURLToPath(new URL('../../packages/shared/src/brand.ts', import.meta.url))],
  bundle: true, format: 'esm', write: false, logLevel: 'warning' });
const { PRODUCT_NAME } = await import(`data:text/javascript;base64,${Buffer.from(brand.outputFiles[0].text).toString('base64')}`);

const root = fileURLToPath(new URL('.', import.meta.url));
const dist = `${root}dist`;

rmSync(dist, { recursive: true, force: true });
mkdirSync(dist, { recursive: true });

// URL d'API de production (build-time) : MANGA_API_URL, sinon PUBLIC_API_URL (même valeur que le site).
// Absente : développement (http://localhost:3000, manifest source).
const apiOrigin = parseBuildApiUrl(process.env.MANGA_API_URL || process.env.PUBLIC_API_URL);

const common = {
  define: { __DEFAULT_API_URL__: JSON.stringify(apiOrigin ?? 'http://localhost:3000') },
  // Polices BD libres (OFL) embarquées telles quelles dans le script de contenu : aucun chargement distant.
  loader: { '.woff2': 'binary' },
  bundle: true, target: 'chrome110', tsconfig: `${root}tsconfig.json`, logLevel: 'warning', legalComments: 'none' };
await build({ ...common, entryPoints: [`${root}src/background.ts`], outfile: `${dist}/background.js`, format: 'esm' });
// Le content script est injecté comme script classique : IIFE obligatoire.
await build({ ...common, entryPoints: [`${root}src/content.ts`], outfile: `${dist}/content.js`, format: 'iife' });
// Moteur d'analyse des bulles : cadre d'extension posé dans la page, et le worker qu'il lance.
await build({ ...common, entryPoints: [`${root}src/engine/engine.ts`], outfile: `${dist}/engine.js`, format: 'iife' });
await build({ ...common, entryPoints: [`${root}src/engine/engine-worker.ts`], outfile: `${dist}/engine-worker.js`, format: 'iife' });
await build({ ...common, entryPoints: [`${root}src/editor/editor.ts`], outfile: `${dist}/editor.js`, format: 'iife' });
await build({ ...common, entryPoints: [`${root}src/popup/popup.ts`], outfile: `${dist}/popup.js`, format: 'iife' });

const baseManifest = JSON.parse(readFileSync(`${root}manifest.json`, 'utf8'));
writeFileSync(`${dist}/manifest.json`, `${JSON.stringify(applyProductName(buildManifest(baseManifest, apiOrigin), PRODUCT_NAME), null, 2)}\n`);
const copyHtml = (from, to) => writeFileSync(to, applyProductNameText(readFileSync(from, 'utf8'), PRODUCT_NAME));
copyHtml(`${root}src/popup/popup.html`, `${dist}/popup.html`);
// Nom et description du manifest : `_locales/<langue>/messages.json` (__MSG_…__), langue par défaut `fr`.
for (const locale of ['fr', 'en']) {
  mkdirSync(`${dist}/_locales/${locale}`, { recursive: true });
  writeFileSync(
    `${dist}/_locales/${locale}/messages.json`,
    applyProductNameText(readFileSync(`${root}_locales/${locale}/messages.json`, 'utf8'), PRODUCT_NAME),
  );
}
cpSync(`${root}src/theme.css`, `${dist}/theme.css`);
cpSync(`${root}src/popup/popup.css`, `${dist}/popup.css`);
// Fontes OFL et leurs licences, aussi livrées en clair dans le paquet (redistribution conforme à l'OFL).
cpSync(`${root}assets/fonts`, `${dist}/fonts`, { recursive: true });
copyHtml(`${root}src/editor/editor.html`, `${dist}/editor.html`);
copyHtml(`${root}src/engine/engine.html`, `${dist}/engine.html`);
cpSync(`${root}src/editor/editor.css`, `${dist}/editor.css`);

// Icônes et logo : rendus depuis src/logo.ts par scripts/render-icons.mjs, versionnés dans assets/icons.
cpSync(`${root}assets/icons`, `${dist}/icons`, { recursive: true });

console.log('Extension construite dans apps/extension/dist');
