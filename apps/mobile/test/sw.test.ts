import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';
import { describe, expect, it } from 'vitest';

type Listener = (event: unknown) => void;

/** Exécute le modèle de service worker dans un bac à sable et renvoie ses écouteurs. */
function loadWorker(shell: string[]): { listeners: Map<string, Listener>; cached: string[] } {
  const listeners = new Map<string, Listener>();
  const cached: string[] = [];
  const source = readFileSync(new URL('../sw.template.js', import.meta.url), 'utf8')
    .replace('__SHELL__', JSON.stringify(shell))
    .replace('__VERSION__', '"test"');
  runInNewContext(source, {
    URL,
    self: {
      addEventListener: (t: string, l: Listener) => listeners.set(t, l),
      location: { origin: 'https://app.test' },
      skipWaiting() {},
      clients: { claim: async () => {} },
    },
    caches: {
      open: async () => ({ addAll: async (urls: string[]) => void cached.push(...urls) }),
      keys: async () => [],
      match: async (p: string) => (shell.includes(p) ? { cachedFor: p } : undefined),
    },
    fetch: async () => 'network',
  });
  return { listeners, cached };
}

interface FakeFetchEvent {
  request: { url: string; method: string; mode: string };
  responded: boolean;
  respondWith: (p: unknown) => void;
}

const fetchEvent = (url: string, method = 'GET', mode = 'cors'): FakeFetchEvent => {
  const ev: FakeFetchEvent = {
    request: { url, method, mode },
    responded: false,
    respondWith() {
      ev.responded = true;
    },
  };
  return ev;
};

describe('service worker : coquille uniquement', () => {
  const shell = ['/', '/assets/app.js', '/manifest.webmanifest'];
  it('précache exactement la liste de la coquille', async () => {
    const { listeners, cached } = loadWorker(shell);
    let done: Promise<unknown> = Promise.resolve();
    listeners.get('install')?.({ waitUntil: (p: Promise<unknown>) => (done = p) });
    await done;
    expect(cached).toEqual(shell);
  });
  it('sert la coquille depuis le cache, et toute navigation vers /', () => {
    const { listeners } = loadWorker(shell);
    const asset = fetchEvent('https://app.test/assets/app.js');
    listeners.get('fetch')?.(asset);
    expect(asset.responded).toBe(true);
    const nav = fetchEvent('https://app.test/quelque/chose', 'GET', 'navigate');
    listeners.get('fetch')?.(nav);
    expect(nav.responded).toBe(true);
  });
  it('ne touche jamais à l’API, aux POST ni aux autres ressources', () => {
    const { listeners } = loadWorker(shell);
    for (const ev of [
      fetchEvent('https://api.test/pages/translate', 'POST'),
      fetchEvent('https://api.test/me/preferences'),
      fetchEvent('https://app.test/pages/translate', 'POST'),
      fetchEvent('https://app.test/autre.png'),
    ]) {
      listeners.get('fetch')?.(ev);
      expect(ev.responded).toBe(false);
    }
  });
});
