// @vitest-environment jsdom
import { describe, expect, it } from 'vitest';
import type { Bubble } from '@manga/shared';
import { markUntranslated } from '../src/editor/untranslated.js';
import { UNTRANSLATED_CLASS, UNTRANSLATED_CSS, createBubbleElement } from '../src/overlay-bubble.js';
import { computeOverlayLayout } from '../src/overlay-layout.js';

const bubbles: Bubble[] = [
  { bbox: { x: 0.1, y: 0.1, w: 0.4, h: 0.2 }, sourceText: 'こんにちは', translatedText: 'Bonjour' },
  { bbox: { x: 0.5, y: 0.5, w: 0.4, h: 0.2 }, sourceText: '元気?', translatedText: '元気?', status: 'untranslated' },
];

describe('overlay : bulle non traduite (DOM)', () => {
  const layout = computeOverlayLayout({ left: 0, top: 0, width: 400, height: 400 }, bubbles, { width: 1000, height: 800 });
  const [ok, missing] = layout.blocks.map((b) => createBubbleElement(document, b));

  it('porte le libellé accessible « non traduit : … » et la classe de marqueur', () => {
    expect(missing?.classList.contains(UNTRANSLATED_CLASS)).toBe(true);
    expect(missing?.getAttribute('aria-label')).toBe('non traduit : 元気?');
    expect(missing?.getAttribute('role')).toBe('group');
    expect(missing?.textContent).toBe('元気?');
  });

  it('une bulle traduite n\'est pas marquée', () => {
    expect(ok?.classList.contains(UNTRANSLATED_CLASS)).toBe(false);
    expect(ok?.hasAttribute('aria-label')).toBe(false);
    expect(ok?.textContent).toBe('Bonjour');
  });

  it('la classe est liée à un contour pointillé dans la feuille de style', () => {
    expect(UNTRANSLATED_CSS).toMatch(new RegExp(`\\.bubble\\.${UNTRANSLATED_CLASS}\\s*\\{[^}]*dashed`));
  });
});

describe('éditeur : bulle non traduite (DOM)', () => {
  it('étiquette le fieldset et ajoute une note', () => {
    const fieldset = document.createElement('fieldset');
    markUntranslated(document, fieldset, 1);
    expect(fieldset.getAttribute('aria-label')).toBe('Bulle 2, non traduit');
    expect(fieldset.querySelector('p.warn')?.textContent).toContain('Non traduit');
  });
});
