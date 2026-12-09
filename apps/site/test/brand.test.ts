import { execFileSync } from 'node:child_process';
import { mkdtempSync, readFileSync, readdirSync, rmSync, statSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { PRODUCT_NAME } from '@manga/shared';

const siteRoot = fileURLToPath(new URL('..', import.meta.url));
let out = '';

function textFiles(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const p = join(dir, name);
    if (statSync(p).isDirectory()) return textFiles(p);
    return /\.(html|css|js|svg|txt|xml|json|webmanifest)$/.test(name) ? [p] : [];
  });
}

describe('build du site (nom commercial et mentions légales)', () => {
  beforeAll(() => {
    out = mkdtempSync(join(tmpdir(), 'site-brand-'));
    execFileSync('npx', ['astro', 'build', '--outDir', out], { cwd: siteRoot, stdio: 'pipe' });
  }, 180_000);
  afterAll(() => rmSync(out, { recursive: true, force: true }));

  it('ne contient aucune occurrence de "Manga Traduction" (insensible a la casse)', () => {
    const files = textFiles(out);
    expect(files.length).toBeGreaterThan(10);
    const offenders = files.filter((f) => /manga[\s\u00a0-]*traduction/i.test(readFileSync(f, 'utf8')));
    expect(offenders).toEqual([]);
  });

  it('affiche le nom commercial issu de @manga/shared', () => {
    expect(PRODUCT_NAME).toBe('Lumiraw');
    expect(readFileSync(join(out, 'index.html'), 'utf8')).toContain(`${PRODUCT_NAME} \u2014`);
  });

  it.each(['mentions-legales', 'confidentialite', 'cgu', 'cgv'])('la page légale %s nomme Erwann Laplante', (page) => {
    expect(readFileSync(join(out, page, 'index.html'), 'utf8')).toContain('Erwann Laplante');
  });
});
