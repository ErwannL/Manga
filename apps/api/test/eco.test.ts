import { describe, expect, it, vi } from 'vitest';
import { FakeBubbleDetector, FakeOcrEngine, NoopCleaner, NoopLetterer, StagedPipeline } from '@manga/pipeline';
import type { Translator } from '@manga/pipeline';
import { ECO_PAGE_COST_FACTOR, ECO_QUOTA_PAGES, PLANS, translatePageRequestSchema, translatePageResponseSchema } from '@manga/shared';
import { buildApp } from '../src/app.js';
import type { PipelineFactory } from '../src/app.js';
import { makeStore, postTranslate, register, testConfig } from './helpers.js';

const translateSpy = vi.fn<Translator['translate']>((req) =>
  Promise.resolve(req.items.map((i) => ({ bubbleId: i.bubbleId, text: `FR ${i.text}`, targetLang: 'fr' as const }))),
);
const factory: PipelineFactory = () =>
  new StagedPipeline({
    detector: new FakeBubbleDetector(),
    ocr: new FakeOcrEngine(),
    translator: { translate: translateSpy },
    cleaner: new NoopCleaner(),
    letterer: new NoopLetterer(),
  });

const setup = async () => {
  translateSpy.mockClear();
  const app = await buildApp({ config: testConfig(), store: makeStore(), pipelineFactory: factory });
  const { cookie, id } = await register(app);
  return { app, cookie, id };
};

describe('validation du drapeau translate', () => {
  it('défaut true ; booléen uniquement', () => {
    const base = { image: { mimeType: 'image/png', data: 'AAAA' } };
    expect(translatePageRequestSchema.parse(base).translate).toBe(true);
    expect(translatePageRequestSchema.parse({ ...base, translate: false }).translate).toBe(false);
    expect(translatePageRequestSchema.safeParse({ ...base, translate: 'false' }).success).toBe(false);
    expect(translatePageRequestSchema.safeParse({ ...base, translate: 0 }).success).toBe(false);
  });

  it('la route refuse un translate non booléen (400)', async () => {
    const { app, cookie } = await setup();
    const res = await postTranslate(app, cookie, { translate: 'non' });
    expect(res.statusCode).toBe(400);
    expect(res.json()).toMatchObject({ error: 'VALIDATION_ERROR' });
  });
});

describe('POST /pages/translate avec translate:false (mode éco)', () => {
  it('renvoie bulles + texte source sans appeler l’étape de traduction', async () => {
    const { app, cookie } = await setup();
    const res = await postTranslate(app, cookie, { translate: false });
    expect(res.statusCode).toBe(200);
    const body = translatePageResponseSchema.parse(res.json());
    expect(translateSpy).not.toHaveBeenCalled();
    expect(body.translated).toBe(false);
    expect(body.sourceLang).toBe('ja');
    expect(body.bubbles.length).toBeGreaterThanOrEqual(2);
    for (const b of body.bubbles) {
      expect(b.status).toBe('untranslated');
      expect(b.translatedText).toBe(b.sourceText);
      expect(b.sourceText).toMatch(/^\[fake-ocr /);
    }
  });

  it('mode normal inchangé : traduit, pas de drapeau translated', async () => {
    const { app, cookie } = await setup();
    const body = translatePageResponseSchema.parse((await postTranslate(app, cookie)).json());
    expect(translateSpy).toHaveBeenCalledTimes(1);
    expect(body.translated).toBeUndefined();
    expect(body.bubbles.every((b) => b.status === undefined)).toBe(true);
  });

  it('quota : une page éco décompte ECO_QUOTA_PAGES, et le quota reste bloquant', async () => {
    const { app, cookie } = await setup();
    const body = translatePageResponseSchema.parse((await postTranslate(app, cookie, { translate: false })).json());
    expect(body.quota.pagesUsed).toBe(ECO_QUOTA_PAGES);
    const n = PLANS.free.pagesPerPeriod;
    for (let i = ECO_QUOTA_PAGES; i < n; i++) expect((await postTranslate(app, cookie, { translate: false })).statusCode).toBe(200);
    const blocked = await postTranslate(app, cookie, { translate: false });
    expect(blocked.statusCode).toBe(402);
    expect(blocked.json()).toMatchObject({ error: 'QUOTA_EXCEEDED' });
  });

  it('journal des coûts : une ligne « on-device » au facteur éco (0), sans appel fournisseur de traduction', async () => {
    const { app, cookie, id } = await setup();
    await postTranslate(app, cookie, { translate: false });
    const logs = await app.store.costs.listForUser(id, 10);
    expect(ECO_PAGE_COST_FACTOR).toBe(0);
    expect(logs.filter((l) => l.provider === 'on-device')).toEqual([
      expect.objectContaining({ model: 'translator-api', costMicroEur: 0, inputUnits: 0, outputUnits: 0 }),
    ]);
  });

  it('un pipeline en échec rembourse la page éco comme en mode normal', async () => {
    const failing: PipelineFactory = () => ({
      processPage: () => Promise.reject(new Error('x')),
      processChapter: () => Promise.reject(new Error('x')),
    });
    const app = await buildApp({ config: testConfig(), store: makeStore(), pipelineFactory: failing });
    const { cookie } = await register(app);
    expect((await postTranslate(app, cookie, { translate: false })).statusCode).toBe(502);
    const usage = await app.inject({ method: 'GET', url: '/me/usage', headers: { cookie } });
    expect(usage.json<{ quota: { pagesUsed: number } }>().quota.pagesUsed).toBe(0);
  });
});
