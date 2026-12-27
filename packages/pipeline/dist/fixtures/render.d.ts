/**
 * Rend les pages en PNG avec Chromium (Playwright) et les polices Noto Sans CJK installées localement
 * (`fonts-noto-cjk`), puis écrit `pages.json`. Playwright est une dépendance de développement.
 */
export declare function generateFixtures(fixturesDir: string): Promise<void>;
