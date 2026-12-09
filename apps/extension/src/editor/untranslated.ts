/** Signale à l'écran et aux lecteurs d'écran qu'une bulle n'a pas de traduction de l'IA (texte d'origine conservé). */
export function markUntranslated(doc: Document, fieldset: HTMLFieldSetElement, index: number): void {
  const note = doc.createElement('p');
  note.className = 'warn';
  note.textContent = "Non traduit : le texte d'origine est conservé, à traduire à la main.";
  fieldset.setAttribute('aria-label', `Bulle ${index + 1}, non traduit`);
  fieldset.append(note);
}
