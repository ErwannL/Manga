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
  /** Message final ; le bouton devient « Fermer ». */
  finish(text: string): void;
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
  panel.append(status, button);
  root.append(style, panel);
  document.documentElement.append(host);

  let stopCb: (() => void) | undefined;
  let finished = false;
  button.addEventListener('click', () => {
    if (finished) return host.remove();
    button.disabled = true;
    stopCb?.();
  });
  return {
    progress: (p) => {
      status.textContent = tr.t('batch.progress', { done: p.done, total: p.total });
    },
    onStop: (cb) => {
      stopCb = cb;
    },
    finish: (text) => {
      finished = true;
      status.textContent = text;
      button.disabled = false;
      button.textContent = tr.t('common.close');
    },
  };
}
