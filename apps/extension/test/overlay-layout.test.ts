import { describe, expect, it } from 'vitest';
import type { Bubble } from '@manga/shared';
import { MAX_FONT_PX, MIN_FONT_PX, UNTRANSLATED_LABEL, computeOverlayLayout, fitFontSize } from '../src/overlay-layout.js';

const viewport = { width: 1000, height: 800 };
const bubble = (x: number, y: number, w: number, h: number, text = 'Bonjour'): Bubble => ({
  bbox: { x, y, w, h },
  sourceText: 'src',
  translatedText: text,
});

describe('computeOverlayLayout', () => {
  it('convertit les bbox relatives en pixels relatifs au cadre de l\'image', () => {
    const layout = computeOverlayLayout({ left: 100, top: 50, width: 400, height: 600 }, [bubble(0.1, 0.2, 0.5, 0.25)], viewport);
    expect(layout.visible).toBe(true);
    expect(layout.frame).toEqual({ left: 100, top: 50, width: 400, height: 600 });
    expect(layout.blocks).toHaveLength(1);
    expect(layout.blocks[0]).toMatchObject({ left: 40, top: 120, width: 200, height: 150, text: 'Bonjour' });
  });

  it('recalcule la position quand l\'image est redimensionnée ou défilée', () => {
    const bubbles = [bubble(0.5, 0.5, 0.2, 0.2)];
    const a = computeOverlayLayout({ left: 0, top: 0, width: 400, height: 400 }, bubbles, viewport);
    const b = computeOverlayLayout({ left: 20, top: -100, width: 800, height: 800 }, bubbles, viewport);
    expect(a.blocks[0]).toMatchObject({ left: 200, top: 200, width: 80, height: 80 });
    expect(b.frame).toMatchObject({ left: 20, top: -100 });
    expect(b.blocks[0]).toMatchObject({ left: 400, top: 400, width: 160, height: 160 });
  });

  it('borne les bbox à l\'image et ignore les blocs minuscules', () => {
    const layout = computeOverlayLayout(
      { left: 0, top: 0, width: 200, height: 200 },
      [bubble(0.9, 0.9, 0.5, 0.5), bubble(0.1, 0.1, 0.001, 0.001), bubble(-1, 2, 0.3, 0.3)],
      viewport,
    );
    expect(layout.blocks).toHaveLength(1);
    expect(layout.blocks[0]).toMatchObject({ left: 180, top: 180, width: 20, height: 20 });
  });

  it('est invisible hors fenêtre ou de taille nulle', () => {
    const b = [bubble(0, 0, 0.5, 0.5)];
    expect(computeOverlayLayout({ left: 0, top: 900, width: 100, height: 100 }, b, viewport).visible).toBe(false);
    expect(computeOverlayLayout({ left: 0, top: -300, width: 100, height: 100 }, b, viewport).visible).toBe(false);
    expect(computeOverlayLayout({ left: 0, top: 0, width: 0, height: 0 }, b, viewport).visible).toBe(false);
    expect(computeOverlayLayout({ left: -50, top: 0, width: 100, height: 100 }, b, viewport).visible).toBe(true);
  });
});

describe('fitFontSize', () => {
  it('reste dans les bornes et diminue quand le texte est long', () => {
    const short = fitFontSize('Oui', 200, 100);
    const long = fitFontSize('Un texte nettement plus long que le précédent '.repeat(4), 200, 100);
    expect(short).toBeLessThanOrEqual(MAX_FONT_PX);
    expect(long).toBeLessThan(short);
    expect(long).toBeGreaterThanOrEqual(MIN_FONT_PX);
    expect(fitFontSize('x'.repeat(5000), 20, 20)).toBe(MIN_FONT_PX);
  });
});

describe('bulles non traduites', () => {
  const frame = { left: 0, top: 0, width: 400, height: 400 };

  it('marque le bloc et garde le texte d\'origine', () => {
    const untranslated: Bubble = { ...bubble(0.1, 0.1, 0.4, 0.2, '元気?'), status: 'untranslated' };
    const layout = computeOverlayLayout(frame, [bubble(0.5, 0.5, 0.3, 0.2), untranslated], viewport);
    expect(layout.blocks.map((b) => b.untranslated)).toEqual([false, true]);
    expect(layout.blocks[1]?.text).toBe('元気?');
    expect(UNTRANSLATED_LABEL).toBe('non traduit');
  });
});
