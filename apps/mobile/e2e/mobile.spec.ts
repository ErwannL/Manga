import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { zipSync } from 'fflate';
import AxeBuilder from '@axe-core/playwright';
import { expect, test } from '@playwright/test';
import type { Page, Route } from '@playwright/test';
import { PRODUCT_NAME } from '@manga/shared';

// Fixture CC0 du projet (voir packages/pipeline/fixtures/LICENSE.md) : page 600×900 avec 3 bulles japonaises.
const FIXTURE = fileURLToPath(new URL('../../../packages/pipeline/fixtures/page-01-ja.png', import.meta.url));
// Rendu local (nettoyage + lettrage) sur le fil principal : la relocalisation des bulles (lot 311) le rend plus long que l'attente par défaut de 5 s.
const RENDER_TIMEOUT = 20_000;
const API = 'http://localhost:3000';

const CORS = {
  'access-control-allow-origin': '*',
  'access-control-allow-headers': 'authorization, content-type',
  'access-control-allow-methods': 'GET, POST, PATCH, DELETE, OPTIONS',
};

const QUOTA = {
  plan: 'free',
  pagesPerPeriod: 10,
  pagesUsed: 3,
  pagesRemaining: 7,
  credits: 0,
  periodStart: '2026-12-01T00:00:00.000Z',
  periodEnd: '2027-01-01T00:00:00.000Z',
};

/** Bulles alignées sur page-01-ja.png : (cx, cy, rx, ry) en pixels d'une page 600×900, converties en bbox relatives. */
const bubble = (cx: number, cy: number, rx: number, ry: number, text: string): Record<string, unknown> => ({
  bbox: { x: (cx - rx) / 600, y: (cy - ry) / 900, w: (2 * rx) / 600, h: (2 * ry) / 900 },
  sourceText: 'x',
  translatedText: text,
});
const BUBBLES = [
  bubble(400, 130, 165, 85, 'Good morning! Nice weather today.'),
  bubble(200, 300, 160, 85, 'Yes, let us go to the park!'),
  bubble(155, 650, 125, 85, 'I will bring lunch too.'),
];

const SERIES_ID = '5b0c1d2e-3f40-4a51-8b62-7c8d9e0f1a2b';
const NEW_SERIES_ID = '6c1d2e3f-4051-4b62-9c73-8d9e0f1a2b3c';

interface Seen {
  /** Corps de toutes les requêtes /pages/translate, dans l'ordre. */
  translateBodies: Array<Record<string, unknown>>;
  createdSeries: string[];
  glossaryPosts: Array<Record<string, unknown>>;
  glossaryDeletes: string[];
  translateBody?: Record<string, unknown>;
  translateAuth?: string;
  translateCalls: number;
}

interface MockOptions {
  loginStatus?: number;
  translateStatus?: number;
  /** Rôle de l'utilisateur sur la série (défaut : propriétaire). */
  role?: 'owner' | 'translator' | 'proofreader';
}

