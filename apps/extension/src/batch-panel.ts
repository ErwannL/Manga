import type { AppTranslator, BatchProgress } from '@manga/client-core';

export const BATCH_HOST_ATTR = 'data-manga-batch';

const STYLE = `
:host { all: initial; }
.panel {
  position: fixed; right: 12px; bottom: 12px; display: flex; gap: 8px; align-items: center; max-width: 90vw;
  font: 600 14px/1.3 system-ui, sans-serif; color: #ffffff; background: #1a1a1a;
  border: 2px solid #ffffff; border-radius: 8px; padding: 8px 12px;
}
button {
  font: 600 13px/1.2 system-ui, sans-serif; color: #ffffff; background: #1a1a1a;
  border: 2px solid #ffffff; border-radius: 6px; padding: 4px 10px; cursor: pointer;
}
button:hover:not(:disabled) { background: #333333; }
button:disabled { color: #d0d0d0; border-color: #8a8a8a; cursor: not-allowed; }
button:focus-visible { outline: 3px solid #ffd400; outline-offset: 1px; }
`;

export interface BatchPanel {
  progress(p: BatchProgress): void;
  onStop(cb: () => void): void;
  /** Message final ; le bouton devient « Fermer » (le panneau se retire, le suivi continue). */
  finish(text: string): void;
  /** Réaffiche le panneau s'il a été fermé (nouveau clic sur « Traduire toute la page » pendant le suivi). */
  show(): void;
  /** Bouton « Arrêter le suivi » (traduction continue des images chargées en défilant) ; `undefined` le retire. */
  onStopWatching(cb: (() => void) | undefined): void;
}

/** Panneau flottant (Shadow DOM) : progression n/total, bouton Arrêter. */
export function createBatchPanel(tr: AppTranslator): BatchPanel {
  document.querySelectorAll(`[${BATCH_HOST_ATTR}]`).forEach((n) => n.remove());
  const host = document.createElement('div');
  host.setAttribute(BATCH_HOST_ATTR, '');
  host.style.cssText = 'all: initial; position: fixed; inset: 0; z-index: 2147483647; pointer-events: none;';
  const root = host.attachShadow({ mode: 'open' });
  const style = document.createElement('style');
  style.textContent = STYLE;
  const panel = document.createElement('div');
  panel.className = 'panel';
  panel.style.pointerEvents = 'auto';
  const status = document.createElement('span');
  status.setAttribute('role', 'status');
  status.setAttribute('aria-live', 'polite');
  const button = document.createElement('button');
  button.type = 'button';
  button.textContent = tr.t('batch.stop');
  const watchButton = document.createElement('button');
  watchButton.type = 'button';
  watchButton.textContent = tr.t('batch.stopWatching');
  watchButton.hidden = true;
  panel.append(status, button, watchButton);
  root.append(style, panel);
  document.documentElement.append(host);
  /** Fermé pendant le suivi : le panneau revient dès qu'il y a du nouveau (images chargées en défilant, nouveau clic). */
  const show = (): void => {
    if (!host.isConnected) document.documentElement.append(host);
  };

  let stopCb: (() => void) | undefined;
  let stopWatchingCb: (() => void) | undefined;
  let finished = false;
  watchButton.addEventListener('click', () => {
    watchButton.hidden = true;
    stopWatchingCb?.();
  });
  button.addEventListener('click', () => {
    if (finished) return host.remove();
    button.disabled = true;
    stopCb?.();
  });
  return {
    progress: (p) => {
      show();
      status.textContent = tr.t('batch.progress', { done: p.done, total: p.total });
      // Nouvelles images pendant le suivi : le panneau redevient une progression, avec « Arrêter ».
      if (finished) {
        finished = false;
        button.disabled = false;
        button.textContent = tr.t('batch.stop');
      }
    },
    show,
    onStopWatching: (cb) => {
      stopWatchingCb = cb;
      watchButton.hidden = cb === undefined;
    },
    onStop: (cb) => {
      stopCb = cb;
    },
    finish: (text) => {
      // Fin d'un passage sans rien de nouveau (clic sur « Fermer » déjà fait) : on ne fait pas réapparaître le panneau.
      if (!finished) show();
      finished = true;
      status.textContent = text;
      button.disabled = false;
      button.textContent = tr.t('common.close');
    },
  };
}
