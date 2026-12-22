import { createServer } from 'node:http';
import type { Server } from 'node:http';
import { copyFileSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { extname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import type { AddressInfo } from 'node:net';
import { chromium, expect, test } from '@playwright/test';
import type { BrowserContext, Page, Worker } from '@playwright/test';
import type { FastifyInstance } from 'fastify';
import type { PipelineResult, TranslationPipeline } from '@manga/pipeline';
import { planTiles } from '@manga/client-core';
import { buildApp } from '../../api/src/app.js';
import { loadConfig } from '../../api/src/config.js';
import { MemoryStore } from '../../api/src/repositories/memory.js';

const EXTENSION_PATH = fileURLToPath(new URL('../dist', import.meta.url));
const TEST_PAGE_DIR = fileURLToPath(new URL('../test-page', import.meta.url));
const FIXTURES_DIR = fileURLToPath(new URL('../../../packages/pipeline/fixtures', import.meta.url));
const DOCS_DIR = fileURLToPath(new URL('../../../docs/overlay-rendering', import.meta.url));
const EMAIL = 'e2e@example.com';
const PASSWORD = 'correct-horse-battery';
const MIME: Record<string, string> = { '.html': 'text/html; charset=utf-8', '.svg': 'image/svg+xml', '.png': 'image/png' };

/** Fixture CC0 du projet : bulle de pensée coréenne à bord hérissé (contour en pixels, traduction attendue). */
interface OverlayTruth {
  name: string;
  width: number;
  height: number;
  text: string;
  expectedFr: string;
  literalFr: string;
  bbox: { x: number; y: number; width: number; height: number };
  polygon: Array<{ x: number; y: number }>;
}
const THOUGHT = JSON.parse(readFileSync(join(FIXTURES_DIR, 'overlay-ko-thought.json'), 'utf8')) as OverlayTruth;

/** Fixtures « formats » CC0 du projet (packages/pipeline/fixtures/make-format-fixtures.mjs) : vérité terrain des bulles en pixels. */
interface FormatTruth {
  name: string;
  format: string;
  width: number;
  height: number;
  bubbles: Array<{ id: string; order: number; text: string; bbox: { x: number; y: number; width: number; height: number } }>;
}
const FORMATS_DIR = join(FIXTURES_DIR, 'formats');
const WEBTOON = (JSON.parse(readFileSync(join(FORMATS_DIR, 'formats.json'), 'utf8')) as FormatTruth[]).find((f) => f.format === 'webtoon')!;
const WEBTOON_PLAN = planTiles({ width: WEBTOON.width, height: WEBTOON.height });
/** Tranches reçues par le pipeline (dimensions envoyées par l'extension) et dernier sens de lecture demandé. */
let tilePages: Array<{ index: number; count: number; width: number; height: number }> = [];
/** Tranches de bande en cours de traitement par le pipeline, et maximum observé (envoi en parallèle). */
let tileInFlight = 0;
let tilePeak = 0;
let lastReadingMode: string | undefined;

/** Pipeline déterministe : deux bulles aux positions connues (le pipeline factice de l'API varie avec l'image). */
let pipelineCalls = 0;
/** Clé Anthropic reçue par la fabrique du pipeline à la dernière traduction (en-tête X-Anthropic-Key de l'extension). */
let lastAnthropicKey: string | undefined;
/** Dernière page reçue par le pipeline : ce que l'API a réellement reçu de l'extension (dimensions, type, octets). */
let lastPage: { width: number; height: number; mediaType: string; bytes: number } | undefined;
/**
 * Lot de tranches assemblé par l'extension (slices.html : 800 px de large) : tranches de 800×1568 (côté long maximal).
 * Le pipeline y place une bulle au milieu de chaque tranche, pour vérifier l'assemblage et la position sur la page.
 */
const UNIT_TILE = { width: 800, height: 1568 };
let unitTileCalls = 0;
const fixedPipeline: TranslationPipeline = {
  processPage(page, context): Promise<PipelineResult> {
    pipelineCalls++;
    lastReadingMode = context.readingMode;
    if (page.tile && page.width === UNIT_TILE.width && page.height === UNIT_TILE.height) {
      unitTileCalls++;
      const id = `u${page.tile.index}`;
      const bubbles = [{ id, bbox: { x: 0.2 * page.width, y: 0.45 * page.height, width: 0.6 * page.width, height: 0.1 * page.height }, readingOrder: 0 }];
      return Promise.resolve({
        pageIndex: page.index,
        bubbles,
        ocr: [{ bubbleId: id, text: `원본 ${page.tile.index + 1}`, sourceLang: 'ko' as const, confidence: 1 }],
        translations: [{ bubbleId: id, text: `Tranche ${page.tile.index + 1}/${page.tile.count}`, targetLang: 'fr' as const }],
        output: page,
      });
    }
    if (page.tile) {
      tilePages.push({ index: page.tile.index, count: page.tile.count, width: page.width, height: page.height });
      // Tranche « lente » : laisse voir combien de tranches de la bande arrivent en même temps.
      tileInFlight++;
      tilePeak = Math.max(tilePeak, tileInFlight);
      const tile = WEBTOON_PLAN.tiles[page.tile.index]!;
      const seen = WEBTOON.bubbles.flatMap((b) => {
        const top = Math.max(b.bbox.y, tile.y);
        const bottom = Math.min(b.bbox.y + b.bbox.height, tile.y + tile.height);
        const fraction = (bottom - top) / b.bbox.height;
        if (fraction < 0.4) return [];
        const text = fraction > 0.999 ? b.text : b.text.slice(0, Math.max(1, Math.ceil(b.text.length * fraction)));
        return [{ id: b.id, bbox: { x: b.bbox.x, y: top - tile.y, width: b.bbox.width, height: bottom - top }, text }];
      });
      const bubbles = seen.map((b) => ({ id: b.id, bbox: b.bbox, readingOrder: 0 }));
      return new Promise((r) => setTimeout(r, 300)).then(() => (tileInFlight--, {
        pageIndex: page.index,
        bubbles,
        ocr: seen.map((b) => ({ bubbleId: b.id, text: b.text, sourceLang: 'ko' as const, confidence: 1 })),
        translations: seen.map((b) => ({ bubbleId: b.id, text: `FR ${b.id}`, targetLang: 'fr' as const })),
        output: page,
      }));
    }
    lastPage = { width: page.width, height: page.height, mediaType: page.mediaType, bytes: page.image.byteLength };
    if (page.width === THOUGHT.width && page.height === THOUGHT.height) {
      const bubbles = [{ id: 't1', bbox: THOUGHT.bbox, polygon: THOUGHT.polygon, style: 'thought' as const, readingOrder: 0 }];
      return Promise.resolve({
        pageIndex: page.index,
        bubbles,
        ocr: [{ bubbleId: 't1', text: THOUGHT.text, sourceLang: 'ko' as const, confidence: 1 }],
        translations: [{ bubbleId: 't1', text: THOUGHT.expectedFr, targetLang: 'fr' as const }],
        output: page,
      });
    }
    const box = (x: number, y: number, w: number, h: number) => ({
      x: x * page.width,
      y: y * page.height,
      width: w * page.width,
      height: h * page.height,
    });
    const bubbles = [
      { id: 'b1', bbox: box(0.08, 0.06, 0.34, 0.18), readingOrder: 0 },
      { id: 'b2', bbox: box(0.55, 0.5, 0.36, 0.2), readingOrder: 1 },
    ];
    return Promise.resolve({
      pageIndex: page.index,
      bubbles,
      ocr: bubbles.map((b) => ({ bubbleId: b.id, text: 'テスト', sourceLang: 'ja' as const, confidence: 1 })),
      translations: bubbles.map((b, i) => ({ bubbleId: b.id, text: `Traduction de test ${i + 1}`, targetLang: 'fr' as const })),
      output: page,
    });
  },
  processChapter: () => Promise.reject(new Error('unused')),
};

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
    config: loadConfig({ NODE_ENV: 'test', SESSION_SECRET: 'e'.repeat(40), AUTH_RATE_LIMIT_MAX: '1000' }),
    store: new MemoryStore(),
    pipelineFactory: (cfg) => {
      lastAnthropicKey = cfg.anthropicApiKey;
      return fixedPipeline;
    },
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
    const name = (req.url ?? '/').split('?')[0] === '/' ? 'index.html' : (req.url ?? '').split('?')[0]?.replace(/^\/+/, '') ?? '';
    if (!/^[\w.-]+$/.test(name)) return void res.writeHead(404).end();
    // Pages de test de l'extension, puis fixtures du pipeline (image de la bulle de pensée).
    for (const dir of [TEST_PAGE_DIR, FIXTURES_DIR, FORMATS_DIR]) {
      try {
        const body = readFileSync(join(dir, name));
        return void res.writeHead(200, { 'content-type': MIME[extname(name)] ?? 'application/octet-stream' }).end(body);
      } catch {
        // essai du dossier suivant
      }
    }
    res.writeHead(404).end();
  });
  await new Promise<void>((r) => pageServer.listen(0, '127.0.0.1', r));
  pageUrl = `http://localhost:${(pageServer.address() as AddressInfo).port}/index.html`;

  userDataDir = mkdtempSync(join(tmpdir(), 'manga-ext-'));
  // channel 'chromium' = nouveau mode headless (le headless shell historique ne charge pas les extensions).
  context = await chromium.launchPersistentContext(userDataDir, {
    // PW_CHROMIUM_PATH : Chromium préinstallé dont la révision ne correspond pas à la version de Playwright.
    ...(process.env['PW_CHROMIUM_PATH'] ? { executablePath: process.env['PW_CHROMIUM_PATH'] } : { channel: 'chromium' as const }),
    headless: true,
    // Captures de la refonte du workflow (WORKFLOW_SHOT_DIR) : rendu net à deviceScaleFactor 2.
    ...(process.env['WORKFLOW_SHOT_DIR'] ? { deviceScaleFactor: 2, viewport: { width: 1440, height: 900 } } : {}),
    // Langue du navigateur : français, pour que le réglage « Langue de l'interface » en `auto` donne l'interface française.
    locale: 'fr-FR',
    args: [`--disable-extensions-except=${EXTENSION_PATH}`, `--load-extension=${EXTENSION_PATH}`, '--lang=fr-FR'],
  });
  sw = context.serviceWorkers()[0] ?? (await context.waitForEvent('serviceworker'));
  extensionId = new URL(sw.url()).host;
});

