import { describe, expect, it, vi } from 'vitest';
import { ApiClient, ApiError, hashBubbleText } from '../src/api-client.js';
import { DEFAULT_API_URL, hostPermissionPattern, isLocalApiUrl, normalizeApiUrl } from '../src/api-url.js';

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

  it('clé Anthropic de l’utilisateur : en-tête X-Anthropic-Key sur translate uniquement, jamais sur les autres requêtes', async () => {
    const key = `sk-ant-api03-${'k'.repeat(40)}`;
    const fetchMock = vi.fn().mockImplementation((url: string) =>
      Promise.resolve(
        url.endsWith('/me/usage')
          ? json(200, { quota, totalCostMicroEur: 0, costLogs: [] })
          : json(200, { jobId: 'j1', source: 'own-key', quota, memoryVersion: 'no-series-memory:v2', bubbles: [] }),
      ),
    );
    const client = new ApiClient({ baseUrl: 'http://x.test', token: 'abc', anthropicKey: ` ${key} `, fetch: fetchMock });
    expect((await client.translate({ image: { mimeType: 'image/png', data: 'AAAA' }, targetLang: 'fr' })).source).toBe('own-key');
    await client.usage();
    const headersOf = (i: number): Record<string, string> => (fetchMock.mock.calls[i]?.[1] as RequestInit).headers as Record<string, string>;
    expect(headersOf(0)['X-Anthropic-Key']).toBe(key);
    expect(headersOf(1)['X-Anthropic-Key']).toBeUndefined();
    // Sans clé : aucun en-tête.
    const plain = vi.fn().mockResolvedValue(json(200, { jobId: 'j2', source: 'plan', quota, memoryVersion: 'no-series-memory:v2', bubbles: [] }));
    await new ApiClient({ baseUrl: 'http://x.test', token: 'abc', anthropicKey: '  ', fetch: plain }).translate({ image: { mimeType: 'image/png', data: 'AAAA' }, targetLang: 'fr' });
    expect(((plain.mock.calls[0]?.[1] as RequestInit).headers as Record<string, string>)['X-Anthropic-Key']).toBeUndefined();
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

  it('hashBubbleText : SHA-256 hexadécimal de l\'UTF-8 (vecteurs connus)', async () => {
    expect(await hashBubbleText('abc')).toBe('ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad');
    expect(await hashBubbleText('')).toBe('e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855');
    expect(await hashBubbleText('é')).toHaveLength(64);
  });

  it('bubbleReviews : GET /work-pages/:id/bubble-reviews, réponse validée', async () => {
    const review = { bubbleIndex: 0, status: 'validated', textHash: 'a'.repeat(64), reviewerId: null, updatedAt: '2026-12-09T10:00:00.000Z', stale: true };
    const fetchMock = vi.fn().mockResolvedValue(json(200, { role: 'proofreader', reviews: [review] }));
    const client = new ApiClient({ baseUrl: 'http://x.test', token: 'abc', fetch: fetchMock });
    expect(await client.bubbleReviews('p 1')).toEqual([review]);
    const [url, init] = fetchMock.mock.calls[0] as [string, RequestInit];
    expect(url).toBe('http://x.test/work-pages/p%201/bubble-reviews');
    expect(init.method).toBe('GET');
    const bad = new ApiClient({ baseUrl: 'http://x.test', fetch: vi.fn().mockResolvedValue(json(200, { role: 'owner', reviews: [{ bubbleIndex: 0 }] })) });
    await expect(bad.bubbleReviews('p')).rejects.toMatchObject({ code: 'BAD_RESPONSE' });
  });

  it('reviewBubble : PUT avec statut et empreinte du texte ; 409 STALE_BUBBLE et 403 deviennent des ApiError', async () => {
    const review = { bubbleIndex: 2, status: 'changes_requested', textHash: await hashBubbleText('Salut'), reviewerId: null, updatedAt: '2026-12-09T10:00:00.000Z', stale: false };
    const fetchMock = vi.fn().mockResolvedValue(json(200, { role: 'owner', review }));
    const client = new ApiClient({ baseUrl: 'http://x.test', token: 'abc', fetch: fetchMock });
    expect(await client.reviewBubble('p1', 2, 'changes_requested', 'Salut')).toEqual(review);
    const [url, init] = fetchMock.mock.calls[0] as [string, RequestInit];
    expect(url).toBe('http://x.test/work-pages/p1/bubbles/2/review');
    expect(init.method).toBe('PUT');
    expect(JSON.parse(init.body as string)).toEqual({ status: 'changes_requested', textHash: review.textHash });
    const stale = new ApiClient({ baseUrl: 'http://x.test', fetch: vi.fn().mockResolvedValue(json(409, { error: 'STALE_BUBBLE', message: 'périmé' })) });
    await expect(stale.reviewBubble('p1', 0, 'validated', 'x')).rejects.toMatchObject({ status: 409, code: 'STALE_BUBBLE' });
    const denied = new ApiClient({ baseUrl: 'http://x.test', fetch: vi.fn().mockResolvedValue(json(403, { error: 'FORBIDDEN', message: 'non' })) });
    await expect(denied.reviewBubble('p1', 0, 'validated', 'x')).rejects.toMatchObject({ status: 403 });
  });

  it('clearBubbleReview : DELETE sans corps, réponse 204', async () => {
    const fetchMock = vi.fn().mockResolvedValue(new Response(null, { status: 204 }));
    await expect(new ApiClient({ baseUrl: 'http://x.test', token: 'abc', fetch: fetchMock }).clearBubbleReview('p1', 3)).resolves.toBeUndefined();
    const [url, init] = fetchMock.mock.calls[0] as [string, RequestInit];
    expect(url).toBe('http://x.test/work-pages/p1/bubbles/3/review');
    expect(init.method).toBe('DELETE');
    expect(init.body).toBeUndefined();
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

  it('reconnaît une API locale (développement)', () => {
    expect(isLocalApiUrl('http://localhost:3000')).toBe(true);
    expect(isLocalApiUrl('http://127.0.0.1:8080')).toBe(true);
    expect(isLocalApiUrl('http://[::1]:3000')).toBe(true);
    expect(isLocalApiUrl('https://games.example.net:8443')).toBe(false);
    expect(isLocalApiUrl('https://localhost.example.com')).toBe(false);
    expect(isLocalApiUrl('pas une url')).toBe(false);
  });
});

describe('ApiClient : mémoire de série (application mobile)', () => {
  const SID = '3f0f7d0e-3c1a-4a54-9f55-0a2d2f1d9c11';

  it('createSeries : POST /series avec le nom', async () => {
    const fetchMock = vi.fn().mockResolvedValue(json(201, { series: { id: SID, name: 'Ma série' } }));
    const created = await new ApiClient({ baseUrl: 'http://x.test', token: 'abc', fetch: fetchMock }).createSeries('Ma série');
    expect(created).toEqual({ id: SID, name: 'Ma série' });
    const [url, init] = fetchMock.mock.calls[0] as [string, RequestInit];
    expect(url).toBe('http://x.test/series');
    expect(init.method).toBe('POST');
    expect(JSON.parse(init.body as string)).toEqual({ name: 'Ma série' });
  });

  it('glossaire : liste, ajout et suppression (204 sans corps)', async () => {
    const entry = { id: 'e1', sourceTerm: '剣', translations: { fr: 'épée' }, locked: false };
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce(json(200, { glossary: [entry] }))
      .mockResolvedValueOnce(json(201, { entry }))
      .mockResolvedValueOnce(new Response(null, { status: 204 }));
    const client = new ApiClient({ baseUrl: 'http://x.test', token: 'abc', fetch: fetchMock });
    expect(await client.listGlossaryEntries(SID)).toEqual([entry]);
    expect((await client.addGlossaryEntry(SID, '剣', { fr: 'épée' })).id).toBe('e1');
    await expect(client.deleteGlossaryEntry(SID, 'e1')).resolves.toBeUndefined();
    const calls = fetchMock.mock.calls as Array<[string, RequestInit]>;
    expect(calls[1]?.[0]).toBe(`http://x.test/series/${SID}/glossary`);
    expect(JSON.parse(calls[1]?.[1].body as string)).toEqual({ sourceTerm: '剣', translations: { fr: 'épée' } });
    expect(calls[2]?.[0]).toBe(`http://x.test/series/${SID}/glossary/e1`);
    expect(calls[2]?.[1].method).toBe('DELETE');
  });

  it('personnages : lecture', async () => {
    const fetchMock = vi.fn().mockResolvedValue(json(200, { characters: [{ id: 'c1', sourceName: 'レン', names: { fr: 'Ren' } }] }));
    const list = await new ApiClient({ baseUrl: 'http://x.test', token: 'abc', fetch: fetchMock }).listCharacters(SID);
    expect(list[0]?.names?.['fr']).toBe('Ren');
  });
});
