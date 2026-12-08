import { describe, expect, it } from 'vitest';
import { PASSWORD, makeApp, postTranslate, register } from './helpers.js';

type App = Awaited<ReturnType<typeof makeApp>>;
type Json = Record<string, any>; // eslint-disable-line @typescript-eslint/no-explicit-any -- corps de réponse de test

const call = async (app: App, cookie: string | undefined, method: 'GET' | 'POST' | 'PUT' | 'DELETE', url: string, payload?: unknown) => {
  const res = await app.inject({
    method,
    url,
    ...(cookie ? { headers: { cookie } } : {}),
    ...(payload !== undefined ? { payload: payload as object } : {}),
  });
  return { status: res.statusCode, body: (res.body ? res.json() : undefined) as Json };
};

const bubbles = (...texts: string[]) => makeBubbles(...texts);

/** PUT d'une page avec la version courante (lue juste avant), comme le fait un client à jour. */
async function save(s: Setup, cookie: string, bubbles: ReturnType<typeof makeBubbles>, extra: Record<string, unknown> = {}) {
  const cur = await call(s.app, cookie, 'GET', s.page);
  const version = cur.status === 200 ? (cur.body.page.version as number) : undefined;
  return call(s.app, cookie, 'PUT', s.page, { bubbles, ...(version !== undefined ? { version } : {}), ...extra });
}
const makeBubbles = (...texts: string[]) => texts.map((t, i) => ({ sourceText: `原文${i}`, translatedText: t }));

interface Setup {
  app: App;
  owner: string;
  translator: string;
  proofreader: string;
  outsider: string;
  ids: { owner: string; translator: string; proofreader: string; outsider: string };
  seriesId: string;
  base: string;
  page: string;
}

async function setup(): Promise<Setup> {
  const app = await makeApp();
  const owner = await register(app, 'owner@example.com');
  const translator = await register(app, 'translator@example.com');
  const proofreader = await register(app, 'proofreader@example.com');
  const outsider = await register(app, 'outsider@example.com');
  const created = await call(app, owner.cookie, 'POST', '/series', { name: 'Série', sourceLang: 'ja' });
  const seriesId = created.body.series.id as string;
  expect((await call(app, owner.cookie, 'POST', `/series/${seriesId}/members`, { email: 'translator@example.com', role: 'translator' })).status).toBe(201);
  expect((await call(app, owner.cookie, 'POST', `/series/${seriesId}/members`, { email: 'proofreader@example.com', role: 'proofreader' })).status).toBe(201);
  const base = `/series/${seriesId}`;
  return {
    app,
    owner: owner.cookie,
    translator: translator.cookie,
    proofreader: proofreader.cookie,
    outsider: outsider.cookie,
    ids: { owner: owner.id, translator: translator.id, proofreader: proofreader.id, outsider: outsider.id },
    seriesId,
    base,
    page: `${base}/chapters/ch1/pages/0`,
  };
}

