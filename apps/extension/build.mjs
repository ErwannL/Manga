// Build de l'extension MV3 vers dist/ (chargeable « unpacked »).
import { build } from 'esbuild';
import { cpSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { deflateSync } from 'node:zlib';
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
mkdirSync(`${dist}/icons`, { recursive: true });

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
cpSync(`${root}src/editor/editor.css`, `${dist}/editor.css`);

// Icônes générées (aucun fichier binaire versionné) : bulle blanche sur carré sombre.
const crcTable = Array.from({ length: 256 }, (_, n) => {
  let c = n;
  for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
  return c >>> 0;
});
const crc32 = (buf) => {
  let c = 0xffffffff;
  for (const b of buf) c = crcTable[(c ^ b) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
};
const chunk = (type, data) => {
  const body = Buffer.concat([Buffer.from(type), data]);
  const out = Buffer.alloc(body.length + 8);
  out.writeUInt32BE(data.length, 0);
  body.copy(out, 4);
  out.writeUInt32BE(crc32(body), body.length + 4);
  return out;
};
const png = (size) => {
  const raw = Buffer.alloc((size * 4 + 1) * size);
  const c = size / 2;
  for (let y = 0; y < size; y++) {
    raw[y * (size * 4 + 1)] = 0;
    for (let x = 0; x < size; x++) {
      const inBubble = ((x + 0.5 - c) / (size * 0.34)) ** 2 + ((y + 0.5 - c * 0.9) / (size * 0.28)) ** 2 <= 1;
      const v = inBubble ? 255 : 26;
      const o = y * (size * 4 + 1) + 1 + x * 4;
      raw[o] = raw[o + 1] = raw[o + 2] = v;
      raw[o + 3] = 255;
    }
  }
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(size, 0);
  ihdr.writeUInt32BE(size, 4);
  ihdr[8] = 8;
  ihdr[9] = 6;
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunk('IHDR', ihdr),
    chunk('IDAT', deflateSync(raw)),
    chunk('IEND', Buffer.alloc(0)),
  ]);
};
for (const size of [16, 48, 128]) writeFileSync(`${dist}/icons/icon${size}.png`, png(size));

console.log('Extension construite dans apps/extension/dist');
