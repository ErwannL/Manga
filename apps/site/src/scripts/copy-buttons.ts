/**
 * Boutons « Copier » de la page Téléchargement (adresses chrome://extensions & co, qu'un site ne peut pas ouvrir).
 * Amélioration progressive : sans JavaScript, les boutons restent masqués et l'adresse se copie à la main.
 */
export function initCopyButtons(root: ParentNode = document): void {
  const status = root.querySelector<HTMLElement>('[data-copy-status]');
  for (const button of root.querySelectorAll<HTMLButtonElement>('button[data-copy]')) {
    button.hidden = false;
    button.addEventListener('click', () => {
      const text = button.dataset['copy'] ?? '';
      const say = (message: string | undefined): void => {
        if (status && message) status.textContent = message;
      };
      const selectByHand = (): void => {
        const code = button.parentElement?.querySelector('code');
        const selection = window.getSelection();
        if (code && selection) {
          const range = document.createRange();
          range.selectNodeContents(code);
          selection.removeAllRanges();
          selection.addRange(range);
        }
        say(button.dataset['failed']);
      };
      if (!navigator.clipboard?.writeText) return selectByHand();
      navigator.clipboard.writeText(text).then(() => say(button.dataset['done']), selectByHand);
    });
  }
}
