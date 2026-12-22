// Rend les icônes à partir des tracés du logo (src/logo.ts) : extension, site (favicon) et PWA mobile.
// À relancer seulement quand le logo change ; les fichiers produits sont versionnés et copiés par build.mjs.
//
//   node apps/extension/scripts/render-icons.mjs
//   PW_CHROMIUM_PATH=/chemin/vers/chrome node apps/extension/scripts/render-icons.mjs
import { build } from 'esbuild';
import { chromium } from '@playwright/test';
import { mkdirSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

const at = (rel) => fileURLToPath(new URL(rel, import.meta.url));
const bundle = await build({ entryPoints: [at('../src/logo.ts')], bundle: true, format: 'esm', write: false, logLevel: 'warning' });
const { LOGO_SMALL, logoSvg } = await import(`data:text/javascript;base64,${Buffer.from(bundle.outputFiles[0].text).toString('base64')}`);

const small = logoSvg({ shape: LOGO_SMALL, radius: 24 });
const normal = logoSvg();
// PWA : plein bord, bulle réduite dans la zone sûre (Android découpe l'icône « maskable » en rond).
const fullBleed = logoSvg({ radius: 0, scale: 0.8 });

const browser = await chromium.launch(process.env.PW_CHROMIUM_PATH ? { executablePath: process.env.PW_CHROMIUM_PATH } : {});
const page = await browser.newPage();
async function png(svg, size, out) {
  await page.setViewportSize({ width: size, height: size });
  await page.setContent(`<style>*{margin:0}svg{display:block;width:${size}px;height:${size}px}</style>${svg}`);
  await page.screenshot({ path: at(out), omitBackground: true });
}

mkdirSync(at('../assets/icons'), { recursive: true });
await png(small, 16, '../assets/icons/icon16.png');
for (const size of [32, 48, 128]) await png(normal, size, `../assets/icons/icon${size}.png`);
writeFileSync(at('../assets/icons/logo.svg'), normal);
writeFileSync(at('../../site/public/favicon.svg'), normal);
writeFileSync(at('../../mobile/public/icon.svg'), fullBleed);
for (const size of [192, 512]) await png(fullBleed, size, `../../mobile/public/icon-${size}.png`);
await browser.close();
console.log('Icônes rendues : extension, favicon du site, PWA mobile.');
