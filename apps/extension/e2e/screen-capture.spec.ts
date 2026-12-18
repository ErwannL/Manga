import { createServer } from 'node:http';
import type { Server } from 'node:http';
import { cpSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import type { AddressInfo } from 'node:net';
import { chromium, expect, test } from '@playwright/test';
import type { BrowserContext, Worker } from '@playwright/test';
import type { FastifyInstance } from 'fastify';
import type { PipelineResult, TranslationPipeline } from '@manga/pipeline';
import { buildApp } from '../../api/src/app.js';
import { loadConfig } from '../../api/src/config.js';
import { MemoryStore } from '../../api/src/repositories/memory.js';

/**
 * Repli « capture d'écran » : l'image vient d'un autre domaine, sans CORS, et ce domaine refuse toute requête qui ne
 * vient pas de la page (protection contre le lien direct, comme le CDN d'un site de lecture). Les trois lectures
 * habituelles échouent (fetch : CORS ; canvas : « sali » ; service worker : 403 faute de Referer) ; l'extension doit
 * alors lire l'image telle qu'elle s'affiche, en plusieurs captures puisqu'elle est plus haute que la fenêtre.
 *
 * `captureVisibleTab` exige le clic de l'utilisateur (activeTab), impossible à simuler ici : la copie de l'extension
 * testée reçoit `<all_urls>`, qui l'autorise aussi (et laisse le service worker télécharger l'image, refusée en 403).
 */
const DIST = fileURLToPath(new URL('../dist', import.meta.url));
const FIXTURES = fileURLToPath(new URL('../../../packages/pipeline/fixtures', import.meta.url));
const EMAIL = 'capture@example.com';
const PASSWORD = 'correct-horse-battery';

let api: FastifyInstance;
let apiUrl: string;
let pageServer: Server;
let imageServer: Server;
let pageUrl: string;
let context: BrowserContext;
let userDataDir: string;
let extDir: string;
let sw: Worker;
let extensionId: string;
let received: { width: number; height: number } | undefined;
let imageRequests: Array<{ referer: string | undefined; status: number }> = [];

const pipeline: TranslationPipeline = {
  processPage(page): Promise<PipelineResult> {
    received = { width: page.width, height: page.height };
    const bubbles = [{ id: 'c1', bbox: { x: 0.1 * page.width, y: 0.1 * page.height, width: 0.5 * page.width, height: 0.1 * page.height }, readingOrder: 0 }];
    return Promise.resolve({
      pageIndex: page.index,
      bubbles,
      ocr: [{ bubbleId: 'c1', text: '테스트', sourceLang: 'ko' as const, confidence: 1 }],
      translations: [{ bubbleId: 'c1', text: 'Capturée à l’écran', targetLang: 'fr' as const }],
      output: page,
    });
  },
  processChapter: () => Promise.reject(new Error('unused')),
};

test.beforeAll(async () => {
  api = await buildApp({
    config: loadConfig({ NODE_ENV: 'test', SESSION_SECRET: 'c'.repeat(40), AUTH_RATE_LIMIT_MAX: '1000' }),
    store: new MemoryStore(),
    pipelineFactory: () => pipeline,
  });
  await api.listen({ host: '127.0.0.1', port: 0 });
  apiUrl = `http://localhost:${(api.server.address() as AddressInfo).port}`;
  const reg = await fetch(`${apiUrl}/auth/register`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ email: EMAIL, password: PASSWORD, acceptTerms: true }),
  });
  expect(reg.status).toBe(201);

  pageServer = createServer();
  await new Promise<void>((r) => pageServer.listen(0, '127.0.0.1', r));
  const pageOrigin = `http://127.0.0.1:${(pageServer.address() as AddressInfo).port}`;

  // Domaine des images : aucun en-tête CORS, 403 sans Referer venant de la page.
  const png = readFileSync(join(FIXTURES, 'page-02-ko.png'));
  imageServer = createServer((req, res) => {
    const referer = req.headers.referer;
    const ok = referer?.startsWith(`${pageOrigin}/`) === true;
    imageRequests.push({ referer, status: ok ? 200 : 403 });
    if (!ok) return void res.writeHead(403).end('hotlink');
    res.writeHead(200, { 'content-type': 'image/png', 'cache-control': 'no-store' }).end(png);
  });
  await new Promise<void>((r) => imageServer.listen(0, '127.0.0.1', r));
  const imageUrl = `http://localhost:${(imageServer.address() as AddressInfo).port}/page.png`;

  pageServer.on('request', (_req, res) => {
    res.writeHead(200, { 'content-type': 'text/html; charset=utf-8' }).end(`<!doctype html><html lang="ko"><head><meta charset="utf-8">
<title>Image protégée</title><style>body{margin:0;background:#fff}img{display:block;width:600px;height:900px;margin:40px auto}</style></head>
<body><img id="protected" src="${imageUrl}" alt="Page protégée"></body></html>`);
  });
  pageUrl = `${pageOrigin}/protected.html`;

  extDir = mkdtempSync(join(tmpdir(), 'manga-ext-capture-'));
  cpSync(DIST, extDir, { recursive: true });
  const manifestPath = join(extDir, 'manifest.json');
  const manifest = JSON.parse(readFileSync(manifestPath, 'utf8')) as { host_permissions: string[] };
  manifest.host_permissions = [...manifest.host_permissions, '<all_urls>'];
  writeFileSync(manifestPath, JSON.stringify(manifest));

  userDataDir = mkdtempSync(join(tmpdir(), 'manga-capture-'));
  context = await chromium.launchPersistentContext(userDataDir, {
    ...(process.env['PW_CHROMIUM_PATH'] ? { executablePath: process.env['PW_CHROMIUM_PATH'] } : { channel: 'chromium' as const }),
    headless: true,
    locale: 'fr-FR',
    viewport: { width: 1280, height: 720 },
    args: [`--disable-extensions-except=${extDir}`, `--load-extension=${extDir}`, '--lang=fr-FR'],
  });
  sw = context.serviceWorkers()[0] ?? (await context.waitForEvent('serviceworker'));
  extensionId = new URL(sw.url()).host;

  const popup = await context.newPage();
  await popup.goto(`chrome-extension://${extensionId}/popup.html`);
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
  pageServer?.close();
  imageServer?.close();
  await api?.close();
  for (const dir of [userDataDir, extDir]) if (dir) rmSync(dir, { recursive: true, force: true });
});

