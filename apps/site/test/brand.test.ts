import { execFileSync } from 'node:child_process';
import { mkdtempSync, readFileSync, readdirSync, rmSync, statSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { PRODUCT_NAME, TARGET_LANGUAGES } from '@manga/shared';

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
  describe('pages anglaises (/en/)', () => {
    const EN_PAGES = ['en/index.html', 'en/features/index.html', 'en/pricing/index.html', 'en/download/index.html', 'en/account/index.html'];
    const visibleText = (file: string): string =>
      readFileSync(join(out, file), 'utf8')
        .replace(/<(script|style)[\s\S]*?<\/\1>/g, ' ')
        .replace(/<[^>]+>/g, ' ')
        .replace(/\s+/g, ' ');

    it('existent, en anglais, avec leur 404', () => {
      for (const f of [...EN_PAGES, 'en/404/index.html']) expect(readFileSync(join(out, f), 'utf8'), f).toContain('<html lang="en">');
    });

    it('aucun vocabulaire de plateforme de lecture ni franchise connue, en anglais comme en français', () => {
      const banned = [
        /read(ing)?\s+(your\s+|the\s+|some\s+|free\s+|online\s+)?(scans?|manga|chapters?)\b/i,
        /latest\s+chapters/i,
        /new\s+chapters/i,
        /chapters?\s+(added|updated|released)/i,
        /scans?\s+to\s+read/i,
        /manga\s+(library|catalog(ue)?|reader)/i,
        /\b(naruto|one piece|dragon ball|ghibli|totoro|sailor moon|pok[eé]mon|bleach|attack on titan|my hero|demon slayer|jujutsu|kimetsu|luffy|goku|crunchyroll|funimation|mantra|inkr|yomi)\b/i,
        /(discord|twitter|tiktok|youtube|instagram|facebook)/i,
      ];
      for (const f of EN_PAGES) for (const re of banned) expect(visibleText(f), `${f}: ${re}`).not.toMatch(re);
    });

    it('aucune URL externe : liens, images, scripts (les liens légaux restent internes, en français)', () => {
      // Seule exception : les liens (jamais images ni scripts) vers la console Anthropic du guide « obtenir sa clé ».
      const allowedLink = /^href="https:\/\/platform\.claude\.com\/[^"]*"$/;
      for (const f of [...EN_PAGES, 'en/404/index.html']) {
        const html = readFileSync(join(out, f), 'utf8');
        const external = [...html.matchAll(/(?:href|src|action)="(https?:)?\/\/[^"]*"/g)].map((m) => m[0]).filter((m) => !allowedLink.test(m));
        expect(external, f).toEqual([]);
        for (const m of html.matchAll(/(?:href|src)="(https?:\/\/[^"]+)"/g)) {
          if (!allowedLink.test(m[0])) expect(m[1], f).toMatch(/^http:\/\/www\.w3\.org\//);
        }
      }
    });

    it('renvoient aux documents juridiques français avec la mention prévue', () => {
      for (const f of EN_PAGES) {
        const html = readFileSync(join(out, f), 'utf8');
        expect(html, f).toContain('Legal documents are available in French');
        for (const href of ['/mentions-legales/', '/confidentialite/', '/cgu/', '/cgv/']) expect(html, `${f}: ${href}`).toContain(`href="${href}"`);
      }
    });

    it('chaque page publique a ses balises hreflang fr / en / x-default, dans les deux langues', () => {
      const pairs: Array<[string, string, string, string]> = [
        ['index.html', 'en/index.html', '/', '/en/'],
        ['fonctionnalites/index.html', 'en/features/index.html', '/fonctionnalites/', '/en/features/'],
        ['tarifs/index.html', 'en/pricing/index.html', '/tarifs/', '/en/pricing/'],
        ['telechargement/index.html', 'en/download/index.html', '/telechargement/', '/en/download/'],
        ['compte/index.html', 'en/account/index.html', '/compte/', '/en/account/'],
      ];
      for (const [frFile, enFile, frHref, enHref] of pairs) {
        for (const f of [frFile, enFile]) {
          const html = readFileSync(join(out, f), 'utf8');
          expect(html, f).toMatch(new RegExp(`<link rel="alternate" hreflang="fr" href="[^"]*${frHref}"`));
          expect(html, f).toMatch(new RegExp(`<link rel="alternate" hreflang="en" href="[^"]*${enHref}"`));
          expect(html, f).toMatch(new RegExp(`<link rel="alternate" hreflang="x-default" href="[^"]*${frHref}"`));
        }
      }
    });

    it('honnêteté : aucun prix chiffré, essai de 3 chapitres, langues bêta annoncées, ligne anglaise écrite à la main', () => {
      expect(visibleText('en/pricing/index.html')).not.toMatch(/[€$£]/);
      expect(visibleText('en/pricing/index.html')).toMatch(/Price to come/);
      const home = visibleText('en/index.html');
      expect(home).toMatch(/Trial on 3 chapters/);
      const beta = TARGET_LANGUAGES.filter((l) => l.tier === 'beta').length;
      expect(beta).toBe(74);
      expect(home).toContain(`${TARGET_LANGUAGES.length} languages`);
      expect(home).toContain(`the other ${beta} languages are in beta`);
      expect(home).toContain(`${beta} beta languages`);
      expect(home).toMatch(/hand-written illustration, not tool output/);
      expect(home).toMatch(/The trial covers 3 chapters, no more/);
    });
  });
});
