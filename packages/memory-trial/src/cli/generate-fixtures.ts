import { mkdir, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { renderFixtureHtml } from '@manga/pipeline';
import { TRIAL_CHAPTERS, chaptersTruth } from '../chapters.js';

/**
 * Rend les pages en PNG avec Chromium (Playwright) et Noto Sans CJK JP (OFL, paquet `fonts-noto-cjk`),
 * comme `packages/pipeline` (`npm run fixtures:generate -w @manga/pipeline`), puis écrit `chapters.json`.
 */
const dir = fileURLToPath(new URL('../../fixtures', import.meta.url));
const { chromium } = await import('playwright');
await mkdir(dir, { recursive: true });
const browser = await chromium.launch(
  process.env['CHROMIUM_EXECUTABLE_PATH'] ? { executablePath: process.env['CHROMIUM_EXECUTABLE_PATH'] } : {},
);
try {
  for (const chapter of TRIAL_CHAPTERS) {
    for (const p of chapter.pages) {
      const context = await browser.newContext({ viewport: { width: p.width, height: p.height }, deviceScaleFactor: 1 });
      const tab = await context.newPage();
      await tab.setContent(renderFixtureHtml(p));
      await tab.evaluate('document.fonts.ready');
      const png = await tab.screenshot({ type: 'png', clip: { x: 0, y: 0, width: p.width, height: p.height } });
      await writeFile(path.join(dir, `${p.name}.png`), png);
      await context.close();
    }
  }
} finally {
  await browser.close();
}
await writeFile(path.join(dir, 'chapters.json'), `${JSON.stringify(chaptersTruth(), null, 2)}\n`);
console.log(`Fixtures générées dans ${dir}`);
