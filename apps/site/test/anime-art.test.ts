import { readFileSync, readdirSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

const src = fileURLToPath(new URL('../src/', import.meta.url));
const read = (p: string): string => readFileSync(join(src, p), 'utf8');
const lumi = read('components/Lumi.astro');
const petals = read('components/Petals.astro');

function files(dir: string): string[] {
  return readdirSync(dir).flatMap((n) => {
    const p = join(dir, n);
    return statSync(p).isDirectory() ? files(p) : [p];
  });
}

describe('direction artistique « anime » : mascotte Lumi et décors dessinés à la main', () => {
  it('Lumi est un SVG inline léger (< 40 Ko), sans image tierce ni URL externe', () => {
    expect(Buffer.byteLength(lumi)).toBeLessThan(40 * 1024);
    expect(lumi).not.toMatch(/<image|<img|href=|url\(/i);
    // Seule URL tolérée : l'espace de noms SVG.
    const urls = [...lumi.matchAll(/https?:\/\/[^\s"'`)]+/g)].map((m) => m[0]);
    expect(urls.every((u) => u === 'http://www.w3.org/2000/svg')).toBe(true);
  });

  it('Lumi est décorative (aria-hidden) sauf si un nom accessible lui est donné', () => {
    expect(lumi).toMatch(/aria-hidden=\{label \? undefined : 'true'\}/);
    expect(lumi).toMatch(/role=\{label \? 'img' : undefined\}/);
  });

  it('les cinq poses prévues existent', () => {
    for (const pose of ['wave', 'notebook', 'stamp', 'confused', 'point']) expect(lumi).toContain(`pose === '${pose}'`);
  });

  it('aucun JavaScript ajouté par les composants de la direction artistique', () => {
    expect(lumi).not.toMatch(/<script/i);
    expect(petals).not.toMatch(/<script/i);
    expect(petals.match(/<span><\/span>/g)?.length).toBe(7); // « quelques » pétales
    expect(petals).toContain('aria-hidden="true"');
  });

  it('aucune référence à une œuvre, un studio ou une franchise existants dans les sources du site', () => {
    const banned = /\b(naruto|one piece|dragon ball|ghibli|totoro|sailor moon|pok[eé]mon|bleach|attack on titan|my hero|demon slayer|studio\s+(trigger|madhouse|bones|pierrot)|crunchyroll|funimation)\b/i;
    const hits = files(src)
      .filter((f) => /\.(astro|ts|css)$/.test(f))
      .filter((f) => banned.test(readFileSync(f, 'utf8')));
    expect(hits).toEqual([]);
  });

  it('les images décoratives n’ont pas d’URL externe dans le CSS', () => {
    const css = read('styles/global.css');
    const external = [...css.matchAll(/url\(\s*["']?(https?:)?\/\//g)];
    expect(external).toEqual([]);
  });
});
