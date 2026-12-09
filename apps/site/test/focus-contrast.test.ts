import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

const css = readFileSync(fileURLToPath(new URL('../src/styles/global.css', import.meta.url)), 'utf8');

const token = (name: string): string => {
  const m = new RegExp(`--${name}:\\s*(#[0-9a-fA-F]{6})\\s*;`).exec(css);
  if (!m?.[1]) throw new Error(`jeton --${name} introuvable`);
  return m[1];
};

const channel = (c: number): number => {
  const s = c / 255;
  return s <= 0.03928 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4;
};
const luminance = (hex: string): number => {
  const [r, g, b] = [1, 3, 5].map((i) => channel(parseInt(hex.slice(i, i + 2), 16))) as [number, number, number];
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
};
const ratio = (a: string, b: string): number => {
  const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x) as [number, number];
  return (hi + 0.05) / (lo + 0.05);
};

describe('anneau de focus (WCAG 1.4.11, ≥ 3:1)', () => {
  it('utilise le jeton --focus pour le contour de :focus-visible', () => {
    expect(css).toMatch(/:focus-visible\s*\{[^}]*outline:\s*3px solid var\(--focus\)/);
  });

  it('contraste au moins 3:1 sur le blanc et sur le fond alterné du site', () => {
    const focus = token('focus');
    expect(ratio(focus, '#ffffff')).toBeGreaterThanOrEqual(3);
    expect(ratio(focus, token('bg'))).toBeGreaterThanOrEqual(3);
    expect(ratio(focus, token('bg-alt'))).toBeGreaterThanOrEqual(3);
    expect(ratio(focus, token('paper-hi'))).toBeGreaterThanOrEqual(3);
  });

  it('a un anneau clair dédié sur les sections « encre de nuit »', () => {
    expect(css).toMatch(/\.night :focus-visible\s*\{[^}]*outline-color:\s*var\(--focus-night\)/);
    expect(ratio(token('focus-night'), token('night'))).toBeGreaterThanOrEqual(3);
    expect(ratio(token('focus-night'), token('night-2'))).toBeGreaterThanOrEqual(3);
  });

  it('l’ancien orange ne passait pas (garde-fou du calcul)', () => {
    expect(ratio('#ff9f0a', '#ffffff')).toBeLessThan(3);
  });
});

