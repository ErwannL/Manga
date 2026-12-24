import { createServer } from 'node:http';
import type { Server } from 'node:http';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import type { AddressInfo } from 'node:net';
import { chromium, expect, test } from '@playwright/test';
import type { BrowserContext, Page, Worker } from '@playwright/test';
import type { FastifyInstance } from 'fastify';
import type { PipelineResult, TranslationPipeline } from '@manga/pipeline';
import { buildApp } from '../../api/src/app.js';
import { loadConfig } from '../../api/src/config.js';
import { MemoryStore } from '../../api/src/repositories/memory.js';

/**
 * Moteur d'analyse hors de la page : sur un dessin chargé (page CC0 du projet), effacer le texte demande plusieurs secondes de calcul. Il se
 * fait dans un cadre de l'extension ; la page, elle, ne se fige pas. Un site qui retire ce cadre obtient la même traduction, calculée sur place.
 */
const DIST = fileURLToPath(new URL('../dist', import.meta.url));
const ART = fileURLToPath(new URL('../../../packages/pipeline/fixtures/art', import.meta.url));
const EMAIL = 'moteur@example.com';
const PASSWORD = 'correct-horse-battery';

interface ArtPage {
  name: string;
  width: number;
  height: number;
  regions: Array<{ kind: 'sfx' | 'text'; text: string; lang: string; fr: string; box: { x: number; y: number; width: number; height: number } }>;
}
const art = (JSON.parse(readFileSync(join(ART, 'art.json'), 'utf8')) as { pages: ArtPage[] }).pages[0]!;

const pipeline: TranslationPipeline = {
  processPage(page): Promise<PipelineResult> {
    const k = page.width / art.width;
    const bubbles = art.regions.map((r, i) => {
      const bbox = { x: r.box.x * k, y: r.box.y * k, width: r.box.width * k, height: r.box.height * k };
      return { id: `r${i}`, bbox, textBox: bbox, kind: r.kind === 'sfx' ? ('sfx' as const) : ('free_text' as const), shape: 'none' as const, readingOrder: i };
    });
    return Promise.resolve({
      pageIndex: page.index,
      bubbles,
      ocr: art.regions.map((r, i) => ({ bubbleId: `r${i}`, text: r.text, sourceLang: r.lang as 'ja', confidence: 1 })),
      translations: art.regions.map((r, i) => ({ bubbleId: `r${i}`, text: r.fr, targetLang: 'fr' as const })),
      output: page,
    });
  },
  processChapter: () => Promise.reject(new Error('unused')),
};

let api: FastifyInstance;
let server: Server;
let origin: string;
let context: BrowserContext;
let userDataDir: string;
let sw: Worker;

/** `pause` : plus long moment (ms) pendant lequel la page n'a rien pu faire. */
const PAGE = (extra: string): string => `<!doctype html><html lang="ja"><head><meta charset="utf-8"><title>Dessin chargé</title>
<style>body{margin:0}img{display:block;width:800px;height:1500px;margin:0 auto}</style></head>
<body><img id="art" src="/page.webp" alt="Page"><script>
window.pause = 0;
let last = performance.now();
const tick = () => { const now = performance.now(); window.pause = Math.max(window.pause, now - last); last = now; setTimeout(tick, 0); };
tick();
window.engines = 0;
new MutationObserver((records) => { for (const r of records) for (const n of r.addedNodes) if (n.nodeType === 1 && n.hasAttribute('data-manga-engine')) { window.engines++; ${extra} } })
  .observe(document.documentElement, { childList: true });
</script></body></html>`;

