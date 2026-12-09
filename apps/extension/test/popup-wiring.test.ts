// @vitest-environment jsdom
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  clearLocalReadingData: vi.fn<() => Promise<void>>(),
  logout: vi.fn<() => Promise<void>>(),
  getToken: vi.fn<() => Promise<string | undefined>>(),
  setSession: vi.fn<(s: unknown) => Promise<void>>(),
}));

vi.mock('../src/local-data.js', () => ({ clearLocalReadingData: mocks.clearLocalReadingData, countCachedPages: () => Promise.resolve(3) }));
vi.mock('../src/settings.js', () => ({
  getSettings: () => Promise.resolve({ apiUrl: 'http://api.test', targetLang: 'fr', seriesId: undefined, uiLang: 'fr' }),
  getToken: mocks.getToken,
  getEmail: () => Promise.resolve('a@x.fr'),
  saveSettings: () => Promise.resolve(),
  setSession: mocks.setSession,
}));
vi.mock('@manga/client-core', async (importOriginal) => {
  const actual = await importOriginal<Record<string, unknown>>();
  class FakeApiClient {
    logout = mocks.logout;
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
    await import('../src/popup/popup.js');
    await flush();
  });

  beforeEach(() => {
    mocks.clearLocalReadingData.mockReset().mockResolvedValue(undefined);
    mocks.logout.mockReset().mockResolvedValue(undefined);
    mocks.setSession.mockReset().mockResolvedValue(undefined);
    mocks.getToken.mockReset().mockResolvedValue('tok');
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
