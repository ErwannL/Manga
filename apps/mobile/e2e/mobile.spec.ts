import { fileURLToPath } from 'node:url';
import AxeBuilder from '@axe-core/playwright';
import { expect, test } from '@playwright/test';
import type { Page, Route } from '@playwright/test';
import { PRODUCT_NAME } from '@manga/shared';

// Fixture CC0 du projet (voir packages/pipeline/fixtures/LICENSE.md) : page 600×900 avec 3 bulles japonaises.
const FIXTURE = fileURLToPath(new URL('../../../packages/pipeline/fixtures/page-01-ja.png', import.meta.url));
const API = 'http://localhost:3000';

const CORS = {
  'access-control-allow-origin': '*',
  'access-control-allow-headers': 'authorization, content-type',
  'access-control-allow-methods': 'GET, POST, PATCH, OPTIONS',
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

interface Seen {
  translateBody?: Record<string, unknown>;
  translateAuth?: string;
  translateCalls: number;
}

interface MockOptions {
  loginStatus?: number;
  translateStatus?: number;
}

/** Simule l'API (aucun appel réseau réel) : /auth/token, /me/preferences, /pages/translate, /auth/logout. */
async function mockApi(page: Page, opts: MockOptions = {}): Promise<Seen> {
  const seen: Seen = { translateCalls: 0 };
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
      if (opts.translateStatus && opts.translateStatus !== 200) {
        return json(route, opts.translateStatus, { error: 'QUOTA_EXCEEDED', message: 'Quota de pages épuisé' });
      }
      return json(route, 200, { jobId: 'job-1', source: 'plan', bubbles: BUBBLES, quota: { ...QUOTA, pagesUsed: 4, pagesRemaining: 6 }, memoryVersion: 'none' });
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
  await expect(page.getByTestId('overlay')).toHaveAttribute('data-state', 'ready');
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