test.beforeAll(async () => {
  api = await buildApp({
    config: loadConfig({ NODE_ENV: 'test', SESSION_SECRET: 'm'.repeat(40), AUTH_RATE_LIMIT_MAX: '1000' }),
    store: new MemoryStore(),
    pipelineFactory: () => pipeline,
  });
  await api.listen({ host: '127.0.0.1', port: 0 });
  const apiUrl = `http://localhost:${(api.server.address() as AddressInfo).port}`;
  const reg = await fetch(`${apiUrl}/auth/register`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ email: EMAIL, password: PASSWORD, acceptTerms: true }),
  });
  expect(reg.status).toBe(201);

  const image = readFileSync(join(ART, `${art.name}.webp`));
  server = createServer((req, res) => {
    if (req.url === '/page.webp') return void res.writeHead(200, { 'content-type': 'image/webp' }).end(image);
    // /strict.html : le site n'autorise ni cadre ni worker ; /refuse.html : il retire le cadre du moteur dès qu'il apparaît.
    const strict = req.url === '/strict.html' ? { 'content-security-policy': "default-src 'none'; img-src 'self'; style-src 'unsafe-inline'; script-src 'unsafe-inline'" } : {};
    res.writeHead(200, { 'content-type': 'text/html; charset=utf-8', ...strict }).end(PAGE(req.url === '/refuse.html' ? 'n.remove();' : ''));
  });
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
  origin = `http://localhost:${(server.address() as AddressInfo).port}`;

  userDataDir = mkdtempSync(join(tmpdir(), 'manga-engine-'));
  context = await chromium.launchPersistentContext(userDataDir, {
    ...(process.env['PW_CHROMIUM_PATH'] ? { executablePath: process.env['PW_CHROMIUM_PATH'] } : { channel: 'chromium' as const }),
    headless: true,
    locale: 'fr-FR',
    viewport: { width: 1280, height: 720 },
    args: [`--disable-extensions-except=${DIST}`, `--load-extension=${DIST}`, '--lang=fr-FR'],
  });
  sw = context.serviceWorkers()[0] ?? (await context.waitForEvent('serviceworker'));
  const popup = await context.newPage();
  await popup.goto(`chrome-extension://${new URL(sw.url()).host}/popup.html`);
  await popup.locator('summary').click();
  await popup.locator('#api-url').fill(apiUrl);
  await popup.locator('#settings-form button').click();
  await expect(popup.locator('#message')).toContainText('reconnectez-vous');
  await popup.locator('#email').fill(EMAIL);
  await popup.locator('#password').fill(PASSWORD);
  await popup.locator('#login-form button').click();
  await expect(popup.locator('#user-email')).toHaveText(EMAIL);
  await popup.close();
});

test.afterAll(async () => {
  await context?.close();
  server?.close();
  await api?.close();
  if (userDataDir) rmSync(userDataDir, { recursive: true, force: true });
});

/** Traduit la page et attend son lettrage : pixels de la couche affichée, plus longue pause de la page, cadres vus. */
async function translate(path: string): Promise<{ page: Page; layer: string; pause: number; engines: number }> {
  const page = await context.newPage();
  const url = `${origin}${path}`;
  await page.goto(url);
  await page.waitForFunction(() => (document.getElementById('art') as HTMLImageElement).naturalWidth === 800);
  await sw.evaluate(async (u) => {
    const id = (await chrome.tabs.query({ url: u }))[0]!.id!;
    await chrome.scripting.executeScript({ target: { tabId: id }, files: ['content.js'] });
    await chrome.tabs.sendMessage(id, { type: 'translate-image', srcUrl: new URL('/page.webp', u).href });
  }, url);
  await expect(page.locator('[data-manga-overlay] .bubble')).toHaveCount(art.regions.length);
  const layer = page.locator('[data-manga-overlay] canvas.layer');
  await expect(layer).toHaveAttribute('data-state', 'ready', { timeout: 60_000 });
  return {
    page,
    layer: await layer.evaluate((c) => (c as HTMLCanvasElement).toDataURL()),
    ...(await page.evaluate(() => {
      const w = window as unknown as { pause: number; engines: number };
      return { pause: w.pause, engines: w.engines };
    })),
  };
}

test('l’analyse se fait hors de la page : elle ne se fige pas, et le résultat est le même que sur place', async () => {
  const out = await translate('/page.html');
  expect(out.engines).toBe(1);
  await expect(out.page.locator('[data-manga-engine]')).toHaveCount(1);

  const local = await translate('/refuse.html');
  await expect(local.page.locator('[data-manga-engine]')).toHaveCount(0);
  expect(local.engines).toBeGreaterThan(0);
  console.log(`plus longue pause de la page : ${Math.round(out.pause)} ms avec le moteur, ${Math.round(local.pause)} ms sans`);
  expect(out.layer.length).toBeGreaterThan(10_000);
  expect(out.layer === local.layer).toBe(true);
  expect(out.pause).toBeLessThan(local.pause / 2);
  await out.page.close();
  await local.page.close();
});

test('site qui interdit les cadres et les workers : le moteur de l’extension marche quand même', async () => {
  const strict = await translate('/strict.html');
  const reference = await translate('/page.html');
  expect(strict.engines).toBe(1);
  await expect(strict.page.locator('[data-manga-engine]')).toHaveCount(1);
  expect(strict.layer === reference.layer).toBe(true);
  await strict.page.close();
  await reference.page.close();
});
