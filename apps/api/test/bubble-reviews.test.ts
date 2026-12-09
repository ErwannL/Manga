import { describe, expect, it } from 'vitest';
import { PASSWORD, makeApp, register } from './helpers.js';
import { hashBubbleText } from '../src/routes/workflow.js';

type App = Awaited<ReturnType<typeof makeApp>>;
type Json = Record<string, any>; // eslint-disable-line @typescript-eslint/no-explicit-any -- corps de réponse de test

const call = async (app: App, cookie: string, method: 'GET' | 'POST' | 'PUT' | 'DELETE', url: string, payload?: unknown) => {
  const res = await app.inject({ method, url, headers: { cookie }, ...(payload !== undefined ? { payload: payload as object } : {}) });
  return { status: res.statusCode, body: (res.body ? res.json() : undefined) as Json };
};

const bubbles = (...texts: string[]) => texts.map((t, i) => ({ sourceText: `原文${i}`, translatedText: t }));

async function setup(rateLimit?: number) {
  return setupOn(await makeApp(rateLimit ? { seriesRateLimitMax: rateLimit } : {}));
}
async function setupOn(app: App) {
  const owner = await register(app, 'owner@example.com');
  const translator = await register(app, 'translator@example.com');
  const proofreader = await register(app, 'proofreader@example.com');
  const outsider = await register(app, 'outsider@example.com');
  const created = await call(app, owner.cookie, 'POST', '/series', { name: 'Série', sourceLang: 'ja' });
  const seriesId = created.body.series.id as string;
  await call(app, owner.cookie, 'POST', `/series/${seriesId}/members`, { email: 'translator@example.com', role: 'translator' });
  await call(app, owner.cookie, 'POST', `/series/${seriesId}/members`, { email: 'proofreader@example.com', role: 'proofreader' });
  const pagePath = `/series/${seriesId}/chapters/ch1/pages/0`;
  const saved = await call(app, translator.cookie, 'PUT', pagePath, { bubbles: bubbles('Bonjour', 'Salut') });
  expect(saved.status).toBe(201);
  const pageId = saved.body.page.id as string;
  return { app, owner, translator, proofreader, outsider, seriesId, pagePath, pageId };
}
type Setup = Awaited<ReturnType<typeof setup>>;

const submit = async (s: Setup) => expect((await call(s.app, s.translator.cookie, 'POST', `${s.pagePath}/submit`)).status).toBe(200);
const put = (s: Setup, cookie: string, index: number, status: string, text: string, id = s.pageId) =>
  call(s.app, cookie, 'PUT', `/work-pages/${id}/bubbles/${index}/review`, { status, textHash: hashBubbleText(text) });
const list = (s: Setup, cookie: string, id = s.pageId) => call(s.app, cookie, 'GET', `/work-pages/${id}/bubble-reviews`);

