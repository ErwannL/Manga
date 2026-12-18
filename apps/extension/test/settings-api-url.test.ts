import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { forgetLocalApiUrl, getSettings } from '../src/settings.js';

const PROD = 'https://games.exemple.net:8443';
const local = new Map<string, unknown>();
const session = new Map<string, unknown>();

function area(store: Map<string, unknown>) {
  return {
    get: (keys: string | string[]) => {
      const list = typeof keys === 'string' ? [keys] : keys;
      return Promise.resolve(Object.fromEntries(list.filter((k) => store.has(k)).map((k) => [k, store.get(k)])));
    },
    set: (items: Record<string, unknown>) => {
      for (const [k, v] of Object.entries(items)) store.set(k, v);
      return Promise.resolve();
    },
    remove: (keys: string | string[]) => {
      for (const k of typeof keys === 'string' ? [keys] : keys) store.delete(k);
      return Promise.resolve();
    },
  };
}

beforeEach(() => {
  local.clear();
  session.clear();
  vi.stubGlobal('chrome', { storage: { local: area(local), session: area(session) } });
});
afterEach(() => vi.unstubAllGlobals());

describe('mise à jour : URL d’API locale restée enregistrée (bug « Impossible de joindre l’API »)', () => {
  it('build de production : oublie http://localhost:3000 et le jeton émis par cette API', async () => {
    local.set('apiUrl', 'http://localhost:3000');
    local.set('targetLang', 'fr');
    session.set('token', 't'.repeat(30));
    session.set('email', 'a@x.fr');

    await expect(forgetLocalApiUrl(PROD)).resolves.toBe(true);

    expect(local.has('apiUrl')).toBe(false);
    expect(local.get('targetLang')).toBe('fr'); // les autres réglages sont gardés
    expect(session.size).toBe(0);
  });

  it.each(['http://127.0.0.1:3000', 'http://[::1]:3000'])('build de production : oublie aussi %s', async (url) => {
    local.set('apiUrl', url);
    await expect(forgetLocalApiUrl(PROD)).resolves.toBe(true);
    expect(local.has('apiUrl')).toBe(false);
  });

  it('build de production : garde une URL https choisie par l’utilisateur', async () => {
    local.set('apiUrl', 'https://autre-api.exemple.com');
    session.set('token', 't'.repeat(30));
    await expect(forgetLocalApiUrl(PROD)).resolves.toBe(false);
    expect(local.get('apiUrl')).toBe('https://autre-api.exemple.com');
    expect(session.has('token')).toBe(true);
  });

  it('build de développement (défaut localhost) : ne touche à rien', async () => {
    local.set('apiUrl', 'http://localhost:3000');
    await expect(forgetLocalApiUrl('http://localhost:3000')).resolves.toBe(false);
    expect(local.get('apiUrl')).toBe('http://localhost:3000');
  });

  it('rien d’enregistré : rien à faire', async () => {
    await expect(forgetLocalApiUrl(PROD)).resolves.toBe(false);
  });

  it('après l’oubli, getSettings revient à l’URL par défaut du build', async () => {
    local.set('apiUrl', 'http://localhost:3000');
    await forgetLocalApiUrl(PROD);
    // Sous vitest, __DEFAULT_API_URL__ n'est pas défini : le défaut est celui du développement.
    expect((await getSettings()).apiUrl).toBe('http://localhost:3000');
    expect(local.has('apiUrl')).toBe(false);
  });
});