/** Simule l'API (aucun appel réseau réel) : /auth/token, /me/preferences, /pages/translate, /auth/logout. */
async function mockApi(page: Page, opts: MockOptions = {}): Promise<Seen> {
  const seen: Seen = { translateCalls: 0, translateBodies: [], createdSeries: [], glossaryPosts: [], glossaryDeletes: [] };
  const seriesList: Array<{ id: string; name: string; role: string }> = [{ id: SERIES_ID, name: 'Ma série', role: opts.role ?? 'owner' }];
  const glossary: Array<{ id: string; sourceTerm: string; translations: Record<string, string> }> = [{ id: 'g1', sourceTerm: '剣', translations: { en: 'blade' } }];
  const json = (route: Route, status: number, body: unknown): Promise<void> =>
    route.fulfill({ status, headers: { ...CORS, 'content-type': 'application/json' }, body: JSON.stringify(body) });
  await page.route(`${API}/**`, async (route) => {
    const req = route.request();
    if (req.method() === 'OPTIONS') return route.fulfill({ status: 204, headers: CORS });
    const path = new URL(req.url()).pathname;
    if (path === '/auth/token') {
      if (opts.loginStatus && opts.loginStatus !== 200) return json(route, opts.loginStatus, { error: 'INVALID_CREDENTIALS', message: 'Identifiants invalides' });
      return json(route, 200, {
        token: 'tok-test',
        expiresAt: '2027-01-01T00:00:00.000Z',
        user: { id: '3f0f7d0e-3c1a-4a54-9f55-0a2d2f1d9c11', email: 'lea@example.test', plan: 'free', credits: 0, createdAt: '2026-12-01T00:00:00.000Z' },
      });
    }
    if (path === '/me/preferences') return json(route, 200, { targetLanguage: 'en' });
    if (path === '/auth/logout') return json(route, 200, {});
    if (path === '/pages/translate') {
      seen.translateCalls++;
      seen.translateAuth = req.headers()['authorization'];
      seen.translateBody = req.postDataJSON() as Record<string, unknown>;
      seen.translateBodies.push(seen.translateBody);
      if (opts.translateStatus && opts.translateStatus !== 200) {
        return json(route, opts.translateStatus, { error: 'QUOTA_EXCEEDED', message: 'Quota de pages épuisé' });
      }
      return json(route, 200, { jobId: 'job-1', source: 'plan', bubbles: BUBBLES, quota: { ...QUOTA, pagesUsed: 4, pagesRemaining: 6 }, memoryVersion: 'none' });
    }
    if (path === '/series' && req.method() === 'GET') return json(route, 200, { series: seriesList });
    if (path === '/series' && req.method() === 'POST') {
      const { name } = req.postDataJSON() as { name: string };
      seen.createdSeries.push(name);
      seriesList.push({ id: NEW_SERIES_ID, name, role: 'owner' });
      return json(route, 201, { series: { id: NEW_SERIES_ID, name } });
    }
    const memory = /^\/series\/([^/]+)\/(glossary|characters)(?:\/([^/]+))?$/.exec(path);
    if (memory) {
      const [, , kind, itemId] = memory;
      if (kind === 'characters') return json(route, 200, { characters: [{ id: 'c1', sourceName: 'レン', names: { en: 'Ren' } }] });
      if (req.method() === 'GET') return json(route, 200, { glossary });
      if (req.method() === 'POST') {
        const body = req.postDataJSON() as { sourceTerm: string; translations: Record<string, string> };
        seen.glossaryPosts.push(body);
        const entry = { id: `g${glossary.length + 1}`, ...body };
        glossary.push(entry);
        return json(route, 201, { entry });
      }
      if (req.method() === 'DELETE' && itemId) {
        seen.glossaryDeletes.push(itemId);
        glossary.splice(0, glossary.length, ...glossary.filter((g) => g.id !== itemId));
        return route.fulfill({ status: 204, headers: CORS });
      }
    }
    return json(route, 404, { error: 'NOT_FOUND', message: 'inconnu' });
  });
  return seen;
}

async function login(page: Page): Promise<void> {
  await page.goto('/');
  await page.getByLabel('Adresse e-mail').fill('lea@example.test');
  await page.getByLabel('Mot de passe').fill('motdepasse-test');
  await page.getByRole('button', { name: 'Se connecter' }).click();
  await expect(page.getByRole('heading', { name: 'Traduire une image' })).toBeVisible();
}

async function pickAndTranslate(page: Page): Promise<void> {
  await page.getByLabel('Choisir une image').setInputFiles(FIXTURE);
  await expect(page.getByRole('status')).toContainText('Image prête');
  await page.getByRole('button', { name: 'Traduire' }).click();
  await expect(page.getByTestId('overlay')).toHaveAttribute('data-state', 'ready', { timeout: RENDER_TIMEOUT });
}

