import { createServer } from 'node:http';
import type { Server } from 'node:http';
import { copyFileSync, mkdirSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { extname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import type { AddressInfo } from 'node:net';
import { chromium, expect, test } from '@playwright/test';
import type { BrowserContext, Page, Worker } from '@playwright/test';
import type { FastifyInstance } from 'fastify';
import type { PipelineResult, TranslationPipeline } from '@manga/pipeline';
import { buildApp } from '../apps/api/src/app.js';
import { loadConfig } from '../apps/api/src/config.js';
import { MemoryStore } from '../apps/api/src/repositories/memory.js';

/**
 * Démo de Lumiraw : parcours du site et de l'extension, avec vidéo (1280×720) et captures nommées.
 * Aucun appel IA ni Stripe réel : le pipeline est factice et l'API du site est simulée.
 * Sorties : demo/output/{screenshots,videos-site,videos-extension,exports}.
 */
const OUT = fileURLToPath(new URL('./output', import.meta.url));
const SHOTS = join(OUT, 'screenshots');
const VIDEOS_EXT = join(OUT, 'videos-extension');
const EXPORTS = join(OUT, 'exports');
const EXTENSION_PATH = fileURLToPath(new URL('../apps/extension/dist', import.meta.url));
const TEST_PAGE_DIR = fileURLToPath(new URL('../apps/extension/test-page', import.meta.url));
const VIEWPORT = { width: 1280, height: 720 };
const MIME: Record<string, string> = { '.html': 'text/html; charset=utf-8', '.svg': 'image/svg+xml' };

/** Pause courte pour que la vidéo reste lisible. */
const pause = (page: Page, ms = 900): Promise<void> => page.waitForTimeout(ms);

let shotCount = 0;
async function shot(page: Page, name: string, fullPage = false): Promise<void> {
  shotCount++;
  await page.screenshot({ path: join(SHOTS, `${name}.png`), fullPage });
}

test.beforeAll(() => {
  rmSync(OUT, { recursive: true, force: true });
  for (const d of [SHOTS, VIDEOS_EXT, EXPORTS]) mkdirSync(d, { recursive: true });
});

test.afterAll(() => {
  console.log(`[démo] ${shotCount} captures écrites dans ${SHOTS}`);
});

// ───────────────────────────── Site ─────────────────────────────

const USER = { id: '00000000-0000-4000-8000-000000000001', email: 'demo@example.com', plan: 'free', credits: 0, createdAt: '2026-12-01T00:00:00.000Z' };
const QUOTA = { plan: 'free', pagesPerPeriod: 10, pagesUsed: 3, pagesRemaining: 7, credits: 0, periodStart: '2026-12-01', periodEnd: '2027-01-01' };

test('site : accueil, fonctionnalités, tarifs, téléchargement, compte, pages légales', async ({ page }) => {
  // Aucune API réelle : tout ce que le site appelle est simulé (aucun Stripe, aucune IA).
  await page.route('**/me', (route) => route.fulfill({ json: { user: USER } }));
  await page.route('**/me/usage', (route) => route.fulfill({ json: { quota: QUOTA, totalCostMicroEur: 0, costLogs: [] } }));
  await page.route('**/billing/status', (route) =>
    route.fulfill({ status: 503, json: { error: 'PAYMENTS_DISABLED', message: 'Paiement désactivé dans la démo.' } }),
  );

  const visit = async (path: string, name: string): Promise<void> => {
    await page.goto(path);
    await expect(page.locator('h1')).toBeVisible();
    await pause(page, 1200);
    await shot(page, name);
    await shot(page, `${name}-pleine-page`, true);
  };

  await visit('/', '01-accueil');
  await page.mouse.wheel(0, 500);
  await pause(page);
  await visit('/fonctionnalites/', '02-fonctionnalites');
  await visit('/tarifs/', '03-tarifs');
  await page.mouse.wheel(0, 400);
  await pause(page);
  await visit('/telechargement/', '04-telechargement');

  // Compte connecté : quota, puis création d'une clé d'API (le secret n'apparaît qu'une fois).
  const SECRET = 'mk_demo_0123456789abcdef_AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA';
  type Key = { id: string; name: string; prefix: string; createdAt: string; lastUsedAt: string | null; revokedAt: string | null };
  const keys: Key[] = [];
  await page.route('**/me/api-keys', (route) => {
    if (route.request().method() === 'POST') {
      const body = route.request().postDataJSON() as { name: string };
      const apiKey: Key = {
        id: '11111111-1111-4111-8111-111111111111',
        name: body.name,
        prefix: 'mk_demo_0123456789abcdef',
        createdAt: '2026-12-09T10:00:00.000Z',
        lastUsedAt: null,
        revokedAt: null,
      };
      keys.push(apiKey);
      return route.fulfill({ status: 201, json: { apiKey, key: SECRET } });
    }
    return route.fulfill({ json: { apiKeys: keys } });
  });
  await page.goto('/compte/');
  await expect(page.locator('#keys-empty')).toBeVisible();
  await pause(page, 1200);
  await shot(page, '05-compte-connecte');
  await page.locator('#keys-empty').scrollIntoViewIfNeeded();
  await pause(page);
  await shot(page, '05-compte-cles-api-vide');
  await page.getByLabel('Nom de la nouvelle clé').pressSequentially('Studio de démo', { delay: 60 });
  await pause(page, 500);
  await page.getByLabel('Nom de la nouvelle clé').press('Enter');
  await expect(page.locator('#new-key')).toBeVisible();
  await expect(page.getByLabel('Votre nouvelle clé')).toHaveValue(SECRET);
  await pause(page, 1500);
  await shot(page, '05-compte-cles-api-secret-affiche');

  await visit('/mentions-legales/', '06-legal-mentions-legales');
  await visit('/confidentialite/', '06-legal-confidentialite');
  await visit('/cgu/', '06-legal-cgu');
  await visit('/cgv/', '06-legal-cgv');
});

// ─────────────────────────── Extension ───────────────────────────

const EMAIL = 'demo@example.com';
const PASSWORD = 'correct-horse-battery';

/** Pipeline factice déterministe : deux bulles aux positions connues, aucun appel IA. */
const demoPipeline: TranslationPipeline = {
  processPage(page): Promise<PipelineResult> {
    const box = (x: number, y: number, w: number, h: number) => ({ x: x * page.width, y: y * page.height, width: w * page.width, height: h * page.height });
    const bubbles = [
      { id: 'b1', bbox: box(0.08, 0.06, 0.34, 0.18), readingOrder: 0 },
      { id: 'b2', bbox: box(0.55, 0.5, 0.36, 0.2), readingOrder: 1 },
    ];
    const lines = ['Bonjour, voici une démo.', 'La mémoire de série garde le glossaire.'];
    return Promise.resolve({
      pageIndex: page.index,
      bubbles,
      ocr: bubbles.map((b) => ({ bubbleId: b.id, text: 'テスト', sourceLang: 'ja' as const, confidence: 1 })),
      translations: bubbles.map((b, i) => ({ bubbleId: b.id, text: lines[i] ?? 'Texte de démo', targetLang: 'fr' as const })),
      output: page,
    });
  },
  processChapter: () => Promise.reject(new Error('unused')),
};

test.describe('extension', () => {
  let api: FastifyInstance;
  let apiUrl: string;
  let pageServer: Server;
  let pageUrl: string;
  let context: BrowserContext;
  let userDataDir: string;
  let sw: Worker;
  let extensionId: string;

  test.beforeAll(async () => {
    api = await buildApp({
      config: loadConfig({ NODE_ENV: 'test', SESSION_SECRET: 'd'.repeat(40), AUTH_RATE_LIMIT_MAX: '1000' }),
      store: new MemoryStore(),
      pipelineFactory: () => demoPipeline,
    });
    await api.listen({ host: '127.0.0.1', port: 0 });
    apiUrl = `http://localhost:${(api.server.address() as AddressInfo).port}`;
    const reg = await fetch(`${apiUrl}/auth/register`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ email: EMAIL, password: PASSWORD, acceptTerms: true }),
    });
    expect(reg.status).toBe(201);

    pageServer = createServer((req, res) => {
      const path = (req.url ?? '/').split('?')[0] ?? '/';
      const name = path === '/' ? 'index.html' : path.replace(/^\/+/, '');
      if (!/^[\w.-]+$/.test(name)) return void res.writeHead(404).end();
      try {
        const body = readFileSync(join(TEST_PAGE_DIR, name));
        res.writeHead(200, { 'content-type': MIME[extname(name)] ?? 'application/octet-stream' }).end(body);
      } catch {
        res.writeHead(404).end();
      }
    });
    await new Promise<void>((r) => pageServer.listen(0, '127.0.0.1', r));
    pageUrl = `http://localhost:${(pageServer.address() as AddressInfo).port}/index.html`;

    userDataDir = mkdtempSync(join(tmpdir(), 'manga-demo-'));
    // channel 'chromium' = nouveau mode headless (le headless shell historique ne charge pas les extensions).
    context = await chromium.launchPersistentContext(userDataDir, {
      ...(process.env['PW_CHROMIUM_PATH'] ? { executablePath: process.env['PW_CHROMIUM_PATH'] } : { channel: 'chromium' as const }),
      headless: true,
      viewport: VIEWPORT,
      recordVideo: { dir: VIDEOS_EXT, size: VIEWPORT },
      args: [`--disable-extensions-except=${EXTENSION_PATH}`, `--load-extension=${EXTENSION_PATH}`],
    });
    sw = context.serviceWorkers()[0] ?? (await context.waitForEvent('serviceworker'));
    extensionId = new URL(sw.url()).host;
  });

  test.afterAll(async () => {
    await context?.close(); // finalise les vidéos
    pageServer?.close();
    await api?.close();
    if (userDataDir) rmSync(userDataDir, { recursive: true, force: true });
  });

  const tabIdOf = (url: string): Promise<number> =>
    sw.evaluate(async (u) => {
      const tabs = await chrome.tabs.query({ url: u });
      const id = tabs[0]?.id;
      if (id === undefined) throw new Error('onglet introuvable');
      return id;
    }, url);

  /** Équivalent de l'action « Traduire cette image » du menu contextuel (le menu natif n'est pas pilotable). */
  const translateByUrl = async (page: Page): Promise<void> => {
    const srcUrl = await page.locator('#manga-page').evaluate((i) => (i as HTMLImageElement).currentSrc);
    const tabId = await tabIdOf(pageUrl);
    await sw.evaluate(
      async ({ tabId: id, srcUrl: url }) => {
        await chrome.scripting.executeScript({ target: { tabId: id }, files: ['content.js'] });
        await chrome.tabs.sendMessage(id, { type: 'translate-image', srcUrl: url });
      },
      { tabId, srcUrl },
    );
  };

  test('connexion, page de test, sélection, traduction superposée, cache, mode éditeur, export PNG', async () => {
    // 1. Connexion via la popup.
    const popup = await context.newPage();
    await popup.goto(`chrome-extension://${extensionId}/popup.html`);
    await pause(popup);
    await shot(popup, '10-extension-popup-deconnecte');
    await popup.locator('summary').click();
    await popup.locator('#api-url').fill(apiUrl);
    await popup.locator('#settings-form button').click();
    await expect(popup.locator('#message')).toContainText('reconnectez-vous');
    await popup.locator('#email').fill(EMAIL);
    await popup.locator('#password').fill(PASSWORD);
    await popup.locator('#login-form button').click();
    await expect(popup.locator('#user-email')).toHaveText(EMAIL);
    await expect(popup.locator('#quota')).toContainText('restante');
    await popup.locator('#target-lang').selectOption('fr');
    await pause(popup);
    await shot(popup, '11-extension-popup-connecte-quota');
    await popup.close();

    // 2. Page de test du projet, avant traduction.
    const page = await context.newPage();
    await page.goto(pageUrl);
    await expect(page.locator('#manga-page')).toBeVisible();
    await pause(page, 1500);
    await shot(page, '12-extension-page-de-test');

    // 3. Sélection d'une image depuis la popup.
    const tabId = await tabIdOf(pageUrl);
    const picker = await context.newPage();
    await picker.goto(`chrome-extension://${extensionId}/popup.html?tabId=${tabId}`);
    const closed = picker.waitForEvent('close');
    await picker.locator('#select-image').click(); // la popup se ferme après succès
    await closed;
    await page.bringToFront();
    await expect(page.locator('[data-manga-selection]')).toHaveCount(1);
    await page.locator('#manga-page').hover();
    await pause(page, 1200);
    await shot(page, '13-extension-selection-image');
    await page.locator('#manga-page').click();

    // 4. Traduction superposée (premier passage : pipeline factice, aucun appel IA).
    const bubbles = page.locator('[data-manga-overlay] .bubble');
    await expect(bubbles).toHaveCount(2);
    await pause(page, 1500);
    await shot(page, '14-extension-traduction-superposee');
    const status = page.locator('[data-manga-overlay] .status');
    await expect(status).not.toContainText('cache');

    // 5. Deuxième passage : même page, servie par le cache local.
    await translateByUrl(page);
    await expect(status).toContainText('depuis le cache local');
    await expect(bubbles).toHaveCount(2);
    await pause(page, 1500);
    await shot(page, '15-extension-deuxieme-passage-cache-local');

    // 6. Mode éditeur : correction manuelle puis export PNG.
    const editBtn = page.locator('[data-manga-overlay] button', { hasText: 'Mode éditeur' });
    await expect(editBtn).toBeEnabled();
    const [editor] = await Promise.all([context.waitForEvent('page'), editBtn.click()]);
    await expect(editor.locator('#export')).toBeEnabled();
    await expect(editor.locator('#bubble-list fieldset')).toHaveCount(2);
    await pause(editor, 1500);
    await shot(editor, '16-extension-mode-editeur');
    await editor.locator('#t-b0').fill('Texte corrigé à la main');
    await pause(editor, 1200);
    await shot(editor, '17-extension-mode-editeur-correction-manuelle');
    const [download] = await Promise.all([editor.waitForEvent('download'), editor.locator('#export').click()]);
    expect(download.suggestedFilename()).toMatch(/\.png$/);
    const exportPath = join(EXPORTS, download.suggestedFilename());
    copyFileSync(await download.path(), exportPath);
    expect([...readFileSync(exportPath).subarray(0, 8)]).toEqual([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
    await pause(editor, 1200);
    await shot(editor, '18-extension-mode-editeur-export-png');
    await editor.close();
    await page.close();
  });
});