describe('palette « Encre & papier » : couples texte/fond WCAG AA', () => {
  // [texte, fond, minimum] : 4.5 pour le texte courant, 3 pour les éléments graphiques et le grand texte.
  const TEXT: [string, string][] = [
    ['text', 'bg'],
    ['text', 'bg-alt'],
    ['text', 'paper-hi'],
    ['muted', 'bg'],
    ['muted', 'bg-alt'],
    ['muted', 'paper-hi'],
    ['link', 'bg'],
    ['link', 'bg-alt'],
    ['link', 'paper-hi'],
    ['hanko-text', 'bg'],
    ['hanko-text', 'bg-alt'],
    ['hanko-text', 'paper-hi'],
    ['primary-text', 'primary'],
    ['paper-hi', 'hanko'], // bouton principal (« coup de tampon »)
    ['paper-hi', 'hanko-text'], // bouton principal au survol
    ['paper-hi', 'error'],
    ['paper-hi', 'text'],
    ['on-night', 'night'],
    ['on-night', 'night-2'],
    ['on-night-muted', 'night'],
    ['on-night-muted', 'night-2'],
    ['hanko-on-night', 'night'],
    ['hanko-on-night', 'night-2'],
    ['error', 'bg'],
    ['error', 'paper-hi'],
    ['ok', 'bg'],
    ['ok', 'paper-hi'],
    ['warn-text', 'warn-bg'],
    ['disabled-text', 'disabled-bg'],
    // Direction « anime » : ombre dure des cases (cel-shading) et lignes de vitesse derrière les titres.
    ['text', 'paper-shade'],
    ['muted', 'paper-shade'],
    ['link', 'paper-shade'],
    ['text', 'speed'],
    ['muted', 'speed'],
    ['link', 'speed'],
    ['on-night', 'speed-night'],
    ['on-night-muted', 'speed-night'],
  ];

  it.each(TEXT)('--%s sur --%s ≥ 4,5:1', (fg, bg) => {
    expect(ratio(token(fg), token(bg))).toBeGreaterThanOrEqual(4.5);
  });

  const UI: [string, string][] = [
    ['border', 'bg'],
    ['border', 'paper-hi'],
    ['hanko', 'bg'],
    ['hanko', 'paper-hi'],
    ['hanko-on-night', 'night'],
    ['rule', 'bg'],
    ['rule', 'paper-hi'],
  ];

  it.each(UI)('élément graphique --%s sur --%s ≥ 3:1', (fg, bg) => {
    expect(ratio(token(fg), token(bg))).toBeGreaterThanOrEqual(3);
  });

  it('texte clair sur le ciel de crépuscule : contrôlé contre le PIRE palier du dégradé (bandes pures et mélanges intermédiaires)', () => {
    const mix = (x: string, y: string, pctX: number): string => {
      const c = (i: number): string =>
        Math.round((parseInt(x.slice(i, i + 2), 16) * pctX + parseInt(y.slice(i, i + 2), 16) * (100 - pctX)) / 100)
          .toString(16)
          .padStart(2, '0');
      return `#${c(1)}${c(3)}${c(5)}`;
    };
    const [night, lilac, coral] = [token('sky-night'), token('sky-lilac'), token('sky-coral')] as [string, string, string];
    // Les mêmes paliers que le dégradé de .hero-sky (global.css) : bandes pures + deux mélanges.
    const stops = [night, mix(night, lilac, 55), lilac, mix(lilac, coral, 50), coral];
    const onSky = token('on-sky');
    const worst = Math.min(...stops.map((bg) => ratio(onSky, bg)));
    expect(worst).toBeGreaterThanOrEqual(4.5);
    // Le dégradé de la feuille de style utilise bien ces trois jetons et ces deux mélanges.
    expect(css).toMatch(/color-mix\(in srgb, var\(--sky-night\) 55%, var\(--sky-lilac\)\)/);
    expect(css).toMatch(/color-mix\(in srgb, var\(--sky-lilac\) 50%, var\(--sky-coral\)\)/);
  });

  it('le ciel et le soleil ne servent QUE dans le héros (jetons --sky-* absents ailleurs)', () => {
    const withoutHero = css
      .replace(/:root\s*\{[^}]*\}/, '')
      .replace(/\.hero-sky[^{]*\{[^}]*\}/g, '')
      .replace(/\.hero-lumi\s*\{[^}]*\}/g, '');
    expect(withoutHero).not.toMatch(/var\(--sky-/);
  });

  it('les pétales et le Lumi animé sont coupés sous prefers-reduced-motion', () => {
    expect(css).toMatch(/@media \(prefers-reduced-motion: reduce\)\s*\{\s*\.petals\s*\{\s*display:\s*none;/);
    expect(css).toMatch(/@media \(prefers-reduced-motion: no-preference\)\s*\{[^@]*petal-fall/);
    expect(css).toMatch(/\*, \*::before, \*::after \{ animation: none !important/);
  });

  it('un seul accent chromatique : le vermillon (les autres couleurs sont des encres neutres chaudes ou des états)', () => {
    // Teinte (HSV) d'un hex : l'encre, le papier et leurs variantes restent dans le jaune-orangé très désaturé.
    const hue = (hex: string): number => {
      const [r, g, b] = [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255) as [number, number, number];
      const max = Math.max(r, g, b);
      const d = max - Math.min(r, g, b);
      if (d === 0) return 0;
      const h = max === r ? ((g - b) / d) % 6 : max === g ? (b - r) / d + 2 : (r - g) / d + 4;
      return (h * 60 + 360) % 360;
    };
    const sat = (hex: string): number => {
      const [r, g, b] = [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255) as [number, number, number];
      const max = Math.max(r, g, b);
      return max === 0 ? 0 : (max - Math.min(r, g, b)) / max;
    };
    for (const name of ['bg', 'bg-alt', 'paper-hi', 'text', 'muted', 'night', 'night-2', 'on-night', 'on-night-muted']) {
      const hex = token(name);
      expect(sat(hex), `--${name} doit rester neutre`).toBeLessThan(0.35);
      expect(hue(hex), `--${name} reste dans les tons chauds`).toBeLessThan(70);
    }
    // Interdit : bleu et violet (l'esthétique « SaaS IA » que le design écarte).
    // Seul le ciel du héros a le droit au lilas/nuit : on retire les DÉCLARATIONS --sky-* (leur usage est borné par le test ci-dessus).
    const cssNoSky = css.replace(/^\s*--sky-[^\n]*$/gm, '');
    const forbidden = [...cssNoSky.matchAll(/#([0-9a-fA-F]{6})\b/g)].map((m) => `#${m[1]}`).filter((hex) => sat(hex) > 0.25 && hue(hex) >= 180 && hue(hex) <= 330);
    expect(forbidden).toEqual([]);
  });
});
