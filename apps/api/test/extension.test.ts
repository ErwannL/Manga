import { describe, expect, it } from 'vitest';
import { MAX_IMAGE_BYTES, translatePageResponseSchema } from '@manga/shared';
import { sha256 } from '../src/services/auth.js';
import { loadConfig } from '../src/config.js';
import { PASSWORD, makeApp, register, translatePayload } from './helpers.js';

const ORIGIN = 'chrome-extension://' + 'a'.repeat(32);

async function getToken(app: Awaited<ReturnType<typeof makeApp>>, email = 'a@example.com'): Promise<string> {
  await register(app, email);
  const res = await app.inject({ method: 'POST', url: '/auth/token', payload: { email, password: PASSWORD } });
  expect(res.statusCode).toBe(200);
  return res.json<{ token: string }>().token;
}

describe('auth par jeton Bearer', () => {
  it('POST /auth/token renvoie un jeton opaque stocké haché', async () => {
    const app = await makeApp();
    const token = await getToken(app);
    expect(token.length).toBeGreaterThanOrEqual(40);
    expect(await app.store.sessions.findUserId(sha256(token), new Date())).toBeDefined();
    expect(await app.store.sessions.findUserId(token, new Date())).toBeUndefined();
  });

  it('refuse de mauvais identifiants', async () => {
    const app = await makeApp();
    await register(app);
    const res = await app.inject({ method: 'POST', url: '/auth/token', payload: { email: 'a@example.com', password: 'wrong-password' } });
    expect(res.statusCode).toBe(401);
  });

  it('accepte Bearer, refuse un jeton invalide, accepte toujours le cookie', async () => {
    const app = await makeApp();
    const token = await getToken(app);
    const ok = await app.inject({ method: 'GET', url: '/me/usage', headers: { authorization: `Bearer ${token}` } });
    expect(ok.statusCode).toBe(200);
    const bad = await app.inject({ method: 'GET', url: '/me/usage', headers: { authorization: `Bearer ${'z'.repeat(43)}` } });
    expect(bad.statusCode).toBe(401);
    const malformed = await app.inject({ method: 'GET', url: '/me', headers: { authorization: 'Basic abc' } });
    expect(malformed.statusCode).toBe(401);
    const { cookie } = await register(app, 'b@example.com');
    expect((await app.inject({ method: 'GET', url: '/me', headers: { cookie } })).statusCode).toBe(200);
  });

  it('logout par Bearer révoque le jeton', async () => {
    const app = await makeApp();
    const token = await getToken(app);
    const headers = { authorization: `Bearer ${token}` };
    expect((await app.inject({ method: 'POST', url: '/auth/logout', headers })).statusCode).toBe(204);
    expect((await app.inject({ method: 'GET', url: '/me', headers })).statusCode).toBe(401);
  });
});

describe('CORS extension', () => {
  it('autorise uniquement les origines listées', async () => {
    const app = await makeApp({ extensionOrigins: [ORIGIN] });
    const pre = await app.inject({
      method: 'OPTIONS',
      url: '/pages/translate',
      headers: { origin: ORIGIN, 'access-control-request-method': 'POST', 'access-control-request-headers': 'authorization,content-type' },
    });
    expect(pre.statusCode).toBe(204);
    expect(pre.headers['access-control-allow-origin']).toBe(ORIGIN);
    const other = await app.inject({ method: 'GET', url: '/me', headers: { origin: 'https://evil.example' } });
    expect(other.headers['access-control-allow-origin']).toBeUndefined();
    const ext2 = await app.inject({ method: 'GET', url: '/me', headers: { origin: 'chrome-extension://' + 'b'.repeat(32) } });
    expect(ext2.headers['access-control-allow-origin']).toBeUndefined();
  });

  it('aucune origine par défaut', async () => {
    const app = await makeApp();
    const res = await app.inject({ method: 'GET', url: '/me', headers: { origin: ORIGIN } });
    expect(res.headers['access-control-allow-origin']).toBeUndefined();
  });
});

