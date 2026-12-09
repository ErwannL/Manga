import { defineConfig, devices } from '@playwright/test';

const PORT = 4322;

// Émulation mobile : tailles d'écran, UA, tactile et DPR des appareils. Les deux projets tournent sur Chromium
// (seul navigateur installé en CI, comme pour e2e-site) : l'iPhone est donc émulé, pas du vrai WebKit/Safari.
const chromium = { browserName: 'chromium' as const, defaultBrowserType: 'chromium' as const };

export default defineConfig({
  testDir: 'e2e',
  timeout: 30_000,
  reporter: process.env['CI'] ? [['list'], ['html', { open: 'never' }]] : 'list',
  use: {
    baseURL: `http://127.0.0.1:${PORT}`,
    // Réglage « Langue de l'interface » en `auto` : les parcours existants vérifient l'interface française.
    locale: 'fr-FR',
    trace: 'retain-on-failure',
    launchOptions: {
      // PW_CHROMIUM_PATH : Chromium préinstallé dont la révision ne correspond pas à la version de Playwright.
      ...(process.env['PW_CHROMIUM_PATH'] ? { executablePath: process.env['PW_CHROMIUM_PATH'] } : {}),
    },
  },
  projects: [
    { name: 'pixel-7', use: { ...devices['Pixel 7'], ...chromium } },
    { name: 'iphone-14', use: { ...devices['iPhone 14'], ...chromium } },
  ],
  // Sert le build (dist/) tel quel, comme un hébergeur statique. VITE_API_URL est figée au build (http://localhost:3000 par défaut) ; l'API est simulée par page.route.
  webServer: {
    command: 'npx vite preview --host 127.0.0.1 --port 4322 --strictPort',
    url: `http://127.0.0.1:${PORT}/`,
    reuseExistingServer: !process.env['CI'],
  },
});
