import { createServer } from 'node:http';
import type { Server, ServerResponse } from 'node:http';
import { copyFileSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import type { AddressInfo } from 'node:net';
import { chromium, expect, test } from '@playwright/test';
import type { BrowserContext, Page, Worker } from '@playwright/test';
import type { FastifyInstance } from 'fastify';
import { buildApp } from '../apps/api/src/app.js';
import { loadConfig } from '../apps/api/src/config.js';
import { MemoryStore } from '../apps/api/src/repositories/memory.js';
import { DEMO_PAGES, TRIAL_VERDICT, createReplayPipeline, recordedTranslations } from './replay-pipeline.js';
import type { ReplayPipeline } from './replay-pipeline.js';

/**
 * Démo de Lumiraw : parcours du site et de l'extension, avec vidéo (1280×720) et captures nommées.
 * Aucun appel IA ni Stripe réel : l'extension reçoit les vrais résultats Claude enregistrés dans le dépôt, rejoués sans
 * appel (demo/replay-pipeline.ts), et l'API du site est simulée.
 * Sorties : demo/output/{screenshots,videos-site,videos-extension,exports}.
 */
const OUT = fileURLToPath(new URL('./output', import.meta.url));
const SHOTS = join(OUT, 'screenshots');
const VIDEOS_EXT = join(OUT, 'videos-extension');
const EXPORTS = join(OUT, 'exports');
const EXTENSION_PATH = fileURLToPath(new URL('../apps/extension/dist', import.meta.url));
const DEMO_PAGE_DIR = fileURLToPath(new URL('./test-page', import.meta.url));
const VIEWPORT = { width: 1280, height: 720 };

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
const OWNER_EMAIL = 'owner@example.com';
const PROOFREADER_EMAIL = 'proofreader@example.com';
const BETA_LANGUAGE_TERM = 'bêta';
/** Terme du glossaire de l'essai « mémoire de série » (verdict enregistré). */
const GLOSSARY = TRIAL_VERDICT.terms[0];

test.describe('extension', () => {
  test.describe.configure({ mode: 'serial' });

  let api: FastifyInstance;
  let store: MemoryStore;
  let replay: ReplayPipeline;
  let apiUrl: string;
  let pageServer: Server;
  let origin: string;
  let context: BrowserContext;
  let userDataDir: string;
  let sw: Worker;
  let extensionId: string;
  const opened: Array<{ at: number; page: Page }> = [];

  /** Page de test de démo : une des images CC0 du dépôt, affichée à côté d'un court descriptif. */
  const demoUrl = (name: string, to = 'fr'): string => `${origin}/?p=${name}&to=${to}`;

  const json = (res: ServerResponse, body: unknown): void => void res.writeHead(200, { 'content-type': 'application/json' }).end(JSON.stringify(body));

  test.beforeAll(async () => {
    replay = createReplayPipeline();
    store = new MemoryStore();
    api = await buildApp({
      config: loadConfig({ NODE_ENV: 'test', SESSION_SECRET: 'd'.repeat(40), AUTH_RATE_LIMIT_MAX: '1000' }),
      store,
      // Aucun appel IA : les résultats Claude enregistrés dans le dépôt sont rejoués tels quels.
      pipelineFactory: () => replay,
    });
    await api.listen({ host: '127.0.0.1', port: 0 });
    apiUrl = `http://localhost:${(api.server.address() as AddressInfo).port}`;
    const reg = await fetch(`${apiUrl}/auth/register`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ email: EMAIL, password: PASSWORD, acceptTerms: true }),
    });
    expect(reg.status).toBe(201);

    const files = new Map(DEMO_PAGES.map((p) => [p.name, p.file]));
    pageServer = createServer((req, res) => {
      const path = (req.url ?? '/').split('?')[0] ?? '/';
      try {
        if (path === '/' || path === '/index.html') {
          return void res.writeHead(200, { 'content-type': 'text/html; charset=utf-8' }).end(readFileSync(join(DEMO_PAGE_DIR, 'index.html')));
        }
        if (path === '/catalog.json') {
          return json(res, DEMO_PAGES.map(({ name, sourceLang, chapterId }) => ({ name, sourceLang, ...(chapterId ? { chapterId } : {}) })));
        }
        if (path === '/verdict.json') return json(res, TRIAL_VERDICT);
        const m = /^\/img\/([\w-]+)\.png$/.exec(path);
        const file = m?.[1] ? files.get(m[1]) : undefined;
        if (file) return void res.writeHead(200, { 'content-type': 'image/png' }).end(readFileSync(file));
        res.writeHead(404).end();
      } catch {
        res.writeHead(500).end();
      }
    });
    await new Promise<void>((r) => pageServer.listen(0, '127.0.0.1', r));
    origin = `http://localhost:${(pageServer.address() as AddressInfo).port}`;

    userDataDir = mkdtempSync(join(tmpdir(), 'manga-demo-'));
    // channel 'chromium' = nouveau mode headless (le headless shell historique ne charge pas les extensions).
    context = await chromium.launchPersistentContext(userDataDir, {
      ...(process.env['PW_CHROMIUM_PATH'] ? { executablePath: process.env['PW_CHROMIUM_PATH'] } : { channel: 'chromium' as const }),
      headless: true,
      viewport: VIEWPORT,
      recordVideo: { dir: VIDEOS_EXT, size: VIEWPORT },
      args: [`--disable-extensions-except=${EXTENSION_PATH}`, `--load-extension=${EXTENSION_PATH}`],
    });
    context.on('page', (p) => opened.push({ at: Date.now(), page: p }));
    sw = context.serviceWorkers()[0] ?? (await context.waitForEvent('serviceworker'));
    extensionId = new URL(sw.url()).host;
  });

  test.afterAll(async () => {
    await context?.close(); // finalise les vidéos
    // Ordre chronologique des onglets, lu par `npm run demo:video` pour assembler la vidéo unique.
    const manifest: Array<{ file: string; startedAt: number }> = [];
    for (const { at, page } of opened) {
      const path = await page.video()?.path().catch(() => undefined);
      if (path) manifest.push({ file: path, startedAt: at });
    }
    writeFileSync(join(VIDEOS_EXT, 'manifest.json'), JSON.stringify(manifest.sort((a, b) => a.startedAt - b.startedAt), null, 2));
    pageServer?.close();
    await api?.close();
    if (userDataDir) rmSync(userDataDir, { recursive: true, force: true });
  });

  const tabIdOf = (urlPattern: string): Promise<number> =>
    sw.evaluate(async (u) => {
      const tabs = await chrome.tabs.query({ url: u });
      const id = tabs[0]?.id;
      if (id === undefined) throw new Error('onglet introuvable');
      return id;
    }, urlPattern);

  /**
   * Équivalent exact du clic sur « Traduire cette image » du menu contextuel : le menu natif n'est pas pilotable par
   * Playwright, on rejoue donc ce que fait le gestionnaire `chrome.contextMenus.onClicked` du service worker
   * (apps/extension/src/background.ts) : injection du content script dans le frame 0, puis le même message
   * `{ type: 'translate-image', srcUrl }`.
   */
  const contextMenuTranslate = async (page: Page): Promise<void> => {
    const srcUrl = await page.locator('#manga-page').evaluate((i) => (i as HTMLImageElement).currentSrc);
    const tabId = await tabIdOf(`${origin}/*`);
    await sw.evaluate(
      async ({ tabId: id, srcUrl: url }) => {
        await chrome.scripting.executeScript({ target: { tabId: id, frameIds: [0] }, files: ['content.js'] });
        await chrome.tabs.sendMessage(id, { type: 'translate-image', srcUrl: url }, { frameId: 0 });
      },
      { tabId, srcUrl },
    );
  };

  /** Légende honnête affichée dans la page : ce qui est joué à la place du menu natif. */
  const captionMenu = (page: Page): Promise<void> =>
    page.evaluate(() => {
      const el = document.createElement('div');
      el.id = 'demo-caption';
      el.textContent =
        'Clic droit › « Traduire cette image » : menu natif non pilotable ici, le même message que son gestionnaire est envoyé';
      el.setAttribute(
        'style',
        'position:fixed;right:24px;top:20px;max-width:360px;padding:8px 12px;background:#1a1a1a;color:#fff;font:600 13px/1.35 system-ui;border-radius:6px;z-index:2147483000',
      );
      document.body.append(el);
    });

  const openDemoPage = async (name: string, to = 'fr'): Promise<Page> => {
    const page = await context.newPage();
    await page.goto(demoUrl(name, to));
    await expect(page.locator('#manga-page')).toBeVisible();
    await expect.poll(() => page.locator('#manga-page').evaluate((i) => (i as HTMLImageElement).naturalWidth)).toBeGreaterThan(0);
    return page;
  };

  /** Traduit la page par le chemin du menu contextuel et vérifie que l'overlay affiche EXACTEMENT le résultat enregistré. */
  const translateAndCheck = async (page: Page, name: string, lang: string, withCaption = true): Promise<string[]> => {
    const expected = recordedTranslations(name, lang);
    if (withCaption) {
      await page.locator('#manga-page').click({ button: 'right' }); // clic droit réel (le menu natif n'apparaît pas en headless)
      await captionMenu(page);
      await pause(page, 1200);
    }
    await contextMenuTranslate(page);
    const bubbles = page.locator('[data-manga-overlay] .bubble');
    await expect(bubbles).toHaveCount(expected.length);
    await expect(page.locator('[data-manga-overlay] canvas.layer')).toHaveAttribute('data-state', /ready|fallback/);
    expect(await bubbles.allTextContents()).toEqual(expected);
    await pause(page, 1800);
    return expected;
  };

  const loginAs = async (email: string): Promise<void> => {
    const popup = await context.newPage();
    await popup.goto(`chrome-extension://${extensionId}/popup.html`);
    await expect(popup.locator('#login-view, #main-view').locator('visible=true').first()).toBeVisible();
    if (await popup.locator('#logout').isVisible()) await popup.locator('#logout').click();
    await expect(popup.locator('#login-view')).toBeVisible();
    await popup.locator('#email').fill(email);
    await popup.locator('#password').fill(PASSWORD);
    await pause(popup, 600);
    await popup.locator('#login-form button').click();
    await expect(popup.locator('#user-email')).toHaveText(email);
    await pause(popup, 800);
    await shot(popup, `30-popup-connecte-${email.split('@')[0]}`);
    await popup.close();
  };

  test('1. connexion, sélection, traduction superposée JA→FR (réelle, rejouée), cache, mode éditeur, export PNG', async () => {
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

    // 2. Page de test de démo (image CC0 du dépôt), avant traduction.
    const page = await openDemoPage('page-01-ja');
    await pause(page, 1500);
    await shot(page, '12-extension-page-de-test');

    // 3. Sélection d'une image depuis la popup.
    const tabId = await tabIdOf(`${origin}/*`);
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

    // 4. Traduction superposée : résultat Claude réel enregistré (page-01-ja, japonais → français).
    const bubbles = page.locator('[data-manga-overlay] .bubble');
    const expected = recordedTranslations('page-01-ja', 'fr');
    await expect(bubbles).toHaveCount(expected.length);
    expect(await bubbles.allTextContents()).toEqual(expected);
    await pause(page, 1500);
    await shot(page, '14-extension-traduction-superposee-ja-fr');
    const status = page.locator('[data-manga-overlay] .status');
    await expect(status).not.toContainText('cache');
    expect(replay.replayed).toEqual(['page-01-ja:fr']);

    // 5. Deuxième passage : même page, servie par le cache local (aucun nouvel appel au pipeline).
    await contextMenuTranslate(page);
    await expect(status).toContainText('depuis le cache local');
    await expect(bubbles).toHaveCount(expected.length);
    expect(replay.replayed).toEqual(['page-01-ja:fr']);
    await pause(page, 1500);
    await shot(page, '15-extension-deuxieme-passage-cache-local');

    // 6. Mode éditeur : correction manuelle puis export PNG.
    const editBtn = page.locator('[data-manga-overlay] button', { hasText: 'Mode éditeur' });
    await expect(editBtn).toBeEnabled();
    const [editor] = await Promise.all([context.waitForEvent('page'), editBtn.click()]);
    await expect(editor.locator('#export')).toBeEnabled();
    await expect(editor.locator('#bubble-list fieldset')).toHaveCount(expected.length);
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

  test('2. menu contextuel : KO→FR et ZH→FR (résultats réels rejoués)', async () => {
    for (const [name, label, n] of [
      ['page-02-ko', 'ko-fr', '20'],
      ['page-03-zh', 'zh-fr', '21'],
    ] as const) {
      const page = await openDemoPage(name);
      await pause(page, 900);
      await shot(page, `${n}-menu-contextuel-${label}-avant`);
      await translateAndCheck(page, name, 'fr');
      await shot(page, `${n}-menu-contextuel-${label}-traduction-superposee`);
      await page.close();
    }
  });

  test('3. mémoire de série : 3 chapitres, le terme du glossaire reste constant', async () => {
    // Plan mensuel pour la démo : 10 pages gratuites ne suffiraient pas pour toutes les séquences.
    const demoUser = await store.users.findByEmail(EMAIL);
    expect(demoUser).toBeTruthy();
    await store.users.setPlan(demoUser?.id ?? '', 'monthly');

    const term = GLOSSARY?.expected ?? '';
    expect(term).not.toBe('');
    const chapters = GLOSSARY?.chapters ?? [];
    expect(chapters.map((c) => c.chapterId)).toEqual(['chapitre-1', 'chapitre-2', 'chapitre-3']);
    for (const [ci, chapter] of chapters.entries()) {
      let occurrences = 0;
      for (const p of [1, 2] as const) {
        const name = `ch${ci + 1}-p${p}`;
        const page = await openDemoPage(name);
        await pause(page, 600);
        const texts = await translateAndCheck(page, name, 'fr', false);
        occurrences += texts.reduce((n, t) => n + t.split(term).length - 1, 0);
        // Annotation de démo : entoure en rouge les bulles où le terme du glossaire apparaît.
        const marked = await page.evaluate((t) => {
          const root = document.querySelector('[data-manga-overlay]')?.shadowRoot;
          let n = 0;
          root?.querySelectorAll<HTMLElement>('.bubble').forEach((b) => {
            if ((b.textContent ?? '').includes(t)) {
              b.style.outline = '4px solid #e11d48';
              b.style.outlineOffset = '-2px';
              n++;
            }
          });
          return n;
        }, term);
        expect(marked).toBeGreaterThan(0);
        await pause(page, 1500);
        await shot(page, `22-memoire-serie-${ci + 1}-page-${p}`);
        await page.close();
      }
      // Le terme apparaît le nombre de fois enregistré dans l'essai, sous une forme unique : « Lame d'Ombre-Lune ».
      expect(occurrences).toBe(chapter.occurrences);
      expect(chapter.conforming).toBe(chapter.occurrences);
    }
    const recap = await context.newPage();
    await recap.goto(demoUrl('recap'));
    await expect(recap.locator('#recap')).toBeVisible();
    await pause(recap, 2500);
    await shot(recap, '23-memoire-serie-recapitulatif');
    await recap.close();
  });

  test('4. langue bêta : espagnol avec avertissement (résultat Claude Haiku enregistré)', async () => {
    const popup = await context.newPage();
    await popup.goto(`chrome-extension://${extensionId}/popup.html`);
    await expect(popup.locator('#user-email')).toHaveText(EMAIL);
    await popup.locator('#target-lang').selectOption('es');
    await expect(popup.locator('#lang-warning')).toBeVisible();
    await expect(popup.locator('#lang-warning')).toContainText(BETA_LANGUAGE_TERM);
    await expect(popup.locator('#message')).toContainText('Langue enregistrée');
    await pause(popup, 1500);
    await shot(popup, '24-langue-beta-espagnol-avertissement');
    await popup.close();

    const page = await openDemoPage('page-01-ja', 'es');
    await pause(page, 900);
    await translateAndCheck(page, 'page-01-ja', 'es', false);
    await shot(page, '25-langue-beta-espagnol-traduction-superposee');
    await page.close();

    // Retour au français pour la suite.
    const back = await context.newPage();
    await back.goto(`chrome-extension://${extensionId}/popup.html`);
    await expect(back.locator('#user-email')).toHaveText(EMAIL);
    await back.locator('#target-lang').selectOption('fr');
    await expect(back.locator('#lang-warning')).toBeHidden();
    await expect(back.locator('#message')).toContainText('Langue enregistrée');
    await back.close();
    expect(replay.replayed.at(-1)).toBe('page-01-ja:es');
  });

  test('5. workflow traducteur → correcteur : deux rôles, changements demandés, approbation', async () => {
    // Série, propriétaire et correcteur créés côté API en mémoire (comme les e2e) ; la démo est le traducteur puis le correcteur.
    const post = async (path: string, body: unknown, cookie?: string): Promise<{ status: number; body: Record<string, unknown>; cookie?: string }> => {
      const res = await fetch(`${apiUrl}${path}`, {
        method: 'POST',
        headers: { 'content-type': 'application/json', ...(cookie ? { cookie } : {}) },
        body: JSON.stringify(body),
      });
      const sid = res.headers.getSetCookie().find((c) => c.startsWith('sid='))?.split(';')[0];
      return { status: res.status, body: (await res.json()) as Record<string, unknown>, ...(sid ? { cookie: sid } : {}) };
    };
    const owner = await post('/auth/register', { email: OWNER_EMAIL, password: PASSWORD, acceptTerms: true });
    expect(owner.status).toBe(201);
    expect((await post('/auth/register', { email: PROOFREADER_EMAIL, password: PASSWORD, acceptTerms: true })).status).toBe(201);
    const series = await post('/series', { name: "Lame d'Ombre-Lune", sourceLang: 'ja' }, owner.cookie);
    expect(series.status).toBe(201);
    const seriesId = (series.body['series'] as { id: string }).id;
    expect((await post(`/series/${seriesId}/members`, { email: EMAIL, role: 'translator' }, owner.cookie)).status).toBe(201);
    expect((await post(`/series/${seriesId}/members`, { email: PROOFREADER_EMAIL, role: 'proofreader' }, owner.cookie)).status).toBe(201);

    /** Ouvre le mode éditeur sur page-01-ja (traduction rejouée pour l'utilisateur courant) et relie la page au workflow. */
    const editorOnPage = async (): Promise<{ page: Page; editor: Page }> => {
      const page = await openDemoPage('page-01-ja');
      await translateAndCheck(page, 'page-01-ja', 'fr', false);
      const [editor] = await Promise.all([
        context.waitForEvent('page'),
        page.locator('[data-manga-overlay] button', { hasText: 'Mode éditeur' }).click(),
      ]);
      await expect(editor.locator('#export')).toBeEnabled();
      await expect(editor.locator('#workflow')).toBeVisible();
      await editor.locator('#wf-chapter').fill('chapitre-1');
      await editor.locator('#wf-page').fill('1');
      await editor.locator('#wf-link-form button').click();
      await expect(editor.locator('#wf-panel')).toBeVisible();
      return { page, editor };
    };
    const state = (editor: Page) => editor.locator('#wf-state');

    // Traducteur : enregistre une traduction corrigée puis la soumet en relecture.
    await loginAs(EMAIL);
    {
      const { page, editor } = await editorOnPage();
      await expect(state(editor)).toContainText('Votre rôle : Traducteur');
      await pause(editor, 1200);
      await shot(editor, '31-workflow-traducteur-page-liee');
      await editor.locator('#t-b0').fill("Salut ! Il fait beau aujourd'hui, non ?");
      await editor.locator('#wf-save').click();
      await expect(state(editor)).toContainText('Statut : Brouillon');
      await editor.locator('#wf-submit').click();
      await expect(state(editor)).toContainText('Statut : En relecture');
      await expect(editor.locator('#wf-history li').first()).toBeVisible();
      await pause(editor, 1500);
      await shot(editor, '32-workflow-traducteur-soumis-en-relecture');
      await editor.close();
      await page.close();
    }

    // Correcteur : charge le texte du serveur, demande des changements (commentaire obligatoire).
    await loginAs(PROOFREADER_EMAIL);
    {
      const { page, editor } = await editorOnPage();
      await expect(state(editor)).toContainText('Votre rôle : Correcteur');
      await expect(state(editor)).toContainText('En relecture');
      await expect(editor.locator('#wf-approve')).toBeVisible();
      await expect(editor.locator('#wf-submit')).toBeHidden();
      await editor.locator('#wf-load').click();
      await expect(state(editor)).toContainText('Texte du serveur chargé');
      await expect(editor.locator('#t-b0')).toHaveValue("Salut ! Il fait beau aujourd'hui, non ?");
      await editor.locator('#wf-comment').fill("« Salut » est trop familier pour ce personnage : préférez « Bonjour ! ».");
      await pause(editor, 1200);
      await shot(editor, '33-workflow-correcteur-commentaire');
      await editor.locator('#wf-request_changes').click();
      await expect(state(editor)).toContainText('Changements demandés');
      await pause(editor, 1500);
      await shot(editor, '34-workflow-correcteur-changements-demandes');
      await editor.close();
      await page.close();
    }

    // Traducteur : corrige et resoumet (le texte affiché est enregistré avant la soumission).
    await loginAs(EMAIL);
    {
      const { page, editor } = await editorOnPage();
      await expect(state(editor)).toContainText('Changements demandés');
      await editor.locator('#wf-load').click();
      await expect(state(editor)).toContainText('Texte du serveur chargé');
      await editor.locator('#t-b0').fill("Bonjour ! Il fait beau aujourd'hui, non ?");
      await pause(editor, 1000);
      await shot(editor, '35-workflow-traducteur-correction');
      await editor.locator('#wf-submit').click();
      await expect(state(editor)).toContainText('Statut : En relecture');
      await editor.close();
      await page.close();
    }

    // Correcteur : approuve ; l'historique garde chaque étape.
    await loginAs(PROOFREADER_EMAIL);
    {
      const { page, editor } = await editorOnPage();
      await expect(state(editor)).toContainText('En relecture');
      await editor.locator('#wf-approve').click();
      await expect(state(editor)).toContainText('Statut : Approuvée');
      await expect(editor.locator('#wf-history li').nth(3)).toBeVisible();
      await editor.locator('#wf-history').scrollIntoViewIfNeeded();
      await pause(editor, 1800);
      await shot(editor, '36-workflow-correcteur-approuvee-historique');
      await shot(editor, '36-workflow-correcteur-approuvee-historique-pleine-page', true);
      await editor.close();
      await page.close();
    }
  });
});