describe('SITE_ORIGINS (CORS avec credentials)', () => {
  const SITE = 'https://www.example.com';
  it('autorise l’origine du site avec credentials, refuse les autres', async () => {
    const app = await makeApp({ siteOrigins: [SITE], extensionOrigins: [ORIGIN] });
    const ok = await app.inject({ method: 'GET', url: '/me', headers: { origin: SITE } });
    expect(ok.headers['access-control-allow-origin']).toBe(SITE);
    expect(ok.headers['access-control-allow-credentials']).toBe('true');
    const pre = await app.inject({
      method: 'OPTIONS',
      url: '/me',
      headers: { origin: SITE, 'access-control-request-method': 'GET' },
    });
    expect(pre.headers['access-control-allow-origin']).toBe(SITE);
    const bad = await app.inject({ method: 'GET', url: '/me', headers: { origin: 'https://evil.example' } });
    expect(bad.headers['access-control-allow-origin']).toBeUndefined();
    const ext = await app.inject({ method: 'GET', url: '/me', headers: { origin: ORIGIN } });
    expect(ext.headers['access-control-allow-origin']).toBe(ORIGIN);
  });

  it('valide la configuration', () => {
    const base = { NODE_ENV: 'test', SESSION_SECRET: 'x'.repeat(40) };
    expect(loadConfig({ ...base, SITE_ORIGINS: `${SITE}, http://localhost:4321` }).siteOrigins).toHaveLength(2);
    expect(loadConfig(base).siteOrigins).toEqual([]);
    for (const bad of ['*', 'http://example.com', `${SITE}/`, `${SITE}/path`]) {
      expect(() => loadConfig({ ...base, SITE_ORIGINS: bad })).toThrow(/SITE_ORIGINS/);
    }
  });
});

describe('EXTENSION_ORIGINS (config)', () => {
  it('parse une liste et rejette une origine invalide', () => {
    const base = { NODE_ENV: 'test', SESSION_SECRET: 'x'.repeat(40) };
    expect(loadConfig({ ...base, EXTENSION_ORIGINS: `${ORIGIN}, chrome-extension://${'b'.repeat(32)}` }).extensionOrigins).toHaveLength(2);
    expect(loadConfig(base).extensionOrigins).toEqual([]);
    expect(() => loadConfig({ ...base, EXTENSION_ORIGINS: '*' })).toThrow(/EXTENSION_ORIGINS/);
    expect(() => loadConfig({ ...base, EXTENSION_ORIGINS: 'https://example.com' })).toThrow(/EXTENSION_ORIGINS/);
  });
});

describe('POST /pages/translate (image)', () => {
  it('renvoie des bulles au format TranslatePageResponse et consomme le quota', async () => {
    const app = await makeApp();
    const token = await getToken(app);
    const res = await app.inject({
      method: 'POST',
      url: '/pages/translate',
      headers: { authorization: `Bearer ${token}` },
      payload: translatePayload({ targetLang: 'en' }),
    });
    expect(res.statusCode).toBe(200);
    const body = translatePageResponseSchema.parse(res.json());
    expect(body.bubbles.length).toBeGreaterThan(0);
    expect(body.quota.pagesUsed).toBe(1);
  });

  it('refuse un type MIME non autorisé, un contenu incohérent, du base64 invalide', async () => {
    const app = await makeApp();
    const token = await getToken(app);
    const headers = { authorization: `Bearer ${token}` };
    const post = (payload: object) => app.inject({ method: 'POST', url: '/pages/translate', headers, payload });
    const base = translatePayload();
    const data = (base.image as { data: string }).data;
    expect((await post({ ...base, image: { mimeType: 'image/gif', data: 'AAAA' } })).statusCode).toBe(400);
    expect((await post({ ...base, image: { mimeType: 'image/jpeg', data } })).json()).toMatchObject({ error: 'INVALID_IMAGE' });
    expect((await post({ ...base, image: { mimeType: 'image/png', data: 'not base64!!' } })).statusCode).toBe(400);
    const usage = await app.inject({ method: 'GET', url: '/me/usage', headers });
    expect(usage.json<{ quota: { pagesUsed: number } }>().quota.pagesUsed).toBe(0);
  });

  it('refuse une image de plus de 8 Mo', async () => {
    const app = await makeApp();
    const token = await getToken(app);
    const big = Buffer.alloc(MAX_IMAGE_BYTES + 3, 0x41).toString('base64');
    const res = await app.inject({
      method: 'POST',
      url: '/pages/translate',
      headers: { authorization: `Bearer ${token}` },
      payload: translatePayload({ image: { mimeType: 'image/png', data: big } }),
    });
    expect(res.statusCode).toBe(400);
  });
});
