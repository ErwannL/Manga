import { describe, expect, it, vi } from 'vitest';
import { ApiClient, ApiError } from '../src/api-client.js';
import { DEFAULT_API_URL, hostPermissionPattern, normalizeApiUrl } from '../src/api-url.js';

const quota = {
  plan: 'free',
  pagesPerPeriod: 10,
  pagesUsed: 1,
  pagesRemaining: 9,
  credits: 0,
  periodStart: '2026-12-01T00:00:00.000Z',
  periodEnd: '2027-01-01T00:00:00.000Z',
};
const json = (status: number, body: unknown): Response =>
  new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });

describe('ApiClient', () => {
  it('login : POST /auth/token sans cookie, parse la réponse', async () => {
    const fetchMock = vi.fn().mockResolvedValue(
      json(200, {
        token: 't'.repeat(43),
        expiresAt: '2027-01-01T00:00:00.000Z',
        user: { id: '5f6f2b7e-7b6a-4d6e-8f55-0a1b2c3d4e5f', email: 'a@example.com', plan: 'free', credits: 0, createdAt: '2026-12-01T00:00:00.000Z' },
      }),
    );
    const client = new ApiClient({ baseUrl: 'http://localhost:3000/', fetch: fetchMock });
    const res = await client.login('a@example.com', 'pw');
    expect(res.token).toHaveLength(43);
    const [url, init] = fetchMock.mock.calls[0] as [string, RequestInit];
    expect(url).toBe('http://localhost:3000/auth/token');
    expect(init.method).toBe('POST');
    expect(init.credentials).toBe('omit');
    expect(JSON.parse(init.body as string)).toEqual({ email: 'a@example.com', password: 'pw' });
    expect((init.headers as Record<string, string>)['Authorization']).toBeUndefined();
  });

  it('usage : envoie le jeton Bearer', async () => {
    const fetchMock = vi.fn().mockResolvedValue(json(200, { quota, totalCostMicroEur: 0, costLogs: [] }));
    const q = await new ApiClient({ baseUrl: 'http://x.test', token: 'abc', fetch: fetchMock }).usage();
    expect(q.pagesRemaining).toBe(9);
    const init = fetchMock.mock.calls[0]?.[1] as RequestInit;
    expect((init.headers as Record<string, string>)['Authorization']).toBe('Bearer abc');
  });

  it('translate : envoie image + langue et valide les bulles', async () => {
    const fetchMock = vi.fn().mockResolvedValue(
      json(200, {
        jobId: 'j1',
        source: 'plan',
        quota,
        memoryVersion: 'no-series-memory:v2',
        bubbles: [{ bbox: { x: 0.1, y: 0.1, w: 0.2, h: 0.2 }, sourceText: 'a', translatedText: 'b' }],
      }),
    );
    const client = new ApiClient({ baseUrl: 'http://x.test', token: 'abc', fetch: fetchMock });
    const res = await client.translate({ image: { mimeType: 'image/png', data: 'AAAA' }, targetLang: 'fr' });
    expect(res.bubbles[0]?.translatedText).toBe('b');
    const init = fetchMock.mock.calls[0]?.[1] as RequestInit;
    expect(JSON.parse(init.body as string)).toMatchObject({ targetLang: 'fr', image: { mimeType: 'image/png' } });
  });

  it('preferences / setTargetLanguage : GET puis PATCH /me/preferences, réponse validée contre la liste fermée', async () => {
    const fetchMock = vi.fn().mockResolvedValueOnce(json(200, { targetLanguage: 'ko' })).mockResolvedValueOnce(json(200, { targetLanguage: 'pt-BR' }));
    const client = new ApiClient({ baseUrl: 'http://x.test', token: 'abc', fetch: fetchMock });
    expect((await client.preferences()).targetLanguage).toBe('ko');
    expect((await client.setTargetLanguage('pt-BR')).targetLanguage).toBe('pt-BR');
    const [url, init] = fetchMock.mock.calls[1] as [string, RequestInit];
    expect(url).toBe('http://x.test/me/preferences');
    expect(init.method).toBe('PATCH');
    expect(JSON.parse(init.body as string)).toEqual({ targetLanguage: 'pt-BR' });
    const bad = new ApiClient({ baseUrl: 'http://x.test', token: 'abc', fetch: vi.fn().mockResolvedValue(json(200, { targetLanguage: 'xx' })) });
    await expect(bad.preferences()).rejects.toMatchObject({ code: 'BAD_RESPONSE' });
  });

  it('memoryVersion : GET /series/:id/memory-version', async () => {
    const fetchMock = vi.fn().mockResolvedValue(json(200, { memoryVersion: 'abc123' }));
    const client = new ApiClient({ baseUrl: 'http://x.test', token: 'abc', fetch: fetchMock });
    expect(await client.memoryVersion('s 1')).toBe('abc123');
    const [url, init] = fetchMock.mock.calls[0] as [string, RequestInit];
    expect(url).toBe('http://x.test/series/s%201/memory-version');
    expect(init.method).toBe('GET');
  });

  it('commentWorkPage : POST .../comments avec le texte et l’indice de bulle, réponse validée', async () => {
    const event = {
      id: 'e1', seriesId: 's', chapterId: 'c 1', pageIndex: 2, type: 'comment', authorId: null, authorLabel: 'Alice',
      authorRole: 'proofreader', createdAt: '2026-12-08T10:00:00.000Z', bubbleIndex: 1, before: null, after: null,
      fromStatus: null, toStatus: null, comment: 'Trop littéral',
    };
    const fetchMock = vi.fn().mockImplementation(() => Promise.resolve(json(201, { event })));
    const client = new ApiClient({ baseUrl: 'http://x.test', token: 'abc', fetch: fetchMock });
    expect(await client.commentWorkPage('s', 'c 1', 2, 'Trop littéral', 1)).toMatchObject({ bubbleIndex: 1, comment: 'Trop littéral' });
    const [url, init] = fetchMock.mock.calls[0] as [string, RequestInit];
    expect(url).toBe('http://x.test/series/s/chapters/c%201/pages/2/comments');
    expect(init.method).toBe('POST');
    expect(JSON.parse(init.body as string)).toEqual({ text: 'Trop littéral', bubbleIndex: 1 });
    await client.commentWorkPage('s', 'c 1', 2, 'Général');
    expect(JSON.parse((fetchMock.mock.calls[1] as [string, RequestInit])[1].body as string)).toEqual({ text: 'Général' });
  });

  it('traduit les erreurs HTTP, réseau et les réponses invalides en ApiError', async () => {
    const quotaErr = new ApiClient({
      baseUrl: 'http://x.test',
      token: 'abc',
      fetch: vi.fn().mockResolvedValue(json(402, { error: 'QUOTA_EXCEEDED', message: 'Quota épuisé' })),
    });
    await expect(quotaErr.usage()).rejects.toMatchObject({ status: 402, code: 'QUOTA_EXCEEDED', message: 'Quota épuisé' });

    const down = new ApiClient({ baseUrl: 'http://x.test', fetch: vi.fn().mockRejectedValue(new TypeError('failed')) });
    await expect(down.login('a@b.co', 'x')).rejects.toMatchObject({ status: 0, code: 'NETWORK' });

    const bad = new ApiClient({ baseUrl: 'http://x.test', fetch: vi.fn().mockResolvedValue(json(200, { nope: true })) });
    await expect(bad.usage()).rejects.toBeInstanceOf(ApiError);
    await expect(bad.usage()).rejects.toMatchObject({ code: 'BAD_RESPONSE' });
  });

  it('logout accepte une réponse 204 vide', async () => {
    const fetchMock = vi.fn().mockResolvedValue(new Response(null, { status: 204 }));
    await expect(new ApiClient({ baseUrl: 'http://x.test', token: 'abc', fetch: fetchMock }).logout()).resolves.toBeUndefined();
  });
});

describe('URL de l\'API', () => {
  it('normalise et refuse http hors localhost', () => {
    expect(DEFAULT_API_URL).toBe('http://localhost:3000');
    expect(normalizeApiUrl(' http://localhost:3000/ ')).toBe('http://localhost:3000');
    expect(normalizeApiUrl('https://api.example.com/v1?x=1')).toBe('https://api.example.com');
    expect(() => normalizeApiUrl('http://api.example.com')).toThrow();
    expect(() => normalizeApiUrl('ftp://localhost')).toThrow();
    expect(() => normalizeApiUrl('pas une url')).toThrow();
    expect(() => normalizeApiUrl('https://user:pw@api.example.com')).toThrow();
  });

  it('calcule le motif de host permission', () => {
    expect(hostPermissionPattern('http://localhost:3000')).toBe('http://localhost/*');
    expect(hostPermissionPattern('https://api.example.com')).toBe('https://api.example.com/*');
  });
});
