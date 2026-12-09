import './styles.css';
import { startApp } from './app.js';
import { resolveApiUrl } from './config.js';

const root = document.getElementById('app');
if (!root) throw new Error('#app introuvable');

let apiUrl: string | undefined;
try {
  apiUrl = resolveApiUrl();
} catch (e) {
  root.textContent = e instanceof Error ? `Configuration invalide : ${e.message}` : 'Configuration invalide.';
}
if (apiUrl) startApp({ root, apiUrl, storage: window.sessionStorage });

// Service worker : coquille de l'application uniquement (voir sw.template.js). Inutile en développement.
if ('serviceWorker' in navigator && import.meta.env.PROD) {
  window.addEventListener('load', () => void navigator.serviceWorker.register('/sw.js').catch(() => undefined));
}