test('connexion → image choisie → traduction superposée', async ({ page }) => {
  const seen = await mockApi(page);
  await login(page);

  // Langue cible lue sur /me/preferences, mention de droits visible avant tout envoi.
  await expect(page.getByTestId('target-lang')).toHaveText('Anglais');
  await expect(page.getByText('uniquement des images que vous avez le droit de traiter')).toBeVisible();
  await expect(page.getByRole('button', { name: 'Traduire' })).toBeDisabled();

  await pickAndTranslate(page);

  // Requête : même endpoint, jeton Bearer, langue cible du compte, image PNG/JPEG/WebP en base64 brut.
  expect(seen.translateCalls).toBe(1);
  expect(seen.translateAuth).toBe('Bearer tok-test');
  expect(seen.translateBody).toMatchObject({ sourceLang: 'ja', targetLang: 'en' });
  const image = seen.translateBody?.['image'] as { mimeType: string; data: string };
  expect(['image/png', 'image/jpeg', 'image/webp']).toContain(image.mimeType);
  expect(image.data).not.toMatch(/^data:/);

  // Overlay : couvre exactement l'image, texte des bulles lisible par les lecteurs d'écran, canvas dessiné.
  const overlay = page.getByTestId('overlay');
  await expect(overlay).toBeVisible();
  const imgBox = await page.locator('img.page').boundingBox();
  const overlayBox = await overlay.boundingBox();
  expect(imgBox && overlayBox && Math.abs(imgBox.width - overlayBox.width) < 1.5 && Math.abs(imgBox.height - overlayBox.height) < 1.5).toBe(true);
  await expect(overlay.locator('.bubble')).toHaveCount(3);
  await expect(overlay.locator('.bubble').first()).toHaveText('Good morning! Nice weather today.');
  const painted = await overlay.locator('canvas').evaluate((c: HTMLCanvasElement) => {
    const data = c.getContext('2d')?.getImageData(0, 0, c.width, c.height).data ?? new Uint8ClampedArray();
    let n = 0;
    for (let i = 3; i < data.length; i += 4) if (data[i] !== 0) n++;
    return n;
  });
  expect(painted).toBeGreaterThan(1000);

  // Quota mis à jour depuis la réponse.
  await expect(page.getByRole('status')).toContainText('6 pages restantes');

  // Masquer / afficher la traduction.
  await page.getByRole('button', { name: 'Masquer la traduction' }).click();
  await expect(overlay).toBeHidden();
  await page.getByRole('button', { name: 'Afficher la traduction' }).click();
  await expect(overlay).toBeVisible();
});

test('mise en page : pas de défilement horizontal, cibles tactiles >= 44 px', async ({ page }) => {
  await mockApi(page);
  await login(page);
  await pickAndTranslate(page);
  const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
  expect(overflow).toBeLessThanOrEqual(0);
  for (const name of ['Masquer la traduction', 'Nouvelle image', 'Se déconnecter']) {
    const box = await page.getByRole('button', { name }).boundingBox();
    expect(box?.height ?? 0).toBeGreaterThanOrEqual(44);
  }
});

test('identifiants refusés : message et pas de session', async ({ page }) => {
  await mockApi(page, { loginStatus: 401 });
  await page.goto('/');
  await page.getByLabel('Adresse e-mail').fill('lea@example.test');
  await page.getByLabel('Mot de passe').fill('mauvais');
  await page.getByLabel('Mot de passe').press('Enter');
  await expect(page.getByRole('alert')).toHaveText('E-mail ou mot de passe incorrect.');
  await expect(page.getByRole('heading', { name: PRODUCT_NAME })).toBeVisible();
});

test('quota épuisé : le message du serveur s’affiche, aucune bulle superposée', async ({ page }) => {
  await mockApi(page, { translateStatus: 429 });
  await login(page);
  await page.getByLabel('Choisir une image').setInputFiles(FIXTURE);
  await page.getByRole('button', { name: 'Traduire' }).click();
  await expect(page.getByRole('status')).toContainText('Quota de pages épuisé');
  await expect(page.getByTestId('overlay')).toHaveCount(0);
  await expect(page.getByRole('button', { name: 'Traduire' })).toBeEnabled();
});

