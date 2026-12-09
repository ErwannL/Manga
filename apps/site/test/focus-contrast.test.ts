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
  });

  it('l’ancien orange ne passait pas (garde-fou du calcul)', () => {
    expect(ratio('#ff9f0a', '#ffffff')).toBeLessThan(3);
  });
});
