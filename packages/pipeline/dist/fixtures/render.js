import { mkdir, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { FIXTURE_PAGES, OVERLAY_FIXTURES, renderFixtureHtml, renderOverlayFixtureHtml } from './pages.js';
import { writeFixtureTruth } from './snapshot.js';
/**
 * Rend les pages en PNG avec Chromium (Playwright) et les polices Noto Sans CJK installées localement
 * (`fonts-noto-cjk`), puis écrit `pages.json`. Playwright est une dépendance de développement.
 */
export async function generateFixtures(fixturesDir) {
    const { chromium } = await import('playwright');
    await mkdir(fixturesDir, { recursive: true });
    const browser = await chromium.launch(process.env['CHROMIUM_EXECUTABLE_PATH'] ? { executablePath: process.env['CHROMIUM_EXECUTABLE_PATH'] } : {});
    try {
        for (const p of FIXTURE_PAGES) {
            const context = await browser.newContext({ viewport: { width: p.width, height: p.height }, deviceScaleFactor: 1 });
            const tab = await context.newPage();
            await tab.setContent(renderFixtureHtml(p));
            await tab.evaluate('document.fonts.ready');
            const png = await tab.screenshot({ type: 'png', clip: { x: 0, y: 0, width: p.width, height: p.height } });
            await writeFile(path.join(fixturesDir, `${p.name}.png`), png);
            await context.close();
        }
        for (const f of OVERLAY_FIXTURES) {
            const context = await browser.newContext({ viewport: { width: f.width, height: f.height }, deviceScaleFactor: 1 });
            const tab = await context.newPage();
            await tab.setContent(renderOverlayFixtureHtml(f));
            await tab.evaluate('document.fonts.ready');
            const png = await tab.screenshot({ type: 'png', clip: { x: 0, y: 0, width: f.width, height: f.height } });
            await writeFile(path.join(fixturesDir, `${f.name}.png`), png);
            await context.close();
        }
    }
    finally {
        await browser.close();
    }
    await writeFixtureTruth(fixturesDir);
}
//# sourceMappingURL=render.js.map