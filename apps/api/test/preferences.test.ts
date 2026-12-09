import { describe, expect, it } from 'vitest';
import { DEFAULT_TARGET_LANGUAGE, TARGET_LANGUAGES, TARGET_LANGUAGE_CODES, isTargetLanguage, targetLanguageSchema } from '@manga/shared';
import { makeApp, postTranslate, register } from './helpers.js';

describe('liste fermée des langues cibles', () => {
  it('compte au moins 50 langues BCP-47 uniques, libellés renseignés, seules fr et en recommandées', () => {
    expect(TARGET_LANGUAGES.length).toBeGreaterThanOrEqual(50);
    expect(new Set(TARGET_LANGUAGE_CODES).size).toBe(TARGET_LANGUAGES.length);
    for (const l of TARGET_LANGUAGES) {
      expect(l.code).toMatch(/^[a-z]{2,3}(-[A-Za-z0-9]+)?$/);
      expect(l.label.length).toBeGreaterThan(0);
      expect(l.labelFr.length).toBeGreaterThan(0);
    }
    expect(TARGET_LANGUAGES.filter((l) => l.tier === 'recommended').map((l) => l.code)).toEqual(['fr', 'en']);
    expect(DEFAULT_TARGET_LANGUAGE).toBe('fr');
  });

  it('zod refuse une langue hors liste', () => {
    expect(targetLanguageSchema.safeParse('pt-BR').success).toBe(true);
    for (const bad of ['xx', 'FR', 'fr-FR', '', 'klingon', 42, null]) {
      expect(targetLanguageSchema.safeParse(bad).success).toBe(false);
      expect(isTargetLanguage(bad)).toBe(false);
    }
  });
});

describe('/me/preferences', () => {
  it('exige une session', async () => {
    const app = await makeApp();
    expect((await app.inject({ method: 'GET', url: '/me/preferences' })).statusCode).toBe(401);
    expect((await app.inject({ method: 'PATCH', url: '/me/preferences', payload: { targetLanguage: 'en' } })).statusCode).toBe(401);
  });

  it('renvoie fr par défaut puis la langue enregistrée', async () => {
    const app = await makeApp();
    const { cookie } = await register(app);
    const first = await app.inject({ method: 'GET', url: '/me/preferences', headers: { cookie } });
    expect(first.json()).toEqual({ targetLanguage: 'fr' });
    const patch = await app.inject({ method: 'PATCH', url: '/me/preferences', headers: { cookie }, payload: { targetLanguage: 'pt-BR' } });
    expect(patch.statusCode).toBe(200);
    expect(patch.json()).toEqual({ targetLanguage: 'pt-BR' });
    const again = await app.inject({ method: 'GET', url: '/me/preferences', headers: { cookie } });
    expect(again.json()).toEqual({ targetLanguage: 'pt-BR' });
  });

  it.each([{ targetLanguage: 'xx' }, { targetLanguage: '' }, {}, { targetLanguage: 'en', extra: 1 }])(
    'refuse un corps invalide %j (400) sans modifier la préférence',
    async (payload) => {
      const app = await makeApp();
      const { cookie } = await register(app);
      const res = await app.inject({ method: 'PATCH', url: '/me/preferences', headers: { cookie }, payload });
      expect(res.statusCode).toBe(400);
      expect((await app.inject({ method: 'GET', url: '/me/preferences', headers: { cookie } })).json()).toEqual({ targetLanguage: 'fr' });
    },
  );

  it('est limitée en débit', async () => {
    const app = await makeApp({ authRateLimitMax: 2 });
    const { cookie } = await register(app);
    const codes: number[] = [];
    for (let i = 0; i < 6; i++) {
      codes.push((await app.inject({ method: 'PATCH', url: '/me/preferences', headers: { cookie }, payload: { targetLanguage: 'en' } })).statusCode);
    }
    expect(codes).toContain(429);
  });

  it("figure dans l'export RGPD", async () => {
    const app = await makeApp();
    const { cookie } = await register(app);
    await app.inject({ method: 'PATCH', url: '/me/preferences', headers: { cookie }, payload: { targetLanguage: 'ko' } });
    const res = await app.inject({ method: 'GET', url: '/me/export', headers: { cookie } });
    expect(res.json<{ preferences: { targetLanguage: string } }>().preferences).toEqual({ targetLanguage: 'ko' });
  });
});

describe('langue cible de la traduction', () => {
  const langOf = (body: { bubbles: Array<{ translatedText: string }> }): string => body.bubbles[0]?.translatedText.match(/^\[([^|\]]+)/)?.[1] ?? '';

  it("utilise la langue du compte quand la requête n'en donne pas, la langue de la requête sinon", async () => {
    const app = await makeApp();
    const { cookie } = await register(app);
    await app.inject({ method: 'PATCH', url: '/me/preferences', headers: { cookie }, payload: { targetLanguage: 'es' } });
    const fromAccount = await postTranslate(app, cookie, { targetLang: undefined });
    expect(fromAccount.statusCode).toBe(200);
    expect(langOf(fromAccount.json())).toBe('es');
    const fromRequest = await postTranslate(app, cookie, { targetLang: 'de' });
    expect(langOf(fromRequest.json())).toBe('de');
  });

  it('défaut fr sans préférence, et refuse une langue hors liste (400, quota intact)', async () => {
    const app = await makeApp();
    const { cookie } = await register(app);
    expect(langOf((await postTranslate(app, cookie, { targetLang: undefined })).json())).toBe('fr');
    const bad = await postTranslate(app, cookie, { targetLang: 'xx' });
    expect(bad.statusCode).toBe(400);
    const usage = (await app.inject({ method: 'GET', url: '/me/usage', headers: { cookie } })).json<{ quota: { pagesUsed: number } }>();
    expect(usage.quota.pagesUsed).toBe(1);
  });

  it('même coût en quota quelle que soit la langue', async () => {
    const app = await makeApp();
    const { cookie } = await register(app);
    await postTranslate(app, cookie, { targetLang: 'fr' });
    await postTranslate(app, cookie, { targetLang: 'th' });
    const usage = (await app.inject({ method: 'GET', url: '/me/usage', headers: { cookie } })).json<{ quota: { pagesUsed: number } }>();
    expect(usage.quota.pagesUsed).toBe(2);
  });
});