describe('membres d’une série', () => {
  it('le propriétaire invite par email avec un rôle valide, les membres voient la série', async () => {
    const s = await setup();
    const list = await call(s.app, s.owner, 'GET', `${s.base}/members`);
    expect(list.body.role).toBe('owner');
    expect(list.body.members.map((m: Json) => [m.email, m.role])).toEqual([
      ['translator@example.com', 'translator'],
      ['proofreader@example.com', 'proofreader'],
    ]);
    // Les membres ne voient pas les emails des autres.
    const asProof = await call(s.app, s.proofreader, 'GET', `${s.base}/members`);
    expect(asProof.body.role).toBe('proofreader');
    expect(asProof.body.members.every((m: Json) => m.email === undefined)).toBe(true);

    const mine = await call(s.app, s.translator, 'GET', '/series');
    expect(mine.body.series).toHaveLength(1);
    expect(mine.body.series[0]).toMatchObject({ id: s.seriesId, role: 'translator' });
    expect((await call(s.app, s.translator, 'GET', s.base)).body.role).toBe('translator');

    // Rôle invalide, champ inconnu, compte inconnu, soi-même.
    expect((await call(s.app, s.owner, 'POST', `${s.base}/members`, { email: 'outsider@example.com', role: 'owner' })).status).toBe(400);
    expect((await call(s.app, s.owner, 'POST', `${s.base}/members`, { email: 'outsider@example.com', role: 'translator', x: 1 })).status).toBe(400);
    expect((await call(s.app, s.owner, 'POST', `${s.base}/members`, { email: 'inconnu@example.com', role: 'translator' })).status).toBe(404);
    expect((await call(s.app, s.owner, 'POST', `${s.base}/members`, { email: 'owner@example.com', role: 'translator' })).status).toBe(409);
    // Changement de rôle (upsert).
    const changed = await call(s.app, s.owner, 'POST', `${s.base}/members`, { email: 'translator@example.com', role: 'proofreader' });
    expect(changed.body.member.role).toBe('proofreader');
    expect((await call(s.app, s.owner, 'GET', `${s.base}/members`)).body.members).toHaveLength(2);
  });

  it('seul le propriétaire invite ou retire ; un membre peut quitter ; un non-membre reçoit 404', async () => {
    const s = await setup();
    const invite = { email: 'outsider@example.com', role: 'translator' };
    expect((await call(s.app, s.translator, 'POST', `${s.base}/members`, invite)).status).toBe(403);
    expect((await call(s.app, s.proofreader, 'POST', `${s.base}/members`, invite)).status).toBe(403);
    expect((await call(s.app, s.outsider, 'POST', `${s.base}/members`, invite)).status).toBe(404);
    expect((await call(s.app, s.outsider, 'GET', `${s.base}/members`)).status).toBe(404);
    expect((await call(s.app, s.translator, 'DELETE', `${s.base}/members/${s.ids.proofreader}`)).status).toBe(403);
    expect((await call(s.app, s.owner, 'DELETE', `${s.base}/members/${s.ids.proofreader}`)).status).toBe(204);
    expect((await call(s.app, s.proofreader, 'GET', s.base)).status).toBe(404); // retiré
    expect((await call(s.app, s.translator, 'DELETE', `${s.base}/members/${s.ids.translator}`)).status).toBe(204); // quitte
    expect((await call(s.app, s.translator, 'GET', s.base)).status).toBe(404);
  });
});