test.afterAll(async () => {
  await context?.close();
  pageServer?.close();
  await api?.close();
  if (userDataDir) rmSync(userDataDir, { recursive: true, force: true });
});

async function openPopup(query = ''): Promise<Page> {
  const popup = await context.newPage();
  await popup.goto(`chrome-extension://${extensionId}/popup.html${query}`);
  return popup;
}

/** Pages décomptées du quota du compte de test (lues sur l'API). */
async function usedPages(): Promise<number> {
  const login = await fetch(`${apiUrl}/auth/token`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ email: EMAIL, password: PASSWORD }),
  });
  const { token } = (await login.json()) as { token: string };
  const usage = await fetch(`${apiUrl}/me/usage`, { headers: { authorization: `Bearer ${token}` } });
  return ((await usage.json()) as { quota: { pagesUsed: number } }).quota.pagesUsed;
}

async function tabIdOf(url: string): Promise<number> {
  return sw.evaluate(async (u) => {
    const tabs = await chrome.tabs.query({ url: u });
    const id = tabs[0]?.id;
    if (id === undefined) throw new Error('onglet introuvable');
    return id;
  }, url);
}

async function startSelectionFromPopup(page: Page): Promise<void> {
  await startSelectionFromPage(page, pageUrl);
}

async function startSelectionFromPage(page: Page, url: string): Promise<void> {
  const tabId = await tabIdOf(url);
  const popup = await openPopup(`?tabId=${tabId}`);
  const closed = popup.waitForEvent('close');
  await popup.locator('#select-image').click(); // la popup se ferme après succès
  await closed;
  await page.bringToFront();
  await expect(page.locator('[data-manga-selection]')).toHaveCount(1);
}

