import { describe, expect, it, vi } from 'vitest';
import type { HistoryEvent } from '@manga/shared';
import { ApiClient } from '../src/api-client.js';
import { describeEvent, workflowView } from '../src/editor/workflow-model.js';

const json = (status: number, body: unknown): Response =>
  new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });

const page = (status: string) => ({
  id: '5f6f2b7e-7b6a-4d6e-8f55-0a1b2c3d4e5f',
  seriesId: 's',
  chapterId: 'c1',
  pageIndex: 0,
  status,
  version: 1,
  bubbles: [{ sourceText: 'a', translatedText: 'b' }],
  createdAt: '2026-12-08T10:00:00.000Z',
  updatedAt: '2026-12-08T10:00:00.000Z',
});

describe('workflowView (boutons selon le rôle et le statut)', () => {
  it('traducteur : enregistre et soumet un brouillon, rien en relecture', () => {
    expect(workflowView('translator', { status: 'draft' })).toMatchObject({ canSave: true, actions: ['submit'] });
    expect(workflowView('translator', { status: 'changes_requested' })).toMatchObject({ canSave: true, actions: ['submit'] });
    expect(workflowView('translator', { status: 'in_review' })).toMatchObject({ canSave: false, actions: [] });
    expect(workflowView('translator', { status: 'approved' })).toMatchObject({ canSave: false, actions: [] });
  });

  it('correcteur : modifie, demande des changements ou approuve seulement en relecture', () => {
    expect(workflowView('proofreader', { status: 'in_review' })).toMatchObject({
      canSave: true,
      actions: ['request_changes', 'approve'],
    });
    expect(workflowView('proofreader', { status: 'draft' })).toMatchObject({ canSave: false, actions: [] });
    expect(workflowView('proofreader', undefined)).toMatchObject({ canSave: false, canLoad: false, actions: [] });
  });

  it('propriétaire : tous les droits, sauf sur une page approuvée', () => {
    expect(workflowView('owner', { status: 'in_review' }).actions).toEqual(['request_changes', 'approve']);
    expect(workflowView('owner', { status: 'approved' })).toMatchObject({ canSave: false, actions: [] });
    expect(workflowView('owner', undefined)).toMatchObject({ canSave: true });
  });

  it('affiche statut et rôle', () => {
    expect(workflowView('proofreader', { status: 'in_review' }).summary).toBe('Statut : En relecture · Votre rôle : Correcteur');
  });
});

describe('describeEvent', () => {
  const base: HistoryEvent = {
    id: '1', seriesId: 's', chapterId: 'c', pageIndex: 0, type: 'comment', authorId: null, authorLabel: 'utilisateur supprimé',
    authorRole: 'translator', createdAt: '2026-12-08T10:00:00.000Z', bubbleIndex: null, before: null, after: null,
    fromStatus: null, toStatus: null, comment: null,
  };
  it('décrit les trois types d’événements, auteur anonymisé compris', () => {
    expect(describeEvent({ ...base, type: 'bubble_edit', bubbleIndex: 1, before: 'a', after: 'b' })).toBe(
      '2026-12-08 10:00 · utilisateur supprimé · bulle 2 : « a » → « b »',
    );
    expect(describeEvent({ ...base, type: 'transition', fromStatus: 'in_review', toStatus: 'approved', comment: 'ok' })).toContain(
      'En relecture → Approuvée — ok',
    );
    expect(describeEvent({ ...base, comment: 'Beau travail', bubbleIndex: 0 })).toContain('commentaire (bulle 1) : Beau travail');
  });
});

describe('ApiClient workflow', () => {
  it('getWorkPage : 404 -> undefined ; sinon la page validée', async () => {
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce(json(404, { error: 'NOT_FOUND', message: 'x' }))
      .mockResolvedValueOnce(json(200, { role: 'translator', page: page('draft') }));
    const client = new ApiClient({ baseUrl: 'http://localhost:3000', token: 't'.repeat(30), fetch: fetchMock });
    expect(await client.getWorkPage('s', 'c 1', 0)).toBeUndefined();
    expect((await client.getWorkPage('s', 'c1', 0))?.status).toBe('draft');
    expect((fetchMock.mock.calls[0] as [string])[0]).toBe('http://localhost:3000/series/s/chapters/c%201/pages/0');
  });

  it('transition : POST sur la bonne route avec le commentaire, jeton Bearer', async () => {
    const fetchMock = vi.fn().mockResolvedValue(json(200, { role: 'proofreader', page: page('changes_requested') }));
    const client = new ApiClient({ baseUrl: 'http://localhost:3000', token: 't'.repeat(30), fetch: fetchMock });
    const result = await client.transitionWorkPage('s', 'c1', 0, 'request_changes', 'Revoir');
    expect(result.status).toBe('changes_requested');
    const [url, init] = fetchMock.mock.calls[0] as [string, RequestInit];
    expect(url).toBe('http://localhost:3000/series/s/chapters/c1/pages/0/request-changes');
    expect(init.method).toBe('POST');
    expect(JSON.parse(init.body as string)).toEqual({ comment: 'Revoir' });
    expect((init.headers as Record<string, string>)['Authorization']).toBe(`Bearer ${'t'.repeat(30)}`);
  });

  it('listSeries et saveWorkPage', async () => {
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce(json(200, { series: [{ id: 's', name: 'Série', role: 'proofreader', extra: 1 }] }))
      .mockResolvedValueOnce(json(200, { role: 'translator', page: page('draft') }));
    const client = new ApiClient({ baseUrl: 'http://localhost:3000', token: 't'.repeat(30), fetch: fetchMock });
    expect(await client.listSeries()).toEqual([{ id: 's', name: 'Série', role: 'proofreader' }]);
    await client.saveWorkPage('s', 'c1', 0, [{ sourceText: 'a', translatedText: 'b' }], 3);
    const [, init] = fetchMock.mock.calls[1] as [string, RequestInit];
    expect(init.method).toBe('PUT');
    expect(JSON.parse(init.body as string)).toEqual({ bubbles: [{ sourceText: 'a', translatedText: 'b' }], version: 3 });
  });
});
