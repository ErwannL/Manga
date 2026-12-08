import AxeBuilder from '@axe-core/playwright';
import { expect, test } from '@playwright/test';
import { CREDIT_PACKS, PLANS } from '@manga/shared';

const PAGES = [
  '/',
  '/fonctionnalites/',
  '/tarifs/',
  '/telechargement/',
  '/compte/',
  '/mentions-legales/',
  '/confidentialite/',
  '/cgu/',
  '/cgv/',
];

test('navigation principale et pied de page', async ({ page }) => {
  await page.goto('/');
  await expect(page.getByRole('heading', { level: 1 })).toBeVisible();
  const main = page.getByRole('navigation', { name: 'Navigation principale' });
  await main.getByRole('link', { name: 'Tarifs' }).click();
  await expect(page).toHaveURL(/\/tarifs\/$/);
  await main.getByRole('link', { name: 'Télécharger' }).click();
  await expect(page.getByRole('heading', { name: 'Télécharger l’extension' })).toBeVisible();
  await page.getByRole('navigation', { name: 'Informations légales' }).getByRole('link', { name: 'CGV' }).click();
  await expect(page.getByRole('heading', { level: 1 })).toContainText('CGV');
});

test('lien « aller au contenu » accessible au clavier', async ({ page }) => {
  await page.goto('/');
  await page.keyboard.press('Tab');
  const skip = page.getByRole('link', { name: 'Aller au contenu' });
  await expect(skip).toBeFocused();
  await skip.press('Enter');
  await expect(page).toHaveURL(/#contenu$/);
});

test('tarifs : quotas issus de @manga/shared, aucun prix inventé', async ({ page }) => {
  await page.goto('/tarifs/');
  for (const plan of Object.values(PLANS)) {
    const card = page.locator(`[data-plan="${plan.id}"]`);
    await expect(card).toContainText(plan.label);
    await expect(card).toContainText(plan.pagesPerPeriod.toLocaleString('fr-FR'));
    await expect(card).toContainText('Prix à venir');
  }
  for (const pack of CREDIT_PACKS) {
    await expect(page.locator(`[data-pack="${pack.id}"]`)).toContainText('Prix à venir');
  }
  const text = (await page.locator('main').innerText()).replace(/\s+/g, ' ');
  expect(text).not.toMatch(/[€$£]|\d\s?(€|eur|euros)\b/i);
  expect(text).toMatch(/pas d’achat à vie/i);
});

test('pages légales accessibles et marquées « À valider juridiquement »', async ({ page }) => {
  for (const path of ['/mentions-legales/', '/confidentialite/', '/cgu/', '/cgv/']) {
    const res = await page.goto(path);
    expect(res?.status()).toBe(200);
    await expect(page.getByRole('note').first()).toContainText('À valider juridiquement');
    await expect(page.locator('.placeholder').first()).toBeVisible();
  }
});

test('page de téléchargement : placeholders des boutiques et zip', async ({ page }) => {
  await page.goto('/telechargement/');
  await expect(page.getByText('Bientôt disponible')).toHaveCount(2);
  await expect(page.getByTestId('zip-link')).toHaveAttribute('href', /manga-extension\.zip$/);
});

test('page compte : formulaires affichés sans session (API injoignable)', async ({ page }) => {
  await page.route('**/me', (route) => route.fulfill({ status: 401, json: { error: 'UNAUTHENTICATED', message: 'x' } }));
  await page.goto('/compte/');
  await expect(page.getByRole('heading', { name: 'Connexion' })).toBeVisible();
  await expect(page.getByRole('heading', { name: 'Inscription' })).toBeVisible();
});

test('404', async ({ page }) => {
  const res = await page.goto('/n-existe-pas/');
  expect(res?.status()).toBe(404);
  await expect(page.getByRole('heading', { name: 'Page introuvable' })).toBeVisible();
});

test('aucun script tiers ni requête externe', async ({ page }) => {
  const external: string[] = [];
  page.on('request', (req) => {
    if (!req.url().startsWith('http://127.0.0.1')) external.push(req.url());
  });
  for (const path of PAGES) await page.goto(path);
  expect(external).toEqual([]);
});

test('axe-core : aucune violation sur les pages principales', async ({ page }) => {
  for (const path of PAGES) {
    await page.goto(path);
    const results = await new AxeBuilder({ page }).withTags(['wcag2a', 'wcag2aa']).analyze();
    expect(results.violations.map((v) => `${path}: ${v.id}`)).toEqual([]);
  }
});

test('mobile : pas de défilement horizontal', async ({ page }) => {
  await page.setViewportSize({ width: 360, height: 740 });
  for (const path of PAGES) {
    await page.goto(path);
    const overflow = await page.evaluate(() => document.documentElement.scrollWidth > window.innerWidth);
    expect(overflow, path).toBe(false);
  }
});

// Le serveur e2e rejoue les en-têtes de vercel.json : la CSP stricte ne doit rien casser.
test('en-têtes de sécurité (vercel.json) : CSP appliquée, aucune violation, page compte interactive', async ({ page }) => {
  const violations: string[] = [];
  page.on('console', (msg) => {
    if (/content security policy/i.test(msg.text())) violations.push(msg.text());
  });
  page.on('pageerror', (err) => violations.push(err.message));
  await page.route('**/me', (route) => route.fulfill({ status: 401, json: { error: 'UNAUTHENTICATED', message: 'x' } }));
  for (const path of PAGES) {
    const res = await page.goto(path);
    const h = res?.headers() ?? {};
    expect(h['content-security-policy'], path).toContain("script-src 'self'");
    expect(h['strict-transport-security'], path).toContain('max-age=');
    expect(h['x-content-type-options'], path).toBe('nosniff');
    expect(h['referrer-policy'], path).toBeTruthy();
    expect(h['permissions-policy'], path).toBeTruthy();
  }
  await page.goto('/compte/');
  await expect(page.getByRole('heading', { name: 'Connexion' })).toBeVisible();
  expect(violations).toEqual([]);
});