describe('contrôle d’accès aux routes séries', () => {
  it('non-membre : 404 partout (série, mémoire, pages, historique, traduction)', async () => {
    const s = await setup();
    const urls: Array<['GET' | 'POST' | 'PUT' | 'DELETE', string, unknown?]> = [
      ['GET', s.base],
      ['PUT', s.base, { name: 'x' }],
      ['DELETE', s.base],
      ['GET', `${s.base}/glossary`],
      ['POST', `${s.base}/glossary`, { sourceTerm: 'x', translations: { fr: 'y' } }],
      ['GET', `${s.base}/characters`],
      ['GET', `${s.base}/expressions`],
      ['GET', `${s.base}/chapters/ch1/pages`],
      ['PUT', s.page, { bubbles: [] }],
      ['POST', `${s.page}/submit`],
      ['POST', `${s.page}/comments`, { text: 'x' }],
      ['GET', `${s.page}/history`],
      ['GET', `${s.base}/history`],
    ];
    for (const [m, u, p] of urls) expect((await call(s.app, s.outsider, m, u, p)).status, `${m} ${u}`).toBe(404);
    expect((await postTranslate(s.app, s.outsider, { seriesId: s.seriesId })).statusCode).toBe(404);
    expect((await call(s.app, s.outsider, 'GET', '/series')).body.series).toHaveLength(0);
  });

  it('correcteur : lecture seule sur la mémoire ; traducteur et propriétaire modifient', async () => {
    const s = await setup();
    const g = await call(s.app, s.translator, 'POST', `${s.base}/glossary`, { sourceTerm: '霊力', translations: { fr: 'puissance spirituelle' } });
    expect(g.status).toBe(201);
    const gid = g.body.entry.id as string;

    // Le correcteur lit tout…
    for (const kind of ['glossary', 'characters', 'expressions']) {
      expect((await call(s.app, s.proofreader, 'GET', `${s.base}/${kind}`)).status).toBe(200);
    }
    expect((await call(s.app, s.proofreader, 'GET', s.base)).status).toBe(200);
    // …mais ne modifie rien.
    const forbidden: Array<['POST' | 'PUT' | 'DELETE', string, unknown?]> = [
      ['POST', `${s.base}/glossary`, { sourceTerm: 'a', translations: { fr: 'b' } }],
      ['PUT', `${s.base}/glossary/${gid}`, { sourceTerm: '霊力', translations: { fr: 'x' } }],
      ['DELETE', `${s.base}/glossary/${gid}`],
      ['POST', `${s.base}/characters`, { sourceName: 'ナルト', names: { fr: 'Naruto' } }],
      ['POST', `${s.base}/expressions`, { source: 'やれやれ', renderings: { fr: 'Pfff' } }],
      ['PUT', s.base, { name: 'x' }],
      ['DELETE', s.base],
    ];
    for (const [m, u, p] of forbidden) expect((await call(s.app, s.proofreader, m, u, p)).status, `${m} ${u}`).toBe(403);
    expect((await call(s.app, s.proofreader, 'GET', `${s.base}/glossary`)).body.glossary[0].translations.fr).toBe('puissance spirituelle');

    // Le traducteur modifie la mémoire mais ni le nom de la série ni sa suppression.
    expect((await call(s.app, s.translator, 'POST', `${s.base}/characters`, { sourceName: 'ナルト', names: { fr: 'Naruto' } })).status).toBe(201);
    expect((await call(s.app, s.translator, 'DELETE', `${s.base}/glossary/${gid}`)).status).toBe(204);
    expect((await call(s.app, s.translator, 'PUT', s.base, { name: 'x' })).status).toBe(403);
    expect((await call(s.app, s.translator, 'DELETE', s.base)).status).toBe(403);
    // Le propriétaire garde tous les droits.
    expect((await call(s.app, s.owner, 'POST', `${s.base}/glossary`, { sourceTerm: 'b', translations: { fr: 'c' } })).status).toBe(201);
    expect((await call(s.app, s.owner, 'PUT', s.base, { name: 'Renommée' })).status).toBe(200);
  });

  it('/pages/translate avec seriesId : propriétaire et traducteur, pas le correcteur', async () => {
    const s = await setup();
    expect((await postTranslate(s.app, s.owner, { seriesId: s.seriesId })).statusCode).toBe(200);
    expect((await postTranslate(s.app, s.translator, { seriesId: s.seriesId })).statusCode).toBe(200);
    expect((await postTranslate(s.app, s.proofreader, { seriesId: s.seriesId })).statusCode).toBe(403);
  });
});

