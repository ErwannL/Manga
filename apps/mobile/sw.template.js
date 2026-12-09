// Service worker de la PWA : coquille de l'application uniquement (liste injectée au build par vite.config.ts).
// Jamais mis en cache : images de l'utilisateur (blob: en mémoire), requêtes d'API, traductions.
const SHELL = __SHELL__;
const CACHE = `manga-shell-${__VERSION__}`;

self.addEventListener('install', (event) => {
  event.waitUntil(caches.open(CACHE).then((cache) => cache.addAll(SHELL)));
  self.skipWaiting();
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches
      .keys()
      .then((keys) => Promise.all(keys.filter((k) => k.startsWith('manga-shell-') && k !== CACHE).map((k) => caches.delete(k))))
      .then(() => self.clients.claim()),
  );
});

self.addEventListener('fetch', (event) => {
  const req = event.request;
  if (req.method !== 'GET') return;
  const url = new URL(req.url);
  // Autre origine (API) : le navigateur gère seul, sans passer par le cache.
  if (url.origin !== self.location.origin) return;
  const isNavigation = req.mode === 'navigate';
  const path = isNavigation ? '/' : url.pathname;
  if (!SHELL.includes(path)) return;
  event.respondWith(caches.match(path).then((hit) => hit ?? fetch(req)));
});
