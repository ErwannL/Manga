import { frTranslator } from '@manga/client-core';
import type { AppTranslator } from '@manga/client-core';

/** Signale à l'écran et aux lecteurs d'écran qu'une bulle n'a pas de traduction de l'IA (texte d'origine conservé). */
export function markUntranslated(doc: Document, fieldset: HTMLFieldSetElement, index: number, tr: AppTranslator = frTranslator): void {
  const note = doc.createElement('p');
  note.className = 'warn';
  note.textContent = tr.t('ed.untranslatedNote');
  fieldset.setAttribute('aria-label', tr.t('ed.bubble.untranslated', { n: index + 1 }));
  fieldset.append(note);
}