describe('workflow traducteur -> correcteur', () => {
  it('parcours complet à deux utilisateurs, historique complet et ordonné', async () => {
    const s = await setup();

    // 1. Le traducteur crée la traduction (brouillon).
    const created = await save(s, s.translator, bubbles('Bonjour', 'Salut'));
    expect(created.status).toBe(201);
    expect(created.body.page.status).toBe('draft');
    // Le correcteur ne crée rien, ne modifie pas un brouillon, ne peut pas soumettre.
    expect((await call(s.app, s.proofreader, 'PUT', `${s.base}/chapters/ch1/pages/9`, { bubbles: [] })).status).toBe(403);
    expect((await save(s, s.proofreader, bubbles('x', 'y'))).status).toBe(409);
    expect((await call(s.app, s.proofreader, 'POST', `${s.page}/submit`)).status).toBe(403);
    // Pas d'approbation ni de demande de changement depuis un brouillon (403 pour le traducteur, 409 pour le correcteur).
    expect((await call(s.app, s.translator, 'POST', `${s.page}/approve`)).status).toBe(403);
    expect((await call(s.app, s.proofreader, 'POST', `${s.page}/approve`)).status).toBe(409);

    // 2. Le traducteur affine puis soumet.
    expect((await save(s, s.translator, bubbles('Bonjour !', 'Salut'))).status).toBe(200);
    const submitted = await call(s.app, s.translator, 'POST', `${s.page}/submit`, { comment: 'Prête pour relecture' });
    expect(submitted.body.page.status).toBe('in_review');
    // En relecture, le traducteur ne modifie plus (409) ni ne se ré-soumet (409).
    expect((await save(s, s.translator, bubbles('x', 'y'))).status).toBe(409);
    expect((await call(s.app, s.translator, 'POST', `${s.page}/submit`)).status).toBe(409);
    // Le traducteur ne peut ni approuver ni demander de changements.
    expect((await call(s.app, s.translator, 'POST', `${s.page}/approve`)).status).toBe(403);
    expect((await call(s.app, s.translator, 'POST', `${s.page}/request-changes`, { comment: 'non' })).status).toBe(403);

    // 3. Le correcteur corrige le texte, commente, demande des changements (commentaire obligatoire).
    const fix = await save(s, s.proofreader, bubbles('Bonjour !', 'Salut, toi'));
    expect(fix.status).toBe(200);
    expect(fix.body.page.bubbles[1].translatedText).toBe('Salut, toi');
    expect((await call(s.app, s.proofreader, 'POST', `${s.page}/comments`, { text: 'Registre trop familier ?', bubbleIndex: 1 })).status).toBe(201);
    expect((await call(s.app, s.proofreader, 'POST', `${s.page}/request-changes`, {})).status).toBe(400);
    expect((await call(s.app, s.proofreader, 'POST', `${s.page}/request-changes`, { comment: '   ' })).status).toBe(400);
    const requested = await call(s.app, s.proofreader, 'POST', `${s.page}/request-changes`, { comment: 'Revoir la bulle 2' });
    expect(requested.body.page.status).toBe('changes_requested');
    // Le correcteur ne peut plus éditer, ni approuver une page à corriger.
    expect((await save(s, s.proofreader, bubbles('x', 'y'))).status).toBe(409);
    expect((await call(s.app, s.proofreader, 'POST', `${s.page}/approve`)).status).toBe(409);

    // 4. Le traducteur corrige et resoumet.
    expect((await save(s, s.translator, bubbles('Bonjour !', 'Salut à toi'))).status).toBe(200);
    expect((await call(s.app, s.translator, 'POST', `${s.page}/submit`)).body.page.status).toBe('in_review');

    // 5. Le correcteur approuve ; la page est ensuite verrouillée.
    const approved = await call(s.app, s.proofreader, 'POST', `${s.page}/approve`, { comment: 'Parfait' });
    expect(approved.body.page.status).toBe('approved');
    expect((await save(s, s.translator, bubbles('x', 'y'))).status).toBe(409);
    expect((await save(s, s.owner, bubbles('x', 'y'))).status).toBe(409);
    expect((await call(s.app, s.translator, 'POST', `${s.page}/submit`)).status).toBe(409);
    expect((await call(s.app, s.proofreader, 'POST', `${s.page}/approve`)).status).toBe(409);
    // Les commentaires restent possibles.
    expect((await call(s.app, s.translator, 'POST', `${s.page}/comments`, { text: 'Merci !' })).status).toBe(201);

    // Historique : complet, ordonné, avec auteur, rôle, date, avant/après, commentaire.
    const hist = (await call(s.app, s.owner, 'GET', `${s.page}/history`)).body.history as Json[];
    const summary = hist.map((e) => {
      const r = e.authorRole === 'translator' ? 'T' : e.authorRole === 'proofreader' ? 'P' : 'O';
      if (e.type === 'bubble_edit') return `${r}:edit#${e.bubbleIndex}:${e.before}>${e.after}`;
      if (e.type === 'transition') return `${r}:${e.fromStatus}>${e.toStatus}${e.comment ? `(${e.comment})` : ''}`;
      return `${r}:comment${e.bubbleIndex !== null ? `#${e.bubbleIndex}` : ''}(${e.comment})`;
    });
    expect(summary).toEqual([
      'T:null>draft',
      'T:edit#0:null>Bonjour',
      'T:edit#1:null>Salut',
      'T:edit#0:Bonjour>Bonjour !',
      'T:draft>in_review(Prête pour relecture)',
      'P:edit#1:Salut>Salut, toi',
      'P:comment#1(Registre trop familier ?)',
      'P:in_review>changes_requested(Revoir la bulle 2)',
      'T:edit#1:Salut, toi>Salut à toi',
      'T:changes_requested>in_review',
      'P:in_review>approved(Parfait)',
      'T:comment(Merci !)',
    ]);
    const ids = hist.map((e) => Number(e.id));
    expect(ids).toEqual([...ids].sort((a, b) => a - b));
    const dates = hist.map((e) => e.createdAt as string);
    expect(dates).toEqual([...dates].sort());
    expect(hist[1]).toMatchObject({ authorId: s.ids.translator, authorRole: 'translator', authorLabel: 'Traducteur', chapterId: 'ch1', pageIndex: 0 });
    expect(hist[5]).toMatchObject({ authorId: s.ids.proofreader, authorRole: 'proofreader' });
    // Historique de la série (avec filtre) lisible par tous les membres, pas par un non-membre.
    expect(((await call(s.app, s.proofreader, 'GET', `${s.base}/history`)).body.history as Json[]).length).toBe(hist.length);
    expect(((await call(s.app, s.proofreader, 'GET', `${s.base}/history?chapterId=autre`)).body.history as Json[]).length).toBe(0);
    expect((await call(s.app, s.owner, 'GET', `${s.base}/history?limit=3`)).body.history).toHaveLength(3);
    // Immuable : aucune route de modification.
    for (const m of ['PUT', 'POST', 'DELETE', 'PATCH'] as const) {
      const res = await s.app.inject({ method: m, url: `${s.page}/history`, headers: { cookie: s.owner }, payload: {} });
      expect(res.statusCode, m).toBeGreaterThanOrEqual(400);
    }
    const first = hist[0] as Json;
    expect((await s.app.inject({ method: 'DELETE', url: `${s.base}/history/${first.id}`, headers: { cookie: s.owner } })).statusCode).toBe(404);
  });

  it('le propriétaire a tous les droits : crée, modifie en relecture, demande des changements, approuve', async () => {
    const s = await setup();
    expect((await save(s, s.owner, bubbles('A'))).status).toBe(201);
    expect((await call(s.app, s.owner, 'POST', `${s.page}/submit`)).body.page.status).toBe('in_review');
    expect((await save(s, s.owner, bubbles('B'))).status).toBe(200);
    expect((await call(s.app, s.owner, 'POST', `${s.page}/request-changes`, { comment: 'encore' })).body.page.status).toBe('changes_requested');
    expect((await call(s.app, s.owner, 'POST', `${s.page}/submit`)).status).toBe(200);
    expect((await call(s.app, s.owner, 'POST', `${s.page}/approve`)).body.page.status).toBe('approved');
    const hist = (await call(s.app, s.owner, 'GET', `${s.page}/history`)).body.history as Json[];
    expect(hist.every((e) => e.authorRole === 'owner')).toBe(true);
  });

  it('concurrence optimiste : version requise, version périmée = 409 STALE_PAGE, un seul de deux PUT parallèles réussit', async () => {
    const s = await setup();
    const created = await call(s.app, s.translator, 'PUT', s.page, { bubbles: bubbles('A', 'B') });
    expect(created.body.page.version).toBe(1);
    const v1 = created.body.page.version as number;
    expect((await call(s.app, s.translator, 'PUT', s.page, { bubbles: bubbles('A2', 'B') })).status).toBe(400); // version manquante
    // Deux écritures parallèles lues à la même version : une seule passe.
    const [r1, r2] = await Promise.all([
      call(s.app, s.translator, 'PUT', s.page, { bubbles: bubbles('X', 'B'), version: v1 }),
      call(s.app, s.owner, 'PUT', s.page, { bubbles: bubbles('Y', 'B'), version: v1 }),
    ]);
    expect([r1.status, r2.status].sort()).toEqual([200, 409]);
    const loser = r1.status === 409 ? r1 : r2;
    const winner = r1.status === 200 ? r1 : r2;
    expect(loser.body.error).toBe('STALE_PAGE');
    expect(winner.body.page.version).toBe(2);
    // L'historique ne contient que l'écriture gagnante, calculée sur l'état réel.
    const hist = (await call(s.app, s.owner, 'GET', `${s.page}/history`)).body.history as Json[];
    const edits = hist.filter((e) => e.type === 'bubble_edit' && e.bubbleIndex === 0);
    expect(edits.map((e) => [e.before, e.after])).toEqual([[null, 'A'], ['A', winner.body.page.bubbles[0].translatedText]]);
    // Version périmée : refus ; une transition incrémente aussi la version.
    expect((await call(s.app, s.translator, 'PUT', s.page, { bubbles: bubbles('Z', 'B'), version: v1 })).body.error).toBe('STALE_PAGE');
    const submitted = await call(s.app, s.translator, 'POST', `${s.page}/submit`);
    expect(submitted.body.page.version).toBe(3);
    expect((await call(s.app, s.proofreader, 'PUT', s.page, { bubbles: bubbles('Z', 'B'), version: 2 })).body.error).toBe('STALE_PAGE');
  });

  it('valide les entrées : texte d’origine immuable, bulle inexistante, paramètres, rate limiting', async () => {
    const s = await setup();
    await save(s, s.translator, bubbles('A', 'B'));
    expect((await save(s, s.translator, [{ sourceText: 'autre', translatedText: 'A' }, { sourceText: '原文1', translatedText: 'B' }])).status).toBe(400);
    expect((await save(s, s.translator, [{ sourceText: '原文0', translatedText: 'A', extra: 1 } as never])).status).toBe(400);
    expect((await call(s.app, s.translator, 'PUT', s.page, {})).status).toBe(400);
    expect((await save(s, s.translator, [{ sourceText: '', translatedText: 'x'.repeat(2001) }])).status).toBe(400);
    expect((await call(s.app, s.proofreader, 'POST', `${s.page}/comments`, { text: 'x', bubbleIndex: 5 })).status).toBe(400);
    expect((await call(s.app, s.proofreader, 'POST', `${s.page}/comments`, { text: '' })).status).toBe(400);
    expect((await call(s.app, s.translator, 'GET', `${s.base}/chapters/ch1/pages/abc`)).status).toBe(404);
    expect((await call(s.app, s.translator, 'GET', `${s.base}/chapters/ch1/pages/3`)).status).toBe(404);
    expect((await call(s.app, s.translator, 'POST', `${s.base}/chapters/ch1/pages/3/submit`)).status).toBe(404);
    // Suppression d'une bulle : historisée avec après = null. Sans changement : aucun événement.
    await save(s, s.translator, bubbles('A'));
    await save(s, s.translator, bubbles('A'));
    const hist = (await call(s.app, s.owner, 'GET', `${s.page}/history`)).body.history as Json[];
    expect(hist.at(-1)).toMatchObject({ type: 'bubble_edit', bubbleIndex: 1, before: 'B', after: null });
    expect(hist).toHaveLength(4);
  });

  it('limite les requêtes (rate limiting) sur les routes du workflow', async () => {
    const app = await makeApp({ seriesRateLimitMax: 3 });
    const a = await register(app, 'a@example.com');
    const created = await call(app, a.cookie, 'POST', '/series', { name: 'S' });
    const url = `/series/${created.body.series.id}/history`;
    const statuses: number[] = [];
    for (let i = 0; i < 5; i++) statuses.push((await call(app, a.cookie, 'GET', url)).status);
    expect(statuses).toContain(429);
  });
});

