import { createServer } from 'node:http';
import type { Server } from 'node:http';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { crc32, deflateSync } from 'node:zlib';
import type { AddressInfo } from 'node:net';
import { chromium, expect, test } from '@playwright/test';
import type { BrowserContext, Locator, Page, Worker } from '@playwright/test';
import type { FastifyInstance } from 'fastify';
import type { PipelineResult, TranslationPipeline } from '@manga/pipeline';
import { buildApp } from '../../api/src/app.js';
import { loadConfig } from '../../api/src/config.js';
import { MemoryStore } from '../../api/src/repositories/memory.js';

/**
 * Expérience de lecture : « Traduire toute la page » pose un bandeau, parcourt le chapitre (images chargées au
 * défilement), attend que tout soit traduit, revient au début, souhaite bonne lecture et s'enlève.
 */
const EXTENSION_PATH = fileURLToPath(new URL('../dist', import.meta.url));
const CHAPTER_HTML = readFileSync(new URL('../test-page/chapter.html', import.meta.url));
const PASSWORD = 'correct-horse-battery';

/** PNG uni ; la hauteur (1200 + rang) dit au pipeline de quelle page il s'agit. */
function solidPng(width: number, height: number, rgb: readonly [number, number, number]): Buffer {
  const row = Buffer.alloc(1 + width * 3);
  for (let x = 0; x < width; x++) row.set(rgb, 1 + x * 3);
  const chunk = (type: string, data: Buffer): Buffer => {
    const body = Buffer.concat([Buffer.from(type), data]);
    const out = Buffer.alloc(body.length + 8);
    out.writeUInt32BE(data.length, 0);
    body.copy(out, 4);
    out.writeUInt32BE(crc32(body), body.length + 4);
    return out;
  };
  const head = Buffer.alloc(13);
  head.writeUInt32BE(width, 0);
  head.writeUInt32BE(height, 4);
  head.set([8, 2, 0, 0, 0], 8);
  const pixels = deflateSync(Buffer.concat(Array.from({ length: height }, () => row)));
  return Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), chunk('IHDR', head), chunk('IDAT', pixels), chunk('IEND', Buffer.alloc(0))]);
}

/** Pages reçues par le pipeline, dans l'ordre d'arrivée. */
let received: number[] = [];
/** Page dont la traduction échoue, et porte fermée tant que `gate` n'est pas ouverte. */
let failing: number | undefined;
let gate: Promise<void> | undefined;

const pipeline: TranslationPipeline = {
  async processPage(page): Promise<PipelineResult> {
    const rank = page.height - 1200;
    received.push(rank);
    await gate;
    await new Promise((r) => setTimeout(r, 120));
    if (rank === failing) throw new Error('panne simulée');
    return {
      pageIndex: page.index,
      bubbles: [{ id: 'b', bbox: { x: 100, y: 100, width: 400, height: 200 }, readingOrder: 0 }],
      ocr: [{ bubbleId: 'b', text: 'テスト', sourceLang: 'ja' as const, confidence: 1 }],
      translations: [{ bubbleId: 'b', text: `Page ${rank}`, targetLang: 'fr' as const }],
      output: page,
    };
  },
  processChapter: () => Promise.reject(new Error('unused')),
};

let api: FastifyInstance;
let apiUrl: string;
let accounts = 0;
let pageServer: Server;
let origin: string;
let context: BrowserContext;
let userDataDir: string;
let sw: Worker;
let extensionId: string;

