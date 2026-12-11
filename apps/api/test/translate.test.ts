import { describe, expect, it, vi } from 'vitest';
import Anthropic from '@anthropic-ai/sdk';
import {
  FakeBubbleDetector,
  FakeOcrEngine,
  NoopCleaner,
  NoopLetterer,
  StagedPipeline,
  PipelineOutputError,
  createPipeline,
} from '@manga/pipeline';
import type { PipelineConfig, TranslationPipeline, Translator } from '@manga/pipeline';
import { translatePageResponseSchema } from '@manga/shared';
import type { TranslatePageResponse } from '@manga/shared';
import { buildApp } from '../src/app.js';
import type { PipelineFactory } from '../src/app.js';
import http from 'node:http';
import type { AddressInfo } from 'node:net';
import { exhaustPlanQuota, makeApp, png, makeStore, postTranslate, register, testConfig, translate, translatePayload } from './helpers.js';

type App = Awaited<ReturnType<typeof makeApp>>;

const usageOf = async (app: App, cookie: string) =>
  (await app.inject({ method: 'GET', url: '/me/usage', headers: { cookie } })).json<{
    quota: { pagesUsed: number; credits: number };
    costLogs: Array<{ provider: string; model: string; userId: string; costMicroEur: number }>;
    totalCostMicroEur: number;
  }>();

async function appWith(pipelineFactory: PipelineFactory, overrides = {}): Promise<App> {
  return buildApp({ config: testConfig(overrides), store: makeStore(), pipelineFactory });
}

const failing: TranslationPipeline = {
  processPage: () => Promise.reject(new Error('secret provider detail sk-ant-XXXX')),
  processChapter: () => Promise.reject(new Error('unused')),
};

