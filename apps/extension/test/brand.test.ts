import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { beforeAll, describe, expect, it } from 'vitest';
import { PRODUCT_NAME } from '@manga/shared';

const root = fileURLToPath(new URL('..', import.meta.url));
const dist = (f: string): string => readFileSync(`${root}dist/${f}`, 'utf8');

describe("build de l'extension (nom commercial)", () => {
  beforeAll(() => {
    execFileSync('node', ['build.mjs'], { cwd: root, stdio: 'pipe' });
  }, 120_000);

  it('manifest buildé : nom issu de PRODUCT_NAME, aucune occurrence de "Manga Traduction", aucun jeton restant', () => {
    const text = dist('manifest.json');
    const manifest = JSON.parse(text) as { name: string; action: { default_title: string } };
    expect(manifest.name.startsWith(PRODUCT_NAME)).toBe(true);
    expect(manifest.action.default_title.startsWith(PRODUCT_NAME)).toBe(true);
    expect(text).not.toMatch(/manga[\s\u00a0-]*traduction/i);
    expect(text).not.toContain('__PRODUCT_NAME__');
  });

  it.each(['popup.html', 'editor.html'])('%s : nom commercial et aucun jeton restant', (f) => {
    const html = dist(f);
    expect(html).toContain(PRODUCT_NAME);
    expect(html).not.toContain('__PRODUCT_NAME__');
    expect(html).not.toMatch(/manga[\s\u00a0-]*traduction/i);
  });
});