test.beforeAll(async () => {
  api = await buildApp({
    config: loadConfig({ NODE_ENV: 'test', SESSION_SECRET: 'r'.repeat(40), AUTH_RATE_LIMIT_MAX: '1000' }),
    store: new MemoryStore(),
    pipelineFactory: () => pipeline,
  });
  await api.listen({ host: '127.0.0.1', port: 0 });
  apiUrl = `http://localhost:${(api.server.address() as AddressInfo).port}`;
  pageServer = createServer((req, res) => {
    const name = new URL(req.url ?? '/', 'http://x').pathname.slice(1);
    if (name === 'chapter.html') return void res.writeHead(200, { 'content-type': 'text/html; charset=utf-8' }).end(CHAPTER_HTML);
    if (name === 'chapter-waiting.png') return void res.writeHead(200, { 'content-type': 'image/png' }).end(solidPng(300, 300, [60, 60, 60]));
    const rank = /^chapter-(\d+)\.png$/.exec(name)?.[1];
    if (rank === undefined) return void res.writeHead(404).end();
    const i = Number(rank);
    res.writeHead(200, { 'content-type': 'image/png' }).end(solidPng(800, 1200 + i, [90 + ((i * 37) % 150), 200, 255 - ((i * 53) % 150)]));
  });
  await new Promise<void>((r) => pageServer.listen(0, '127.0.0.1', r));
  origin = `http://localhost:${(pageServer.address() as AddressInfo).port}`;

  userDataDir = mkdtempSync(join(tmpdir(), 'manga-reading-'));
  context = await chromium.launchPersistentContext(userDataDir, {
    ...(process.env['PW_CHROMIUM_PATH'] ? { executablePath: process.env['PW_CHROMIUM_PATH'] } : { channel: 'chromium' as const }),
    headless: true,
    locale: 'fr-FR',
    viewport: { width: 1280, height: 720 },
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

test.beforeEach(async () => {
  received = [];
  failing = undefined;
  gate = undefined;
  // Un compte neuf par test : le plan gratuit ne donne que 10 pages.
  const email = `reading-${++accounts}@example.com`;
  const post = (path: string, body: unknown): Promise<Response> =>
    fetch(`${apiUrl}${path}`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) });
  expect((await post('/auth/register', { email, password: PASSWORD, acceptTerms: true })).status).toBe(201);
  const { token } = (await (await post('/auth/token', { email, password: PASSWORD })).json()) as { token: string };
  await sw.evaluate(
    async (s) => {
      await chrome.storage.local.set({ apiUrl: s.apiUrl, targetLang: 'fr' });
      await chrome.storage.session.set({ token: s.token, email: s.email });
    },
    { apiUrl, token, email },
  );
  // Cache local vidé : chaque test repart de zéro (mêmes images d'un test à l'autre).
  const popup = await context.newPage();
  await popup.goto(`chrome-extension://${extensionId}/popup.html`);
  await popup.locator('summary').click();
  await popup.locator('#clear-cache').click();
  await expect(popup.locator('#message')).toContainText('Cache local vidé');
  await popup.close();
});

/** Ouvre le chapitre et clique sur « Traduire toute la page » dans la popup. */
async function open(query: string): Promise<{ page: Page; veil: Locator }> {
  const page = await context.newPage();
  const url = `${origin}/chapter.html?${query}`;
  await page.goto(url);
  await launch(page);
  return { page, veil: page.locator('[data-manga-veil]') };
}

async function launch(page: Page): Promise<void> {
  const tabId = await sw.evaluate(async (u) => (await chrome.tabs.query({ url: u }))[0]?.id ?? -1, page.url());
  const popup = await context.newPage();
  await popup.goto(`chrome-extension://${extensionId}/popup.html?tabId=${tabId}`);
  const closed = popup.waitForEvent('close');
  await popup.locator('#translate-all').click();
  await closed;
  await page.bringToFront();
}

const scrollY = (page: Page): Promise<number> => page.evaluate(() => window.scrollY);
const bubbles = (page: Page): Locator => page.locator('[data-manga-overlay] .bubble');
/** Écart (px) entre une image et sa traduction, mesuré dans la même tâche que le défilement : ce que voit le lecteur. */
const driftAfterScroll = (page: Page): Promise<number[]> =>
  page.evaluate(() =>
    [40, 300, 555.5, 1500].map((top) => {
      window.scrollTo({ top, behavior: 'instant' });
      const layers = [...document.querySelectorAll<HTMLElement>('[data-manga-overlay]')].filter((h) => h.style.display !== 'none');
      const gaps = [...document.querySelectorAll('img.page')].map((i) => i.getBoundingClientRect().top);
      if (layers.length === 0) return Infinity;
      return Math.max(...layers.map((l) => Math.min(...gaps.map((g) => Math.abs(g - l.getBoundingClientRect().top)))));
    }),
  );
const panel = (page: Page): Locator => page.locator('[data-manga-batch] .panel');

/**
 * Lit le chapitre comme un lecteur : chaque page attendue montre sa traduction quand elle arrive à l'écran, et aucune
 * autre n'en a. Sans défiler, le compte dépendait du hasard : les textes d'une page loin de l'écran ne sont posés qu'à son
 * approche, donc ceux d'une traduction arrivée après le passage du parcours manquaient.
 */
async function expectReadable(page: Page, ranks: readonly number[]): Promise<void> {
  for (const rank of ranks) {
    await page.locator(`#page-${rank}`).evaluate((el) => el.scrollIntoView({ block: 'start', behavior: 'instant' }));
    await expect(bubbles(page).filter({ hasText: new RegExp(`^Page ${rank}$`) })).toBeVisible();
  }
  await page.evaluate(() => window.scrollTo({ top: document.documentElement.scrollHeight, behavior: 'instant' }));
  await expect(bubbles(page)).toHaveCount(ranks.length);
}

test('le bandeau cache la page, tout le chapitre se traduit sans défiler, puis retour au début et bonne lecture', async () => {
  let openGate = (): void => undefined;
  gate = new Promise((r) => (openGate = r));
  const { page, veil } = await open('n=8');
  await expect(veil.locator('.title')).toHaveText('Traduction en cours');
  await expect(veil.getByRole('dialog')).toBeVisible();
  await expect(veil.getByRole('progressbar')).toHaveAttribute('aria-valuenow', /^\d+$/);
  // La page derrière est floutée, et tout l'écran appartient au bandeau.
  expect(await veil.locator('.scrim').evaluate((el) => getComputedStyle(el).backdropFilter)).toContain('blur(28px)');
  const covered = await page.evaluate(() =>
    [[5, 5], [640, 360], [1200, 700]].every(([x, y]) => document.elementFromPoint(x!, y!)?.hasAttribute('data-manga-veil')),
  );
  expect(covered).toBe(true);
  // Les touches ne vont pas au site (flèches = chapitre suivant chez certains lecteurs).
  await page.keyboard.press('ArrowRight');
  await page.keyboard.press('Space');
  expect(await page.evaluate(() => (window as unknown as { keysSeen: string[] }).keysSeen)).toEqual([]);
  openGate();

  await expect(veil.locator('.title')).toHaveText('Bonne lecture !', { timeout: 40_000 });
  await expect(veil.getByRole('progressbar')).toHaveCount(0);
  // Au moment où le bandeau s'enlève, le lecteur est au début, sous l'en-tête du site.
  const first = (await page.locator('#page-1').boundingBox())!;
  expect(first.y).toBeGreaterThanOrEqual(56);
  expect(first.y).toBeLessThan(120);
  await expect(veil).toHaveCount(0);

  // Chaque page traduite une fois, dans l'ordre de lecture à une place près, jamais l'image d'attente du site.
  expect([...received].sort((a, b) => a - b)).toEqual([1, 2, 3, 4, 5, 6, 7, 8]);
  await expect(page.locator('[data-manga-overlay]')).toHaveCount(8);
  await expect(bubbles(page).first()).toHaveText('Page 1');
  // Pas de panneau dans le coin : la lecture commence sur une page nette.
  await page.waitForTimeout(2500);
  await expect(panel(page)).toHaveCount(0);
  // Pendant le défilement, la traduction reste collée à son image (le texte d'origine ne réapparaît pas).
  for (const gap of await driftAfterScroll(page)) expect(gap).toBeLessThan(0.1);
  // Le bouton de la traduction reste à l'écran quand le haut de l'image en est sorti.
  await page.evaluate(() => window.scrollTo({ top: 500, behavior: 'instant' }));
  const handle = (await page.locator('[data-manga-overlay] button.handle').first().boundingBox())!;
  expect(handle.y).toBeGreaterThanOrEqual(0);
  expect(handle.y).toBeLessThan(12);

  // Relancé : tout vient du cache, le bandeau passe vite et rien n'est renvoyé au serveur.
  await launch(page);
  await expect(veil.locator('.title')).toHaveText('Bonne lecture !', { timeout: 30_000 });
  await expect(veil).toHaveCount(0);
  expect(received).toHaveLength(8);
  await page.close();
});

test('lecteur dans un conteneur défilant : même parcours, et la page ne s’agrandit pas', async () => {
  const { page, veil } = await open('n=4&box=1');
  await expect(veil.locator('.title')).toHaveText('Bonne lecture !', { timeout: 40_000 });
  await expect(veil).toHaveCount(0);
  await expect(page.locator('[data-manga-overlay]')).toHaveCount(4);
  const state = await page.evaluate(async () => {
    const main = document.querySelector('main')!;
    const start = main.scrollTop;
    main.scrollTo({ top: 1200, behavior: 'instant' });
    await new Promise((r) => setTimeout(r, 200));
    const image = document.querySelector('#page-2')!.getBoundingClientRect();
    const tops = [...document.querySelectorAll<HTMLElement>('[data-manga-overlay]')].map((h) => h.getBoundingClientRect().top);
    return { start, gap: Math.min(...tops.map((t) => Math.abs(t - image.top))), grown: document.documentElement.scrollHeight - innerHeight };
  });
  expect(state.start).toBeLessThan(60);
  expect(state.gap).toBeLessThan(1);
  expect(state.grown).toBe(0);
  await page.close();
});

test('quota épuisé en route : le bandeau le dit et laisse lire ce qui est traduit', async () => {
  const { page, veil } = await open('n=12');
  await expect(veil.locator('.title')).toHaveText('Traduction interrompue', { timeout: 40_000 });
  await expect(veil.locator('.note')).toContainText('Quota de pages épuisé');
  await veil.getByRole('button', { name: 'Lire ce qui est traduit' }).click();
  await expect(veil).toHaveCount(0);
  await expectReadable(page, [1, 2, 3, 4, 5, 6, 7, 8, 9, 10]);
  await page.close();
});

test('site qui vide les images loin de l’écran : elles sont rappelées une à une, le chapitre est complet', async () => {
  const { page, veil } = await open('n=7&unload=1');
  await expect(veil.locator('.title')).toHaveText('Bonne lecture !', { timeout: 60_000 });
  await expect(veil.locator('.note')).toHaveText('');
  await expect(veil).toHaveCount(0);
  expect([...new Set(received)].sort((a, b) => a - b)).toEqual([1, 2, 3, 4, 5, 6, 7]);
  await page.close();
});

test('une image cassée et une traduction en échec ne retiennent pas le lecteur', async () => {
  failing = 3;
  const { page, veil } = await open('n=6&broken=5');
  await expect(veil.locator('.title')).toHaveText('Bonne lecture !', { timeout: 60_000 });
  await expect(veil.locator('.note')).toHaveText('1 image est restée dans sa langue d’origine.');
  await expect(veil).toHaveCount(0);
  await expectReadable(page, [1, 2, 4, 6]);
  await page.close();
});

test('« Lire sans attendre » rend la page tout de suite, où le lecteur l’avait laissée ; la traduction continue', async () => {
  let openGate = (): void => undefined;
  gate = new Promise((r) => (openGate = r));
  const page = await context.newPage();
  await page.goto(`${origin}/chapter.html?n=5`);
  await page.evaluate(() => window.scrollTo(0, 300));
  await launch(page);
  const veil = page.locator('[data-manga-veil]');
  await expect(veil.locator('.title')).toHaveText('Traduction en cours');
  await expect.poll(() => scrollY(page), { timeout: 15_000 }).toBeGreaterThan(900); // le parcours est en route
  await page.keyboard.press('Tab');
  await page.keyboard.press('Enter');
  await expect(veil).toHaveCount(0);
  expect(await scrollY(page)).toBe(300);
  await expect(panel(page)).toContainText('Traduction de la page');
  openGate();
  await expect(bubbles(page).first()).toHaveText('Page 1');
  await page.close();
});

test('sans connexion : le bandeau explique pourquoi au lieu de souhaiter bonne lecture', async () => {
  const session = await sw.evaluate(async () => {
    const s = await chrome.storage.session.get('token');
    await chrome.storage.session.remove('token');
    return s;
  });
  const page = await context.newPage();
  await page.goto(`${origin}/chapter.html?n=5`);
  await sw.evaluate(async (u) => {
    const id = (await chrome.tabs.query({ url: u }))[0]!.id!;
    await chrome.scripting.executeScript({ target: { tabId: id }, files: ['content.js'] });
    await chrome.tabs.sendMessage(id, { type: 'translate-all' });
  }, page.url());
  const veil = page.locator('[data-manga-veil]');
  await expect(veil.locator('.title')).toHaveText('Traduction impossible', { timeout: 20_000 });
  await expect(veil.locator('.note')).toContainText('Connectez-vous');
  await veil.getByRole('button', { name: 'Fermer' }).click();
  await expect(veil).toHaveCount(0);
  expect(received).toEqual([]);
  await sw.evaluate(async (s) => chrome.storage.session.set(s), session);
  await page.close();
});
