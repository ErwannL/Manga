import { defineConfig } from '@playwright/test';

const PORT = 4322;

// Config dédiée à la démo : vidéo 1280×720, captures dans demo/output (ignoré par git).
// La vidéo MP4 unique est assemblée ensuite par `npm run demo:video` (demo/make-video.mjs).
export default defineConfig({
  testDir: '.',
  testMatch: 'demo.spec.ts',
  outputDir: 'output/videos-site',
  timeout: 180_000,
  workers: 1,
  reporter: 'list',
  use: {
    baseURL: `http://127.0.0.1:${PORT}`,
    viewport: { width: 1280, height: 720 },
    video: { mode: 'on', size: { width: 1280, height: 720 } },
    trace: 'off',
    launchOptions: {
      // PW_CHROMIUM_PATH : Chromium préinstallé dont la révision ne correspond pas à la version de Playwright.
      ...(process.env['PW_CHROMIUM_PATH'] ? { executablePath: process.env['PW_CHROMIUM_PATH'] } : {}),
    },
  },
  // Sert le build statique du site (apps/site/dist) : `npm run build` doit avoir été lancé.
  webServer: {
    command: `node ../apps/site/e2e/serve.mjs ${PORT}`,
    url: `http://127.0.0.1:${PORT}/`,
    reuseExistingServer: !process.env['CI'],
  },
});