test('image d’un autre domaine qui refuse le lien direct : lue par capture d’écran, page remise en place', async () => {
  const page = await context.newPage();
  await page.goto(pageUrl);
  const img = page.locator('#protected');
  await page.waitForFunction(() => (document.getElementById('protected') as HTMLImageElement).naturalWidth === 600);
  await page.evaluate(() => window.scrollTo(0, 100));
  imageRequests = [];
  const srcUrl = await img.evaluate((i) => (i as HTMLImageElement).currentSrc);
  const tabId = await sw.evaluate(async (u) => (await chrome.tabs.query({ url: u }))[0]?.id ?? -1, pageUrl);
  await sw.evaluate(
    async ({ id, url }) => {
      await chrome.scripting.executeScript({ target: { tabId: id }, files: ['content.js'] });
      await chrome.tabs.sendMessage(id, { type: 'translate-image', srcUrl: url });
    },
    { id: tabId, url: srcUrl },
  );

  await expect(page.locator('[data-manga-overlay] .bubble')).toHaveText(['Capturée à l’écran'], { timeout: 30_000 });
  await expect(page.locator('[data-manga-overlay] .status')).toContainText('1 bulle traduite');
  // Lue à l'écran : taille affichée (600×900 px CSS, facteur 1), plus haute que la fenêtre de 720 px.
  expect(received).toEqual({ width: 600, height: 900 });
  // Le téléchargement direct a bien été refusé (aucun Referer de la page), ce n'est pas lui qui a servi.
  expect(imageRequests.some((r) => r.status === 403)).toBe(true);
  // La position de lecture est rétablie après les captures.
  expect(await page.evaluate(() => window.scrollY)).toBe(100);
  await page.close();
});
