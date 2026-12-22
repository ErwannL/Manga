import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { LOGO, LOGO_SMALL, logoSvg } from '../src/logo.js';

const read = (rel: string): Buffer => readFileSync(new URL(rel, import.meta.url));

describe('logo', () => {
  it('les fichiers versionnés viennent bien des tracés de src/logo.ts (sinon : node scripts/render-icons.mjs)', () => {
    expect(read('../assets/icons/logo.svg').toString()).toBe(logoSvg());
    expect(read('../../site/public/favicon.svg').toString()).toBe(logoSvg());
    expect(read('../../mobile/public/icon.svg').toString()).toBe(logoSvg({ radius: 0, scale: 0.8 }));
  });

  it('icônes PNG à la taille annoncée par le manifest', () => {
    for (const size of [16, 32, 48, 128]) {
      const png = read(`../assets/icons/icon${size}.png`);
      expect([png.readUInt32BE(16), png.readUInt32BE(20)]).toEqual([size, size]);
    }
  });

  it('le dessin de 16 px est plus simple que le dessin normal', () => {
    expect(LOGO_SMALL.bubble.split('Q').length).toBeLessThan(LOGO.bubble.split('Q').length);
  });
});