describe('validation par bulle : contrôle d’accès', () => {
  it('le correcteur et le propriétaire valident ; le traducteur reçoit 403, un non-membre 404', async () => {
    const s = await setup();
    await submit(s);
    expect((await put(s, s.translator.cookie, 0, 'validated', 'Bonjour')).status).toBe(403);
    expect((await put(s, s.outsider.cookie, 0, 'validated', 'Bonjour')).status).toBe(404);
    const byProof = await put(s, s.proofreader.cookie, 0, 'validated', 'Bonjour');
    expect(byProof.status).toBe(200);
    expect(byProof.body.review).toMatchObject({ bubbleIndex: 0, status: 'validated', reviewerId: s.proofreader.id, stale: false });
    const byOwner = await put(s, s.owner.cookie, 1, 'changes_requested', 'Salut');
    expect(byOwner.status).toBe(200);
    expect(byOwner.body.review).toMatchObject({ bubbleIndex: 1, status: 'changes_requested', reviewerId: s.owner.id });
    // Rien n'a été écrit par le traducteur ni par l'étranger.
    expect((await list(s, s.owner.cookie)).body.reviews.map((r: Json) => [r.bubbleIndex, r.status])).toEqual([[0, 'validated'], [1, 'changes_requested']]);
  });

  it('lecture : tout membre lit les revues (traducteur compris), un non-membre reçoit 404, pas de session 401', async () => {
    const s = await setup();
    await submit(s);
    await put(s, s.proofreader.cookie, 0, 'validated', 'Bonjour');
    const asTranslator = await list(s, s.translator.cookie);
    expect(asTranslator.status).toBe(200);
    expect(asTranslator.body.role).toBe('translator');
    expect(asTranslator.body.reviews).toHaveLength(1);
    expect((await list(s, s.outsider.cookie)).status).toBe(404);
    expect((await s.app.inject({ method: 'GET', url: `/work-pages/${s.pageId}/bubble-reviews` })).statusCode).toBe(401);
    expect((await s.app.inject({ method: 'PUT', url: `/work-pages/${s.pageId}/bubbles/0/review`, payload: {} })).statusCode).toBe(401);
  });

  it('page inconnue ou identifiant invalide : 404 (aucune fuite d’existence)', async () => {
    const s = await setup();
    const unknown = '00000000-0000-4000-8000-000000000000';
    expect((await list(s, s.proofreader.cookie, unknown)).status).toBe(404);
    expect((await put(s, s.proofreader.cookie, 0, 'validated', 'Bonjour', unknown)).status).toBe(404);
    expect((await list(s, s.proofreader.cookie, 'pas-un-uuid')).status).toBe(404);
    // Un membre d'une autre série ne voit pas la page.
    const other = await register(s.app, 'other-owner@example.com');
    await call(s.app, other.cookie, 'POST', '/series', { name: 'Autre', sourceLang: 'ja' });
    expect((await list(s, other.cookie)).status).toBe(404);
    expect((await put(s, other.cookie, 0, 'validated', 'Bonjour')).status).toBe(404);
  });

  it('un correcteur retiré de la série perd l’accès', async () => {
    const s = await setup();
    await submit(s);
    expect((await call(s.app, s.owner.cookie, 'DELETE', `/series/${s.seriesId}/members/${s.proofreader.id}`)).status).toBe(204);
    expect((await put(s, s.proofreader.cookie, 0, 'validated', 'Bonjour')).status).toBe(404);
    expect((await list(s, s.proofreader.cookie)).status).toBe(404);
  });
});

describe('validation par bulle : entrées', () => {
  it('valide statut, empreinte, indice et champs inconnus ; une seule revue par bulle (la dernière remplace)', async () => {
    const s = await setup();
    await submit(s);
    const url = `/work-pages/${s.pageId}/bubbles/0/review`;
    const good = hashBubbleText('Bonjour');
    const cookie = s.proofreader.cookie;
    expect((await call(s.app, cookie, 'PUT', url, { status: 'approved', textHash: good })).status).toBe(400);
    expect((await call(s.app, cookie, 'PUT', url, { status: 'validated', textHash: 'abc' })).status).toBe(400);
    expect((await call(s.app, cookie, 'PUT', url, { status: 'validated', textHash: good.toUpperCase() })).status).toBe(400);
    expect((await call(s.app, cookie, 'PUT', url, { status: 'validated' })).status).toBe(400);
    expect((await call(s.app, cookie, 'PUT', url, { status: 'validated', textHash: good, extra: 1 })).status).toBe(400);
    expect((await put(s, cookie, 5, 'validated', 'Bonjour')).status).toBe(400); // bulle inexistante
    expect((await call(s.app, cookie, 'PUT', `/work-pages/${s.pageId}/bubbles/-1/review`, { status: 'validated', textHash: good })).status).toBe(404);
    expect((await call(s.app, cookie, 'PUT', `/work-pages/${s.pageId}/bubbles/abc/review`, { status: 'validated', textHash: good })).status).toBe(404);
    expect((await list(s, cookie)).body.reviews).toEqual([]);

    expect((await put(s, cookie, 0, 'validated', 'Bonjour')).status).toBe(200);
    expect((await put(s, cookie, 0, 'changes_requested', 'Bonjour')).status).toBe(200);
    const reviews = (await list(s, cookie)).body.reviews as Json[];
    expect(reviews).toHaveLength(1);
    expect(reviews[0]).toMatchObject({ bubbleIndex: 0, status: 'changes_requested', textHash: good, stale: false });
  });

  it('une empreinte qui ne correspond pas au texte du serveur est refusée (409 STALE_BUBBLE)', async () => {
    const s = await setup();
    await submit(s);
    const res = await put(s, s.proofreader.cookie, 0, 'validated', 'Autre texte');
    expect(res.status).toBe(409);
    expect(res.body.error).toBe('STALE_BUBBLE');
    expect((await list(s, s.proofreader.cookie)).body.reviews).toEqual([]);
  });

  it('limite les requêtes (rate limiting) comme les autres routes du workflow', async () => {
    const s = await setup(4);
    const statuses: number[] = [];
    for (let i = 0; i < 8; i++) statuses.push((await list(s, s.owner.cookie)).status);
    expect(statuses).toContain(429);
  });
});