test('clavier : parcours complet sans souris, focus visible', async ({ page }) => {
  await mockApi(page);
  await page.goto('/');
  await page.keyboard.press('Tab');
  await expect(page.getByRole('link', { name: 'Aller au contenu' })).toBeFocused();
  await page.keyboard.press('Tab');
  await expect(page.getByLabel('Adresse e-mail')).toBeFocused();
  await page.keyboard.type('lea@example.test');
  await page.keyboard.press('Tab');
  await page.keyboard.type('motdepasse-test');
  await page.keyboard.press('Enter');
  await expect(page.getByRole('heading', { name: 'Traduire une image' })).toBeFocused();
  // Sélecteurs de fichier atteignables au clavier (champ natif focalisable, focus affiché sur l'étiquette).
  for (let i = 0; i < 6; i++) {
    await page.keyboard.press('Tab');
    if (await page.getByLabel('Choisir une image').evaluate((el) => el === document.activeElement)) break;
  }
  await expect(page.getByLabel('Choisir une image')).toBeFocused();
  const outline = await page.locator('label.button', { hasText: 'Choisir une image' }).evaluate((el) => getComputedStyle(el).outlineStyle);
  expect(outline).toBe('solid');
});

test('prefers-reduced-motion : aucune transition', async ({ page }) => {
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await mockApi(page);
  await page.goto('/');
  const duration = await page.getByRole('button', { name: 'Se connecter' }).evaluate((el) => getComputedStyle(el).transitionDuration);
  expect(duration).toBe('0s');
});

