import './styles.css';
import { startApp } from './app.js';
import { resolveApiUrl } from './config.js';
import { errorText, translatorFor } from '@manga/client-core';
import { loadUiLang } from './session.js';

const root = document.getElementById('app');
if (!root) throw new Error('#app introuvable');

/** Préférence de langue : `localStorage` (non sensible) ; indisponible, on suit la langue du navigateur. */
const langStorage = ((): Storage | undefined => {
  try {
    return window.localStorage;
  } catch {
    return undefined;
  }
})();

let apiUrl: string | undefined;
try {
  apiUrl = resolveApiUrl();
} catch (e) {
  const tr = translatorFor(langStorage ? loadUiLang(langStorage) : 'auto');
  root.textContent = e instanceof Error ? tr.t('mobile.config.invalid', { error: errorText(e, tr) }) : tr.t('mobile.config.invalidShort');
}
if (apiUrl) startApp({ root, apiUrl, storage: window.sessionStorage, ...(langStorage ? { langStorage } : {}) });

// Service worker : coquille de l'application uniquement (voir sw.template.js). Inutile en développement.
if ('serviceWorker' in navigator && import.meta.env.PROD) {
  window.addEventListener('load', () => void navigator.serviceWorker.register('/sw.js').catch(() => undefined));
}
