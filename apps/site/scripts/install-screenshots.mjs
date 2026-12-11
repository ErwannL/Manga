/* global document, window, chrome -- code évalué dans la page ou la popup par Playwright */
// Captures du tutoriel d'installation (page Téléchargement) : la vraie page chrome://extensions et la popup de
// l'extension, en français et en anglais, avec l'élément à cliquer entouré.
//
//   npm run build -w @manga/extension
//   node apps/site/scripts/install-screenshots.mjs            # Chromium de Playwright
//   PW_CHROMIUM_PATH=/chemin/vers/chrome node apps/site/scripts/install-screenshots.mjs
//
// Sorties : apps/site/public/img/installation/<fr|en>/*.png (deviceScaleFactor 2). À relancer quand l'interface
// de Chrome ou la popup change. Sous Linux, la langue de l'interface de Chrome vient de la variable LANGUAGE.
import { chromium } from 'playwright';
import { mkdirSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('../../..', import.meta.url));
const extension = join(root, 'apps/extension/dist');
const outRoot = join(root, 'apps/site/public/img/installation');

/**
 * Masque ce qui ne concerne pas l'utilisateur : la mention « navigateur géré » (propre à la machine de capture) et
 * les encarts promotionnels de la colonne de gauche (seul le lien Chrome Web Store reste).
 */
async function tidy(page) {
  await page.evaluate(() => {
    const manager = document.querySelector('extensions-manager')?.shadowRoot;
    const list = manager?.querySelector('extensions-item-list')?.shadowRoot;
    list?.querySelectorAll('managed-footnote').forEach((e) => (e.style.display = 'none'));
    // Colonne de gauche : un encart promotionnel (bloc sans id entre deux séparateurs) apparaît en mode développeur.
    const sidebar = manager?.querySelector('extensions-sidebar')?.shadowRoot;
    const blocks = Array.from(sidebar?.children ?? []).filter((e) => e.matches('div.cr-nav-menu-item:not(#moreExtensions)'));
    for (const el of blocks) {
      el.style.display = 'none';
      const before = el.previousElementSibling;
      if (before?.classList.contains('separator')) before.style.display = 'none';
    }
  });
}

/** Entoure un élément (même dans un shadow DOM) d'un cadre rouge, avec une pastille numérotée. */
async function highlight(page, locator, label) {
  const box = await locator.boundingBox();
  if (!box) throw new Error(`élément introuvable pour ${label}`);
  await page.evaluate(
    ({ box: b, label: text }) => {
      const pad = 6;
      // Le cadre reste dans la fenêtre (l'interrupteur du mode développeur touche le bord droit).
      const right = Math.min(b.x + b.width + pad, window.innerWidth - 10);
      b = { ...b, width: right - pad - b.x };
      const frame = document.createElement('div');
      frame.dataset.shot = '';
      Object.assign(frame.style, {
        position: 'fixed', boxSizing: 'border-box', left: `${b.x - pad}px`, top: `${b.y - pad}px`, width: `${b.width + 2 * pad}px`,
        height: `${b.height + 2 * pad}px`, border: '3px solid #d62f2f', borderRadius: '10px', zIndex: 99999,
        pointerEvents: 'none', boxShadow: '0 0 0 4px rgba(214, 47, 47, 0.18)',
      });
      const badge = document.createElement('div');
      badge.dataset.shot = '';
      badge.textContent = text;
      Object.assign(badge.style, {
        position: 'fixed', left: `${b.x - pad - 14}px`, top: `${b.y - pad - 14}px`, width: '28px', height: '28px',
        borderRadius: '50%', background: '#d62f2f', color: '#fff', font: '700 15px/28px system-ui, sans-serif',
        textAlign: 'center', zIndex: 100000, pointerEvents: 'none',
      });
      document.body.append(frame, badge);
    },
    { box, label },
  );
}

const clearHighlights = (page) => page.evaluate(() => document.querySelectorAll('[data-shot]').forEach((e) => e.remove()));

