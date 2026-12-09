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

describe('palette « Nuit de cerisiers » : couples texte/fond WCAG AA', () => {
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
    // Direction « fan » : onglet de langue (anglais) et bandeaux rouges.
    ['paper-hi', 'night-3'],
    ['on-night', 'night-3'],
    ['on-night', 'night-2'],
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

  it('texte clair sur le ciel nocturne : contrôlé contre chaque palier du dégradé (le plus clair est le pire cas)', () => {
    const stops = ['sky-top', 'sky-mid', 'sky-low', 'sky-glow'].map(token);
    const onSky = token('on-sky');
    expect(Math.min(...stops.map((bg) => ratio(onSky, bg)))).toBeGreaterThanOrEqual(4.5);
    // Les en-têtes de pages intérieures posent du texte clair sur sky-top → sky-low : même contrôle, texte courant compris.
    const head = ['sky-top', 'sky-mid', 'sky-low'].map(token);
    for (const fg of ['on-night', 'on-night-muted']) {
      expect(Math.min(...head.map((bg) => ratio(token(fg), bg))), fg).toBeGreaterThanOrEqual(4.5);
    }
    // Le dégradé de la feuille de style utilise bien ces quatre jetons.
    expect(css).toMatch(/linear-gradient\(180deg, var\(--sky-top\) 0%, var\(--sky-mid\) 46%, var\(--sky-low\) 78%, var\(--sky-glow\) 100%\)/);
  });

  it('le ciel ne sert que dans le héros et les en-têtes de page (jetons --sky-* absents ailleurs)', () => {
    const withoutAllowed = css
      .replace(/:root\s*\{[^}]*\}/, '')
      .replace(/\.hero-sky\s*\{[^}]*\}/g, '')
      .replace(/\.page-head\s*\{[^}]*\}/g, '');
    expect(withoutAllowed).not.toMatch(/var\(--sky-/);
  });

  it('bandeaux, onglets de langue et boutons : texte clair sur aplat plein', () => {
    expect(css).toMatch(/\.banner span\s*\{[^}]*background:\s*var\(--hanko\)[^}]*color:\s*var\(--paper-hi\)/);
    expect(css).toMatch(/\.chip-tab\.en\s*\{\s*background:\s*var\(--night-3\)/);
    expect(css).toMatch(/\.page-head h1 span\s*\{[^}]*background:\s*var\(--hanko\)/);
  });

  it('les pétales, la héroïne et Lumi animés sont coupés sous prefers-reduced-motion', () => {
    expect(css).toMatch(/@media \(prefers-reduced-motion: reduce\)\s*\{\s*\.petals\s*\{\s*display:\s*none;/);
    expect(css).toMatch(/@media \(prefers-reduced-motion: no-preference\)\s*\{[^@]*petal-fall/);
    expect(css).toMatch(/\*, \*::before, \*::after \{ animation: none !important/);
    // Toute animation de la héroïne et de Lumi est déclarée dans un bloc « no-preference ».
    // On retire, par appariement d'accolades, chaque bloc @media (prefers-reduced-motion: no-preference).
    let outsideMotion = css;
    for (;;) {
      const at = outsideMotion.indexOf('@media (prefers-reduced-motion: no-preference)');
      if (at < 0) break;
      let depth = 0;
      let end = outsideMotion.indexOf('{', at);
      for (let i = end; i < outsideMotion.length; i++) {
        if (outsideMotion[i] === '{') depth++;
        if (outsideMotion[i] === '}' && --depth === 0) {
          end = i;
          break;
        }
      }
      outsideMotion = outsideMotion.slice(0, at) + outsideMotion.slice(end + 1);
    }
    expect(outsideMotion).not.toMatch(/animation:\s*(bob|lumi-bob)/);
  });

  it('palette « nuit de cerisiers » : papier crème chaud, encre prune, nuit indigo, vermillon et sakura — ni vert, ni cyan, ni bleu froid', () => {
    const rgb = (hex: string): [number, number, number] =>
      [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255) as [number, number, number];
    const hue = (hex: string): number => {
      const [r, g, b] = rgb(hex);
      const max = Math.max(r, g, b);
      const d = max - Math.min(r, g, b);
      if (d === 0) return 0;
      const h = max === r ? ((g - b) / d) % 6 : max === g ? (b - r) / d + 2 : (r - g) / d + 4;
      return (h * 60 + 360) % 360;
    };
    const sat = (hex: string): number => {
      const [r, g, b] = rgb(hex);
      const max = Math.max(r, g, b);
      return max === 0 ? 0 : (max - Math.min(r, g, b)) / max;
    };
    // Le papier reste neutre et chaud.
    for (const name of ['bg', 'bg-alt', 'paper-hi', 'paper-shade', 'on-night']) {
      expect(sat(token(name)), `--${name} doit rester neutre`).toBeLessThan(0.35);
      expect(hue(token(name)), `--${name} reste dans les tons chauds`).toBeLessThan(70);
    }
    // La nuit est indigo (teinte 240–290°).
    for (const name of ['night', 'night-2', 'night-3', 'sky-top', 'sky-mid', 'sky-low']) {
      expect(hue(token(name)), `--${name} est indigo`).toBeGreaterThanOrEqual(240);
      expect(hue(token(name)), `--${name} est indigo`).toBeLessThanOrEqual(300);
    }
    // Interdit : toute couleur saturée dans les verts, cyans et bleus froids (teintes 70–235°), hors jeton d'état « ok ».
    const cssNoOk = css.replace(/^\s*--ok:[^\n]*$/gm, '');
    const forbidden = [...cssNoOk.matchAll(/#([0-9a-fA-F]{6})\b/g)].map((m) => `#${m[1]}`).filter((hex) => sat(hex) > 0.25 && hue(hex) >= 70 && hue(hex) <= 235);
    expect(forbidden).toEqual([]);
  });
});
