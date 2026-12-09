import { readFileSync } from 'node:fs';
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

  it('image déclarée : srcset 480/960 vers /img/cast/<nom>-*.webp avec ses dimensions', () => {
    const manifest: CastManifest = { heroine: { width: 960, height: 1280 } };
    expect(castSources('heroine', manifest)).toEqual({
      src: '/img/cast/heroine-960.webp',
      srcset: '/img/cast/heroine-480.webp 480w, /img/cast/heroine-960.webp 960w',
      width: 960,
      height: 1280,
    });
    expect(hasCast('heroine', manifest)).toBe(true);
  });

  it('le manifeste livré ne déclare que des entrées valides (aucune image fantôme)', () => {
    for (const name of Object.keys(CAST_MANIFEST) as CastKey[]) expect(castSources(name, CAST_MANIFEST), name).not.toBeNull();
  });

  it('le composant ne rend rien sans source (pas de cadre vide) et coupe les mouvements si mouvement réduit', () => {
    expect(component).toMatch(/img\s*&&\s*\(/);
    expect(component).not.toMatch(/placeholder/i);
    expect(component).toContain('prefers-reduced-motion');
    expect(component).toContain('requestAnimationFrame');
    expect(component).toContain('IntersectionObserver');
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
