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

/** Pipeline déterministe : deux bulles aux positions connues (le pipeline factice de l'API varie avec l'image). */
let pipelineCalls = 0;
/** Dernière page reçue par le pipeline : ce que l'API a réellement reçu de l'extension (dimensions, type, octets). */
let lastPage: { width: number; height: number; mediaType: string; bytes: number } | undefined;
const fixedPipeline: TranslationPipeline = {
  processPage(page): Promise<PipelineResult> {
    pipelineCalls++;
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
    pipelineFactory: () => fixedPipeline,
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
    for (const dir of [TEST_PAGE_DIR, FIXTURES_DIR]) {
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
    args: [`--disable-extensions-except=${EXTENSION_PATH}`, `--load-extension=${EXTENSION_PATH}`],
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

async function tabIdOf(url: string): Promise<number> {
  return sw.evaluate(async (u) => {
    const tabs = await chrome.tabs.query({ url: u });
    const id = tabs[0]?.id;
    if (id === undefined) throw new Error('onglet introuvable');
    return id;
  }, url);
}

async function startSelectionFromPopup(page: Page): Promise<void> {
  const tabId = await tabIdOf(pageUrl);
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

    // Masquer / afficher.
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
    await expect(page.locator('[data-manga-overlay] .status')).toContainText('depuis le cache local');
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
    // Taille de police et bbox par champs numériques.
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
    await editor.waitForTimeout(500);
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
