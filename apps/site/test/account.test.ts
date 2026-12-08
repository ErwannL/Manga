import { describe, expect, it, vi } from 'vitest';
import type { FetchLike } from '../src/lib/account';
import { AccountClient, ApiError } from '../src/lib/account';
import { normalizeApiUrl } from '../src/lib/config';

const user = { id: '00000000-0000-4000-8000-000000000000', email: 'a@b.fr', plan: 'free', credits: 0, createdAt: '2026-12-01' };
const json = (status: number, body: unknown): Response => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });

function setup(res: Response | Error) {
  const fetchFn = vi.fn<FetchLike>(() => (res instanceof Error ? Promise.reject(res) : Promise.resolve(res)));
  return { fetchFn, client: new AccountClient('https://api.test', fetchFn) };
}

describe('normalizeApiUrl', () => {
  it('retire les slashs finaux et accepte vide', () => {
    expect(normalizeApiUrl('https://api.test///')).toBe('https://api.test');
    expect(normalizeApiUrl(undefined)).toBe('');
  });
});

describe('AccountClient', () => {
  it('login envoie le cookie (credentials include) et renvoie l’utilisateur', async () => {
    const { fetchFn, client } = setup(json(200, { user }));
    await expect(client.login('a@b.fr', 'secret')).resolves.toMatchObject({ email: 'a@b.fr' });
    const [url, init] = fetchFn.mock.calls[0] ?? [];
    expect(url).toBe('https://api.test/auth/login');
    expect(init?.credentials).toBe('include');
    expect(init?.method).toBe('POST');
    expect(JSON.parse(String(init?.body))).toEqual({ email: 'a@b.fr', password: 'secret' });
  });

  it('register exige l’acceptation des CGU sans appeler l’API', async () => {
    const { fetchFn, client } = setup(json(201, { user }));
    await expect(client.register('a@b.fr', 'motdepasse12', false)).rejects.toMatchObject({ code: 'TERMS_REQUIRED' });
    expect(fetchFn).not.toHaveBeenCalled();
    await client.register('a@b.fr', 'motdepasse12', true);
    expect(JSON.parse(String(fetchFn.mock.calls[0]?.[1]?.body))).toMatchObject({ acceptTerms: true });
  });

  it('remonte les erreurs de l’API', async () => {
    const { client } = setup(json(401, { error: 'INVALID_CREDENTIALS', message: 'Email ou mot de passe incorrect' }));
    await expect(client.login('a@b.fr', 'x')).rejects.toMatchObject({ status: 401, code: 'INVALID_CREDENTIALS', message: 'Email ou mot de passe incorrect' });
  });

  it('me renvoie null sans session', async () => {
    const { client } = setup(json(401, { error: 'UNAUTHENTICATED', message: 'x' }));
    await expect(client.me()).resolves.toBeNull();
  });

  it('transforme une panne réseau en ApiError', async () => {
    const { client } = setup(new TypeError('failed'));
    await expect(client.usage()).rejects.toBeInstanceOf(ApiError);
  });

  it('exporte les données en JSON et supprime le compte avec le mot de passe', async () => {
    const exp = setup(json(200, { user }));
    await expect(exp.client.exportData()).resolves.toContain('a@b.fr');
    expect(exp.fetchFn.mock.calls[0]?.[0]).toBe('https://api.test/me/export');

    const del = setup(new Response(null, { status: 204 }));
    await del.client.deleteAccount('secret');
    const init = del.fetchFn.mock.calls[0]?.[1];
    expect(init?.method).toBe('DELETE');
    expect(JSON.parse(String(init?.body))).toEqual({ password: 'secret' });
  });
});