describe('RGPD et workflow', () => {
  it('l’export contient les adhésions et l’historique de l’auteur', async () => {
    const s = await setup();
    await save(s, s.translator, bubbles('A'));
    await call(s.app, s.translator, 'POST', `${s.page}/submit`);
    await call(s.app, s.proofreader, 'POST', `${s.page}/comments`, { text: 'ok' });
    const exp = (await call(s.app, s.translator, 'GET', '/me/export')).body;
    expect(exp.memberships).toEqual([{ seriesId: s.seriesId, role: 'translator', createdAt: expect.any(String) }]);
    expect(exp.history.map((e: Json) => e.type)).toEqual(['transition', 'bubble_edit', 'transition']);
    expect(exp.history.every((e: Json) => e.authorId === s.ids.translator)).toBe(true);
    const proof = (await call(s.app, s.proofreader, 'GET', '/me/export')).body;
    expect(proof.history).toHaveLength(1);
    expect(proof.memberships).toHaveLength(1);
    expect((await call(s.app, s.outsider, 'GET', '/me/export')).body).toMatchObject({ memberships: [], history: [] });
  });

  it('la suppression du compte retire les adhésions et anonymise l’historique des autres', async () => {
    const s = await setup();
    await save(s, s.translator, bubbles('A'));
    await call(s.app, s.translator, 'POST', `${s.page}/submit`, { comment: 'go' });
    await call(s.app, s.proofreader, 'POST', `${s.page}/approve`);

    const del = await call(s.app, s.translator, 'DELETE', '/me', { password: PASSWORD });
    expect(del.status).toBe(204);
    // Adhésion retirée.
    expect((await s.app.store.seriesMembers.listForUser(s.ids.translator))).toEqual([]);
    expect((await call(s.app, s.owner, 'GET', `${s.base}/members`)).body.members.map((m: Json) => m.role)).toEqual(['proofreader']);
    // Historique conservé, auteur anonymisé (le rôle et le contenu restent).
    const hist = (await call(s.app, s.owner, 'GET', `${s.page}/history`)).body.history as Json[];
    expect(hist).toHaveLength(4);
    const byTranslator = hist.filter((e) => e.authorRole === 'translator');
    expect(byTranslator).toHaveLength(3);
    for (const e of byTranslator) expect(e).toMatchObject({ authorId: null, authorLabel: 'utilisateur supprimé' });
    expect(byTranslator[2]).toMatchObject({ fromStatus: 'draft', toStatus: 'in_review', comment: 'go' });
    expect(hist[3]).toMatchObject({ authorId: s.ids.proofreader, authorLabel: 'Correcteur' });
    expect(JSON.stringify(hist)).not.toContain('translator@example.com');
    // La page de travail reste accessible aux autres membres.
    expect((await call(s.app, s.owner, 'GET', s.page)).body.page.status).toBe('approved');
  });

  it('la suppression du propriétaire supprime ses séries avec membres, pages et historique', async () => {
    const s = await setup();
    await save(s, s.translator, bubbles('A'));
    expect((await call(s.app, s.owner, 'DELETE', '/me', { password: PASSWORD })).status).toBe(204);
    expect((await call(s.app, s.translator, 'GET', s.base)).status).toBe(404);
    expect(await s.app.store.workflow.listHistory({ seriesId: s.seriesId }, 100)).toEqual([]);
    expect(await s.app.store.workflow.getPage(s.seriesId, 'ch1', 0)).toBeUndefined();
    expect(await s.app.store.seriesMembers.listForSeries(s.seriesId)).toEqual([]);
  });
});