test.describe.serial('extension MV3', () => {
  test('connexion via la popup et état du quota', async () => {
    const popup = await openPopup();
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
    await popup.close();
  });

  test('langue cible : sélecteur groupé, avertissement bêta, synchronisé avec le compte', async () => {
    const accountLang = async (): Promise<string> => {
      const login = await fetch(`${apiUrl}/auth/token`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ email: EMAIL, password: PASSWORD }),
      });
      const { token } = (await login.json()) as { token: string };
      const prefs = await fetch(`${apiUrl}/me/preferences`, { headers: { authorization: `Bearer ${token}` } });
      return ((await prefs.json()) as { targetLanguage: string }).targetLanguage;
    };
    const popup = await openPopup();
    const select = popup.locator('#target-lang');
    await expect(select).toHaveValue('fr');
    await expect(select.locator('optgroup')).toHaveCount(2);
    await expect(popup.locator('#lang-warning')).toBeHidden();
    await expect(popup.locator('#lang-warning')).toHaveAttribute('aria-live', 'polite');

    await select.selectOption('ja');
    await expect(popup.locator('#lang-warning')).toBeVisible();
    await expect(popup.locator('#message')).toContainText('enregistrée');
    expect(await accountLang()).toBe('ja');

    // Le compte fait foi : à la réouverture, la préférence du compte est relue.
    await popup.close();
    const again = await openPopup();
    await expect(again.locator('#target-lang')).toHaveValue('ja');
    await expect(again.locator('#lang-warning')).toBeVisible();

    await again.locator('#target-lang').selectOption('fr');
    await expect(again.locator('#lang-warning')).toBeHidden();
    await expect.poll(accountLang).toBe('fr');
    await again.close();
  });

  test('mode sélection : survol + clic affiche l’overlay positionné sur l’image', async () => {
    const page = await context.newPage();
    await page.goto(pageUrl);
    const img = page.locator('#manga-page');
    await expect(img).toBeVisible();
    await startSelectionFromPopup(page);

    await expect(page.locator('[data-manga-selection]')).toHaveCount(1);
    await img.hover();
    await img.click();
    await expect(page.locator('[data-manga-selection]')).toHaveCount(0);

    const bubbles = page.locator('[data-manga-overlay] .bubble');
    await expect(bubbles).toHaveCount(2);
    await expect(bubbles.first()).toHaveText('Traduction de test 1');

    // Position : bbox relative (0.08, 0.06, 0.34, 0.18) de l'image affichée.
    const imgBox = (await img.boundingBox())!;
    const b = (await bubbles.first().boundingBox())!;
    expect(b.x - imgBox.x).toBeCloseTo(0.08 * imgBox.width, 0);
    expect(b.y - imgBox.y).toBeCloseTo(0.06 * imgBox.height, 0);
    expect(b.width).toBeCloseTo(0.34 * imgBox.width, 0);

    // Recalcul au redimensionnement : le conteneur passe à 50 % de largeur.
    await page.evaluate(() => {
      document.body.style.maxWidth = '320px';
    });
    await expect
      .poll(async () => ((await bubbles.first().boundingBox())?.width ?? 0) / ((await img.boundingBox())?.width ?? 1), { timeout: 5000 })
      .toBeCloseTo(0.34, 1);

    // Masquer / afficher (la barre est repliée : on l'ouvre d'abord).
    await page.locator('[data-manga-overlay] button.handle').click();
    const toggle = page.locator('[data-manga-overlay] button[aria-pressed]');
    await toggle.click();
    await expect(bubbles.first()).toBeHidden();
    await toggle.click();
    await expect(bubbles.first()).toBeVisible();

    // Suit l'image au scroll.
    await page.evaluate(() => window.scrollBy(0, 150));
    await expect
      .poll(async () => {
        const i = (await img.boundingBox())!;
        const bb = (await bubbles.first().boundingBox())!;
        return Math.round(bb.y - i.y);
      })
      .toBeGreaterThan(0);

    await page.locator('[data-manga-overlay] button[aria-label="Fermer la traduction"]').click();
    await expect(page.locator('[data-manga-overlay]')).toHaveCount(0);
    await page.close();
  });

  test('grande page 1600×2400 : l’image est réduite avant l’envoi (≤ 1568 px) et l’overlay reste bien placé', async () => {
    const page = await context.newPage();
    await page.goto(pageUrl.replace('index.html', 'large.html'));
    const img = page.locator('#manga-page');
    await expect(img).toBeVisible();
    expect(await img.evaluate((i) => (i as HTMLImageElement).naturalWidth)).toBe(1600);
    const srcUrl = await img.evaluate((i) => (i as HTMLImageElement).currentSrc);
    const tabId = await tabIdOf(page.url());
    await sw.evaluate(async () => chrome.storage.local.remove('maxImageLongSide'));
    const before = pipelineCalls;
    await sw.evaluate(
      async ({ tabId: id, srcUrl: url }) => {
        await chrome.scripting.executeScript({ target: { tabId: id }, files: ['content.js'] });
        await chrome.tabs.sendMessage(id, { type: 'translate-image', srcUrl: url });
      },
      { tabId, srcUrl },
    );
    const bubbles = page.locator('[data-manga-overlay] .bubble');
    await expect(bubbles).toHaveCount(2);
    expect(pipelineCalls).toBe(before + 1);

    // Requête reçue par l'API : côté long <= 1568, ratio conservé (1600×2400 -> 1045×1568), PNG ou WebP.
    expect(lastPage).toBeDefined();
    expect(Math.max(lastPage!.width, lastPage!.height)).toBe(1568);
    expect(lastPage!.width).toBe(1045);
    expect(lastPage!.height).toBe(1568);
    expect(['image/png', 'image/webp']).toContain(lastPage!.mediaType);

    // Les bulles (relatives) sont placées sur l'image d'origine affichée, pas sur la taille envoyée.
    const imgBox = (await img.boundingBox())!;
    const b = (await bubbles.first().boundingBox())!;
    expect(b.x - imgBox.x).toBeCloseTo(0.08 * imgBox.width, 0);
    expect(b.y - imgBox.y).toBeCloseTo(0.06 * imgBox.height, 0);
    expect(b.width).toBeCloseTo(0.34 * imgBox.width, 0);
    expect(b.height).toBeCloseTo(0.18 * imgBox.height, 0);

    // Cache local : clé calculée sur les octets d'ORIGINE, donc une deuxième traduction n'appelle plus l'API.
    await sw.evaluate(
      async ({ tabId: id, srcUrl: url }) => {
        await chrome.tabs.sendMessage(id, { type: 'translate-image', srcUrl: url });
      },
      { tabId, srcUrl },
    );
    // Le lettrage de la première traduction (page 1600×2400) peut encore occuper la page plusieurs secondes sur une
    // machine lente (runner CI) : la deuxième traduction ne démarre qu'après.
    await expect(page.locator('[data-manga-overlay] .status')).toContainText('depuis le cache local', { timeout: 15_000 });
    expect(pipelineCalls).toBe(before + 1);

    // Réglage : plafond à 1000 px -> 667×1000.
    await sw.evaluate(async () => chrome.storage.local.set({ maxImageLongSide: 1000 }));
    const popup = await openPopup();
    await popup.locator('summary').click();
    await popup.locator('#clear-cache').click();
    await expect(popup.locator('#message')).toContainText('Cache local vidé');
    await popup.close();
    await sw.evaluate(
      async ({ tabId: id, srcUrl: url }) => {
        await chrome.tabs.sendMessage(id, { type: 'translate-image', srcUrl: url });
      },
      { tabId, srcUrl },
    );
    await expect.poll(() => lastPage?.height, { timeout: 10_000 }).toBe(1000);
    expect(lastPage!.width).toBe(667);
    await sw.evaluate(async () => chrome.storage.local.remove('maxImageLongSide'));
    await page.close();
  });

  test('bande verticale (webtoon) 800×6000 : tranches envoyées 4 à la fois, bulles dédoublonnées et bien placées le long de la bande', async () => {
    const page = await context.newPage();
    const webtoonUrl = new URL('webtoon.html', pageUrl).href;
    await page.goto(webtoonUrl);
    const img = page.locator('#manga-page');
    await expect(img).toBeVisible();
    await page.waitForFunction(() => (document.querySelector('#manga-page') as HTMLImageElement).complete);
    expect(await img.evaluate((i) => (i as HTMLImageElement).naturalHeight)).toBe(6000);
    const srcUrl = await img.evaluate((i) => (i as HTMLImageElement).currentSrc);
    const tabId = await tabIdOf(webtoonUrl);
    await sw.evaluate(async () => chrome.storage.local.remove(['maxImageLongSide', 'readingMode']));

    // Plan mensuel (300 pages) : la bande consomme 6 pages, le plan gratuit (10) serait vite épuisé par les autres scénarios.
    const account = await api.store.users.findByEmail(EMAIL);
    await api.store.users.setPlan(account!.id, 'monthly');
    const usedBefore = await usedPages();
    const callsBefore = pipelineCalls;
    tilePages = [];
    tilePeak = 0;
    await sw.evaluate(
      async ({ tabId: id, srcUrl: url }) => {
        await chrome.scripting.executeScript({ target: { tabId: id }, files: ['content.js'] });
        await chrome.tabs.sendMessage(id, { type: 'translate-image', srcUrl: url });
      },
      { tabId, srcUrl },
    );

    // 6 bulles (les deux vues de b2 et de b4, situées dans une zone de recouvrement, sont fusionnées).
    const bubbles = page.locator('[data-manga-overlay] .bubble');
    await expect(bubbles).toHaveCount(WEBTOON.bubbles.length, { timeout: 30_000 });
    await expect(page.locator('[data-manga-overlay] .status')).toContainText(`6 bulles traduites (${WEBTOON_PLAN.tiles.length} tranches`);

    // L'image n'est pas réduite d'un bloc : un appel par tranche (une page de quota chacun), tranches de 800×1120, dans l'ordre.
    expect(pipelineCalls).toBe(callsBefore + WEBTOON_PLAN.tiles.length);
    expect(await usedPages()).toBe(usedBefore + WEBTOON_PLAN.tiles.length);
    // Plusieurs tranches à la fois (au plus 3), toutes envoyées une seule fois.
    expect(tilePages.map((t) => t.index).sort((a, b) => a - b)).toEqual(WEBTOON_PLAN.tiles.map((_, i) => i));
    expect(tilePeak).toBeGreaterThanOrEqual(2);
    expect(tilePeak).toBeLessThanOrEqual(4);
    expect(tilePages.every((t) => t.count === WEBTOON_PLAN.tiles.length && t.width === 800 && t.height === 1120)).toBe(true);
    expect(lastReadingMode).toBe('webtoon');

    // Ordre de lecture haut → bas et position de chaque bulle sur la bande affichée (640 px de large).
    await expect(bubbles).toHaveText(WEBTOON.bubbles.map((b) => `FR ${b.id}`));
    const imgBox = (await img.boundingBox())!;
    expect(imgBox.height).toBeCloseTo((640 / 800) * 6000, 0);
    for (const [i, truth] of WEBTOON.bubbles.entries()) {
      const box = (await bubbles.nth(i).boundingBox())!;
      expect(box.x - imgBox.x, truth.id).toBeCloseTo((truth.bbox.x / 800) * imgBox.width, 0);
      expect(box.y - imgBox.y, truth.id).toBeCloseTo((truth.bbox.y / 6000) * imgBox.height, 0);
      expect(box.width, truth.id).toBeCloseTo((truth.bbox.width / 800) * imgBox.width, 0);
      expect(box.height, truth.id).toBeCloseTo((truth.bbox.height / 6000) * imgBox.height, 0);
    }

    // Couleur : la bulle b2 (jaune pâle) est effacée avec sa couleur médiane, pas en blanc.
    const layer = page.locator('[data-manga-overlay] canvas.layer');
    await expect(layer).toHaveAttribute('data-state', 'ready');
    const b2 = WEBTOON.bubbles[1]!;
    const pixel = await page.evaluate(
      ({ x, y }) => {
        const canvas = document.querySelector('[data-manga-overlay]')!.shadowRoot!.querySelector('canvas.layer') as HTMLCanvasElement;
        const k = canvas.width / 800;
        const d = canvas.getContext('2d')!.getImageData(Math.round(x * k), Math.round(y * k), 1, 1).data;
        return [d[0], d[1], d[2], d[3]];
      },
      { x: b2.bbox.x + b2.bbox.width * 0.1, y: b2.bbox.y + b2.bbox.height / 2 },
    );
    // Le nettoyage ne repeint que les pixels de texte : ici l'original reste (alpha 0) ou, s'il est repeint, avec la couleur de la bulle.
    if (pixel[3]! > 0) {
      expect(Math.abs(pixel[0]! - 255)).toBeLessThanOrEqual(6);
      expect(Math.abs(pixel[1]! - 246)).toBeLessThanOrEqual(6);
      expect(Math.abs(pixel[2]! - 201)).toBeLessThanOrEqual(6);
    }

    // Cache local : chaque tranche est mise en cache, une seconde traduction n'appelle plus l'API (aucune page décomptée).
    await sw.evaluate(
      async ({ tabId: id, srcUrl: url }) => {
        await chrome.tabs.sendMessage(id, { type: 'translate-image', srcUrl: url });
      },
      { tabId, srcUrl },
    );
    await expect(page.locator('[data-manga-overlay] .status')).toContainText(`${WEBTOON_PLAN.tiles.length} depuis le cache local`, { timeout: 30_000 });
    expect(pipelineCalls).toBe(callsBefore + WEBTOON_PLAN.tiles.length);
    await page.close();
  });

  test('popup « Sens de lecture » : réglage enregistré et transmis à l’API (manga ←), auto par défaut', async () => {
    const popup = await openPopup();
    const select = popup.locator('#reading-mode');
    await expect(select).toHaveValue('auto');
    await expect(select.locator('option')).toHaveText([/Auto/, /Manga ←/, /Webtoon ↓/, /Comics →/]);
    await select.selectOption('manga');
    await expect.poll(() => sw.evaluate(async () => (await chrome.storage.local.get('readingMode'))['readingMode'])).toBe('manga');
    await popup.close();

    const page = await context.newPage();
    await page.goto(pageUrl);
    const img = page.locator('#manga-page');
    const srcUrl = await img.evaluate((i) => (i as HTMLImageElement).currentSrc);
    const tabId = await tabIdOf(pageUrl);
    const translateNow = async (): Promise<void> => {
      await sw.evaluate(
        async ({ tabId: id, srcUrl: url }) => {
          await chrome.scripting.executeScript({ target: { tabId: id }, files: ['content.js'] });
          await chrome.tabs.sendMessage(id, { type: 'translate-image', srcUrl: url });
        },
        { tabId, srcUrl },
      );
    };
    await sw.evaluate(async () => chrome.storage.local.remove(['maxImageLongSide']));
    await page.evaluate(() => undefined);
    await translateNow();
    await expect.poll(() => lastReadingMode, { timeout: 15_000 }).toBe('manga');

    // Retour à « auto » : aucune consigne envoyée, et le cache d'une autre consigne n'est pas réutilisé.
    const popup2 = await openPopup();
    await popup2.locator('#reading-mode').selectOption('auto');
    await expect.poll(() => sw.evaluate(async () => (await chrome.storage.local.get('readingMode'))['readingMode'])).toBe('auto');
    await popup2.close();
    lastReadingMode = 'inchangé';
    await translateNow();
    await expect.poll(() => lastReadingMode, { timeout: 15_000 }).toBeUndefined();
    await sw.evaluate(async () => chrome.storage.local.remove('readingMode'));
    await page.close();
  });

  test('Échap annule la sélection ; navigation et validation au clavier', async () => {
    const page = await context.newPage();
    await page.goto(pageUrl);
    await expect(page.locator('#manga-page')).toBeVisible();

    await startSelectionFromPopup(page);
    await expect(page.locator('[data-manga-selection]')).toHaveCount(1);
    await page.keyboard.press('Escape');
    await expect(page.locator('[data-manga-selection]')).toHaveCount(0);
    await expect(page.locator('[data-manga-overlay]')).toHaveCount(0);

    await startSelectionFromPopup(page);
    await page.keyboard.press('ArrowRight');
    await page.keyboard.press('Enter');
    await expect(page.locator('[data-manga-overlay] .bubble')).toHaveCount(2);
    await page.close();
  });

  test('chemin « menu contextuel » : traduction d’une image par son URL', async () => {
    const page = await context.newPage();
    await page.goto(pageUrl);
    const srcUrl = await page.locator('#manga-page').evaluate((i) => (i as HTMLImageElement).currentSrc);
    const tabId = await tabIdOf(pageUrl);
    // Équivalent de l'action du menu « Traduire cette image » (le menu natif n'est pas pilotable).
    await sw.evaluate(
      async ({ tabId: id, srcUrl: url }) => {
        await chrome.scripting.executeScript({ target: { tabId: id }, files: ['content.js'] });
        await chrome.tabs.sendMessage(id, { type: 'translate-image', srcUrl: url });
      },
      { tabId, srcUrl },
    );
    await expect(page.locator('[data-manga-overlay] .bubble')).toHaveCount(2);
    await page.close();
  });

  test('mode éditeur : correction manuelle, annuler / rétablir, export PNG de la page localisée', async () => {
    const page = await context.newPage();
    await page.goto(pageUrl);
    const srcUrl = await page.locator('#manga-page').evaluate((i) => (i as HTMLImageElement).currentSrc);
    const tabId = await tabIdOf(pageUrl);
    await sw.evaluate(
      async ({ tabId: id, srcUrl: url }) => {
        await chrome.scripting.executeScript({ target: { tabId: id }, files: ['content.js'] });
        await chrome.tabs.sendMessage(id, { type: 'translate-image', srcUrl: url });
      },
      { tabId, srcUrl },
    );
    await expect(page.locator('[data-manga-overlay] .bubble')).toHaveCount(2);

    await page.locator('[data-manga-overlay] button.handle').click(); // barre repliée par défaut
    const editBtn = page.locator('[data-manga-overlay] button', { hasText: 'Mode éditeur' });
    await expect(editBtn).toBeEnabled();
    const [editor] = await Promise.all([context.waitForEvent('page'), editBtn.click()]);
    await expect(editor.locator('#export')).toBeEnabled();
    const fieldsets = editor.locator('#bubble-list fieldset');
    await expect(fieldsets).toHaveCount(2);
    const text0 = editor.locator('#t-b0');
    await expect(text0).toHaveValue('Traduction de test 1');

    // Correction manuelle + annuler / rétablir (clavier).
    await text0.fill('Texte corrigé à la main');
    await expect(editor.locator('#undo')).toBeEnabled();
    await editor.keyboard.press('Control+z');
    await expect(text0).toHaveValue('Traduction de test 1');
    await editor.keyboard.press('Control+y');
    await expect(text0).toHaveValue('Texte corrigé à la main');
    // Taille de police et bbox par champs numériques (dans le volet « Position et police » de la carte).
    await fieldsets.first().locator('summary').click();
    await editor.locator('#f-b0').fill('30');
    await editor.locator('#x-b0').fill('70');
    await expect(editor.locator('#selection')).toBeVisible();

    const saveDownload = async (): Promise<Buffer> => {
      const [download] = await Promise.all([editor.waitForEvent('download'), editor.locator('#export').click()]);
      expect(download.suggestedFilename()).toMatch(/\.png$/);
      const path = await download.path();
      return readFileSync(path);
    };
    const png = await saveDownload();
    expect([...png.subarray(0, 8)]).toEqual([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
    expect(png.readUInt32BE(16)).toBe(800); // IHDR : dimensions de l'image d'origine
    expect(png.readUInt32BE(20)).toBe(1200);
    expect(png.length).toBeGreaterThan(2000);

    // Annule la correction de texte, ré-exporte : la zone de la bulle 1 doit changer.
    await editor.locator('#undo').click(); // x
    await editor.locator('#undo').click(); // police
    await editor.locator('#undo').click(); // texte
    await expect(text0).toHaveValue('Traduction de test 1');
    const pngBefore = await saveDownload();

    const toDataUrl = (b: Buffer): string => `data:image/png;base64,${b.toString('base64')}`;
    const diff = (a: string, b: string, rect: { x: number; y: number; w: number; h: number }): Promise<number> =>
      page.evaluate(
        async ({ a, b, rect }) => {
          const load = (src: string) =>
            new Promise<HTMLImageElement>((res, rej) => {
              const i = new Image();
              i.onload = () => res(i);
              i.onerror = () => rej(new Error('image'));
              i.src = src;
            });
          const pixels = async (src: string) => {
            const i = await load(src);
            const c = document.createElement('canvas');
            c.width = i.naturalWidth;
            c.height = i.naturalHeight;
            const ctx = c.getContext('2d')!;
            ctx.drawImage(i, 0, 0);
            return ctx.getImageData(rect.x, rect.y, rect.w, rect.h).data;
          };
          const [pa, pb] = await Promise.all([pixels(a), pixels(b)]);
          let n = 0;
          for (let k = 0; k < pa.length; k += 4) if (Math.abs(pa[k]! - pb[k]!) > 40) n++;
          return n;
        },
        { a, b, rect },
      );

    const bubble1 = { x: 64, y: 72, w: 272, h: 216 };
    const character = { x: 470, y: 240, w: 180, h: 180 }; // hors bulles : doit rester identique
    const original = new URL('manga-page.svg', pageUrl).href;
    // Nettoyage + lettrage : la bulle diffère de l'original, le reste de la page est intact.
    expect(await diff(toDataUrl(pngBefore), original, bubble1)).toBeGreaterThan(500);
    expect(await diff(toDataUrl(pngBefore), original, character)).toBe(0);
    // La correction manuelle (texte, police, position) change le rendu de la bulle.
    expect(await diff(toDataUrl(png), toDataUrl(pngBefore), bubble1)).toBeGreaterThan(200);

    // Les corrections sont conservées localement : on rétablit puis on recharge l'éditeur.
    await editor.locator('#redo').click();
    await expect(text0).toHaveValue('Texte corrigé à la main');
    // L'enregistrement est différé (250 ms) puis asynchrone : on attend l'indicateur « enregistré » (posé après l'écriture dans le stockage),
    // pas un délai arbitraire, qui échouait quand la machine était chargée.
    await expect(editor.locator('#save-state')).toHaveAttribute('data-state', 'saved');
    await editor.reload();
    await expect(editor.locator('#t-b0')).toHaveValue('Texte corrigé à la main');
    await expect(editor.locator('#f-b0')).toHaveValue('0');
    await editor.close();
    await page.close();
  });

  test('cache local : une deuxième traduction de la même page n’appelle pas l’API', async () => {
    const popup = await openPopup();
    await popup.locator('summary').click();
    await popup.locator('#clear-cache').focus(); // accessible au clavier
    await popup.keyboard.press('Enter');
    await expect(popup.locator('#message')).toContainText('Cache local vidé');
    await popup.close();

    const page = await context.newPage();
    await page.goto(pageUrl);
    const srcUrl = await page.locator('#manga-page').evaluate((i) => (i as HTMLImageElement).currentSrc);
    const tabId = await tabIdOf(pageUrl);
    const translate = async (): Promise<void> => {
      await sw.evaluate(
        async ({ tabId: id, srcUrl: url }) => {
          await chrome.scripting.executeScript({ target: { tabId: id }, files: ['content.js'] });
          await chrome.tabs.sendMessage(id, { type: 'translate-image', srcUrl: url });
        },
        { tabId, srcUrl },
      );
    };
    const status = page.locator('[data-manga-overlay] .status');
    const before = pipelineCalls;

    await translate();
    await expect(page.locator('[data-manga-overlay] .bubble')).toHaveCount(2);
    await expect(status).not.toContainText('cache');
    expect(pipelineCalls).toBe(before + 1);

    await translate(); // même page : servie par le cache local
    await expect(status).toContainText('depuis le cache local');
    await expect(page.locator('[data-manga-overlay] .bubble')).toHaveCount(2);
    expect(pipelineCalls).toBe(before + 1);

    // Après « Vider le cache », la page est retraduite par l'API.
    const popup2 = await openPopup();
    await popup2.locator('summary').click();
    await popup2.locator('#clear-cache').click();
    await expect(popup2.locator('#message')).toContainText('Cache local vidé');
    await popup2.close();
    await translate();
    await expect(status).not.toContainText('cache');
    await expect(page.locator('[data-manga-overlay] .bubble')).toHaveCount(2);
    expect(pipelineCalls).toBe(before + 2);
    await page.close();
  });

  test('« Traduire toute la page » : bandeau de lecture, petite image ignorée, 2e passage servi par le cache', async () => {
    const popup0 = await openPopup();
    await popup0.locator('summary').click();
    await popup0.locator('#clear-cache').click();
    await expect(popup0.locator('#message')).toContainText('Cache local vidé');
    await popup0.close();

    const page = await context.newPage();
    const batchUrl = pageUrl.replace('index.html', 'batch.html');
    await page.goto(batchUrl);
    await expect(page.locator('#page-b')).toBeVisible();
    const runBatch = async (): Promise<void> => {
      const tabId = await tabIdOf(batchUrl);
      const popup = await openPopup(`?tabId=${tabId}`);
      const closed = popup.waitForEvent('close');
      await popup.locator('#translate-all').click();
      await closed;
      await page.bringToFront();
    };
    const veil = page.locator('[data-manga-veil]');
    const statuses = page.locator('[data-manga-overlay] .status');
    const before = pipelineCalls;

    await runBatch();
    await expect(veil.locator('.detail')).toContainText('sur 2');
    // Le lettrage de la grande page (1600×2400) occupe la page plusieurs secondes sur une machine lente.
    await expect(veil.locator('.title')).toHaveText('Bonne lecture !', { timeout: 30_000 });
    await expect(veil).toHaveCount(0);
    await expect(page.locator('[data-manga-overlay]')).toHaveCount(2); // l'icône de 24 px est ignorée
    expect(pipelineCalls).toBe(before + 2);
    await expect(page.locator('[data-manga-batch]')).toHaveCount(0); // rien dans le coin : la page est prête

    await runBatch(); // deuxième passage : tout vient du cache local, aucun appel (donc aucun quota)
    await expect(veil.locator('.title')).toHaveText('Bonne lecture !', { timeout: 30_000 });
    await expect(veil).toHaveCount(0);
    await expect(statuses).toHaveText([/cache local/, /cache local/]);
    expect(pipelineCalls).toBe(before + 2);

    const popup2 = await openPopup();
    await popup2.locator('summary').click();
    await expect(popup2.locator('#cache-count')).toHaveText('Pages en cache : 2');
    await popup2.close();
    await page.close();
  });

  test('bande découpée en tranches (comme webtoons.com) : tout l’épisode sans défiler, lots assemblés, bulles à cheval bien placées, rien retraduit', async () => {
    const page = await context.newPage();
    const slicesUrl = new URL('slices.html', pageUrl).href;
    await page.goto(slicesUrl);
    await page.waitForFunction(() => document.body.dataset['ready'] === 'true');
    await page.waitForFunction(() =>
      [0, 1, 2, 3].every((i) => {
        const img = document.getElementById(`slice-${i}`) as HTMLImageElement | null;
        return img?.complete === true && img.naturalWidth === 800;
      }),
    );
    await sw.evaluate(async () => chrome.storage.local.remove(['maxImageLongSide', 'readingMode']));
    const before = unitTileCalls;
    const tabId = await tabIdOf(slicesUrl);
    const popup = await openPopup(`?tabId=${tabId}`);
    const closed = popup.waitForEvent('close');
    await popup.locator('#translate-all').click();
    await closed;
    await page.bringToFront();

    // Les 4 dernières tranches ne se chargent qu'à l'approche de l'écran : le bandeau parcourt l'épisode pour les avoir.
    const veil = page.locator('[data-manga-veil]');
    await expect(veil.locator('.title')).toHaveText('Bonne lecture !', { timeout: 40_000 });
    await expect(veil).toHaveCount(0);
    const overlays = page.locator('[data-manga-overlay]');
    await expect(overlays).toHaveCount(2);
    // Lots pleins de 4 tranches, chacun avec 40 % de sa voisine en contexte : 2400 + 240 px CSS = 800×3300 px, soit
    // 3 tranches d'envoi par lot. Les bulles centrées sur le contexte sont laissées au lot voisin.
    expect(unitTileCalls).toBe(before + 6);
    const plan = planTiles({ width: 800, height: 3300 }, { heightRatio: UNIT_TILE.height / UNIT_TILE.width });
    expect(plan.tiles).toHaveLength(3);
    const bubbles = page.locator('[data-manga-overlay] .bubble');
    await expect(bubbles).toHaveCount(6);

    // Une seule zone pour les 4 tranches, calée sur la page ; chaque bulle à sa place (milieu de chaque tranche d'envoi).
    const k = 640 / 800;
    const expectBubbles = async (hostY: number, tileYs: number[], from: number): Promise<void> => {
      for (const [i, tileY] of tileYs.entries()) {
        const box = (await bubbles.nth(from + i).boundingBox())!;
        expect(box.y - hostY, `bulle ${from + i + 1}`).toBeCloseTo((tileY + 0.45 * UNIT_TILE.height) * k, 0);
      }
    };
    const slice0 = (await page.locator('#slice-0').boundingBox())!;
    const host = (await overlays.first().boundingBox())!;
    expect(host.y).toBeCloseTo(slice0.y, 0);
    expect(host.height).toBeCloseTo(4 * 600 + 0.4 * 600, 0);
    await expectBubbles(slice0.y, plan.tiles.map((t) => t.y), 0);

    // Barre repliée : un petit bouton dans le coin ; pas de « Mode éditeur » pour un lot (pas d'image unique).
    const unit1 = overlays.first();
    const handle = unit1.locator('button.handle');
    await expect(handle).toBeVisible();
    await expect(unit1.locator('button', { hasText: 'Masquer' })).toBeHidden();
    await handle.click();
    await expect(unit1.locator('button', { hasText: 'Masquer' })).toBeVisible();
    await expect(unit1.locator('button', { hasText: 'Mode éditeur' })).toBeHidden();
    await handle.click();

    // Le lecteur descend : le lot 2 est déjà là, avec le contexte pris sur la 4e tranche au-dessus.
    await page.locator('#slice-4').scrollIntoViewIfNeeded();
    await expect(overlays.nth(1)).toBeVisible();
    const slice4 = (await page.locator('#slice-4').boundingBox())!;
    const host2 = (await overlays.nth(1).boundingBox())!;
    expect(host2.y).toBeCloseTo(slice4.y - 0.4 * 600, 0);
    expect(host2.height).toBeCloseTo(0.4 * 600 + 4 * 600, 0);
    await expectBubbles(host2.y, plan.tiles.map((t) => t.y), 3);

    // Le site décharge une tranche du lot 1 (image d'attente) : la traduction du lot est masquée, sans morceaux d'image
    // qui flottent sur une zone vide ; elle revient avec l'image, sans nouvel appel.
    await page.evaluate(() => window.scrollTo(0, 0));
    await expect(unit1).toBeVisible();
    await page.evaluate(() => (window as unknown as { unloadSlice(i: number): void }).unloadSlice(1));
    await expect(unit1).toBeHidden();
    await page.evaluate(() => (window as unknown as { reloadSlice(i: number): void }).reloadSlice(1));
    await expect(unit1).toBeVisible();
    expect(unitTileCalls).toBe(before + 6);

    // Remonter puis redescendre : rien n'est retraduit.
    await page.evaluate(() => window.scrollTo(0, 0));
    await page.waitForTimeout(1200);
    await page.evaluate(() => window.scrollTo(0, document.body.scrollHeight));
    await page.waitForTimeout(2500);
    expect(unitTileCalls).toBe(before + 6);
    await expect(overlays).toHaveCount(2);

    // Sélection d'une tranche du lot 2 : tout le lot est retraduit (depuis le cache local), pas la tranche seule.
    await startSelectionFromPage(page, slicesUrl);
    await page.locator('#slice-6').click();
    await expect(page.locator('[data-manga-overlay] .status').last()).toContainText('3 depuis le cache local', { timeout: 30_000 });
    expect(unitTileCalls).toBe(before + 6);
    await expect(overlays).toHaveCount(2);
    await page.close();
  });

  test('bande découpée en tranches sur une connexion lente : les tranches en retard rejoignent leur lot, pas de lot en morceaux', async () => {
    const page = await context.newPage();
    // Une tranche toutes les 400 ms, pendant que le lettrage du premier lot occupe la page plusieurs secondes.
    const slicesUrl = new URL('slices.html?delai=400', pageUrl).href;
    await page.goto(slicesUrl);
    await page.waitForFunction(() => document.body.dataset['ready'] === 'true');
    const tabId = await tabIdOf(slicesUrl);
    const popup = await openPopup(`?tabId=${tabId}`);
    const closed = popup.waitForEvent('close');
    await popup.locator('#translate-all').click();
    await closed;
    await page.bringToFront();

    const veil = page.locator('[data-manga-veil]');
    await expect(veil.locator('.title')).toHaveText('Bonne lecture !', { timeout: 60_000 });
    await expect(veil).toHaveCount(0);
    await expect(page.locator('[data-manga-overlay]')).toHaveCount(2);
    await expect(page.locator('[data-manga-overlay] .bubble')).toHaveCount(6);
    await page.close();
  });

  test('mémoire de série : modifier le glossaire invalide le cache local et déclenche un nouvel appel', async () => {
    const auth = await fetch(`${apiUrl}/auth/token`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ email: EMAIL, password: PASSWORD }),
    });
    const { token } = (await auth.json()) as { token: string };
    const call = (method: string, path: string, body?: unknown): Promise<Response> =>
      fetch(`${apiUrl}${path}`, {
        method,
        headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json' },
        ...(body !== undefined ? { body: JSON.stringify(body) } : {}),
      });
    const created = await call('POST', '/series', { name: 'Série e2e', sourceLang: 'ja' });
    expect(created.status).toBe(201);
    const seriesId = ((await created.json()) as { series: { id: string } }).series.id;

    // Connexion + choix de la série dans la popup ; cache mémoire de la version réduit à 0 (réglage avancé de test).
    await sw.evaluate(() => chrome.storage.local.set({ memoryVersionTtlMs: 0 }));
    const popup = await openPopup();
    await popup.locator('summary').click();
    await popup.locator('#api-url').fill(apiUrl);
    await popup.locator('#settings-form button').click();
    await popup.locator('#email').fill(EMAIL);
    await popup.locator('#password').fill(PASSWORD);
    await popup.locator('#login-form button').click();
    await expect(popup.locator('#user-email')).toHaveText(EMAIL);
    await popup.locator('#series').selectOption({ label: 'Série e2e' });
    await popup.locator('#clear-cache').click();
    await expect(popup.locator('#message')).toContainText('Cache local vidé');
    await popup.close();

    const page = await context.newPage();
    await page.goto(pageUrl);
    const srcUrl = await page.locator('#manga-page').evaluate((i) => (i as HTMLImageElement).currentSrc);
    const tabId = await tabIdOf(pageUrl);
    const translate = async (): Promise<void> => {
      await sw.evaluate(
        async ({ tabId: id, srcUrl: url }) => {
          await chrome.scripting.executeScript({ target: { tabId: id }, files: ['content.js'] });
          await chrome.tabs.sendMessage(id, { type: 'translate-image', srcUrl: url });
        },
        { tabId, srcUrl },
      );
    };
    const status = page.locator('[data-manga-overlay] .status');
    const bubbles = page.locator('[data-manga-overlay] .bubble');
    const before = pipelineCalls;

    await translate();
    await expect(bubbles).toHaveCount(2);
    expect(pipelineCalls).toBe(before + 1);

    await translate(); // mémoire inchangée : cache local
    await expect(status).toContainText('depuis le cache local');
    expect(pipelineCalls).toBe(before + 1);

    // Un terme est ajouté au glossaire : la version de la mémoire change, le cache est contourné.
    expect((await call('POST', `/series/${seriesId}/glossary`, { sourceTerm: '霊力', translations: { fr: 'puissance spirituelle' } })).status).toBe(201);
    await translate();
    await expect(status).not.toContainText('cache');
    await expect(bubbles).toHaveCount(2);
    expect(pipelineCalls).toBe(before + 2);

    await translate(); // nouvelle version désormais en cache
    await expect(status).toContainText('depuis le cache local');
    expect(pipelineCalls).toBe(before + 2);

    await sw.evaluate(() => chrome.storage.local.remove(['seriesId', 'memoryVersionTtlMs']));
    await page.close();
  });

  test('qualité du rendu : bulle de pensée hérissée effacée, lettrée dans sa forme, sans débordement (carte 243)', async () => {
    const page = await context.newPage();
    const thoughtUrl = new URL('thought.html', pageUrl).href;
    await page.goto(thoughtUrl);
    const img = page.locator('#manga-page');
    await expect(img).toBeVisible();
    const srcUrl = await img.evaluate((i) => (i as HTMLImageElement).currentSrc);
    const tabId = await tabIdOf(thoughtUrl);
    await sw.evaluate(
      async ({ tabId: id, srcUrl: url }) => {
        await chrome.scripting.executeScript({ target: { tabId: id }, files: ['content.js'] });
        await chrome.tabs.sendMessage(id, { type: 'translate-image', srcUrl: url });
      },
      { tabId, srcUrl },
    );

    const layer = page.locator('[data-manga-overlay] canvas.layer');
    await expect(layer).toHaveAttribute('data-state', 'ready');
    // Le texte reste disponible pour les lecteurs d'écran, la traduction conserve « … » et la casse naturelle.
    await expect(page.locator('[data-manga-overlay] .bubble')).toHaveText(THOUGHT.expectedFr);
    expect(THOUGHT.expectedFr).not.toBe(THOUGHT.expectedFr.toUpperCase());

    // Lettrage : tient dans la forme (fits), en italique (pensée), police BD embarquée chargée.
    const fits = JSON.parse((await layer.getAttribute('data-fit')) ?? '[]') as Array<{ fontSize: number; lines: number; fits: boolean; style: { family: string; italic: boolean } }>;
    expect(fits).toHaveLength(1);
    expect(fits[0]).toMatchObject({ fits: true, style: { family: 'comic', italic: true } });
    expect(fits[0]!.fontSize).toBeGreaterThan(14);
    expect(await page.evaluate(() => document.fonts.check('italic 700 20px "Overlay Comic Neue"'))).toBe(true);

    // Aucun pixel dessiné hors du contour de la bulle (ni rectangle qui déborde, ni glyphe qui sort), et tout le texte
    // coréen d'origine est recouvert (fond opaque ou nouveau texte).
    const report = await page.evaluate(
      async ({ polygon, imageUrl }) => {
        const canvas = document.querySelector('[data-manga-overlay]')!.shadowRoot!.querySelector('canvas.layer') as HTMLCanvasElement;
        const ctx = canvas.getContext('2d')!;
        const { width, height } = canvas;
        const layerData = ctx.getImageData(0, 0, width, height).data;
        const scale = width / (document.querySelector('#manga-page') as HTMLImageElement).clientWidth;
        const inside = (poly: Array<{ x: number; y: number }>, x: number, y: number): boolean => {
          let c = false;
          for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
            const a = poly[i]!;
            const b = poly[j]!;
            if (a.y > y !== b.y > y && x < ((b.x - a.x) * (y - a.y)) / (b.y - a.y) + a.x) c = !c;
          }
          return c;
        };
        let outside = 0;
        let painted = 0;
        for (let y = 0; y < height; y++) {
          for (let x = 0; x < width; x++) {
            if ((layerData[(y * width + x) * 4 + 3] ?? 0) < 16) continue;
            painted++;
            if (!inside(polygon, (x + 0.5) / scale, (y + 0.5) / scale)) outside++;
          }
        }
        // Encre d'origine : pixels sombres du PNG source situés à l'intérieur de la bulle (hors trait du contour).
        const bmp = await createImageBitmap(await (await fetch(imageUrl)).blob());
        const oc = document.createElement('canvas');
        oc.width = bmp.width;
        oc.height = bmp.height;
        const octx = oc.getContext('2d')!;
        octx.drawImage(bmp, 0, 0);
        const src = octx.getImageData(0, 0, bmp.width, bmp.height).data;
        const cx = polygon.reduce((s, p) => s + p.x, 0) / polygon.length;
        const cy = polygon.reduce((s, p) => s + p.y, 0) / polygon.length;
        const core = polygon.map((p) => ({ x: cx + (p.x - cx) * 0.8, y: cy + (p.y - cy) * 0.8 }));
        let ink = 0;
        let uncovered = 0;
        for (let y = 0; y < bmp.height; y++) {
          for (let x = 0; x < bmp.width; x++) {
            const o = (y * bmp.width + x) * 4;
            if ((src[o] ?? 255) > 90 || !inside(core, x + 0.5, y + 0.5)) continue;
            ink++;
            const lx = Math.min(width - 1, Math.round((x + 0.5) * scale));
            const ly = Math.min(height - 1, Math.round((y + 0.5) * scale));
            if ((layerData[(ly * width + lx) * 4 + 3] ?? 0) < 240) uncovered++;
          }
        }
        return { outside, painted, ink, uncovered };
      },
      { polygon: THOUGHT.polygon, imageUrl: new URL('overlay-ko-thought.png', pageUrl).href },
    );
    expect(report.painted).toBeGreaterThan(5000); // la bulle est bien nettoyée et lettrée
    expect(report.outside).toBe(0);
    expect(report.ink).toBeGreaterThan(300); // le coréen d'origine existe bien dans l'image...
    expect(report.uncovered).toBe(0); // ...et il est entièrement recouvert

    // Non-régression visuelle (tolérance de rendu des polices). La barre d'outils est masquée pour la capture.
    await page.evaluate(() => {
      const toolbar = document.querySelector('[data-manga-overlay]')!.shadowRoot!.querySelector('.toolbar') as HTMLElement;
      toolbar.style.display = 'none';
      window.scrollTo(0, 0);
    });
    const box = (await img.boundingBox())!;
    const clip = { x: box.x, y: box.y, width: box.width, height: box.height };
    await expect(page).toHaveScreenshot('overlay-ko-thought.png', { clip, maxDiffPixelRatio: 0.02, threshold: 0.2 });

    // Captures de la documentation (README, « Rendu superposé ») : OVERLAY_SHOTS=1 npm run e2e -w @manga/extension
    if (process.env['OVERLAY_SHOTS']) {
      mkdirSync(DOCS_DIR, { recursive: true });
      copyFileSync(join(FIXTURES_DIR, 'overlay-ko-thought.png'), join(DOCS_DIR, 'original.png'));
      writeFileSync(join(DOCS_DIR, 'apres.png'), await page.screenshot({ clip }));
      // Avant : rendu brut en rectangle (ancien overlay) : bloc opaque sur la bbox, police système, capitales, calque littéral.
      await page.evaluate(
        ({ bbox, text, w, h }) => {
          const host = document.querySelector('[data-manga-overlay]') as HTMLElement;
          host.style.display = 'none';
          const image = document.querySelector('#manga-page') as HTMLImageElement;
          const r = image.getBoundingClientRect();
          const el = document.createElement('div');
          el.id = 'legacy-overlay';
          el.textContent = text;
          el.style.cssText =
            `position:fixed;left:${r.left + (bbox.x / w) * r.width}px;top:${r.top + (bbox.y / h) * r.height}px;` +
            `width:${(bbox.width / w) * r.width}px;height:${(bbox.height / h) * r.height}px;box-sizing:border-box;padding:3px;` +
            'background:#fff;color:#111;border:1px solid #111;border-radius:10px;display:flex;align-items:center;justify-content:center;' +
            'text-align:center;font:600 28px/1.2 system-ui,"Segoe UI",sans-serif;overflow-wrap:anywhere;z-index:2147483647';
          document.body.append(el);
        },
        { bbox: THOUGHT.bbox, text: THOUGHT.literalFr, w: THOUGHT.width, h: THOUGHT.height },
      );
      writeFileSync(join(DOCS_DIR, 'avant.png'), await page.screenshot({ clip }));
    }
    await page.close();
  });

  test('mode éditeur : correction manuelle relettrée dans le contour, export PNG sans débordement, « texte trop long » (carte 267)', async () => {
    const page = await context.newPage();
    const thoughtUrl = new URL('thought.html', pageUrl).href;
    await page.goto(thoughtUrl);
    const srcUrl = await page.locator('#manga-page').evaluate((i) => (i as HTMLImageElement).currentSrc);
    const tabId = await tabIdOf(thoughtUrl);
    await sw.evaluate(
      async ({ tabId: id, srcUrl: url }) => {
        await chrome.scripting.executeScript({ target: { tabId: id }, files: ['content.js'] });
        await chrome.tabs.sendMessage(id, { type: 'translate-image', srcUrl: url });
      },
      { tabId, srcUrl },
    );
    await expect(page.locator('[data-manga-overlay] canvas.layer')).toHaveAttribute('data-state', 'ready');
    await page.locator('[data-manga-overlay] button.handle').click(); // barre repliée par défaut
    const editBtn = page.locator('[data-manga-overlay] button', { hasText: 'Mode éditeur' });
    await expect(editBtn).toBeEnabled();
    const [editor] = await Promise.all([context.waitForEvent('page'), editBtn.click()]);
    await expect(editor.locator('#export')).toBeEnabled();
    const text = editor.locator('#t-b0');
    const warning = editor.locator('#warn-b0');
    const preview = editor.locator('#preview');
    await expect(text).toHaveValue(THOUGHT.expectedFr);
    expect(await editor.evaluate(() => document.fonts.check('italic 700 20px "Overlay Comic Neue"'))).toBe(true);
    await expect(text).not.toHaveAttribute('aria-invalid', 'true');

    const exportPng = async (): Promise<Buffer> => {
      const [download] = await Promise.all([editor.waitForEvent('download'), editor.locator('#export').click()]);
      return readFileSync(await download.path());
    };
    const toDataUrl = (b: Buffer): string => `data:image/png;base64,${b.toString('base64')}`;
    const originalUrl = new URL('overlay-ko-thought.png', pageUrl).href;
    /** Lit le PNG exporté et le compare à l'image d'origine, pixel par pixel, par rapport au contour de la bulle. */
    const analyse = (exported: Buffer) =>
      page.evaluate(
        async ({ a, b, polygon }) => {
          const pixels = async (src: string) => {
            const bmp = await createImageBitmap(await (await fetch(src)).blob());
            const c = document.createElement('canvas');
            c.width = bmp.width;
            c.height = bmp.height;
            const ctx = c.getContext('2d')!;
            ctx.drawImage(bmp, 0, 0);
            return { width: bmp.width, height: bmp.height, data: ctx.getImageData(0, 0, bmp.width, bmp.height).data };
          };
          const [out, orig] = await Promise.all([pixels(a), pixels(b)]);
          const inside = (poly: Array<{ x: number; y: number }>, x: number, y: number): boolean => {
            let c = false;
            for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
              const p = poly[i]!;
              const q = poly[j]!;
              if (p.y > y !== q.y > y && x < ((q.x - p.x) * (y - p.y)) / (q.y - p.y) + p.x) c = !c;
            }
            return c;
          };
          const cx = polygon.reduce((s, p) => s + p.x, 0) / polygon.length;
          const cy = polygon.reduce((s, p) => s + p.y, 0) / polygon.length;
          const core = polygon.map((p) => ({ x: cx + (p.x - cx) * 0.8, y: cy + (p.y - cy) * 0.8 }));
          let outsideChanged = 0;
          let insideChanged = 0;
          let ink = 0;
          let inkLeft = 0;
          for (let y = 0; y < orig.height; y++) {
            for (let x = 0; x < orig.width; x++) {
              const o = (y * orig.width + x) * 4;
              const changed = [0, 1, 2].some((k) => Math.abs((out.data[o + k] ?? 0) - (orig.data[o + k] ?? 0)) > 8);
              if (!inside(polygon, x + 0.5, y + 0.5)) {
                if (changed) outsideChanged++;
                continue;
              }
              if (changed) insideChanged++;
              if (inside(core, x + 0.5, y + 0.5) && (orig.data[o] ?? 255) <= 90) {
                ink++;
                if ((out.data[o] ?? 0) <= 90) inkLeft++;
              }
            }
          }
          return { width: out.width, height: out.height, outsideChanged, insideChanged, ink, inkLeft };
        },
        { a: toDataUrl(exported), b: originalUrl, polygon: THOUGHT.polygon },
      );

    // 1. Correction manuelle : le texte est relettré immédiatement dans la forme, sans signal d'erreur.
    await text.fill('Hein ? Qu’est-ce que c’est que ça ?');
    await expect(text).not.toHaveAttribute('aria-invalid', 'true');
    await expect(preview).toHaveAttribute('data-overflow', '0');
    const corrected = await exportPng();
    expect([...corrected.subarray(0, 8)]).toEqual([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
    const a = await analyse(corrected);
    expect({ w: a.width, h: a.height }).toEqual({ w: THOUGHT.width, h: THOUGHT.height });
    expect(a.outsideChanged).toBe(0); // rien n'est dessiné hors du contour (ni rectangle, ni glyphe)
    expect(a.insideChanged).toBeGreaterThan(5000); // la bulle est nettoyée et lettrée
    if (process.env['EDITOR_SHOT_DIR']) {
      mkdirSync(process.env['EDITOR_SHOT_DIR'], { recursive: true });
      writeFileSync(join(process.env['EDITOR_SHOT_DIR'], 'editor-export-thought.png'), corrected);
    }

    // 2. Texte vidé : seul le nettoyage reste, tout le coréen d'origine a disparu.
    await text.fill('');
    await expect(preview).toHaveAttribute('data-overflow', '0');
    const cleaned = await analyse(await exportPng());
    expect(cleaned.outsideChanged).toBe(0);
    expect(cleaned.ink).toBeGreaterThan(300);
    expect(cleaned.inkLeft).toBe(0);

    // 3. Texte trop long : indicateur visuel accessible (aria-invalid + message lié), export toujours sans débordement.
    await text.fill('Je ne comprends vraiment rien à cette situation absurde et interminable, '.repeat(30));
    await expect(text).toHaveAttribute('aria-invalid', 'true');
    await expect(text).toHaveAttribute('aria-describedby', 'warn-b0');
    await expect(warning).toContainText('Texte trop long');
    await expect(preview).toHaveAttribute('data-overflow', '1');
    await expect(editor.locator('#bubble-list fieldset').first()).toHaveClass(/overflow/);

    // 4. Corrigé à nouveau : l'indicateur disparaît aussitôt.
    await text.fill('Hein ?');
    await expect(text).not.toHaveAttribute('aria-invalid', 'true');
    await expect(warning).toHaveText('');
    await expect(preview).toHaveAttribute('data-overflow', '0');
    await editor.close();
    await page.close();
  });

  test('workflow : relecture d’une page soumise (diff, validation, demande de modification, clavier, approbation)', async () => {
    const OWNER = 'traductrice@example.com';
    const asUser = async (email: string): Promise<(method: string, path: string, body?: unknown) => Promise<Response>> => {
      const auth = await fetch(`${apiUrl}/auth/token`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ email, password: PASSWORD }),
      });
      const { token } = (await auth.json()) as { token: string };
      return (method, path, body) =>
        fetch(`${apiUrl}${path}`, {
          method,
          headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json' },
          ...(body !== undefined ? { body: JSON.stringify(body) } : {}),
        });
    };
    const reg = await fetch(`${apiUrl}/auth/register`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ email: OWNER, password: PASSWORD, acceptTerms: true }),
    });
    expect(reg.status).toBe(201);
    // La propriétaire traduit et soumet ; l'utilisateur de l'extension est invité comme correcteur.
    const owner = await asUser(OWNER);
    const created = await owner('POST', '/series', { name: 'Série relecture', sourceLang: 'ja' });
    expect(created.status).toBe(201);
    const seriesId = ((await created.json()) as { series: { id: string } }).series.id;
    expect((await owner('POST', `/series/${seriesId}/members`, { email: EMAIL, role: 'proofreader' })).status).toBe(201);
    const pagePath = `/series/${seriesId}/chapters/ch-12/pages/0`;
    const submitted = [
      { sourceText: 'テスト', translatedText: 'Je suis très content de te voir ici.' },
      { sourceText: 'テスト', translatedText: 'On y va ensemble.' },
    ];
    expect((await owner('PUT', pagePath, { bubbles: submitted })).status).toBe(201);
    expect((await owner('POST', `${pagePath}/submit`, {})).status).toBe(200);

    const page = await context.newPage();
    await page.goto(pageUrl);
    const srcUrl = await page.locator('#manga-page').evaluate((i) => (i as HTMLImageElement).currentSrc);
    const tabId = await tabIdOf(pageUrl);
    await sw.evaluate(
      async ({ tabId: id, srcUrl: url }) => {
        await chrome.scripting.executeScript({ target: { tabId: id }, files: ['content.js'] });
        await chrome.tabs.sendMessage(id, { type: 'translate-image', srcUrl: url });
      },
      { tabId, srcUrl },
    );
    await expect(page.locator('[data-manga-overlay] .bubble')).toHaveCount(2);
    await page.locator('[data-manga-overlay] button.handle').click(); // barre repliée par défaut
    const [editor] = await Promise.all([
      context.waitForEvent('page'),
      page.locator('[data-manga-overlay] button', { hasText: 'Mode éditeur' }).click(),
    ]);
    await expect(editor.locator('#export')).toBeEnabled();
    const shots = process.env['WORKFLOW_SHOT_DIR'];
    if (shots) mkdirSync(shots, { recursive: true });
    const shot = async (name: string): Promise<void> => {
      if (shots) await editor.screenshot({ path: join(shots, name) });
    };
    const cards = editor.locator('#bubble-list fieldset');
    const pins = editor.locator('#pins .pin');

    // Avant le lien : éditeur local, statuts « traduit », progression 0/2, pas de relecture.
    await expect(editor.locator('#wf-context')).toBeVisible();
    await expect(cards.nth(0).locator('.chip')).toHaveText('Traduit');
    await expect(editor.locator('#progress-text')).toHaveText('0/2 bulles validées');
    await expect(pins).toHaveCount(2);
    await expect(editor.locator('#wf-approve')).toBeHidden();
    await shot('1-traducteur-local.png');

    // Lien vers la page de la série (dialogue), puis relecture : rôle, statut, chips « à relire ».
    await editor.locator('#wf-link-open').click();
    await expect(editor.locator('#wf-link-dialog')).toBeVisible();
    await editor.locator('#wf-series').selectOption({ label: 'Série relecture (Correcteur)' });
    await editor.locator('#wf-chapter').fill('ch-12');
    await editor.locator('#wf-page').fill('1');
    await editor.locator('#wf-link-form button[type="submit"]').click();
    await expect(editor.locator('#wf-link-dialog')).toBeHidden();
    await expect(editor.locator('#crumbs li')).toHaveText(['Série relecture', 'Chapitre ch-12', 'Page 1']);
    await expect(editor.locator('#wf-role')).toHaveText('Correcteur');
    await expect(editor.locator('#wf-page-status')).toHaveText('En relecture');
    await expect(cards.nth(0).locator('.chip')).toHaveText('À relire');
    await expect(editor.locator('#wf-approve')).toBeVisible();
    await expect(editor.locator('#wf-request_changes')).toBeVisible();
    await expect(editor.locator('#wf-submit')).toBeHidden();

    // Texte du serveur, puis corrections du relecteur : différence mot à mot par rapport au texte soumis.
    await editor.locator('#wf-load').click();
    await expect(editor.locator('#t-b0')).toHaveValue(submitted[0]!.translatedText);
    await expect(editor.locator('#bubble-list .diff:not([hidden])')).toHaveCount(0); // rien de modifié encore
    await editor.locator('#t-b0').fill('Je suis ravi de te voir ici !');
    const diff0 = cards.nth(0).locator('.diff');
    await expect(diff0).toBeVisible();
    await expect(diff0.locator('del')).toContainText(['très content']);
    await expect(diff0.locator('ins')).toContainText(['ravi']);
    await expect(cards.nth(1).locator('.diff')).toBeHidden();
    // Le champ s'ajuste à son contenu (autosize), sans barre de défilement interne.
    const [clientH, scrollH] = await editor.locator('#t-b0').evaluate((t) => [t.clientHeight, t.scrollHeight] as const);
    expect(scrollH).toBeLessThanOrEqual(clientH);
    await shot('2-relecteur-diff.png');

    // Repère <-> carte : cliquer le repère 2 sélectionne et focalise sa carte, et la sélection s'affiche sur la page.
    await pins.nth(1).click();
    await expect(cards.nth(1)).toBeFocused();
    await expect(cards.nth(1)).toHaveClass(/current/);
    await expect(pins.nth(1)).toHaveAttribute('aria-current', 'true');
    await expect(editor.locator('#selection')).toBeVisible();
    // j / k : bulle suivante / précédente (sans boucle).
    await editor.keyboard.press('k');
    await expect(cards.nth(0)).toBeFocused();
    await expect(pins.nth(0)).toHaveAttribute('aria-current', 'true');
    await expect(pins.nth(1)).not.toHaveAttribute('aria-current', 'true');
    await editor.keyboard.press('j');
    await expect(cards.nth(1)).toBeFocused();
    await editor.keyboard.press('j');
    await expect(cards.nth(1)).toBeFocused();
    // Dans un champ de saisie, j / k restent de la saisie ; Entrée ouvre la saisie, Échap la quitte.
    await editor.keyboard.press('Enter');
    await expect(editor.locator('#t-b1')).toBeFocused();
    await editor.keyboard.type('jk');
    await expect(editor.locator('#t-b1')).toHaveValue('On y va ensemble.jk');
    await editor.locator('#t-b1').fill('On y va ensemble.');
    await editor.keyboard.press('Escape');
    await expect(cards.nth(1)).toBeFocused();
    // Ctrl+Entrée valide la bulle (puis passe à la suivante : ici la dernière, on y reste).
    await editor.keyboard.press('Control+Enter');
    await expect(cards.nth(1).locator('.chip')).toHaveText('Validé');
    await expect(editor.locator('#progress-text')).toHaveText('1/2 bulles validées');
    await expect(editor.locator('#progress')).toHaveAttribute('aria-valuenow', '1');
    await expect(editor.locator('#progress')).toHaveAttribute('aria-valuemax', '2');
    await expect(pins.nth(1)).toHaveAttribute('data-status', 'validated');
    // La validation est enregistrée sur le serveur (page liée, rôle correcteur), pas seulement sur l'appareil.
    const pageId = ((await (await owner('GET', pagePath)).json()) as { page: { id: string } }).page.id;
    type ServerReview = { bubbleIndex: number; status: string; stale: boolean };
    const serverReviews = async (): Promise<ServerReview[]> =>
      ((await (await owner('GET', `/work-pages/${pageId}/bubble-reviews`)).json()) as { reviews: ServerReview[] }).reviews;
    await expect.poll(async () => (await serverReviews()).map((r) => [r.bubbleIndex, r.status, r.stale])).toEqual([[1, 'validated', false]]);

    // Demande de modification sur la bulle 1 : commentaire de bulle côté serveur, fil visible, bulle « à relire ».
    await cards.nth(0).getByRole('button', { name: 'Demander une modification' }).click();
    await editor.locator('#rq-b0').fill('« Ravi » est trop soutenu ici : plutôt « content ».');
    await cards.nth(0).getByRole('button', { name: 'Envoyer la demande' }).click();
    const thread0 = cards.nth(0).locator('.thread .msg');
    await expect(thread0).toHaveCount(1);
    await expect(thread0).toContainText('trop soutenu');
    await expect(cards.nth(0).locator('.chip')).toHaveText('À relire');
    await expect.poll(async () => (await serverReviews()).map((r) => [r.bubbleIndex, r.status])).toEqual([[0, 'changes_requested'], [1, 'validated']]);
    const hist = (await (await owner('GET', `${pagePath}/history`)).json()) as {
      history: Array<{ type: string; bubbleIndex: number | null; comment: string | null }>;
    };
    expect(hist.history.some((e) => e.type === 'comment' && e.bubbleIndex === 0 && e.comment?.includes('trop soutenu'))).toBe(true);
    // Commentaire libre sur la bulle 2.
    await editor.locator('#cm-b1').fill('RAS, validé.');
    await editor.locator('#cm-b1').press('Enter');
    await expect(cards.nth(1).locator('.thread .msg')).toContainText('RAS, validé.');

    // Dialogue des raccourcis : « ? » l'ouvre, Échap le ferme.
    await cards.nth(0).focus();
    await editor.keyboard.press('?');
    const help = editor.locator('#help-dialog');
    await expect(help).toBeVisible();
    await expect(help.locator('kbd', { hasText: 'Ctrl' }).first()).toBeVisible();
    await expect(help.locator('dd')).toContainText(['Bulle suivante', 'Bulle précédente']);
    await shot('3-raccourcis.png');
    await editor.keyboard.press('Escape');
    await expect(help).toBeHidden();

    // Enregistrer sur le serveur : la modification apparaît dans l'historique (frise) avec sa différence.
    await editor.locator('#wf-save').click();
    await expect(editor.locator('#wf-state')).toContainText('enregistrée sur le serveur');
    await editor.locator('#tab-history').click();
    await expect(editor.locator('#wf-history li').first()).toBeVisible();
    await expect(editor.locator('#wf-history li[data-type="bubble_edit"] del')).toContainText(['très content']);
    await expect(editor.locator('#wf-history li[data-type="comment"]', { hasText: 'trop soutenu' })).toHaveCount(1);
    await shot('4-historique.png');
    await editor.locator('#tab-bubbles').click();

    // Rechargement avant l'approbation : les validations viennent du serveur (rien de validé en local), et la bulle
    // 1, dont le texte est resté celui relu, reste « Validée » ; la bulle 0 garde sa demande de modification.
    await editor.reload();
    await expect(editor.locator('#wf-page-status')).toHaveText('En relecture');
    await expect(cards.nth(1).locator('.chip')).toHaveText('Validé');
    await expect(cards.nth(0).locator('.chip')).toHaveText('À relire');
    await expect(editor.locator('#progress-text')).toHaveText('1/2 bulles validées');
    const localReviewKeys = await editor.evaluate(async () =>
      Object.entries(await chrome.storage.local.get(null)).filter(
        ([k, v]) => k.startsWith('review:') && Object.keys((v as { validated: object }).validated).length > 0,
      ),
    );
    expect(localReviewKeys).toEqual([]);
    // Modifier le texte d'une bulle validée retire sa validation (la revue serveur devient périmée).
    await editor.locator('#t-b1').fill('On y va ensemble !');
    await expect(cards.nth(1).locator('.chip')).not.toHaveText('Validé');
    await editor.locator('#t-b1').fill('On y va ensemble.');
    await expect(cards.nth(1).locator('.chip')).toHaveText('Validé');

    // Approuver : la page passe en « Approuvée », toutes les bulles sont validées.
    await editor.locator('#wf-approve').click();
    await expect(editor.locator('#wf-page-status')).toHaveText('Approuvée');
    await expect(editor.locator('#progress-text')).toHaveText('2/2 bulles validées');
    await expect(editor.locator('#wf-approve')).toBeHidden();
    const final = (await (await owner('GET', pagePath)).json()) as { page: { status: string; bubbles: Array<{ translatedText: string }> } };
    expect(final.page.status).toBe('approved');
    expect(final.page.bubbles[0]?.translatedText).toBe('Je suis ravi de te voir ici !');
    // Approuver la page valide toutes les bulles côté serveur.
    expect((await serverReviews()).map((r) => [r.bubbleIndex, r.status, r.stale])).toEqual([[0, 'validated', false], [1, 'validated', false]]);
    await editor.locator('#tab-history').click();
    await expect(editor.locator('#wf-history li').first()).toContainText('En relecture → Approuvée');
    await editor.locator('#tab-bubbles').click();

    // Mode sombre et petites largeurs : aucune coupure horizontale, panneau toujours accessible.
    await editor.emulateMedia({ colorScheme: 'dark' });
    await editor.waitForTimeout(400); // fin des transitions de couleur
    await shot('5-mode-sombre.png');
    await editor.emulateMedia({ colorScheme: 'light' });
    for (const width of [1024, 768]) {
      await editor.setViewportSize({ width, height: 800 });
      const overflowX = await editor.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
      expect(overflowX, `débordement horizontal à ${width}px`).toBeLessThanOrEqual(0);
      await expect(editor.locator('#export')).toBeInViewport();
      await expect(cards.first()).toBeVisible();
      if (width === 768) await shot('6-largeur-768.png');
    }
    await editor.setViewportSize({ width: 1440, height: 900 });

    // Rechargement : le lien de page est conservé et l'état serveur relu.
    await editor.reload();
    await expect(editor.locator('#wf-page-status')).toHaveText('Approuvée');
    await expect(editor.locator('#progress-text')).toHaveText('2/2 bulles validées');
    await editor.close();
    await page.close();
  });

  test('« Ma clé Anthropic » : clé enregistrée dans la popup, envoyée avec la traduction, aucune page décomptée', async () => {
    const KEY = `sk-ant-api03-${'e2e'.repeat(14)}`;
    const popup = await openPopup();
    await expect(popup.locator('#key-view')).toBeVisible();
    await expect(popup.locator('#key-status')).toContainText('Aucune clé');
    // Clé mal formée : refusée sans être enregistrée.
    await popup.locator('#anthropic-key').fill('sk-proj-pas-une-cle');
    await popup.locator('#key-form button').click();
    await expect(popup.locator('#message')).toContainText('sk-ant-');
    await popup.locator('#anthropic-key').fill(KEY);
    await popup.locator('#key-form button').click();
    await expect(popup.locator('#message')).toHaveText('Clé Anthropic enregistrée.');
    await expect(popup.locator('#key-status')).toHaveText(`Clé enregistrée : sk-ant-…${KEY.slice(-4)}`);
    await expect(popup.locator('#anthropic-key')).toHaveValue('');
    await expect(popup.locator('#quota')).toContainText('votre clé Anthropic');
    await popup.locator('summary').click();
    await popup.locator('#clear-cache').click(); // page déjà traduite plus haut : on force un nouvel appel
    await expect(popup.locator('#message')).toContainText('Cache local vidé');
    await popup.close();

    const usedBefore = await usedPages();
    const page = await context.newPage();
    await page.goto(pageUrl);
    const srcUrl = await page.locator('#manga-page').evaluate((i) => (i as HTMLImageElement).currentSrc);
    const tabId = await tabIdOf(pageUrl);
    await sw.evaluate(
      async ({ tabId: id, srcUrl: url }) => {
        await chrome.scripting.executeScript({ target: { tabId: id }, files: ['content.js'] });
        await chrome.tabs.sendMessage(id, { type: 'translate-image', srcUrl: url });
      },
      { tabId, srcUrl },
    );
    await expect(page.locator('[data-manga-overlay] .bubble')).toHaveCount(2);
    expect(lastAnthropicKey).toBe(KEY);
    expect(await usedPages()).toBe(usedBefore);
    // La clé n'atteint jamais la page web ni le content script.
    expect(await page.content()).not.toContain(KEY);
    await page.close();

    const again = await openPopup();
    await again.locator('#remove-key').click();
    await expect(again.locator('#message')).toHaveText('Clé Anthropic retirée de ce navigateur.');
    await expect(again.locator('#key-status')).toContainText('Aucune clé');
    expect(await sw.evaluate(async () => (await chrome.storage.local.get('anthropicKey'))['anthropicKey'])).toBeUndefined();
    await again.close();
  });

  test('sans connexion, l’overlay affiche un message au lieu d’échouer silencieusement', async () => {
    const popup = await openPopup();
    await popup.locator('#logout').click();
    await expect(popup.locator('#login-view')).toBeVisible();
    await popup.close();

    const page = await context.newPage();
    await page.goto(pageUrl);
    const srcUrl = await page.locator('#manga-page').evaluate((i) => (i as HTMLImageElement).currentSrc);
    const tabId = await tabIdOf(pageUrl);
    await sw.evaluate(
      async ({ tabId: id, srcUrl: url }) => {
        await chrome.scripting.executeScript({ target: { tabId: id }, files: ['content.js'] });
        await chrome.tabs.sendMessage(id, { type: 'translate-image', srcUrl: url });
      },
      { tabId, srcUrl },
    );
    await expect(page.locator('[data-manga-overlay] .status')).toContainText('Connectez-vous');
    await page.close();
  });
});