describe('POST /pages/translate : pipeline factice de bout en bout', () => {
  it('renvoie des bulles relatives 0..1 (au format TranslatePageResponse) et consomme le quota', async () => {
    const app = await makeApp();
    const { cookie } = await register(app);
    const res = await postTranslate(app, cookie);
    expect(res.statusCode).toBe(200);
    const body: TranslatePageResponse = translatePageResponseSchema.parse(res.json());
    expect(body.bubbles.length).toBeGreaterThanOrEqual(2);
    for (const b of body.bubbles) {
      expect(b.bbox.x + b.bbox.w).toBeLessThanOrEqual(1.0000001);
      expect(b.bbox.y + b.bbox.h).toBeLessThanOrEqual(1.0000001);
      expect(b.bbox.w).toBeGreaterThan(0);
      expect(b.sourceText).toMatch(/^\[fake-ocr /);
      expect(b.translatedText).toContain('[fr|ctx:0]');
    }
    // 800x1200, grille 2x2 : x = 15 % d'une demi-largeur = 60 / 800.
    expect(body.bubbles.some((b) => Math.abs(b.bbox.x - 0.075) < 1e-6)).toBe(true);
    expect(body.warnings).toBeUndefined();
    expect(body.quota.pagesUsed).toBe(1);
  });

  it('tolère une image sans en-tête lisible en mode factice (page de test minimale)', async () => {
    const app = await makeApp();
    const { cookie } = await register(app);
    expect((await translate(app, cookie)).statusCode).toBe(200);
  });

  it('refuse un paramètre de chapitre ou de série invalide, et une série inconnue, sans consommer le quota', async () => {
    const app = await makeApp();
    const { cookie } = await register(app);
    expect((await postTranslate(app, cookie, { chapterId: 'a b/../c' })).statusCode).toBe(400);
    expect((await postTranslate(app, cookie, { seriesId: 'pas-un-uuid' })).statusCode).toBe(400);
    const unknown = await postTranslate(app, cookie, { seriesId: '6f1b1b9e-0c1a-4a3e-9c53-0d0f5b1a9a11' });
    expect(unknown.statusCode).toBe(404);
    expect((await usageOf(app, cookie)).quota.pagesUsed).toBe(0);
  });
});

describe('POST /pages/translate : échec du pipeline', () => {
  it('rembourse le quota, répond 502 sans fuite d’information', async () => {
    const app = await appWith(() => failing);
    const { cookie } = await register(app);
    const res = await postTranslate(app, cookie);
    expect(res.statusCode).toBe(502);
    expect(res.json()).toMatchObject({ error: 'PIPELINE_FAILED' });
    expect(res.body).not.toContain('sk-ant');
    expect(res.body).not.toContain('secret');
    expect((await usageOf(app, cookie)).quota.pagesUsed).toBe(0);
  });

  it('sortie du modèle illisible après le nouvel essai : 502 PIPELINE_BAD_OUTPUT, sans fuite, quota remboursé', async () => {
    const badOutput: TranslationPipeline = {
      processPage: () => Promise.reject(new PipelineOutputError('illisible', 'raw secret text', 'PIPELINE_BAD_OUTPUT')),
      processChapter: () => Promise.reject(new Error('unused')),
    };
    const app = await appWith(() => badOutput);
    const { cookie } = await register(app);
    const res = await postTranslate(app, cookie);
    expect(res.statusCode).toBe(502);
    expect(res.json()).toMatchObject({ error: 'PIPELINE_BAD_OUTPUT' });
    expect(res.body).not.toContain('raw secret text');
    expect((await usageOf(app, cookie)).quota.pagesUsed).toBe(0);
  });

  it('rembourse aussi un crédit consommé', async () => {
    const app = await appWith(() => failing);
    const { cookie, id } = await register(app);
    await exhaustPlanQuota(app, id);
    await app.store.users.addCredits(id, 2);
    expect((await postTranslate(app, cookie)).statusCode).toBe(502);
    expect((await usageOf(app, cookie)).quota.credits).toBe(2);
  });

  it('applique un délai maximal : annule le pipeline (signal), 504, rembourse une seule fois, rien d’écrit', async () => {
    let received: AbortSignal | undefined;
    const waiting: TranslationPipeline = {
      processPage: (_page, ctx) =>
        new Promise((_resolve, reject) => {
          received = ctx.signal;
          ctx.signal?.addEventListener('abort', () => reject(ctx.signal?.reason), { once: true });
        }),
      processChapter: () => Promise.reject(new Error('unused')),
    };
    const app = await appWith(() => waiting, { pipelineTimeoutMs: 30 });
    const { cookie, id } = await register(app);
    const refund = vi.spyOn(app.services.quota, 'refund');
    const res = await postTranslate(app, cookie, { chapterId: 'chap-abort' });
    expect(res.statusCode).toBe(504);
    expect(res.json()).toMatchObject({ error: 'PIPELINE_TIMEOUT' });
    expect(res.body).not.toContain('pipeline timeout');
    expect(received?.aborted).toBe(true);
    expect(refund).toHaveBeenCalledTimes(1);
    expect((await usageOf(app, cookie)).quota.pagesUsed).toBe(0);
    const stored = await app.store.chapterPages.list(id, null, 'chap-abort', 10);
    expect(stored).toHaveLength(0);
  });

  it('annule le pipeline et rembourse quand le client ferme la connexion', async () => {
    let received: AbortSignal | undefined;
    let started!: () => void;
    const hasStarted = new Promise<void>((r) => (started = r));
    const waiting: TranslationPipeline = {
      processPage: (_page, ctx) =>
        new Promise((_resolve, reject) => {
          received = ctx.signal;
          ctx.signal?.addEventListener('abort', () => reject(ctx.signal?.reason), { once: true });
          started();
        }),
      processChapter: () => Promise.reject(new Error('unused')),
    };
    const app = await appWith(() => waiting, { pipelineTimeoutMs: 60_000 });
    const { cookie } = await register(app);
    const refund = vi.spyOn(app.services.quota, 'refund');
    await app.listen({ port: 0, host: '127.0.0.1' });
    try {
      const { port } = app.server.address() as AddressInfo;
      const body = JSON.stringify(translatePayload());
      const req = http.request({
        host: '127.0.0.1',
        port,
        path: '/pages/translate',
        method: 'POST',
        headers: { cookie, 'content-type': 'application/json', 'content-length': Buffer.byteLength(body) },
      });
      req.on('error', () => undefined);
      req.end(body);
      await hasStarted;
      req.destroy();
      await vi.waitFor(() => expect(received?.aborted).toBe(true));
      await vi.waitFor(() => expect(refund).toHaveBeenCalledTimes(1));
    } finally {
      await app.close();
    }
    expect(refund).toHaveBeenCalledTimes(1);
  });

  it('un quota épuisé renvoie 402 sans appeler le pipeline', async () => {
    let calls = 0;
    const app = await appWith((cfg: PipelineConfig) => {
      calls++;
      return createPipeline(cfg);
    });
    const { cookie, id } = await register(app);
    await exhaustPlanQuota(app, id);
    expect((await postTranslate(app, cookie)).statusCode).toBe(402);
    expect(calls).toBe(0);
  });
});

describe('POST /pages/translate : coûts', () => {
  it('journalise le coût rapporté par le pipeline avec l’utilisateur', async () => {
    const app = await appWith((cfg) => {
      const inner = createPipeline({ ...cfg });
      return {
        processChapter: (...a) => inner.processChapter(...a),
        async processPage(page, ctx) {
          await cfg.onCost?.({ provider: 'anthropic', model: 'claude-test', inputUnits: 120, outputUnits: 30, costMicroEur: 4200 });
          return inner.processPage(page, ctx);
        },
      };
    });
    const { cookie, id } = await register(app);
    expect((await postTranslate(app, cookie)).statusCode).toBe(200);
    const usage = await usageOf(app, cookie);
    expect(usage.costLogs).toHaveLength(1);
    expect(usage.costLogs[0]).toMatchObject({ userId: id, provider: 'anthropic', model: 'claude-test', costMicroEur: 4200 });
    expect(usage.totalCostMicroEur).toBe(4200);
  });

  describe('routage du modèle par langue (carte 266)', () => {
    const vision = JSON.stringify({
      bubbles: [{ id: 'b1', bbox: { x: 0.1, y: 0.1, width: 0.2, height: 0.1 }, text: 'こんにちは', lang: 'ja', confidence: 0.9 }],
    });
    const translation = JSON.stringify({ translations: [{ bubbleId: 'b1', text: 'Hola' }] });

    async function modelsOf(targetLang: string): Promise<{ called: string[]; logged: string[] }> {
      const called: string[] = [];
      const client = {
        messages: {
          create: (p: { model: string }) => {
            called.push(p.model);
            return Promise.resolve({
              content: [{ type: 'text', text: called.length === 1 ? vision : translation }],
              usage: { input_tokens: 100, output_tokens: 20 },
            });
          },
        },
      };
      const app = await appWith((cfg) => createPipeline({ ...cfg, mode: 'real', client }));
      const { cookie } = await register(app);
      expect((await postTranslate(app, cookie, { targetLang })).statusCode).toBe(200);
      return { called, logged: (await usageOf(app, cookie)).costLogs.map((c) => c.model) };
    }

    it('es (bêta) : Haiku appelé et journalisé', async () => {
      const haiku = ['claude-haiku-5-5', 'claude-haiku-5-5'];
      expect(await modelsOf('es')).toEqual({ called: haiku, logged: haiku });
    });

    it('fr (recommandé) : Sonnet appelé et journalisé', async () => {
      const sonnet = ['claude-sonnet-5-5', 'claude-sonnet-5-5'];
      expect(await modelsOf('fr')).toEqual({ called: sonnet, logged: sonnet });
    });
  });

  it('le coût d’un appel qui échoue ensuite reste journalisé, la page est remboursée', async () => {
    const app = await appWith((cfg) => ({
      processChapter: () => Promise.reject(new Error('unused')),
      async processPage() {
        await cfg.onCost?.({ provider: 'anthropic', model: 'm', inputUnits: 1, outputUnits: 0, costMicroEur: 10 });
        throw new Error('boom');
      },
    }));
    const { cookie } = await register(app);
    expect((await postTranslate(app, cookie)).statusCode).toBe(502);
    const usage = await usageOf(app, cookie);
    expect(usage.totalCostMicroEur).toBe(10);
    expect(usage.quota.pagesUsed).toBe(0);
  });

  it('transmet la clé API au pipeline (côté serveur uniquement)', async () => {
    let seen: string | undefined;
    const app = await appWith(
      (cfg) => {
        seen = cfg.anthropicApiKey;
        return createPipeline({ mode: 'fake' });
      },
      { anthropicApiKey: 'sk-test-key' },
    );
    const { cookie } = await register(app);
    const res = await postTranslate(app, cookie);
    expect(res.statusCode).toBe(200);
    expect(seen).toBe('sk-test-key');
    expect(res.body).not.toContain('sk-test-key');
  });
});

describe('POST /pages/translate : contexte de chapitre', () => {
  it('transmet les pages déjà traduites du chapitre, isolées par utilisateur et par chapitre', async () => {
    const app = await makeApp();
    const a = await register(app, 'a@example.com');
    const b = await register(app, 'b@example.com');
    const ctx = async (cookie: string, chapterId?: string): Promise<string> => {
      const res = await postTranslate(app, cookie, chapterId ? { chapterId } : {});
      expect(res.statusCode).toBe(200);
      return res.json<TranslatePageResponse>().bubbles[0]?.translatedText ?? '';
    };
    expect(await ctx(a.cookie, 'ch1')).toContain('ctx:0');
    expect(await ctx(a.cookie, 'ch1')).toContain('ctx:1');
    expect(await ctx(a.cookie, 'ch1')).toContain('ctx:2');
    expect(await ctx(a.cookie, 'ch2')).toContain('ctx:0');
    expect(await ctx(b.cookie, 'ch1')).toContain('ctx:0');
    expect(await ctx(a.cookie)).toContain('ctx:0'); // sans chapterId : aucun contexte
  });

  it('borne le contexte à 20 pages et sépare les séries', async () => {
    const app = await makeApp();
    const { cookie, id } = await register(app);
    await app.store.users.addCredits(id, 100);
    const created = await app.inject({ method: 'POST', url: '/series', headers: { cookie }, payload: { name: 'S1' } });
    const seriesId = created.json<{ series: { id: string } }>().series.id;
    let last = '';
    for (let i = 0; i < 22; i++) {
      const res = await postTranslate(app, cookie, { chapterId: 'c', seriesId });
      last = res.json<TranslatePageResponse>().bubbles[0]?.translatedText ?? '';
    }
    expect(last).toContain('ctx:20');
    const other = await postTranslate(app, cookie, { chapterId: 'c' });
    expect(other.json<TranslatePageResponse>().bubbles[0]?.translatedText).toContain('ctx:0');
  });
});

describe('POST /pages/translate : résultat partiel', () => {
  // Traducteur « partiel » : la première bulle est traduite, les autres sont untranslated (texte d'origine).
  // (La relance groupée du pipeline ne doit rien y changer : les bulles restantes restent untranslated.)
  const seen = new Set<string>();
  const partialTranslator: Translator = {
    translate: (req) => {
      const out = req.items.map((i, n) =>
        n === 0 && !seen.has(i.bubbleId)
          ? { bubbleId: i.bubbleId, text: 'Traduit', targetLang: req.context.targetLang }
          : { bubbleId: i.bubbleId, text: i.text, targetLang: req.context.targetLang, status: 'untranslated' as const },
      );
      for (const i of req.items) seen.add(i.bubbleId);
      return Promise.resolve(out);
    },
  };
  const factory: PipelineFactory = () =>
    new StagedPipeline({
      detector: new FakeBubbleDetector(),
      ocr: new FakeOcrEngine(),
      translator: partialTranslator,
      cleaner: new NoopCleaner(),
      letterer: new NoopLetterer(),
    });

  it('renvoie status "untranslated" avec le texte d\'origine, sans marquer les bulles traduites', async () => {
    const app = await appWith(factory);
    const { cookie } = await register(app);
    const res = await postTranslate(app, cookie);
    expect(res.statusCode).toBe(200);
    const body = translatePageResponseSchema.parse(res.json());
    expect(body.bubbles.length).toBeGreaterThanOrEqual(2);
    const [first, ...rest] = body.bubbles;
    expect(first?.translatedText).toBe('Traduit');
    expect(first?.status).toBeUndefined();
    for (const b of rest) {
      expect(b.status).toBe('untranslated');
      expect(b.translatedText).toBe(b.sourceText);
    }
    expect(body.quota.pagesUsed).toBe(1);
  });

  async function sharedSetup(pipelineFactory: PipelineFactory) {
    const store = { get: vi.fn(() => Promise.resolve(undefined)), put: vi.fn(() => Promise.resolve()) };
    const app = await buildApp({
      config: testConfig({ sharedCacheEnabled: true }),
      store: makeStore(),
      pipelineFactory,
      sharedTranslationStore: store,
      rightsAgreements: {
        listForWork: (workId) =>
          Promise.resolve([
            {
              id: 'ag-1',
              partnerId: 'p-1',
              workId,
              scope: 'translation_cache' as const,
              startsAt: new Date('2020-01-01T00:00:00Z'),
              endsAt: new Date('2100-01-01T00:00:00Z'),
              languages: ['fr'],
              revokedAt: null,
            },
          ]),
      },
    });
    const { cookie } = await register(app);
    const created = await app.inject({ method: 'POST', url: '/series', headers: { cookie }, payload: { name: 'Œuvre', sourceLang: 'ja' } });
    const seriesId = created.json<{ series: { id: string } }>().series.id;
    return { app, cookie, seriesId, store };
  }

  it('n\'écrit pas dans le cache partagé une page contenant une bulle untranslated', async () => {
    const { app, cookie, seriesId, store } = await sharedSetup(factory);
    const res = await postTranslate(app, cookie, { seriesId });
    expect(res.statusCode).toBe(200);
    expect(translatePageResponseSchema.parse(res.json()).bubbles.some((b) => b.status === 'untranslated')).toBe(true);
    expect(store.get).toHaveBeenCalledTimes(1); // le cache était bien actif
    expect(store.put).not.toHaveBeenCalled();
  });

  it('témoin : une page entièrement traduite est bien écrite dans le cache partagé', async () => {
    const { app, cookie, seriesId, store } = await sharedSetup(() => createPipeline());
    expect((await postTranslate(app, cookie, { seriesId })).statusCode).toBe(200);
    expect(store.put).toHaveBeenCalledTimes(1);
  });
});

describe('POST /pages/translate : mémoire de série', () => {
  // Traducteur « incohérent » : rend le terme du glossaire sous une forme proscrite.
  const inconsistent: Translator = {
    translate: (req) =>
      Promise.resolve(req.items.map((i) => ({ bubbleId: i.bubbleId, text: "L'énergie spirituelle monte", targetLang: req.context.targetLang }))),
  };
  const ocr = new FakeOcrEngine();
  const factory: PipelineFactory = () =>
    new StagedPipeline({
      detector: new FakeBubbleDetector(),
      ocr: { recognize: async (p, b) => (await ocr.recognize(p, b)).map((r) => ({ ...r, text: '霊力が高まる' })) },
      translator: inconsistent,
      cleaner: new NoopCleaner(),
      letterer: new NoopLetterer(),
    });

  async function setup(): Promise<{ app: App; cookie: string; seriesId: string }> {
    const app = await appWith(factory);
    const { cookie } = await register(app);
    const created = await app.inject({ method: 'POST', url: '/series', headers: { cookie }, payload: { name: 'Ma série', sourceLang: 'ja' } });
    const seriesId = created.json<{ series: { id: string } }>().series.id;
    const g = await app.inject({
      method: 'POST',
      url: `/series/${seriesId}/glossary`,
      headers: { cookie },
      payload: { sourceTerm: '霊力', translations: { fr: 'puissance spirituelle' }, locked: true, avoid: { fr: ['énergie spirituelle'] } },
    });
    expect(g.statusCode).toBe(201);
    return { app, cookie, seriesId };
  }

  it('applique le glossaire verrouillé et renvoie les avertissements de cohérence', async () => {
    const { app, cookie, seriesId } = await setup();
    const res = await postTranslate(app, cookie, { seriesId });
    expect(res.statusCode).toBe(200);
    const body = translatePageResponseSchema.parse(res.json());
    expect(body.bubbles.length).toBeGreaterThan(0);
    for (const b of body.bubbles) expect(b.translatedText.toLowerCase()).toContain('puissance spirituelle');
    expect(body.warnings?.length).toBeGreaterThan(0);
    expect(body.warnings?.[0]).toMatchObject({ term: '霊力', expected: 'puissance spirituelle', locked: true });
    expect(body.warnings?.[0]?.bubbleIndex).toBeLessThan(body.bubbles.length);
  });

  it('sans seriesId, aucune mémoire n’est appliquée et pas de warnings', async () => {
    const { app, cookie } = await setup();
    const body = (await postTranslate(app, cookie)).json<TranslatePageResponse>();
    expect(body.bubbles[0]?.translatedText).toContain('énergie spirituelle');
    expect(body.warnings).toBeUndefined();
  });

  it('refuse la série d’un autre utilisateur (404) sans consommer de quota', async () => {
    const { app, seriesId } = await setup();
    const other = await register(app, 'b@example.com');
    const res = await postTranslate(app, other.cookie, { seriesId });
    expect(res.statusCode).toBe(404);
    expect((await usageOf(app, other.cookie)).quota.pagesUsed).toBe(0);
  });
});

describe('POST /pages/translate : contour et style de bulle (carte 243)', () => {
  it('renvoie le contour (relatif 0..1) et le style de chaque bulle quand le pipeline les fournit', async () => {
    const withShape: TranslationPipeline = {
      processPage: (page) =>
        Promise.resolve({
          pageIndex: page.index,
          bubbles: [
            {
              id: 't1',
              bbox: { x: 100, y: 120, width: 400, height: 200 },
              polygon: [
                { x: 100, y: 120 },
                { x: 500, y: 120 },
                { x: 300, y: 320 },
              ],
              style: 'thought',
              readingOrder: 0,
            },
            { id: 't2', bbox: { x: 0, y: 0, width: 80, height: 60 }, readingOrder: 1 },
          ],
          ocr: [
            { bubbleId: 't1', text: '이거 심상치 않은데…', sourceLang: 'ko', confidence: 1 },
            { bubbleId: 't2', text: '응', sourceLang: 'ko', confidence: 1 },
          ],
          translations: [
            { bubbleId: 't1', text: 'Ça sent pas bon, ça…', targetLang: 'fr' },
            { bubbleId: 't2', text: 'Ouais', targetLang: 'fr' },
          ],
          output: page,
        }),
      processChapter: () => Promise.reject(new Error('unused')),
    };
    const app = await appWith(() => withShape);
    const { cookie } = await register(app);
    const res = await postTranslate(app, cookie);
    expect(res.statusCode).toBe(200);
    const body = translatePageResponseSchema.parse(res.json());
    expect(body.bubbles[0]).toMatchObject({
      style: 'thought',
      translatedText: 'Ça sent pas bon, ça…',
      polygon: [
        { x: 0.125, y: 0.1 },
        { x: 0.625, y: 0.1 },
        { x: 0.375, y: 0.26666666666666666 },
      ],
    });
    // Bulle sans contour ni style : champs absents (dialogue, ellipse inscrite côté extension).
    expect(body.bubbles[1]).not.toHaveProperty('polygon');
    expect(body.bubbles[1]).not.toHaveProperty('style');
  });
});

describe('POST /pages/translate : garde-fou de taille (carte 268)', () => {
  it('répond 413 IMAGE_TOO_LARGE au-delà du plafond, sans consommer de quota ni appeler le pipeline', async () => {
    const processPage = vi.fn();
    const app = await appWith(() => ({ processPage, processChapter: () => Promise.reject(new Error('unused')) }), {
      maxImageLongSidePx: 2000,
    });
    const { cookie } = await register(app);
    const res = await postTranslate(app, cookie, { image: png(1600, 2400) });
    expect(res.statusCode).toBe(413);
    expect(res.json()).toMatchObject({ error: 'IMAGE_TOO_LARGE' });
    expect(res.json<{ message: string }>().message).toContain('2000 px');
    expect(processPage).not.toHaveBeenCalled();
    expect((await usageOf(app, cookie)).quota.pagesUsed).toBe(0);
  });

  it('accepte une image au plafond exact ; le défaut (4096) laisse passer une page de 1568 px', async () => {
    const app = await makeApp({ maxImageLongSidePx: 2400 });
    const { cookie } = await register(app);
    expect((await postTranslate(app, cookie, { image: png(1600, 2400) })).statusCode).toBe(200);
    expect((await postTranslate(app, cookie, { image: png(1000, 2401) })).statusCode).toBe(413);
    const def = await makeApp();
    const { cookie: c2 } = await register(def, 'plafond-defaut@example.com');
    expect((await postTranslate(def, c2, { image: png(1045, 1568) })).statusCode).toBe(200);
    expect((await postTranslate(def, c2, { image: png(800, 4097) })).statusCode).toBe(413);
  });

  it('accepte les dimensions d’origine déclarées par le client et garde des bulles relatives', async () => {
    const app = await makeApp();
    const { cookie } = await register(app);
    const res = await postTranslate(app, cookie, { image: png(1045, 1568), originalSize: { width: 1600, height: 2400 } });
    expect(res.statusCode).toBe(200);
    expect(translatePageResponseSchema.parse(res.json()).bubbles.some((b) => Math.abs(b.bbox.x - 0.075) < 1e-3)).toBe(true);
    expect((await postTranslate(app, cookie, { originalSize: { width: 0, height: 5 } })).statusCode).toBe(400);
  });
});

describe('POST /pages/translate : clé Anthropic de l’utilisateur (X-Anthropic-Key)', () => {
  const USER_KEY = `sk-ant-api03-${'u'.repeat(40)}`;
  const SERVER_KEY = `sk-ant-api03-${'s'.repeat(40)}`;

  /** Fabrique qui note la clé reçue, journalise un coût puis délègue au pipeline factice (aucun appel réseau). */
  function recordingFactory(seen: Array<string | undefined>, fail?: () => Error): PipelineFactory {
    return (cfg: PipelineConfig) => {
      seen.push(cfg.anthropicApiKey);
      const fake = createPipeline({ mode: 'fake' });
      return {
        processPage: async (page, ctx) => {
          if (fail) throw fail();
          await cfg.onCost?.({ provider: 'anthropic', model: 'claude-test', inputUnits: 10, outputUnits: 5, costMicroEur: 7 });
          return fake.processPage(page, ctx);
        },
        processChapter: () => Promise.reject(new Error('unused')),
      };
    };
  }

  const withKey = (app: App, cookie: string, key: string) =>
    app.inject({ method: 'POST', url: '/pages/translate', headers: { cookie, 'x-anthropic-key': key }, payload: translatePayload({ image: png() }) });

  /** Erreur telle que le SDK Anthropic la construit à partir d'une réponse HTTP. */
  const anthropicError = (status: number, type: string): Error =>
    Anthropic.APIError.generate(status, { type: 'error', error: { type, message: 'détail du fournisseur' } }, undefined, new Headers());

  it('utilise la clé de l’utilisateur, ne décompte rien du quota et marque le coût comme payé par lui', async () => {
    const seen: Array<string | undefined> = [];
    const app = await appWith(recordingFactory(seen), { anthropicApiKey: SERVER_KEY });
    const { cookie } = await register(app);
    const res = await withKey(app, cookie, `  ${USER_KEY}  `);
    expect(res.statusCode).toBe(200);
    const body = translatePageResponseSchema.parse(res.json());
    expect(body.source).toBe('own-key');
    expect(body.quota.pagesUsed).toBe(0);
    expect(seen).toEqual([USER_KEY]); // la clé de l'utilisateur passe avant celle du serveur
    expect(res.body).not.toContain(USER_KEY);
    const usage = await usageOf(app, cookie);
    expect(usage.quota.pagesUsed).toBe(0);
    expect(usage.costLogs.map((c) => c.provider)).toEqual(['anthropic:user-key']);
  });

  it('sans clé de l’utilisateur : clé du serveur et quota comme avant', async () => {
    const seen: Array<string | undefined> = [];
    const app = await appWith(recordingFactory(seen), { anthropicApiKey: SERVER_KEY });
    const { cookie } = await register(app);
    const res = await postTranslate(app, cookie);
    expect(res.statusCode).toBe(200);
    expect(res.json<TranslatePageResponse>().source).toBe('plan');
    expect(seen).toEqual([SERVER_KEY]);
    expect((await usageOf(app, cookie)).costLogs.map((c) => c.provider)).toEqual(['anthropic']);
  });

  it('quota épuisé : la clé de l’utilisateur permet quand même de traduire', async () => {
    const app = await appWith(recordingFactory([]));
    const { cookie, id } = await register(app);
    await exhaustPlanQuota(app, id);
    expect((await postTranslate(app, cookie)).statusCode).toBe(402);
    expect((await withKey(app, cookie, USER_KEY)).statusCode).toBe(200);
  });

  it('clé mal formée : 400 INVALID_ANTHROPIC_KEY, sans la répéter ni appeler le pipeline', async () => {
    const seen: Array<string | undefined> = [];
    const app = await appWith(recordingFactory(seen));
    const { cookie } = await register(app);
    for (const bad of ['sk-proj-abcdefghijklmnopqrstuvwxyz', 'sk-ant-court', `sk-ant-${'a'.repeat(30)} espace`]) {
      const res = await withKey(app, cookie, bad);
      expect(res.statusCode).toBe(400);
      expect(res.json<{ error: string }>().error).toBe('INVALID_ANTHROPIC_KEY');
      expect(res.body).not.toContain(bad);
    }
    expect(seen).toEqual([]);
    expect((await usageOf(app, cookie)).quota.pagesUsed).toBe(0);
  });

  it('en production sans aucune clé : 400 ANTHROPIC_KEY_REQUIRED au lieu de traductions factices', async () => {
    const seen: Array<string | undefined> = [];
    const app = await appWith(recordingFactory(seen), { nodeEnv: 'production' });
    const { cookie } = await register(app);
    const res = await postTranslate(app, cookie);
    expect(res.statusCode).toBe(400);
    expect(res.json<{ error: string }>().error).toBe('ANTHROPIC_KEY_REQUIRED');
    expect(seen).toEqual([]);
    expect((await usageOf(app, cookie)).quota.pagesUsed).toBe(0);
    expect((await withKey(app, cookie, USER_KEY)).statusCode).toBe(200);
  });

  it.each([
    [401, 'authentication_error', 400, 'ANTHROPIC_KEY_REJECTED'],
    [403, 'permission_error', 400, 'ANTHROPIC_KEY_REJECTED'],
    [402, 'billing_error', 400, 'ANTHROPIC_BILLING'],
    [400, 'invalid_request_error', 400, 'ANTHROPIC_BILLING'],
    [429, 'rate_limit_error', 429, 'ANTHROPIC_RATE_LIMITED'],
    [529, 'overloaded_error', 502, 'PIPELINE_FAILED'],
  ])('erreur %i d’Anthropic avec la clé de l’utilisateur → %i %s, sans le détail du fournisseur', async (status, type, expected, code) => {
    const app = await appWith(recordingFactory([], () => anthropicError(status, type)));
    const { cookie } = await register(app);
    const res = await withKey(app, cookie, USER_KEY);
    expect(res.statusCode).toBe(expected);
    expect(res.json<{ error: string }>().error).toBe(code);
    expect(res.body).not.toContain('détail du fournisseur');
    expect(res.body).not.toContain(USER_KEY);
    expect((await usageOf(app, cookie)).quota.pagesUsed).toBe(0);
  });

  it('clé du serveur refusée par Anthropic : 502 générique (ce n’est pas la faute de l’utilisateur), quota remboursé', async () => {
    const app = await appWith(recordingFactory([], () => anthropicError(401, 'authentication_error')), { anthropicApiKey: SERVER_KEY });
    const { cookie } = await register(app);
    const res = await postTranslate(app, cookie);
    expect(res.statusCode).toBe(502);
    expect(res.json<{ error: string }>().error).toBe('PIPELINE_FAILED');
    expect((await usageOf(app, cookie)).quota.pagesUsed).toBe(0);
  });

  it('CORS : l’en-tête X-Anthropic-Key est autorisé pour l’extension', async () => {
    const app = await makeApp({ extensionOrigins: ['chrome-extension://abcdefghijklmnopabcdefghijklmnop'] });
    const res = await app.inject({
      method: 'OPTIONS',
      url: '/pages/translate',
      headers: {
        origin: 'chrome-extension://abcdefghijklmnopabcdefghijklmnop',
        'access-control-request-method': 'POST',
        'access-control-request-headers': 'authorization,content-type,x-anthropic-key',
      },
    });
    expect(String(res.headers['access-control-allow-headers']).toLowerCase()).toContain('x-anthropic-key');
  });
});
