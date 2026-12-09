import { readFileSync, readdirSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { en, fr } from '../src/i18n';

const src = fileURLToPath(new URL('../src/', import.meta.url));
const read = (p: string): string => readFileSync(join(src, p), 'utf8');

function files(dir: string): string[] {
  return readdirSync(dir).flatMap((n) => {
    const p = join(dir, n);
    return statSync(p).isDirectory() ? files(p) : [p];
  });
}

const lumi = read('components/Lumi.astro');
const petals = read('components/Petals.astro');
const scenery = read('components/Scenery.astro');
const icon = read('components/Icon.astro');
const heroine = read('components/Heroine.astro');
const heroineParts = [heroine, read('components/HeroineHead.astro'), read('components/HeroineEye.astro')];
const drawings: [string, string][] = [
  ['Lumi', lumi],
  ['Heroine', heroine],
  ['HeroineHead', heroineParts[1]!],
  ['HeroineEye', heroineParts[2]!],
  ['Scenery', scenery],
  ['Icon', icon],
];

describe('direction artistique « fan / otaku » : héroïne, mascotte et décors dessinés à la main', () => {
  it.each(drawings)('%s est un SVG inline léger (< 60 Ko), sans image tierce ni URL externe', (_name, code) => {
    expect(Buffer.byteLength(code)).toBeLessThan(60 * 1024);
    expect(code).not.toMatch(/<image|<img|url\(\s*["']?https?:/i);
    // Seule référence tolérée : l'espace de noms SVG, et les <use href="#…"> internes (jamais d'URL).
    const urls = [...code.matchAll(/https?:\/\/[^\s"'`)]+/g)].map((m) => m[0]);
    expect(urls.every((u) => u === 'http://www.w3.org/2000/svg')).toBe(true);
    const hrefs = [...code.matchAll(/href=\{?[`"']([^`"']*)/g)].map((m) => m[1]);
    expect(hrefs.every((h) => h?.startsWith('#'))).toBe(true);
  });

  it('Lumi et la héroïne sont décoratives (aria-hidden) sauf si un nom accessible leur est donné', () => {
    for (const code of [lumi, heroine]) {
      expect(code).toMatch(/aria-hidden=\{label \? undefined : 'true'\}/);
      expect(code).toMatch(/role=\{label \? 'img' : undefined\}/);
    }
    expect(scenery).toContain('aria-hidden="true"');
    expect(icon).toContain('aria-hidden="true"');
  });

  it('les cinq poses de Lumi existent', () => {
    for (const pose of ['wave', 'notebook', 'stamp', 'confused', 'point']) expect(lumi).toContain(`pose === '${pose}'`);
  });

  it('les trois poses de la héroïne existent : hero (pinceau), peace (clin d’œil) et point (vers le bouton)', () => {
    for (const pose of ['hero', 'peace', 'point']) expect(heroine).toContain(`pose === '${pose}'`);
    expect(heroine).toMatch(/pinceau-stylo/);
    // La bulle passe du japonais au français.
    expect(heroine).toContain('こんにちは');
    // …et le texte de la bulle vient du dictionnaire (français « Bonjour ! », anglais « Hello! »).
    expect(heroine).toContain("heroine.hello");
    expect(fr['heroine.hello']).toBe('Bonjour !');
    expect(en['heroine.hello']).toBe('Hello!');
    // Une jeune femme adulte, vêtue : veste haori sumi à doublure vermillon sur kimono.
    expect(heroine).toMatch(/haori/);
    expect(heroineParts[1]).toMatch(/wink/);
  });

  it('chaque instance a des identifiants internes uniques (pas de doublon d’id dans la page)', () => {
    expect(heroineParts[2]).toContain('${uid}-eye-${side}');
    expect(scenery).toContain('bl-${variant}');
  });

  it('aucun JavaScript ajouté par les composants de la direction artistique', () => {
    for (const [, code] of drawings) expect(code).not.toMatch(/<script/i);
    expect(petals).not.toMatch(/<script/i);
    expect(petals.match(/<span><\/span>/g)?.length).toBe(10); // « quelques » pétales
    expect(petals).toContain('aria-hidden="true"');
  });

  it('aucune référence à une œuvre, un studio ou une franchise existants dans les sources du site', () => {
    const banned =
      /\b(naruto|one piece|dragon ball|ghibli|totoro|sailor moon|pok[eé]mon|bleach|attack on titan|my hero|demon slayer|jujutsu|kimetsu|luffy|goku|studio\s+(trigger|madhouse|bones|pierrot)|crunchyroll|funimation|mantra|inkr|yomi)\b/i;
    const hits = files(src)
      .filter((f) => /\.(astro|ts|css)$/.test(f))
      .filter((f) => banned.test(readFileSync(f, 'utf8')));
    expect(hits).toEqual([]);
  });

  it('aucun vocabulaire de plateforme de lecture ni de catalogue de chapitres (CLAUDE.md : l’outil ne diffuse rien)', () => {
    const banned = [
      /scans?\s+à\s+lire/i,
      /lire\s+(des|un|une|vos|tes)\s+(scans?|mangas?|chapitres?)/i,
      /lis(ez)?\s+(vos|tes|des)\s+(mangas?|scans?)/i,
      /derniers\s+chapitres/i,
      /chapitres?\s+(ajout|récents|à jour)/i,
      /nouveaux\s+chapitres/i,
      /catalogue\s+(vari|de\s+(mangas?|séries|chapitres))/i,
      /lecture\s+(de|des)\s+(mangas|scans)/i,
      /(discord|twitter|tiktok|youtube|instagram|facebook)/i, // aucun lien social qui n'existe pas
    ];
    const hits = files(src)
      .filter((f) => /\.(astro|ts|css)$/.test(f))
      .flatMap((f) => banned.filter((re) => re.test(readFileSync(f, 'utf8'))).map((re) => `${f}: ${re}`));
    expect(hits).toEqual([]);
  });

  it('les images décoratives n’ont pas d’URL externe dans le CSS', () => {
    const css = read('styles/global.css');
    const external = [...css.matchAll(/url\(\s*["']?(https?:)?\/\//g)];
    expect(external).toEqual([]);
  });

  it('polices : uniquement des paquets @fontsource sous licence OFL, auto-hébergées', () => {
    const fonts = read('styles/fonts.css');
    expect(fonts).not.toMatch(/https?:\/\//);
    const pkgs = new Set([...fonts.matchAll(/@fontsource\/([a-z-]+)\//g)].map((m) => m[1]));
    expect([...pkgs].sort()).toEqual(['bangers', 'caveat-brush', 'inter', 'kaushan-script', 'shippori-mincho']);
  });

  it('l’accueil place tout son texte sur des cases ou des bandeaux pleins, jamais sur le ciel ni sur une illustration', () => {
    const home = read('views/Home.astro');
    const hero = home.slice(home.indexOf('class="hero-sky"'), home.indexOf('<!-- ═══ Trois cases'));
    const firstText = hero.search(/<(h1|h2|p)\b/);
    expect(firstText).toBeGreaterThan(hero.indexOf('class="slant-in"'));
    // Le héros ne contient aucun autre bloc de texte hors de la case de titre.
    const afterPanel = hero.slice(hero.indexOf('<div class="hero-stage">'));
    expect(afterPanel).not.toMatch(/<(h1|h2|h3|p)\b/);
    const finale = home.slice(home.indexOf('class="finale'));
    expect(finale.search(/<(h1|h2|p)\b/)).toBeGreaterThan(finale.indexOf('class="slant-in"'));
  });
});
