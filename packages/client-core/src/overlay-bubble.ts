import { isRtlLang } from './lang-render.js';
import { UNTRANSLATED_LABEL } from './overlay-layout.js';
import type { BlockLayout } from './overlay-layout.js';

/** Classe posée sur le bloc d'une bulle non traduite (contour pointillé, voir `UNTRANSLATED_CSS`). */
export const UNTRANSLATED_CLASS = 'untranslated';

/** Marqueur visuel : contour pointillé sombre doublé d'un liseré clair, lisible sur tout fond. */
export const UNTRANSLATED_CSS = `
.bubble.${UNTRANSLATED_CLASS} {
  outline: 2px dashed #111111; outline-offset: -2px; box-shadow: inset 0 0 0 4px rgba(255, 255, 255, 0.85);
}
.frame.no-canvas .bubble.${UNTRANSLATED_CLASS} { color: #111111; }
`;

/** Bloc de texte positionné sur une bulle (porte le texte pour les lecteurs d'écran ; marqué si non traduite). */
export function createBubbleElement(doc: Document, b: BlockLayout, lang?: string, untranslatedAriaLabel: (text: string) => string = (text) => `${UNTRANSLATED_LABEL} : ${text}`): HTMLDivElement {
  const el = doc.createElement('div');
  el.className = 'bubble';
  if (lang) el.lang = lang;
  if (isRtlLang(lang)) el.setAttribute('dir', 'rtl');
  el.textContent = b.text;
  if (b.untranslated) {
    el.classList.add(UNTRANSLATED_CLASS);
    el.setAttribute('role', 'group');
    el.setAttribute('aria-label', untranslatedAriaLabel(b.text));
  }
  el.style.cssText = `left:${b.left}px;top:${b.top}px;width:${b.width}px;height:${b.height}px;font-size:${b.fontSize}px;`;
  return el;
}
