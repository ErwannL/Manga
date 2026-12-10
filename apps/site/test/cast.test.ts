import { existsSync, readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { CAST_MANIFEST, castSources, hasCast } from '../src/data/cast';
import type { CastKey, CastManifest } from '../src/data/cast';
import { DEMO_BUBBLES } from '../src/lib/demo';

const component = readFileSync(fileURLToPath(new URL('../src/components/CastMember.astro', import.meta.url)), 'utf8');

describe('casting : manifeste des personnages', () => {
  it('image absente : aucune source, donc rien à rendre', () => {
    expect(castSources('lead', {})).toBeNull();
    expect(hasCast('mascot', {})).toBe(false);
    expect(castSources('guide', { lead: { width: 960, height: 1200 } })).toBeNull();
  });

  it('dimensions invalides : traité comme absent', () => {
    expect(castSources('lead', { lead: { width: 0, height: 1200 } })).toBeNull();
  });

  it('image déclarée : srcset 540/1080 (largeurs réelles) vers /img/cast/<nom>-*.webp avec ses dimensions', () => {
    const manifest: CastManifest = { heroine: { width: 960, height: 1280 } };
    expect(castSources('heroine', manifest)).toEqual({
      src: '/img/cast/heroine-1080.webp',
      srcset: '/img/cast/heroine-540.webp 480w, /img/cast/heroine-1080.webp 960w',
      width: 960,
      height: 1280,
    });
    expect(castSources('heroine', { heroine: { width: 544, height: 1080, smallWidth: 272 } })?.srcset).toBe(
      '/img/cast/heroine-540.webp 272w, /img/cast/heroine-1080.webp 544w',
    );
    expect(hasCast('heroine', manifest)).toBe(true);
  });

  it('le manifeste livré ne déclare que des entrées valides (aucune image fantôme)', () => {
    for (const name of Object.keys(CAST_MANIFEST) as CastKey[]) expect(castSources(name, CAST_MANIFEST), name).not.toBeNull();
  });

  it('les six poses HD livrées existent sur disque en 540 et 1080 px de haut, avec les dimensions déclarées', () => {
    const names: CastKey[] = ['lead', 'mascot', 'cheer', 'guide', 'heroine', 'presenter'];
    expect(Object.keys(CAST_MANIFEST).sort()).toEqual([...names].sort());
    for (const name of names) {
      for (const size of [540, 1080]) {
        const file = fileURLToPath(new URL(`../public/img/cast/${name}-${size}.webp`, import.meta.url));
        expect(existsSync(file), `${name}-${size}.webp`).toBe(true);
        const buf = readFileSync(file);
        expect(buf.subarray(0, 4).toString('latin1')).toBe('RIFF');
        expect(buf.subarray(8, 12).toString('latin1')).toBe('WEBP');
      }
      // VP8X (alpha) : la largeur 24 bits est stockée aux octets 24-26 (valeur - 1).
      const big = readFileSync(fileURLToPath(new URL(`../public/img/cast/${name}-1080.webp`, import.meta.url)));
      expect(big.subarray(12, 16).toString('latin1'), `${name} : canal alpha`).toBe('VP8X');
      expect(big.readUIntLE(24, 3) + 1, name).toBe(CAST_MANIFEST[name]?.width);
      expect(big.readUIntLE(27, 3) + 1, name).toBe(CAST_MANIFEST[name]?.height);
      expect(big.readUIntLE(27, 3) + 1, `${name} : HD`).toBe(1080);
      const small = readFileSync(fileURLToPath(new URL(`../public/img/cast/${name}-540.webp`, import.meta.url)));
      expect(small.subarray(12, 16).toString('latin1'), `${name} (540) : canal alpha`).toBe('VP8X');
      expect(small.readUIntLE(24, 3) + 1, `${name} : largeur 540`).toBe(CAST_MANIFEST[name]?.smallWidth);
      expect(small.readUIntLE(27, 3) + 1, `${name} : hauteur 540`).toBe(540);
    }
  });

  it('le composant ne rend rien sans source (pas de cadre vide) et coupe les mouvements si mouvement réduit', () => {
    expect(component).toMatch(/img\s*&&\s*\(/);
    expect(component).not.toMatch(/placeholder/i);
    expect(component).toContain('prefers-reduced-motion');
    expect(component).toContain('requestAnimationFrame');
    expect(component).toContain('IntersectionObserver');
    expect(component).toContain('is-flipped');
  });
});

describe('démo de traduction', () => {
  it('trois répliques, un texte réel par langue', () => {
    expect(DEMO_BUBBLES.map((b) => b.lang)).toEqual(['ja', 'fr', 'en']);
    expect(DEMO_BUBBLES[0]?.text).toBe('「仲間となら、どんな壁も越えられる。」');
    expect(DEMO_BUBBLES[1]?.text.replace(/\s+/g, ' ')).toBe('« Avec mes amis, aucun mur ne m’arrête. »');
    expect(DEMO_BUBBLES[2]?.text).toBe('“With my friends, no wall can stop me.”');
  });
});
