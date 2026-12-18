// @vitest-environment jsdom
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  clearLocalReadingData: vi.fn<() => Promise<void>>(),
  logout: vi.fn<() => Promise<void>>(),
  getToken: vi.fn<() => Promise<string | undefined>>(),
  setSession: vi.fn<(s: unknown) => Promise<void>>(),
  getAnthropicKey: vi.fn<() => Promise<string | undefined>>(),
  setAnthropicKey: vi.fn<(k: string | undefined) => Promise<boolean>>(),
  login: vi.fn<(email: string, password: string) => Promise<unknown>>(),
  apiUrl: { current: 'http://api.test' },
}));

vi.mock('../src/local-data.js', () => ({ clearLocalReadingData: mocks.clearLocalReadingData, countCachedPages: () => Promise.resolve(3) }));
vi.mock('../src/settings.js', () => ({
  getSettings: () => Promise.resolve({ apiUrl: mocks.apiUrl.current, targetLang: 'fr', seriesId: undefined, uiLang: 'fr' }),
  getToken: mocks.getToken,
  getEmail: () => Promise.resolve('a@x.fr'),
  saveSettings: () => Promise.resolve(),
  setSession: mocks.setSession,
  getAnthropicKey: mocks.getAnthropicKey,
  setAnthropicKey: mocks.setAnthropicKey,
}));
vi.mock('@manga/client-core', async (importOriginal) => {
  const actual = await importOriginal<Record<string, unknown>>();
  class FakeApiClient {
    logout = mocks.logout;
    login = mocks.login;
    usage = (): Promise<never> => Promise.reject(new Error('hors ligne'));
    preferences = (): Promise<never> => Promise.reject(new Error('hors ligne'));
    listSeries = (): Promise<never> => Promise.reject(new Error('hors ligne'));
  }
  return { ...actual, ApiClient: FakeApiClient };
});

const flush = async (): Promise<void> => {
  for (let i = 0; i < 10; i++) await new Promise((r) => setTimeout(r, 0));
};
const click = (id: string): void => (document.getElementById(id) as HTMLElement).click();

describe('popup : câblage des boutons « Vider le cache » et « Se déconnecter »', () => {
  beforeAll(async () => {
    const html = readFileSync(resolve(process.cwd(), 'src/popup/popup.html'), 'utf8');
    document.body.innerHTML = /<body[^>]*>([\s\S]*)<\/body>/.exec(html)?.[1]?.replace(/<script[\s\S]*?<\/script>/g, '') ?? '';
    mocks.getToken.mockResolvedValue(undefined);
    mocks.getAnthropicKey.mockResolvedValue(undefined);
    await import('../src/popup/popup.js');
    await flush();
  });

  beforeEach(() => {
    mocks.clearLocalReadingData.mockReset().mockResolvedValue(undefined);
    mocks.logout.mockReset().mockResolvedValue(undefined);
    mocks.setSession.mockReset().mockResolvedValue(undefined);
    mocks.getToken.mockReset().mockResolvedValue('tok');
    mocks.getAnthropicKey.mockReset().mockResolvedValue(undefined);
    mocks.setAnthropicKey.mockReset().mockResolvedValue(true);
    document.getElementById('message')!.textContent = '';
  });

  it('affiche « Pages en cache : N »', () => {
    expect(document.getElementById('cache-count')?.textContent).toBe('Pages en cache : 3');
  });

  it('« Vider le cache » appelle clearLocalReadingData et confirme', async () => {
    click('clear-cache');
    await flush();
    expect(mocks.clearLocalReadingData).toHaveBeenCalledTimes(1);
    expect(document.getElementById('message')?.textContent).toBe('Cache local vidé');
  });

  it('« Vider le cache » signale l’échec sans planter', async () => {
    mocks.clearLocalReadingData.mockRejectedValue(new Error('idb'));
    click('clear-cache');
    await flush();
    expect(document.getElementById('message')?.textContent).toBe('Impossible de vider le cache');
    expect(document.getElementById('message')?.classList.contains('error')).toBe(true);
  });

  it('la déconnexion appelle clearLocalReadingData, même si logout échoue, puis efface la session', async () => {
    mocks.logout.mockRejectedValue(new Error('réseau'));
    click('logout');
    await flush();
    expect(mocks.logout).toHaveBeenCalledTimes(1);
    expect(mocks.clearLocalReadingData).toHaveBeenCalledTimes(1);
    expect(mocks.setSession).toHaveBeenCalledWith(undefined);
  });

  it('la déconnexion efface les données locales même si leur effacement échoue', async () => {
    mocks.clearLocalReadingData.mockRejectedValue(new Error('idb'));
    click('logout');
    await flush();
    expect(mocks.clearLocalReadingData).toHaveBeenCalledTimes(1);
    expect(mocks.setSession).toHaveBeenCalledWith(undefined);
  });
});

