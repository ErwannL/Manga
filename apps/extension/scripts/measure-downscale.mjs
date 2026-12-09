// Mesure de la réduction d'image avant envoi (carte 268) : octets et tokens image estimés, avant / après.
// Usage : npm run measure:downscale -w @manga/extension   (Chromium de Playwright requis ; aucun appel IA)
//
// La page de test est générée ici (cases, bulles, texte, trame de points façon manga) : CC0, créée par le projet, aucun scan.
// La réduction mesurée est le vrai code de l'extension (`packages/client-core/src/downscale.ts` + `src/raster.ts`), exécuté dans Chromium.
/* global window, FileReader, OffscreenCanvas, performance -- le code de page.evaluate s'exécute dans Chromium */
import { build } from 'esbuild';
import { chromium } from '@playwright/test';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('..', import.meta.url));
const SIZES = [
  { width: 1600, height: 2400 },
  { width: 2400, height: 3600 },
  { width: 800, height: 1200 },
];

const bundle = await build({
  stdin: {
    contents: "export * from '@manga/client-core'; export { canvasRasterizer } from './src/raster.ts';",
    resolveDir: root,
    loader: 'ts',
  },
  bundle: true,
  format: 'iife',
  globalName: 'Downscale',
  write: false,
  logLevel: 'warning',
  tsconfig: `${root}tsconfig.json`,
  target: 'chrome110',
});

const browser = await chromium.launch(process.env.PW_CHROMIUM_PATH ? { executablePath: process.env.PW_CHROMIUM_PATH } : {});
try {
  const page = await browser.newPage();
  await page.setContent('<!doctype html><meta charset="utf-8"><body></body>');
  await page.addScriptTag({ content: bundle.outputFiles[0].text });
  const rows = await page.evaluate(async (sizes) => {
    const { DEFAULT_MAX_IMAGE_LONG_SIDE, prepareForUpload, estimateImageTokens, canvasRasterizer } = window.Downscale;
    const toBase64 = (blob) =>
      new Promise((resolve) => {
        const r = new FileReader();
        r.onload = () => resolve(String(r.result).split(',')[1]);
        r.readAsDataURL(blob);
      });
    const bytesOf = (b64) => Math.floor((b64.length * 3) / 4) - (b64.endsWith('==') ? 2 : b64.endsWith('=') ? 1 : 0);

    /** Page de manga synthétique : 3 cases, trame de points (aplats + demi-teintes), 2 bulles de texte. */
    const draw = (w, h) => {
      const c = new OffscreenCanvas(w, h);
      const g = c.getContext('2d');
      const u = w / 800;
      g.fillStyle = '#fff';
      g.fillRect(0, 0, w, h);
      const panel = (x, y, pw, ph, tone) => {
        g.fillStyle = '#fff';
        g.fillRect(x * u, y * u, pw * u, ph * u);
        g.save();
        g.beginPath();
        g.rect(x * u, y * u, pw * u, ph * u);
        g.clip();
        g.fillStyle = '#222';
        const step = 6 * u;
        for (let j = 0; j * step < ph * u; j++) {
          for (let i = 0; i * step < pw * u; i++) {
            const r = (step / 2) * tone * (0.35 + 0.65 * (i / (pw * u / step)));
            g.beginPath();
            g.arc(x * u + i * step + (j % 2) * step / 2, y * u + j * step, r, 0, Math.PI * 2);
            g.fill();
          }
        }
        g.restore();
        g.lineWidth = 6 * u;
        g.strokeStyle = '#111';
        g.strokeRect(x * u, y * u, pw * u, ph * u);
      };
      panel(30, 30, 740, 480, 0.55);
      panel(30, 540, 360, 630, 0.35);
      panel(410, 540, 360, 630, 0.8);
      const bubble = (x, y, bw, bh, text) => {
        g.fillStyle = '#fff';
        g.strokeStyle = '#111';
        g.lineWidth = 5 * u;
        g.beginPath();
        g.roundRect(x * u, y * u, bw * u, bh * u, 40 * u);
        g.fill();
        g.stroke();
        g.fillStyle = '#111';
        g.font = `${44 * u}px sans-serif`;
        g.textAlign = 'center';
        g.fillText(text, (x + bw / 2) * u, (y + bh / 2 + 15) * u);
      };
      bubble(64, 72, 272, 216, 'TEST 1');
      bubble(440, 600, 288, 240, 'TEST 2');
      return c;
    };

    const out = [];
    for (const size of sizes) {
      const blob = await draw(size.width, size.height).convertToBlob({ type: 'image/png' });
      const data = await toBase64(blob);
      const original = { mimeType: 'image/png', data };
      const t0 = performance.now();
      const prepared = await prepareForUpload(original, DEFAULT_MAX_IMAGE_LONG_SIDE, canvasRasterizer);
      const ms = Math.round(performance.now() - t0);
      out.push({
        original: { ...size, mime: original.mimeType, bytes: bytesOf(data), tokensUncapped: Math.ceil((size.width * size.height) / 750), tokensApiCapped: estimateImageTokens(size) },
        sent: { ...prepared.sentSize, mime: prepared.image.mimeType, bytes: bytesOf(prepared.image.data), tokens: estimateImageTokens(prepared.sentSize) },
        resized: prepared.resized,
        ms,
      });
    }
    return out;
  }, SIZES);

  const fmt = (n) => n.toLocaleString('fr-FR').replace(new RegExp(`[${String.fromCharCode(0x202f, 0xa0)}]`, 'g'), ' ');
  console.log('| Page générée | Avant : octets | Avant : tokens (formule brute) | Avant : tokens (plafonnés côté API) | Après : dimensions | Après : octets | Après : tokens | Format | Gain octets | Durée |');
  console.log('|---|---|---|---|---|---|---|---|---|---|');
  for (const r of rows) {
    const gain = Math.round((1 - r.sent.bytes / r.original.bytes) * 100);
    console.log(
      `| ${r.original.width}×${r.original.height} PNG | ${fmt(r.original.bytes)} | ${fmt(r.original.tokensUncapped)} | ${fmt(r.original.tokensApiCapped)} | ${r.sent.width}×${r.sent.height} | ${fmt(r.sent.bytes)} | ${fmt(r.sent.tokens)} | ${r.sent.mime.replace('image/', '')}${r.resized ? '' : ' (inchangée)'} | ${r.resized ? `${gain} %` : '0 %'} | ${r.ms} ms |`,
    );
  }
} finally {
  await browser.close();
}
