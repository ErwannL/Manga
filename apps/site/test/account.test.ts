import { describe, expect, it, vi } from 'vitest';
import type { FetchLike } from '../src/lib/account';
import { AccountClient, ApiError, isServiceUnavailable } from '../src/lib/account';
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

  it('sans API derrière l’URL (page 404 HTML d’un site statique, proxy sans backend) : SERVICE_UNAVAILABLE', async () => {
    const html = (status: number): Response => new Response('<!doctype html><title>404</title>', { status, headers: { 'content-type': 'text/html' } });
    for (const status of [404, 405, 502, 503, 504]) {
      const { client } = setup(html(status));
      const err = await client.me().catch((e: unknown) => e);
      expect(isServiceUnavailable(err), String(status)).toBe(true);
      expect(err).toMatchObject({ status, code: 'SERVICE_UNAVAILABLE' });
    }
    const reg = setup(html(404));
    await expect(reg.client.register('a@b.fr', 'motdepasse12', true)).rejects.toMatchObject({ code: 'SERVICE_UNAVAILABLE' });
  });

  it('une erreur JSON de l’API (même 404 ou 503) garde son code : ce n’est pas une API absente', async () => {
    const notFound = setup(json(404, { error: 'NOT_FOUND', message: 'x' }));
    await expect(notFound.client.usage()).rejects.toMatchObject({ status: 404, code: 'NOT_FOUND' });
    const payments = setup(json(503, { error: 'PAYMENTS_DISABLED', message: 'x' }));
    const err = await payments.client.billingStatus().catch((e: unknown) => e);
    expect(isServiceUnavailable(err)).toBe(false);
    // Un 500 non JSON reste une erreur générique (l'API existe mais a planté).
    const crash = setup(new Response('boom', { status: 500 }));
    await expect(crash.client.usage()).rejects.toMatchObject({ status: 500, code: 'ERROR' });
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

  it("gère les clés d'API : liste (sans les révoquées), création avec secret, révocation", async () => {
    const key = { id: 'k1', name: 'Prod', prefix: 'mk_test_0123456789abcdef', createdAt: '2026-12-01T10:00:00.000Z', lastUsedAt: null, revokedAt: null };
    const revoked = { ...key, id: 'k2', revokedAt: '2026-12-02T00:00:00.000Z' };
    const list = setup(json(200, { apiKeys: [key, revoked] }));
    await expect(list.client.listApiKeys()).resolves.toEqual([key]);
    expect(list.fetchFn.mock.calls[0]?.[0]).toBe('https://api.test/me/api-keys');

    const created = setup(json(201, { apiKey: key, key: 'mk_test_secret' }));
    await expect(created.client.createApiKey('Prod')).resolves.toMatchObject({ key: 'mk_test_secret' });
    const init = created.fetchFn.mock.calls[0]?.[1];
    expect(init?.method).toBe('POST');
    expect(init?.credentials).toBe('include');
    expect(JSON.parse(String(init?.body))).toEqual({ name: 'Prod' });

    const del = setup(new Response(null, { status: 204 }));
    await del.client.revokeApiKey('k/1');
    expect(del.fetchFn.mock.calls[0]?.[0]).toBe('https://api.test/me/api-keys/k%2F1');
    expect(del.fetchFn.mock.calls[0]?.[1]?.method).toBe('DELETE');
  });
});