async function shoot(lang) {
  const out = join(outRoot, lang);
  mkdirSync(out, { recursive: true });
  const userDataDir = mkdtempSync(join(tmpdir(), 'lumiraw-shots-'));
  const context = await chromium.launchPersistentContext(userDataDir, {
    ...(process.env.PW_CHROMIUM_PATH ? { executablePath: process.env.PW_CHROMIUM_PATH } : { channel: 'chromium' }),
    headless: true,
    locale: lang === 'fr' ? 'fr-FR' : 'en-US',
    viewport: { width: 1100, height: 680 },
    deviceScaleFactor: 2,
    env: { ...process.env, LANGUAGE: lang === 'fr' ? 'fr' : 'en', LANG: lang === 'fr' ? 'fr_FR.UTF-8' : 'en_US.UTF-8' },
    args: [`--disable-extensions-except=${extension}`, `--load-extension=${extension}`, `--lang=${lang === 'fr' ? 'fr-FR' : 'en-US'}`],
  });
  try {
    const sw = context.serviceWorkers()[0] ?? (await context.waitForEvent('serviceworker'));
    const extensionId = new URL(sw.url()).host;
    const page = context.pages()[0] ?? (await context.newPage());
    await page.goto('chrome://extensions');
    const devMode = page.locator('#devMode');
    await devMode.waitFor();
    await tidy(page);
    // Le mode développeur peut rester actif d'un profil à l'autre : on part toujours de « désactivé ».
    if ((await devMode.getAttribute('aria-pressed')) === 'true') await devMode.click();
    await page.waitForTimeout(400);

    // 1. Interrupteur « Mode développeur », en haut à droite.
    await highlight(page, devMode, '1');
    await page.screenshot({ path: join(out, '1-mode-developpeur.png'), clip: { x: 0, y: 0, width: 1100, height: 330 } });
    await clearHighlights(page);

    // 2. Bouton « Charger l'extension non empaquetée », apparu à gauche.
    await devMode.click();
    const loadUnpacked = page.locator('#loadUnpacked');
    await loadUnpacked.waitFor();
    await page.waitForTimeout(400);
    await tidy(page);
    await highlight(page, loadUnpacked, '2');
    await page.screenshot({ path: join(out, '2-charger.png'), clip: { x: 0, y: 0, width: 1100, height: 330 } });
    await clearHighlights(page);

    // 3. Carte de l'extension installée (nom, interrupteur « activée »).
    const card = page.locator(`extensions-item#${extensionId}`);
    await card.waitFor();
    await page.waitForTimeout(400);
    await tidy(page);
    await highlight(page, card, '3');
    const cardBox = await card.boundingBox();
    await page.screenshot({
      path: join(out, '3-extension-installee.png'),
      clip: { x: 0, y: Math.max(0, cardBox.y - 110), width: 1100, height: Math.min(680 - Math.max(0, cardBox.y - 110), cardBox.height + 160) },
    });
    await clearHighlights(page);

    // 4. Popup connectée, sans clé : bloc « Ma clé Anthropic ». Session factice : la popup n'a pas besoin de l'API ici.
    await sw.evaluate(async (uiLang) => {
      await chrome.storage.session.set({ token: 't'.repeat(43), email: 'vous@exemple.fr' });
      await chrome.storage.local.set({ uiLang });
      await chrome.storage.local.remove('anthropicKey');
    }, lang);
    const popup = await context.newPage();
    await popup.setViewportSize({ width: 384, height: 900 });
    await popup.goto(`chrome-extension://${extensionId}/popup.html`);
    const keyView = popup.locator('#key-view');
    await keyView.waitFor({ state: 'visible' });
    await popup.locator('#anthropic-key').fill('sk-ant-api03-••••••••••••••••');
    await highlight(popup, keyView, '4');
    const main = popup.locator('main');
    const mainBox = await main.boundingBox();
    const keyBox = await keyView.boundingBox();
    await popup.screenshot({
      path: join(out, '4-cle-anthropic.png'),
      clip: { x: 0, y: 0, width: mainBox.width, height: Math.min(900, keyBox.y + keyBox.height + 24) },
    });
    await popup.close();
  } finally {
    await context.close();
    rmSync(userDataDir, { recursive: true, force: true });
  }
}

for (const lang of ['fr', 'en']) {
  await shoot(lang);
  console.log(`Captures ${lang} : ${join(outRoot, lang)}`);
}