describe('popup : « Ma clé Anthropic »', () => {
  const KEY = `sk-ant-api03-${'k'.repeat(40)}`;
  const input = (): HTMLInputElement => document.getElementById('anthropic-key') as HTMLInputElement;
  const submitKey = (): void => {
    (document.getElementById('key-form') as HTMLFormElement).requestSubmit();
  };

  it('enregistre une clé au bon format, vide le champ et n’affiche que sa fin', async () => {
    mocks.getToken.mockResolvedValue('tok');
    input().value = `  ${KEY}  `;
    mocks.getAnthropicKey.mockResolvedValue(KEY); // relu par `render` après l'enregistrement
    submitKey();
    await flush();
    expect(mocks.setAnthropicKey).toHaveBeenCalledWith(KEY);
    expect(input().value).toBe('');
    expect(document.getElementById('message')?.textContent).toBe('Clé Anthropic enregistrée.');
    const status = document.getElementById('key-status')?.textContent ?? '';
    expect(status).toBe('Clé enregistrée : sk-ant-…kkkk');
    expect(status).not.toContain(KEY);
    expect(document.getElementById('remove-key')?.hidden).toBe(false);
    expect(document.getElementById('key-view')?.hidden).toBe(false);
    expect(document.getElementById('quota')?.textContent).toContain('votre clé Anthropic');
    expect((document.getElementById('key-howto') as HTMLAnchorElement).href).toBe('http://api.test/telechargement/#anthropic-key');
  });

  it('refuse une clé mal formée sans l’enregistrer', async () => {
    input().value = 'sk-proj-pas-une-cle-anthropic';
    submitKey();
    await flush();
    expect(mocks.setAnthropicKey).not.toHaveBeenCalled();
    expect(document.getElementById('message')?.textContent).toContain('sk-ant-');
    expect(document.getElementById('message')?.classList.contains('error')).toBe(true);
  });

  it('« Retirer la clé » l’efface et invite à en ajouter une', async () => {
    // Après le retrait, `render` relit le stockage : plus de clé.
    mocks.getAnthropicKey.mockResolvedValue(undefined);
    click('remove-key');
    await flush();
    expect(mocks.setAnthropicKey).toHaveBeenCalledWith(undefined);
    expect(document.getElementById('message')?.textContent).toBe('Clé Anthropic retirée de ce navigateur.');
    expect(document.getElementById('key-status')?.textContent).toBe('Aucune clé enregistrée : ajoutez-en une pour pouvoir traduire.');
    expect(document.getElementById('key-status')?.className).toBe('missing');
  });
});

describe('popup : connexion avec une API injoignable', () => {
  const submitLogin = (): void => {
    (document.getElementById('email') as HTMLInputElement).value = 'a@x.fr';
    (document.getElementById('password') as HTMLInputElement).value = 'mot-de-passe';
    (document.getElementById('login-form') as HTMLFormElement).requestSubmit();
  };

  beforeEach(async () => {
    const { ApiError } = await import('@manga/client-core');
    vi.stubGlobal('chrome', { permissions: { contains: () => Promise.resolve(true) } });
    mocks.login.mockReset().mockRejectedValue(new ApiError(0, 'NETWORK', "Impossible de joindre l'API"));
  });
  afterEach(() => {
    vi.unstubAllGlobals();
    mocks.apiUrl.current = 'http://api.test';
  });

  it('URL différente de celle du build : rappelle l’URL utilisée et l’URL attendue', async () => {
    mocks.apiUrl.current = 'http://localhost:4000';
    submitLogin();
    await flush();
    const text = document.getElementById('message')?.textContent ?? '';
    expect(text).toContain("Impossible de joindre l'API");
    expect(text).toContain('http://localhost:4000');
    // Sous vitest, l'URL du build est celle du développement.
    expect(text).toContain('Adresse attendue : http://localhost:3000');
    expect(document.getElementById('message')?.classList.contains('error')).toBe(true);
  });

  it('URL du build : message simple, sans conseil inutile', async () => {
    mocks.apiUrl.current = 'http://localhost:3000';
    submitLogin();
    await flush();
    expect(document.getElementById('message')?.textContent).toBe("Impossible de joindre l'API");
  });
});
