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

  it('manifest buildé : noms localisés (__MSG__) issus de PRODUCT_NAME dans _locales fr et en, aucun jeton restant', () => {
    const text = dist('manifest.json');
    expect(JSON.parse(text)).toMatchObject({ name: '__MSG_extName__', default_locale: 'fr' });
    expect(text).not.toMatch(/manga[\s\u00a0-]*traduction/i);
    expect(text).not.toContain('__PRODUCT_NAME__');
    for (const locale of ['fr', 'en']) {
      const raw = dist(`_locales/${locale}/messages.json`);
      const messages = JSON.parse(raw) as Record<string, { message: string }>;
      expect(messages['extName']?.message.startsWith(PRODUCT_NAME)).toBe(true);
      expect(messages['extActionTitle']?.message.startsWith(PRODUCT_NAME)).toBe(true);
      expect(raw).not.toContain('__PRODUCT_NAME__');
      expect(raw).not.toMatch(/manga[\s\u00a0-]*traduction/i);
    }
  });

  it.each(['popup.html', 'editor.html'])('%s : nom commercial et aucun jeton restant', (f) => {
    const html = dist(f);
    expect(html).toContain(PRODUCT_NAME);
    expect(html).not.toContain('__PRODUCT_NAME__');
    expect(html).not.toMatch(/manga[\s\u00a0-]*traduction/i);
  });
});