test('accessibilité (axe, WCAG A/AA) : connexion, accueil, résultat', async ({ page }) => {
  await mockApi(page);
  const scan = async (): Promise<unknown[]> =>
    (await new AxeBuilder({ page }).withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa']).analyze()).violations;
  await page.goto('/');
  await expect(page.getByRole('button', { name: 'Se connecter' })).toBeVisible();
  expect(await scan()).toEqual([]);
  await login(page);
  expect(await scan()).toEqual([]);
  await pickAndTranslate(page);
  expect(await scan()).toEqual([]);
});

test('PWA : manifeste valide, service worker actif, cache limité à la coquille', async ({ page, context }) => {
  await mockApi(page);
  await page.goto('/');
  const manifestHref = await page.locator('link[rel="manifest"]').getAttribute('href');
  const manifest = (await (await page.request.get(manifestHref ?? '/manifest.webmanifest')).json()) as {
    display: string;
    start_url: string;
    icons: Array<{ src: string; sizes: string }>;
  };
  expect(manifest.display).toBe('standalone');
  expect(manifest.icons.map((i) => i.sizes)).toEqual(expect.arrayContaining(['192x192', '512x512']));
  for (const icon of manifest.icons) expect((await page.request.get(icon.src)).ok()).toBe(true);

  await page.evaluate(() => navigator.serviceWorker.ready.then(() => undefined));
  expect(context.serviceWorkers().length + (await page.evaluate(async () => (await navigator.serviceWorker.getRegistrations()).length))).toBeGreaterThan(0);

  const listCache = (): Promise<string[]> =>
    page.evaluate(async () => {
      const urls: string[] = [];
      for (const name of await caches.keys()) for (const r of await (await caches.open(name)).keys()) urls.push(new URL(r.url).pathname + new URL(r.url).search);
      return urls.sort();
    });
  const before = await listCache();
  expect(before).toContain('/');
  expect(before.some((u) => u.endsWith('.js'))).toBe(true);

  // Après une traduction complète, le cache n'a pas bougé : ni image, ni réponse d'API, ni blob.
  await login(page);
  await pickAndTranslate(page);
  const after = await listCache();
  expect(after).toEqual(before);
  expect(after.every((u) => !u.includes('translate') && !u.includes('preferences') && !u.startsWith('blob'))).toBe(true);
});

/** CBZ généré pour le test (aucun contenu protégé) : les pages sont l'image CC0 du projet, dans le désordre alphabétique. */
function makeCbz(names: string[]): { name: string; mimeType: string; buffer: Buffer } {
  const png = new Uint8Array(readFileSync(FIXTURE));
  const files: Record<string, Uint8Array> = { '__MACOSX/._p1.png': new Uint8Array([1]), 'notes.txt': new Uint8Array([1]) };
  for (const n of names) files[n] = png;
  return { name: 'tome.cbz', mimeType: 'application/zip', buffer: Buffer.from(zipSync(files, { level: 0 })) };
}

test('fichier CBZ : 3 pages, navigation, mention légale', async ({ page }) => {
  await mockApi(page);
  await login(page);
  await expect(page.getByText('Ouvrez les fichiers que vous possédez ou avez le droit de traiter.')).toBeVisible();
  await page.getByLabel('Ouvrir un fichier (CBZ, PDF, images)').setInputFiles(makeCbz(['p10.png', 'p2.png', 'p1.png']));

  await expect(page.getByRole('heading', { name: 'Lecteur' })).toBeVisible();
  await expect(page.getByTestId('page-indicator')).toHaveText('Page 1 sur 3');
  await expect(page.locator('img.page')).toHaveAttribute('src', /^blob:/);
  const prev = page.getByRole('button', { name: 'Page précédente' }).first();
  const next = page.getByRole('button', { name: 'Page suivante' }).first();
  await expect(prev).toBeDisabled();
  await next.click();
  await expect(page.getByTestId('page-indicator')).toHaveText('Page 2 sur 3');
  await next.click();
  await expect(page.getByTestId('page-indicator')).toHaveText('Page 3 sur 3');
  await expect(next).toBeDisabled();

  // Liste des pages : 3 entrées, saut direct.
  await page.getByText('Liste des pages').click();
  await expect(page.locator('.thumbs button')).toHaveCount(3);
  await page.getByRole('button', { name: 'Aller à la page 1' }).click();
  await expect(page.getByTestId('page-indicator')).toHaveText('Page 1 sur 3');
  const violations = (await new AxeBuilder({ page }).withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa']).analyze()).violations;
  expect(violations).toEqual([]);

  // Sens de lecture : le choix est mémorisé.
  await page.getByLabel('Sens de lecture').selectOption('ltr');
  await expect(page.locator('.reader-nav').first()).toHaveAttribute('data-dir', 'ltr');

  await page.getByRole('button', { name: 'Fermer le fichier' }).click();
  await expect(page.getByRole('heading', { name: 'Traduire une image' })).toBeVisible();
});

test('fichier CBZ : traduire cette page envoie la page affichée (même endpoint, même quota)', async ({ page }) => {
  const seen = await mockApi(page);
  await login(page);
  await page.getByLabel('Ouvrir un fichier (CBZ, PDF, images)').setInputFiles(makeCbz(['p1.png', 'p2.png', 'p3.png']));
  await expect(page.getByTestId('page-indicator')).toHaveText('Page 1 sur 3');
  await page.getByRole('button', { name: 'Traduire cette page' }).click();
  await expect(page.getByTestId('overlay')).toHaveAttribute('data-state', 'ready', { timeout: RENDER_TIMEOUT });
  expect(seen.translateCalls).toBe(1);
  expect(seen.translateAuth).toBe('Bearer tok-test');
  expect(seen.translateBody).toMatchObject({ sourceLang: 'ja', targetLang: 'en', readingMode: 'manga' });
  await expect(page.getByRole('status')).toContainText('6 pages restantes');
});

test('fichier CBZ : « Traduire tout » s’arrête quand le quota est épuisé', async ({ page }) => {
  const seen = await mockApi(page, { translateStatus: 429 });
  await login(page);
  await page.getByLabel('Ouvrir un fichier (CBZ, PDF, images)').setInputFiles(makeCbz(['p1.png', 'p2.png', 'p3.png']));
  await expect(page.getByTestId('page-indicator')).toHaveText('Page 1 sur 3');
  await page.getByRole('button', { name: 'Traduire tout' }).click();
  await expect(page.getByRole('status')).toContainText('Quota épuisé');
  expect(seen.translateCalls).toBe(1);
});

test('fichier CBR : message « convertissez en CBZ »', async ({ page }) => {
  await mockApi(page);
  await login(page);
  await page.getByLabel('Ouvrir un fichier (CBZ, PDF, images)').setInputFiles({
    name: 'tome.cbr',
    mimeType: 'application/octet-stream',
    buffer: Buffer.from([0x52, 0x61, 0x72, 0x21, 0x1a, 0x07, 0x01, 0x00, 0, 0, 0, 0]),
  });
  await expect(page.getByRole('status')).toContainText('Format non pris en charge, convertissez en CBZ.');
  await expect(page.getByRole('heading', { name: 'Traduire une image' })).toBeVisible();
});

/** PDF minimal de 2 pages blanches, généré pour le test. */
function makePdf(): { name: string; mimeType: string; buffer: Buffer } {
  const objs = [
    '<< /Type /Catalog /Pages 2 0 R >>',
    '<< /Type /Pages /Kids [3 0 R 4 0 R] /Count 2 >>',
    '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 100 150] >>',
    '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 100 150] >>',
  ];
  let out = '%PDF-1.4\n';
  const offsets: number[] = [];
  objs.forEach((o, i) => {
    offsets.push(out.length);
    out += `${i + 1} 0 obj\n${o}\nendobj\n`;
  });
  const xref = out.length;
  out += `xref\n0 ${objs.length + 1}\n0000000000 65535 f \n${offsets.map((o) => `${String(o).padStart(10, '0')} 00000 n \n`).join('')}`;
  out += `trailer\n<< /Size ${objs.length + 1} /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF\n`;
  return { name: 'livre.pdf', mimeType: 'application/pdf', buffer: Buffer.from(out) };
}

test('fichier PDF : pages rendues sur canvas (worker pdf.js, CSP respectée)', async ({ page }) => {
  const errors: string[] = [];
  page.on('console', (m) => m.type() === 'error' && errors.push(m.text()));
  await mockApi(page);
  await login(page);
  await page.getByLabel('Ouvrir un fichier (CBZ, PDF, images)').setInputFiles(makePdf());
  await expect(page.getByTestId('page-indicator')).toHaveText('Page 1 sur 2');
  await expect(page.locator('img.page')).toHaveAttribute('src', /^blob:/);
  await expect.poll(() => page.locator('img.page').evaluate((i: HTMLImageElement) => i.naturalWidth)).toBeGreaterThan(100);
  await page.getByRole('button', { name: 'Page suivante' }).first().click();
  await expect(page.getByTestId('page-indicator')).toHaveText('Page 2 sur 2');
  expect(errors).toEqual([]);
});

test('webtoon : sens vertical = toutes les pages empilées, indicateur suivi au défilement', async ({ page }) => {
  await mockApi(page);
  await login(page);
  await page.getByLabel('Ouvrir un fichier (CBZ, PDF, images)').setInputFiles(makeCbz(['p1.png', 'p2.png', 'p3.png']));
  await expect(page.getByTestId('page-indicator')).toHaveText('Page 1 sur 3');
  // Mode page par page tant que le sens n'est pas vertical.
  await expect(page.getByTestId('webtoon')).toBeHidden();
  await page.getByLabel('Sens de lecture').selectOption('ttb');
  await expect(page.getByTestId('webtoon')).toBeVisible();
  await expect(page.locator('.wt-page')).toHaveCount(3);
  await expect(page.locator('.stage.reader-stage')).toBeHidden();

  // Les 3 pages sont empilées : même colonne, l'une sous l'autre sans chevauchement.
  const boxes = [];
  for (let i = 0; i < 3; i++) boxes.push(await page.locator('.wt-page').nth(i).boundingBox());
  for (let i = 1; i < 3; i++) {
    const prev = boxes[i - 1];
    const cur = boxes[i];
    expect(prev && cur && Math.abs(prev.x - cur.x) < 1 && cur.y >= prev.y + prev.height - 2).toBe(true);
  }

  // Rendu paresseux : la première page est chargée.
  await expect(page.locator('.wt-page').first().locator('img')).toHaveAttribute('src', /^blob:/);

  // L'indicateur suit le défilement.
  await page.locator('.wt-page').nth(1).evaluate((el) => el.scrollIntoView({ block: 'start' }));
  await expect(page.getByTestId('page-indicator')).toHaveText('Page 2 sur 3');
  await page.locator('.wt-page').nth(2).evaluate((el) => el.scrollIntoView({ block: 'start' }));
  await expect(page.getByTestId('page-indicator')).toHaveText('Page 3 sur 3');
  await page.evaluate(() => window.scrollTo(0, 0));
  await expect(page.getByTestId('page-indicator')).toHaveText('Page 1 sur 3');

  // Espace fait défiler d'un écran (focus hors bouton).
  await page.evaluate(() => (document.activeElement as HTMLElement | null)?.blur());
  const before = await page.evaluate(() => window.scrollY);
  await page.keyboard.press('Space');
  await expect.poll(() => page.evaluate(() => window.scrollY)).toBeGreaterThan(before + 100);

  // Retour au sens manga : une page à la fois.
  await page.getByLabel('Sens de lecture').selectOption('rtl');
  await expect(page.getByTestId('webtoon')).toBeHidden();
  await expect(page.locator('img.page').first()).toBeVisible();
});

test('webtoon : « Traduire tout » superpose la traduction sur chaque page empilée', async ({ page }) => {
  test.setTimeout(120_000);
  const seen = await mockApi(page);
  await login(page);
  await page.getByLabel('Ouvrir un fichier (CBZ, PDF, images)').setInputFiles(makeCbz(['p1.png', 'p2.png', 'p3.png']));
  await page.getByLabel('Sens de lecture').selectOption('ttb');
  await expect(page.locator('.wt-page')).toHaveCount(3);
  await page.getByRole('button', { name: 'Traduire tout' }).click();
  await expect(page.getByRole('status')).toContainText('Terminé : 3 pages traduites', { timeout: 3 * RENDER_TIMEOUT });
  expect(seen.translateCalls).toBe(3);
  expect(seen.translateBodies.every((b) => b['readingMode'] === 'webtoon')).toBe(true);
  await expect(page.getByTestId('overlay')).toHaveCount(3);
  await expect(page.locator('.wt-page').nth(2).getByTestId('overlay')).toHaveAttribute('data-state', 'ready', { timeout: RENDER_TIMEOUT });
  await expect(page.locator('.wt-page').first().getByTestId('overlay').locator('.bubble')).toHaveCount(3);
});

test('webtoon : mémoire bornée, les pages éloignées sont libérées', async ({ page }) => {
  await mockApi(page);
  await login(page);
  const names = Array.from({ length: 12 }, (_, i) => `p${String(i + 1).padStart(2, '0')}.png`);
  await page.getByLabel('Ouvrir un fichier (CBZ, PDF, images)').setInputFiles(makeCbz(names));
  await page.getByLabel('Sens de lecture').selectOption('ttb');
  await expect(page.locator('.wt-page')).toHaveCount(12);
  await expect(page.locator('.wt-page').first().locator('img')).toHaveAttribute('src', /^blob:/);
  await page.locator('.wt-page').nth(11).evaluate((el) => el.scrollIntoView({ block: 'start' }));
  await expect(page.getByTestId('page-indicator')).toHaveText('Page 12 sur 12');
  // La première page est loin : son image est libérée (plus de src) ; la dernière est chargée.
  await expect(page.locator('.wt-page').first().locator('img')).not.toHaveAttribute('src', /.+/);
  await expect(page.locator('.wt-page').nth(11).locator('img')).toHaveAttribute('src', /^blob:/);
  expect(await page.locator('.wt-page img[src]').count()).toBeLessThan(12);
});

test('série : sélecteur, mémoire, création ; la série part avec la traduction (image choisie)', async ({ page }) => {
  const seen = await mockApi(page);
  await login(page);
  await expect(page.getByLabel('Série (mémoire de série)')).toContainText('Ma série');
  await page.getByLabel('Série (mémoire de série)').selectOption(SERIES_ID);

  // Panneau « Mémoire » : glossaire de la langue cible (en) et personnages en lecture seule.
  await page.getByText('Mémoire de la série').click();
  await expect(page.getByTestId('glossary-list')).toContainText('剣 → blade');
  await expect(page.getByTestId('character-list')).toContainText('レン → Ren');
  await page.getByLabel('Terme source').fill('魔王');
  await page.getByLabel('Traduction imposée (en)').fill('Demon King');
  await page.getByRole('button', { name: 'Ajouter le terme' }).click();
  await expect(page.getByTestId('glossary-list')).toContainText('魔王 → Demon King');
  expect(seen.glossaryPosts).toEqual([{ sourceTerm: '魔王', translations: { en: 'Demon King' } }]);
  await page.getByRole('button', { name: 'Supprimer le terme 魔王' }).click();
  await expect(page.getByTestId('glossary-list')).not.toContainText('魔王');
  expect(seen.glossaryDeletes).toEqual(['g2']);

  await page.getByLabel('Numéro de chapitre (facultatif)').fill('12');
  await page.getByLabel('Numéro de chapitre (facultatif)').blur();
  await pickAndTranslate(page);
  expect(seen.translateBody).toMatchObject({ seriesId: SERIES_ID, chapterId: '12' });
});

test('série : création par nom, choix mémorisé par fichier', async ({ page }) => {
  const seen = await mockApi(page);
  await login(page);
  await page.getByLabel('Ouvrir un fichier (CBZ, PDF, images)').setInputFiles(makeCbz(['p1.png', 'p2.png']));
  await expect(page.getByTestId('page-indicator')).toHaveText('Page 1 sur 2');
  await page.getByLabel('Nouvelle série').fill('Nouvelle saga');
  await page.getByRole('button', { name: 'Créer la série' }).click();
  await expect(page.getByLabel('Série (mémoire de série)')).toHaveValue(NEW_SERIES_ID);
  expect(seen.createdSeries).toEqual(['Nouvelle saga']);

  // Fermer puis rouvrir le même fichier : la série est reprise ; la traduction l'envoie.
  await page.getByRole('button', { name: 'Fermer le fichier' }).click();
  await page.getByLabel('Ouvrir un fichier (CBZ, PDF, images)').setInputFiles(makeCbz(['p1.png', 'p2.png']));
  await expect(page.getByLabel('Série (mémoire de série)')).toHaveValue(NEW_SERIES_ID);
  await page.getByRole('button', { name: 'Traduire cette page' }).click();
  await expect(page.getByTestId('overlay')).toHaveAttribute('data-state', 'ready', { timeout: RENDER_TIMEOUT });
  expect(seen.translateBody).toMatchObject({ seriesId: NEW_SERIES_ID });
  expect(seen.translateBody).not.toHaveProperty('chapterId');

  const stored = await page.evaluate(() => localStorage.getItem('manga.mobile.seriesChoice'));
  expect(JSON.parse(stored ?? '{}')).toHaveProperty(['tome.cbz', 's'], NEW_SERIES_ID);
});

test('série : rôle relecteur = glossaire en lecture seule', async ({ page }) => {
  await mockApi(page, { role: 'proofreader' });
  await login(page);
  await page.getByLabel('Série (mémoire de série)').selectOption(SERIES_ID);
  await page.getByText('Mémoire de la série').click();
  await expect(page.getByTestId('glossary-list')).toContainText('剣 → blade');
  await expect(page.getByText('Votre rôle sur cette série ne permet pas de modifier le glossaire.')).toBeVisible();
  await expect(page.getByRole('button', { name: 'Ajouter le terme' })).toHaveCount(0);
});

test('série : accessibilité du panneau et interface en anglais', async ({ page }) => {
  await mockApi(page);
  await login(page);
  await page.getByLabel('Série (mémoire de série)').selectOption(SERIES_ID);
  await page.getByText('Mémoire de la série').click();
  await expect(page.getByTestId('glossary-list')).toBeVisible();
  const violations = (await new AxeBuilder({ page }).withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa']).analyze()).violations;
  expect(violations).toEqual([]);
  await page.getByLabel("Langue de l'interface").selectOption('en');
  await expect(page.getByLabel('Series (series memory)')).toBeVisible();
  await expect(page.getByLabel('Chapter number (optional)')).toBeVisible();
});
