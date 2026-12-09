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