describe('validation par bulle : retrait', () => {
  it('DELETE retire la revue (idempotent) ; réservé au propriétaire et au correcteur', async () => {
    const s = await setup();
    await submit(s);
    await put(s, s.proofreader.cookie, 0, 'validated', 'Bonjour');
    const url = `/work-pages/${s.pageId}/bubbles/0/review`;
    expect((await call(s.app, s.translator.cookie, 'DELETE', url)).status).toBe(403);
    expect((await call(s.app, s.outsider.cookie, 'DELETE', url)).status).toBe(404);
    expect((await list(s, s.owner.cookie)).body.reviews).toHaveLength(1);
    expect((await call(s.app, s.proofreader.cookie, 'DELETE', url)).status).toBe(204);
    expect((await call(s.app, s.proofreader.cookie, 'DELETE', url)).status).toBe(204);
    expect((await list(s, s.owner.cookie)).body.reviews).toEqual([]);
  });
});

describe('validation par bulle : péremption', () => {
  it('une revue devient périmée (stale) dès que le texte de la bulle change, et seulement celle-là', async () => {
    const s = await setup();
    await submit(s);
    await put(s, s.proofreader.cookie, 0, 'validated', 'Bonjour');
    await put(s, s.proofreader.cookie, 1, 'validated', 'Salut');
    expect((await list(s, s.owner.cookie)).body.reviews.map((r: Json) => r.stale)).toEqual([false, false]);

    // Le correcteur corrige la bulle 0 (la page est en relecture) : sa validation ne vaut plus.
    const page = (await call(s.app, s.proofreader.cookie, 'GET', s.pagePath)).body.page as Json;
    const edited = await call(s.app, s.proofreader.cookie, 'PUT', s.pagePath, { bubbles: bubbles('Bonjour à toi', 'Salut'), version: page.version });
    expect(edited.status).toBe(200);
    const after = (await list(s, s.owner.cookie)).body.reviews as Json[];
    expect(after.map((r) => [r.bubbleIndex, r.status, r.stale])).toEqual([[0, 'validated', true], [1, 'validated', false]]);

    // Revenir au texte relu rend la revue de nouveau valable (l'empreinte est comparée au texte courant).
    const page2 = (await call(s.app, s.proofreader.cookie, 'GET', s.pagePath)).body.page as Json;
    await call(s.app, s.proofreader.cookie, 'PUT', s.pagePath, { bubbles: bubbles('Bonjour', 'Salut'), version: page2.version });
    expect(((await list(s, s.owner.cookie)).body.reviews as Json[]).map((r) => r.stale)).toEqual([false, false]);

    // Valider le nouveau texte remplace la revue.
    await call(s.app, s.proofreader.cookie, 'PUT', s.pagePath, { bubbles: bubbles('Bonjour à toi', 'Salut'), version: page2.version + 1 });
    expect((await put(s, s.proofreader.cookie, 0, 'validated', 'Bonjour à toi')).status).toBe(200);
    expect(((await list(s, s.owner.cookie)).body.reviews as Json[]).map((r) => r.stale)).toEqual([false, false]);
  });

  it('une bulle supprimée de la page n’apparaît plus dans les revues', async () => {
    const s = await setup();
    await submit(s);
    await put(s, s.proofreader.cookie, 1, 'validated', 'Salut');
    const page = (await call(s.app, s.proofreader.cookie, 'GET', s.pagePath)).body.page as Json;
    await call(s.app, s.proofreader.cookie, 'PUT', s.pagePath, { bubbles: bubbles('Bonjour'), version: page.version });
    expect((await list(s, s.owner.cookie)).body.reviews).toEqual([]);
  });
});

