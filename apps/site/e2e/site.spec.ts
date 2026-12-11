import AxeBuilder from '@axe-core/playwright';
import { expect, test } from '@playwright/test';
import type { Page } from '@playwright/test';
import { CREDIT_PACKS, PLANS, PRODUCT_NAME } from '@manga/shared';

const PAGES = [
  '/',
  '/fonctionnalites/',
  '/tarifs/',
  '/telechargement/',
  '/compte/',
  '/paiement/',
  '/mentions-legales/',
  '/confidentialite/',
  '/cgu/',
  '/cgv/',
];

const EN_PAGES = ['/en/', '/en/features/', '/en/pricing/', '/en/download/', '/en/account/'];

test('navigation principale et pied de page', async ({ page }) => {
  await page.goto('/');
  await expect(page).toHaveTitle(new RegExp(PRODUCT_NAME));
  await expect(page.getByRole('link', { name: PRODUCT_NAME })).toBeVisible();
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

test('page de téléchargement : pas de boutique fantôme, zip expliqué', async ({ page }) => {
  await page.goto('/telechargement/');
  await expect(page.getByText('Bientôt disponible')).toHaveCount(0);
  await expect(page.getByTestId('why-zip')).toContainText('Pourquoi pas de boutique');
  await expect(page.getByTestId('zip-link')).toHaveAttribute('href', /manga-extension\.zip$/);
  await expect(page.getByTestId('zip-link')).toHaveText('Télécharger le zip');
});

test('téléchargement : tutoriel pas à pas avec captures, adresses à copier et guide de la clé Anthropic', async ({ page, context, browserName }) => {
  await page.goto('/telechargement/');
  const steps = page.locator('[data-testid="install-steps"] > li');
  await expect(steps).toHaveCount(7);
  await expect(steps.nth(1)).toContainText('Extraire tout');
  await expect(steps.nth(3)).toContainText('Mode développeur');
  // Captures réelles de chrome://extensions et de la popup : chargées, décrites, sans saut de mise en page.
  const shots = page.locator('[data-testid="install-steps"] figure.shot img');
  await expect(shots).toHaveCount(4);
  for (const img of await shots.all()) {
    await img.scrollIntoViewIfNeeded();
    await expect(img).toHaveAttribute('src', /^\/img\/installation\/fr\/.+\.png$/);
    expect((await img.getAttribute('alt'))?.length ?? 0).toBeGreaterThan(20);
    expect(Number(await img.getAttribute('width'))).toBeGreaterThan(0);
    await expect.poll(() => img.evaluate((el) => (el as HTMLImageElement).naturalWidth)).toBeGreaterThan(0);
  }
  // Un site ne peut pas ouvrir chrome://extensions : bouton « Copier » pour chaque navigateur.
  const rows = page.locator('.copy-row');
  await expect(rows).toHaveCount(4);
  await expect(rows.locator('code')).toHaveText(['chrome://extensions', 'edge://extensions', 'brave://extensions', 'opera://extensions']);
  if (browserName === 'chromium') {
    await context.grantPermissions(['clipboard-read', 'clipboard-write']);
    await page.getByRole('button', { name: 'Copier l’adresse chrome://extensions' }).click();
    await expect(page.locator('[data-copy-status]')).toHaveText('Adresse copiée : collez-la dans la barre d’adresse.');
    expect(await page.evaluate(() => navigator.clipboard.readText())).toBe('chrome://extensions');
  }
  // Guide de la clé : ancre utilisée par l'extension, liens vers la console Anthropic dans un nouvel onglet.
  await page.getByRole('link', { name: 'Voici comment l’obtenir' }).click();
  await expect(page).toHaveURL(/#anthropic-key$/);
  await expect(page.getByRole('heading', { name: 'Obtenir votre clé Anthropic' })).toBeVisible();
  await expect(page.locator('[data-testid="key-steps"] > li')).toHaveCount(4);
  const console = page.getByRole('link', { name: 'console Anthropic' });
  await expect(console).toHaveAttribute('href', 'https://platform.claude.com/');
  await expect(console).toHaveAttribute('target', '_blank');
  await expect(page.getByTestId('key-privacy')).toContainText('ni journalisée');

  await page.goto('/en/download/');
  await expect(page.locator('[data-testid="install-steps"] figure.shot img').first()).toHaveAttribute('src', /^\/img\/installation\/en\//);
  await expect(page.getByRole('heading', { name: 'Get your Anthropic key' })).toBeVisible();
});

// Site déployé seul (serveur games) : /me et /auth/* tombent sur la page 404 HTML du site, pas sur l'API.
test('compte sans API derrière le site : message clair au lieu de « Erreur 404 », formulaires bloqués', async ({ page }) => {
  let registerCalls = 0;
  await page.route('**/auth/register', (route) => {
    registerCalls++;
    return route.fulfill({ status: 404, contentType: 'text/html', body: '<!doctype html><title>404</title>' });
  });
  await page.goto('/compte/');
  await expect(page.locator('#status')).toHaveText(/Les comptes ne sont pas encore ouverts/);
  await expect(page.locator('#status')).not.toContainText('404');
  await expect(page.locator('#register-form button[type="submit"]')).toBeDisabled();
  await expect(page.locator('#register-form input[type="email"]')).toBeDisabled();
  await expect(page.locator('#login-form button[type="submit"]')).toBeDisabled();
  expect(registerCalls).toBe(0);

  await page.goto('/en/account/');
  await expect(page.locator('#status')).toHaveText(/Accounts are not open yet/);
  await expect(page.locator('#login-form button[type="submit"]')).toBeDisabled();
});

test('page compte : formulaires affichés sans session (API injoignable)', async ({ page }) => {
  await page.route('**/me', (route) => route.fulfill({ status: 401, json: { error: 'UNAUTHENTICATED', message: 'x' } }));
  await page.goto('/compte/');
  await expect(page.getByRole('heading', { name: 'Connexion' })).toBeVisible();
  await expect(page.getByRole('heading', { name: 'Inscription' })).toBeVisible();
});

const USER = { id: '00000000-0000-4000-8000-000000000001', email: 'a@b.fr', plan: 'free', credits: 0, createdAt: '2026-12-01T00:00:00.000Z' };
const QUOTA = { plan: 'free', pagesPerPeriod: 10, pagesUsed: 0, pagesRemaining: 10, credits: 0, periodStart: '2026-12-01', periodEnd: '2027-01-01' };

async function mockMember(page: Page): Promise<void> {
  await page.route('**/me', (route) => route.fulfill({ json: { user: USER } }));
  await page.route('**/me/usage', (route) => route.fulfill({ json: { quota: QUOTA, totalCostMicroEur: 0, costLogs: [] } }));
}

test('compte : paiement indisponible (503) -> boutons désactivés avec message, aucun prix', async ({ page }) => {
  await mockMember(page);
  await page.route('**/billing/status', (route) => route.fulfill({ status: 503, json: { error: 'PAYMENTS_DISABLED', message: 'x' } }));
  await page.goto('/compte/');
  await expect(page.locator('#billing-msg')).toContainText('pas encore ouvert');
  await expect(page.locator('#subscribe-monthly')).toBeDisabled();
  await expect(page.locator('#subscribe-annual')).toBeDisabled();
  for (const b of await page.locator('button[data-pack]').all()) await expect(b).toBeDisabled();
  await expect(page.locator('#billing')).not.toContainText(/[€$]/);
});

test('compte : parcours de paiement (mode test simulé) -> redirection Checkout -> page de retour', async ({ page }) => {
  await mockMember(page);
  const available = { monthly: true, annual: true, credits: ['pack_50', 'pack_200', 'pack_1000'] };
  await page.route('**/billing/status', (route) =>
    route.fulfill({ json: { plan: 'free', credits: 0, subscription: null, canManage: false, available } }),
  );
  let body: unknown;
  await page.route('**/billing/checkout', (route) => {
    body = route.request().postDataJSON();
    // « Stripe » est simulé : on renvoie directement vers la page de retour du site.
    return route.fulfill({ json: { url: 'http://127.0.0.1:4321/paiement/?statut=succes' } });
  });
  await page.goto('/compte/');
  await expect(page.locator('#billing-msg')).toContainText('Prix à venir');
  await expect(page.locator('#subscribe-monthly')).toBeEnabled();
  await page.locator('#subscribe-monthly').click();
  await page.waitForURL('**/paiement/?statut=succes');
  expect(body).toEqual({ kind: 'monthly' });
  await expect(page.getByText('Votre paiement a été transmis')).toBeVisible();

  await page.goto('/compte/');
  await page.locator('button[data-pack="pack_200"]').click();
  await page.waitForURL('**/paiement/?statut=succes');
  expect(body).toEqual({ kind: 'credits', pack: 'pack_200' });

  await page.goto('/paiement/?statut=annule');
  await expect(page.getByText('Paiement annulé')).toBeVisible();
});

test('compte : clés d’API — création, secret affiché une seule fois, disparition au rechargement, révocation', async ({ page, context }) => {
  await context.grantPermissions(['clipboard-read', 'clipboard-write']);
  await mockMember(page);
  await page.route('**/billing/status', (route) => route.fulfill({ status: 503, json: { error: 'PAYMENTS_DISABLED', message: 'x' } }));
  const SECRET = 'mk_test_0123456789abcdef_AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA';
  type Key = { id: string; name: string; prefix: string; createdAt: string; lastUsedAt: string | null; revokedAt: string | null };
  const keys: Key[] = [];
  let createBody: unknown;
  await page.route('**/me/api-keys', (route) => {
    if (route.request().method() === 'POST') {
      createBody = route.request().postDataJSON();
      const apiKey: Key = {
        id: '11111111-1111-4111-8111-111111111111',
        name: (createBody as { name: string }).name,
        prefix: 'mk_test_0123456789abcdef',
        createdAt: '2026-12-09T10:00:00.000Z',
        lastUsedAt: null,
        revokedAt: null,
      };
      keys.push(apiKey);
      return route.fulfill({ status: 201, json: { apiKey, key: SECRET } });
    }
    return route.fulfill({ json: { apiKeys: keys } });
  });
  let revokedId = '';
  await page.route('**/me/api-keys/*', (route) => {
    revokedId = route.request().url().split('/').pop() ?? '';
    keys.length = 0;
    return route.fulfill({ status: 204, body: '' });
  });

  await page.goto('/compte/');
  await expect(page.locator('#keys-empty')).toBeVisible();
  await expect(page.locator('#new-key')).toBeHidden();

  // Création au clavier : le nom, puis Entrée.
  await page.getByLabel('Nom de la nouvelle clé').fill('Studio prod');
  await page.getByLabel('Nom de la nouvelle clé').press('Enter');
  expect(createBody).toEqual({ name: 'Studio prod' });
  await expect(page.locator('#new-key')).toBeVisible();
  await expect(page.getByLabel('Votre nouvelle clé')).toHaveValue(SECRET);
  await expect(page.getByLabel('Votre nouvelle clé')).toBeFocused();
  await expect(page.locator('#new-key')).toContainText('ne sera plus jamais affichée');
  await expect(page.locator('#status')).toHaveAttribute('aria-live', 'polite');
  await expect(page.locator('#status')).toContainText('Clé créée');

  // Copie dans le presse-papiers.
  await page.getByRole('button', { name: 'Copier la clé' }).click();
  await expect(page.locator('#status')).toContainText('Clé copiée');
  expect(await page.evaluate(() => navigator.clipboard.readText())).toBe(SECRET);

  // La liste ne montre que nom, préfixe et dates : jamais le secret complet.
  const row = page.locator('#keys-body tr');
  await expect(row).toHaveCount(1);
  await expect(row).toContainText('Studio prod');
  await expect(row).toContainText('mk_test_0123456789abcdef');
  await expect(row).toContainText('Jamais utilisée');
  await expect(page.locator('#keys-table')).not.toContainText(SECRET);

  // Rechargement : la clé reste listée, le secret a disparu.
  await page.reload();
  await expect(page.locator('#keys-body tr')).toHaveCount(1);
  await expect(page.locator('#new-key')).toBeHidden();
  await expect(page.getByLabel('Votre nouvelle clé')).toHaveValue('');
  expect(await page.content()).not.toContain(SECRET);

  // Révocation avec confirmation : refuser ne change rien, accepter révoque.
  page.once('dialog', (d) => void d.dismiss());
  await page.getByRole('button', { name: 'Révoquer la clé Studio prod' }).click();
  await expect(page.locator('#keys-body tr')).toHaveCount(1);
  expect(revokedId).toBe('');
  page.once('dialog', (d) => {
    expect(d.message()).toContain('Studio prod');
    void d.accept();
  });
  await page.getByRole('button', { name: 'Révoquer la clé Studio prod' }).click();
  await expect(page.locator('#status')).toContainText('révoquée');
  await expect(page.locator('#keys-empty')).toBeVisible();
  expect(revokedId).toBe('11111111-1111-4111-8111-111111111111');

  const results = await new AxeBuilder({ page }).analyze();
  expect(results.violations).toEqual([]);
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
  for (const path of [...PAGES, ...EN_PAGES]) await page.goto(path);
  expect(external).toEqual([]);
});

test('axe-core : aucune violation sur les pages principales', async ({ page }) => {
  for (const path of [...PAGES, ...EN_PAGES]) {
    await page.goto(path);
    const results = await new AxeBuilder({ page }).withTags(['wcag2a', 'wcag2aa']).analyze();
    expect(results.violations.map((v) => `${path}: ${v.id}`)).toEqual([]);
  }
});

test('mobile : pas de défilement horizontal', async ({ page }) => {
  await page.setViewportSize({ width: 360, height: 740 });
  for (const path of [...PAGES, ...EN_PAGES]) {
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

test('compte : choix de la langue de traduction — groupes, avertissement aria-live pour une langue bêta, synchro avec le compte', async ({ page }) => {
  await mockMember(page);
  await page.route('**/billing/status', (route) => route.fulfill({ status: 503, json: { error: 'PAYMENTS_DISABLED', message: 'x' } }));
  let patched: unknown;
  await page.route('**/me/preferences', (route) => {
    if (route.request().method() === 'PATCH') {
      patched = route.request().postDataJSON();
      return route.fulfill({ json: patched });
    }
    return route.fulfill({ json: { targetLanguage: 'fr' } });
  });
  await page.goto('/compte/');
  const select = page.getByLabel('Traduire vers');
  await expect(select).toHaveValue('fr');
  await expect(page.locator('#lang-warning')).toBeHidden();
  // Groupes : recommandées (fr, en) puis bêta.
  await expect(page.locator('#target-language optgroup')).toHaveCount(2);
  await expect(page.locator('#target-language optgroup[label^="Recommandées"] option')).toHaveCount(2);
  expect(await page.locator('#target-language optgroup[label^="Bêta"] option').count()).toBeGreaterThan(50);
  await expect(page.locator('#lang-warning')).toHaveAttribute('aria-live', 'polite');

  // Clavier : le sélecteur reçoit le focus et se commande sans souris.
  await select.focus();
  await select.selectOption('pt-BR');
  await expect(page.locator('#lang-warning')).toBeVisible();
  await expect(page.locator('#lang-warning')).toContainText('bêta');
  await expect(page.locator('#status')).toContainText('enregistrée');
  expect(patched).toEqual({ targetLanguage: 'pt-BR' });

  await select.selectOption('en');
  await expect(page.locator('#lang-warning')).toBeHidden();
  expect(patched).toEqual({ targetLanguage: 'en' });

  const results = await new AxeBuilder({ page }).withTags(['wcag2a', 'wcag2aa']).analyze();
  expect(results.violations).toEqual([]);
});

test('compte : la préférence du compte est restaurée au chargement (langue bêta -> avertissement visible)', async ({ page }) => {
  await mockMember(page);
  await page.route('**/billing/status', (route) => route.fulfill({ status: 503, json: { error: 'PAYMENTS_DISABLED', message: 'x' } }));
  await page.route('**/me/preferences', (route) => route.fulfill({ json: { targetLanguage: 'ko' } }));
  await page.goto('/compte/');
  await expect(page.getByLabel('Traduire vers')).toHaveValue('ko');
  await expect(page.locator('#lang-warning')).toBeVisible();
});

test('fonctionnalités et tarifs : mention honnête sur la qualité des langues', async ({ page }) => {
  for (const path of ['/fonctionnalites/', '/tarifs/']) {
    await page.goto(path);
    await expect(page.getByTestId('language-quality')).toContainText('Français et anglais : qualité optimale. Plus de 50 autres langues en bêta.');
  }
});

test('/en/ : l’accueil est en anglais, avec hreflang et note sur les documents juridiques', async ({ page }) => {
  await page.goto('/en/');
  await expect(page.locator('html')).toHaveAttribute('lang', 'en');
  await expect(page).toHaveTitle(/Legal manga translation/);
  await expect(page.getByRole('heading', { level: 1 })).toContainText('Every bubble keeps its voice');
  const main = page.getByRole('navigation', { name: 'Main navigation' });
  for (const name of ['Home', 'Features', 'Pricing', 'Download', 'Account']) await expect(main.getByRole('link', { name })).toBeVisible();
  await expect(page.getByTestId('legal-note')).toHaveText('Legal documents are available in French');
  await expect(page.getByRole('navigation', { name: 'Legal information' }).getByRole('link', { name: 'CGV' })).toHaveAttribute('href', '/cgv/');
  await expect(page.locator('link[rel="alternate"][hreflang="fr"]')).toHaveAttribute('href', '/');
  await expect(page.locator('link[rel="alternate"][hreflang="en"]')).toHaveAttribute('href', '/en/');
  await expect(page.locator('link[rel="alternate"][hreflang="x-default"]')).toHaveAttribute('href', '/');
  // Honnêteté : essai limité, légende de la ligne anglaise, aucun prix chiffré.
  await expect(page.getByText('Trial on 3 chapters; pricing to come.')).toBeVisible();
  await expect(page.locator('.trio-note')).toContainText('hand-written illustration, not tool output');
  await page.goto('/en/pricing/');
  const text = (await page.locator('main').innerText()).replace(/\s+/g, ' ');
  expect(text).toMatch(/price to come/i);
  expect(text).not.toMatch(/[€$£]/);
  expect(text).toMatch(/no lifetime purchase/i);
  await expect(page.getByTestId('language-quality')).toContainText('French and English: optimal quality.');
  await expect(page.locator('[data-plan="monthly"]')).toContainText('300 pages per month');
  await expect(page.locator('[data-pack="pack_1000"]')).toContainText('1,000');
});

test('sélecteur de langue : FR ↔ EN garde la même page, dans les deux sens', async ({ page }) => {
  await page.goto('/en/pricing/');
  await page.locator('a[data-lang-switch="fr"]').click();
  await expect(page).toHaveURL(/\/tarifs\/$/);
  await expect(page.locator('html')).toHaveAttribute('lang', 'fr');
  await page.locator('a[data-lang-switch="en"]').click();
  await expect(page).toHaveURL(/\/en\/pricing\/$/);
  await expect(page.getByRole('heading', { level: 1 })).toContainText('One ticket a month');
  await page.goto('/telechargement/');
  await page.locator('a[data-lang-switch="en"]').click();
  await expect(page).toHaveURL(/\/en\/download\/$/);
  await expect(page.getByTestId('why-zip')).toContainText('Why no store');
  await page.locator('a[data-lang-switch="fr"]').click();
  await expect(page).toHaveURL(/\/telechargement\/$/);
  for (const [fr, en] of [['/', '/en/'], ['/fonctionnalites/', '/en/features/'], ['/compte/', '/en/account/']] as const) {
    await page.goto(fr);
    await page.locator('a[data-lang-switch="en"]').click();
    await expect(page).toHaveURL(new RegExp(`${en}$`));
  }
  // Une page légale (française seulement) renvoie à l'accueil de l'autre langue.
  await page.goto('/cgu/');
  await page.locator('a[data-lang-switch="en"]').click();
  await expect(page).toHaveURL(/\/en\/$/);
});

test('/en/ : mobile 390 px, pas de défilement horizontal', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  for (const path of EN_PAGES) {
    await page.goto(path);
    const overflow = await page.evaluate(() => document.documentElement.scrollWidth > window.innerWidth);
    expect(overflow, path).toBe(false);
  }
});

test('CTA d’installation de l’en-tête : masqué à 390 px, visible à 1440 px, navigation toujours utilisable', async ({ page }) => {
  for (const [path, label, nav] of [
    ['/', 'Installer l’extension', 'Navigation principale'],
    ['/en/', 'Get the extension', 'Main navigation'],
  ] as const) {
    await page.setViewportSize({ width: 390, height: 844 });
    await page.goto(path);
    const cta = page.locator('header.site .head-cta');
    await expect(cta).toHaveText(label);
    await expect(cta).toBeHidden();
    const links = page.getByRole('navigation', { name: nav }).getByRole('link');
    expect(await links.count()).toBeGreaterThan(2);
    await expect(links.first()).toBeVisible();
    await page.setViewportSize({ width: 1440, height: 900 });
    await expect(cta).toBeVisible();
  }
});

test('/en/account : mauvais mot de passe, message d’erreur de l’API en anglais', async ({ page }) => {
  await page.route('**/me', (route) => route.fulfill({ status: 401, json: { error: 'UNAUTHENTICATED', message: 'x' } }));
  await page.route('**/auth/login', (route) =>
    route.fulfill({ status: 401, json: { error: 'INVALID_CREDENTIALS', message: 'Email ou mot de passe incorrect' } }),
  );
  await page.goto('/en/account/');
  await page.locator('#login-form input[type="email"]').fill('a@b.fr');
  await page.locator('#login-form input[type="password"]').fill('wrong-password-1');
  await page.locator('#login-form button[type="submit"]').click();
  await expect(page.locator('#status')).toHaveText('Incorrect email or password.');
  // Code inconnu : repli sur le message du serveur.
  await page.unroute('**/auth/login');
  await page.route('**/auth/login', (route) => route.fulfill({ status: 418, json: { error: 'SOMETHING_NEW', message: 'Message serveur' } }));
  await page.locator('#login-form button[type="submit"]').click();
  await expect(page.locator('#status')).toHaveText('Message serveur');
});

test('/en/account : textes anglais, messages d’état traduits', async ({ page }) => {
  await page.route('**/me', (route) => route.fulfill({ status: 401, json: { error: 'UNAUTHENTICATED', message: 'x' } }));
  await page.route('**/auth/login', (route) => route.abort('failed'));
  await page.goto('/en/account/');
  await expect(page.getByRole('heading', { name: 'Sign in' })).toBeVisible();
  await expect(page.getByRole('heading', { name: 'Sign up' })).toBeVisible();
  await page.locator('#login-form input[type="email"]').fill('a@b.fr');
  await page.locator('#login-form input[type="password"]').fill('0123456789ab');
  await page.locator('#login-form button[type="submit"]').click();
  await expect(page.locator('#status')).toContainText('Cannot reach the server');
});

test('/en/account : espace membre en anglais (quota, langue, paiement, clés)', async ({ page }) => {
  await mockMember(page);
  await page.route('**/billing/status', (route) => route.fulfill({ status: 503, json: { error: 'PAYMENTS_DISABLED', message: 'x' } }));
  await page.route('**/me/preferences', (route) => route.fulfill({ json: { targetLanguage: 'fr' } }));
  await page.route('**/me/api-keys', (route) => route.fulfill({ json: { apiKeys: [] } }));
  await page.goto('/en/account/');
  await expect(page.locator('#quota-text')).toContainText('0 / 10 pages used this month, 10 left.');
  await expect(page.locator('#billing-msg')).toContainText('Payment is not open yet');
  await expect(page.locator('#subscribe-monthly')).toHaveText('Subscribe (monthly)');
  await expect(page.locator('#keys-empty')).toHaveText('No API keys yet.');
  await expect(page.getByLabel('Translate into')).toHaveValue('fr');
  await expect(page.locator('#target-language optgroup[label^="Recommended"] option')).toHaveCount(2);
  await page.getByLabel('Translate into').selectOption('pt-BR');
  await expect(page.locator('#lang-warning')).toContainText('Beta language');
  await expect(page.locator('#billing')).not.toContainText(/[€$]/);
  const results = await new AxeBuilder({ page }).withTags(['wcag2a', 'wcag2aa']).analyze();
  expect(results.violations).toEqual([]);
});

test('404 en anglais sous /en/, 404 français ailleurs avec renvoi vers l’anglais', async ({ page }) => {
  const res = await page.goto('/en/does-not-exist/');
  expect(res?.status()).toBe(404);
  await expect(page.locator('html')).toHaveAttribute('lang', 'en');
  await expect(page.getByRole('heading', { name: 'Page not found' })).toBeVisible();
  await expect(page.getByRole('link', { name: 'Back to the home page' })).toHaveAttribute('href', '/en/');
  const axe = await new AxeBuilder({ page }).withTags(['wcag2a', 'wcag2aa']).analyze();
  expect(axe.violations).toEqual([]);
  await page.goto('/n-existe-pas/');
  await expect(page.getByTestId('not-found-en').getByRole('link')).toHaveAttribute('href', '/en/');
});

const DEMO = {
  fr: { path: '/', labels: ['Original (日本語)', 'Français', 'English'] },
  en: { path: '/en/', labels: ['Original (日本語)', 'French', 'English'] },
} as const;

for (const lang of ['fr', 'en'] as const) {
  test(`accueil ${lang} : la démo montre trois cases avec le vrai texte dans des bulles HTML`, async ({ page }) => {
    await page.goto(DEMO[lang].path);
    const demo = page.locator('#trois-langues');
    await demo.scrollIntoViewIfNeeded();
    const bubbles = demo.locator('.bubble');
    await expect(bubbles).toHaveCount(3);
    await expect(bubbles.nth(0)).toHaveText('「仲間となら、どんな壁も越えられる。」');
    await expect(bubbles.nth(1)).toHaveText('« Avec mes amis, aucun mur ne m’arrête. »');
    await expect(bubbles.nth(2)).toHaveText('“With my friends, no wall can stop me.”');
    await expect(bubbles.nth(0)).toHaveAttribute('lang', 'ja');
    await expect(demo.locator('.chip-tab')).toHaveText([...DEMO[lang].labels]);
    // Les bulles apparaissent à l'entrée dans l'écran : toutes visibles (opacité 1) une fois l'animation finie.
    await expect.poll(() => bubbles.evaluateAll((els) => els.map((e) => getComputedStyle(e).opacity))).toEqual(['1', '1', '1']);
  });

  test(`accueil ${lang} : bulles immobiles et visibles avec prefers-reduced-motion`, async ({ browser }) => {
    const ctx = await browser.newContext({ reducedMotion: 'reduce' });
    const page = await ctx.newPage();
    await page.goto(DEMO[lang].path);
    await expect(page.locator('#trois-langues.js-ready')).toHaveCount(0);
    await expect(page.locator('#trois-langues .bubble').first()).toBeVisible();
    expect(await page.locator('#trois-langues .bubble').first().evaluate((e) => getComputedStyle(e).opacity)).toBe('1');
    await ctx.close();
  });

  test(`accueil ${lang} : la bulle de salutation de l’héroïne change de langue (aria-live off, étiquette statique)`, async ({ page }) => {
    await page.goto(DEMO[lang].path);
    const art = page.locator('[data-greet]');
    await art.scrollIntoViewIfNeeded();
    await expect(art.locator('.greet')).toHaveAttribute('aria-label', /.+/);
    await expect(art.locator('.greet-cycle')).toHaveAttribute('aria-live', 'off');
    await expect(art.locator('[data-greet-word]')).toHaveCount(11);
    await expect(art.locator('[data-greet-word][lang="ar"]')).toHaveAttribute('dir', 'rtl');
    await expect(art).toHaveClass(/is-cycling/);
    const seen = new Set<string>();
    await expect
      .poll(async () => {
        seen.add((await art.locator('.greet-word.is-on').textContent()) ?? '');
        return seen.size;
      }, { timeout: 8000, intervals: [200] })
      .toBeGreaterThanOrEqual(3);
    await expect(art.locator('.lang-floaters')).toHaveAttribute('aria-hidden', 'true');
    await expect(art.locator('.lang-floaters li')).toHaveCount(5);
  });

  test(`accueil ${lang} : bulle de salutation statique avec prefers-reduced-motion`, async ({ browser }) => {
    const ctx = await browser.newContext({ reducedMotion: 'reduce' });
    const page = await ctx.newPage();
    await page.goto(DEMO[lang].path);
    const art = page.locator('[data-greet]');
    await art.scrollIntoViewIfNeeded();
    await expect(art).not.toHaveClass(/is-cycling/);
    const expected = lang === 'fr' ? 'Bonjour · Hello · こんにちは' : 'Hello · Bonjour · こんにちは';
    await expect(art.locator('.greet-static')).toBeVisible();
    await expect(art.locator('.greet-static')).toHaveText(expected);
    await expect(art.locator('.greet-cycle')).toBeHidden();
    const anim = await art.locator('.lang-floaters .fl').first().evaluate((e) => getComputedStyle(e).animationName);
    expect(anim).toBe('none');
    await ctx.close();
  });

  test(`accueil ${lang} : 390 px, pas de défilement horizontal (scrollWidth <= clientWidth)`, async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    await page.goto(DEMO[lang].path);
    const [scroll, client] = await page.evaluate(() => [document.documentElement.scrollWidth, document.documentElement.clientWidth]);
    expect(scroll).toBeLessThanOrEqual(client!);
  });

  test(`accueil ${lang} : les cinq poses de l’héroïne se chargent (WebP transparent, texte alternatif) sans masquer les boutons`, async ({ page }) => {
    await page.goto(DEMO[lang].path);
    const casts = page.locator('[data-cast]');
    await expect(casts).toHaveCount(5);
    await expect(page.locator('[data-cast] img[alt=""]')).toHaveCount(0);
    for (const el of await casts.locator('img').all()) {
      await el.evaluate((i: HTMLImageElement) => i.scrollIntoView({ block: 'center' }));
      await expect.poll(() => el.evaluate((i: HTMLImageElement) => i.complete && i.naturalWidth > 0), { timeout: 5000 }).toBe(true);
    }
    await page.evaluate(() => window.scrollTo(0, 0));
    // Aucun personnage ne recouvre un bouton d'action du hero.
    const overlaps = await page.evaluate(() => {
      const boxes = [...document.querySelectorAll('.hero .actions .btn')].map((b) => b.getBoundingClientRect());
      return [...document.querySelectorAll('[data-cast]')].some((c) => {
        const r = c.getBoundingClientRect();
        return boxes.some((b) => r.left < b.right && r.right > b.left && r.top < b.bottom && r.bottom > b.top);
      });
    });
    expect(overlaps).toBe(false);
  });
}
