import { describe, expect, it } from 'vitest';
import { prepareImage } from '@manga/client-core';
import type { Candidate, EncodedImage, Rasterizer, Size } from '@manga/client-core';
import type { Bubble, TranslatePageRequest, TranslatePageResponse } from '@manga/shared';
import { translatePrepared } from '../src/strip.js';

const IMG: EncodedImage = { mimeType: 'image/png', data: btoa('picked-file') };

function raster(size: Size): Rasterizer & { crops: Array<{ y: number; height: number } | undefined> } {
  const crops: Array<{ y: number; height: number } | undefined> = [];
  return {
    crops,
    decode: () => Promise.resolve(size),
    encode: (_i, _s, types, crop) => {
      crops.push(crop ? { y: crop.y, height: crop.height } : undefined);
      return Promise.resolve(types.map((t): Candidate => ({ blob: new Blob([new Uint8Array(t.type === 'image/webp' ? 100 : 500)], { type: t.type }) })));
    },
    toBase64: (b) => Promise.resolve(btoa(`${b.type}${crops.length}`)),
  };
}

const quota = (used: number): TranslatePageResponse['quota'] => ({
  plan: 'free',
  pagesPerPeriod: 10,
  pagesUsed: used,
  pagesRemaining: 10 - used,
  credits: 0,
  periodStart: '2026-12-01',
  periodEnd: '2027-01-01',
});

/** Client factice : chaque tranche renvoie une bulle à mi-hauteur (relative à la tranche). */
function fakeClient(failAt?: number): { translate: (r: TranslatePageRequest) => Promise<TranslatePageResponse>; requests: TranslatePageRequest[] } {
  const requests: TranslatePageRequest[] = [];
  return {
    requests,
    translate: (req) => {
      requests.push(req);
      if (failAt !== undefined && requests.length - 1 === failAt) return Promise.reject(new Error('quota'));
      const bubble: Bubble = { bbox: { x: 0.2, y: 0.45, w: 0.5, h: 0.1 }, sourceText: `s${requests.length}`, translatedText: `t${requests.length}` };
      return Promise.resolve({ jobId: 'j', source: 'plan', bubbles: [bubble], quota: quota(requests.length), memoryVersion: 'none' });
    },
  };
}

describe('PWA mobile : même découpage que l’extension (@manga/client-core)', () => {
  it('une bande 800×6000 part en 7 tranches, dans l’ordre, avec tileIndex/tileCount et un chapterId commun', async () => {
    const r = raster({ width: 800, height: 6000 });
    const input = await prepareImage(IMG, 1568, r);
    expect(input.kind).toBe('strip');
    // Aucune réduction d'ensemble : toutes les découpes sont des recadrages de 1120 px.
    expect(r.crops.every((c) => c?.height === 1120)).toBe(true);

    const client = fakeClient();
    const out = await translatePrepared(client, input, { sourceLang: 'ko', targetLang: 'fr' });
    expect(client.requests).toHaveLength(7);
    expect(client.requests.map((q) => [q.tileIndex, q.tileCount])).toEqual([0, 1, 2, 3, 4, 5, 6].map((i) => [i, 7]));
    expect(new Set(client.requests.map((q) => q.chapterId)).size).toBe(1);
    expect(client.requests[0]?.chapterId).toMatch(/^strip-/);
    expect(client.requests.every((q) => q.readingMode === 'webtoon' && q.sourceLang === 'ko' && q.targetLang === 'fr')).toBe(true);
    expect(out.pagesCharged).toBe(7);
    expect(out.quota?.pagesUsed).toBe(7);
    expect(out.bubbles).toHaveLength(7);
    // Bulles fusionnées en coordonnées de la bande, de haut en bas.
    const ys = out.bubbles.map((b) => b.bbox.y);
    expect([...ys].sort((a, b) => a - b)).toEqual(ys);
    expect(ys[0]).toBeCloseTo((0.45 * 1120) / 6000);
  });

  it('erreur à la tranche 3 : bulles des deux premières conservées, tranches suivantes non envoyées', async () => {
    const input = await prepareImage(IMG, 1568, raster({ width: 800, height: 6000 }));
    const client = fakeClient(2);
    const out = await translatePrepared(client, input, { sourceLang: 'ko' });
    expect(client.requests).toHaveLength(3);
    expect(out.bubbles).toHaveLength(2);
    expect(out.pagesCharged).toBe(2);
    expect((out.error as Error).message).toBe('quota');
  });

  it('une page ordinaire reste un seul appel, réduite comme avant', async () => {
    const input = await prepareImage(IMG, 1568, raster({ width: 1600, height: 2400 }));
    expect(input.kind).toBe('page');
    const client = fakeClient();
    const out = await translatePrepared(client, input, { sourceLang: 'ja' });
    expect(client.requests).toHaveLength(1);
    expect(client.requests[0]).not.toHaveProperty('tileIndex');
    expect(client.requests[0]?.originalSize).toEqual({ width: 1600, height: 2400 });
    expect(out.pagesCharged).toBe(1);
  });

  const SERIES = '3f0f7d0e-3c1a-4a54-9f55-0a2d2f1d9c11';

  it('page ordinaire : seriesId et chapterId partent dans la requête, comme dans l’extension', async () => {
    const input = await prepareImage(IMG, 1568, raster({ width: 1600, height: 2400 }));
    const client = fakeClient();
    await translatePrepared(client, input, { sourceLang: 'ja', seriesId: SERIES, chapterId: '12' });
    expect(client.requests[0]).toMatchObject({ seriesId: SERIES, chapterId: '12' });
  });

  it('sans série : aucun champ seriesId ni chapterId (comportement inchangé)', async () => {
    const input = await prepareImage(IMG, 1568, raster({ width: 1600, height: 2400 }));
    const client = fakeClient();
    await translatePrepared(client, input, { sourceLang: 'ja' });
    expect(client.requests[0]).not.toHaveProperty('seriesId');
    expect(client.requests[0]).not.toHaveProperty('chapterId');
  });

  it('bande : chaque tranche porte la série ; le chapitre saisi remplace l’identifiant généré', async () => {
    const input = await prepareImage(IMG, 1568, raster({ width: 800, height: 6000 }));
    const client = fakeClient();
    await translatePrepared(client, input, { sourceLang: 'ko', seriesId: SERIES, chapterId: '7' });
    expect(client.requests).toHaveLength(7);
    expect(client.requests.every((q) => q.seriesId === SERIES && q.chapterId === '7')).toBe(true);
  });
});