describe('validation par bulle : approbation de la page', () => {
  it('approuver la page valide toutes les bulles (même celles à corriger ou périmées) au nom de l’approbateur', async () => {
    const s = await setup();
    await submit(s);
    await put(s, s.owner.cookie, 0, 'changes_requested', 'Bonjour');
    // Le correcteur corrige la bulle 1 : sans revue préalable, puis approuve.
    const page = (await call(s.app, s.proofreader.cookie, 'GET', s.pagePath)).body.page as Json;
    await call(s.app, s.proofreader.cookie, 'PUT', s.pagePath, { bubbles: bubbles('Bonjour', 'Salut toi'), version: page.version });
    await put(s, s.proofreader.cookie, 1, 'validated', 'Salut toi');
    await call(s.app, s.proofreader.cookie, 'PUT', s.pagePath, { bubbles: bubbles('Bonjour', 'Salut toi !'), version: page.version + 1 });
    expect(((await list(s, s.owner.cookie)).body.reviews as Json[]).map((r) => [r.status, r.stale])).toEqual([['changes_requested', false], ['validated', true]]);

    const approved = await call(s.app, s.proofreader.cookie, 'POST', `${s.pagePath}/approve`);
    expect(approved.status).toBe(200);
    const reviews = (await list(s, s.translator.cookie)).body.reviews as Json[];
    expect(reviews.map((r) => [r.bubbleIndex, r.status, r.stale, r.reviewerId])).toEqual([
      [0, 'validated', false, s.proofreader.id],
      [1, 'validated', false, s.proofreader.id],
    ]);
    expect(reviews[1]?.textHash).toBe(hashBubbleText('Salut toi !'));
  });

  it('une approbation refusée (403 / 409) ne valide rien', async () => {
    const s = await setup();
    // Brouillon : l'approbation est impossible (409), rien n'est validé.
    expect((await call(s.app, s.proofreader.cookie, 'POST', `${s.pagePath}/approve`)).status).toBe(409);
    await submit(s);
    expect((await call(s.app, s.translator.cookie, 'POST', `${s.pagePath}/approve`)).status).toBe(403);
    expect((await list(s, s.owner.cookie)).body.reviews).toEqual([]);
  });
});

describe('validation par bulle : RGPD', () => {
  it('l’export contient les revues faites et celles des pages possédées', async () => {
    const s = await setup();
    await submit(s);
    await put(s, s.proofreader.cookie, 0, 'validated', 'Bonjour');
    const proof = await call(s.app, s.proofreader.cookie, 'GET', '/me/export');
    expect(proof.status).toBe(200);
    expect(proof.body.bubbleReviews).toEqual([
      expect.objectContaining({ workPageId: s.pageId, bubbleIndex: 0, status: 'validated', textHash: hashBubbleText('Bonjour'), reviewerId: s.proofreader.id }),
    ]);
    const owner = await call(s.app, s.owner.cookie, 'GET', '/me/export');
    expect(owner.body.bubbleReviews).toHaveLength(1); // page de sa série
    expect((await call(s.app, s.outsider.cookie, 'GET', '/me/export')).body.bubbleReviews).toEqual([]);
  });

  it('la suppression du relecteur anonymise ses revues (conservées) ; celle du propriétaire les supprime', async () => {
    const s = await setup();
    await submit(s);
    await put(s, s.proofreader.cookie, 0, 'validated', 'Bonjour');
    expect((await call(s.app, s.proofreader.cookie, 'DELETE', '/me', { password: PASSWORD })).status).toBe(204);
    const kept = (await list(s, s.owner.cookie)).body.reviews as Json[];
    expect(kept).toHaveLength(1);
    expect(kept[0]?.reviewerId).toBeNull();
    expect((await call(s.app, s.owner.cookie, 'DELETE', '/me', { password: PASSWORD })).status).toBe(204);
    expect(await s.app.store.bubbleReviews.list(s.pageId)).toEqual([]);
  });
});

describe('validation par bulle : limitation de débit dédiée', () => {
  it('PUT et DELETE review : 429 au-delà de REVIEW_RATE_LIMIT_MAX, par utilisateur', async () => {
    const s = await setupOn(await makeApp({ reviewRateLimitMax: 3 }));
    await submit(s);
    const del = () => call(s.app, s.owner.cookie, 'DELETE', `/work-pages/${s.pageId}/bubbles/0/review`);
    for (let i = 0; i < 3; i++) expect((await put(s, s.owner.cookie, 0, 'validated', 'Bonjour')).status).toBe(200);
    expect((await put(s, s.owner.cookie, 0, 'validated', 'Bonjour')).status).toBe(429);
    for (let i = 0; i < 3; i++) expect((await del()).status).toBe(204);
    expect((await del()).status).toBe(429);
    // Limite par utilisateur : un autre utilisateur n'est pas bloqué ; les lectures ne comptent pas.
    expect((await put(s, s.proofreader.cookie, 0, 'validated', 'Bonjour')).status).toBe(200);
    expect((await list(s, s.owner.cookie)).status).toBe(200);
  });
});
