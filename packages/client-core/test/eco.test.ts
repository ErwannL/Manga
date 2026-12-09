import { describe, expect, it, vi } from 'vitest';
import type { Bubble } from '@manga/shared';
import { checkEcoSupport, getTranslatorApi, protectGlossaryTerms, restoreGlossaryTerms, translateBubblesLocally } from '../src/eco.js';
import type { TranslatorApi } from '../src/eco.js';

const bubble = (sourceText: string): Bubble => ({ bbox: { x: 0, y: 0, w: 0.5, h: 0.5 }, sourceText, translatedText: sourceText, status: 'untranslated' });

function fakeScope(availability: (source: string, target: string) => string, translate: (t: string) => string = (t) => `FR(${t})`): { scope: object; api: TranslatorApi } {
  const api: TranslatorApi = {
    availability: ({ sourceLanguage, targetLanguage }) => Promise.resolve(availability(sourceLanguage, targetLanguage)),
    create: () => Promise.resolve({ translate: (t) => Promise.resolve(translate(t)), destroy: vi.fn() }),
  };
  return { scope: { Translator: api }, api };
}

describe('détection de fonctionnalité', () => {
  it('absent : non supporté', async () => {
    expect(getTranslatorApi({})).toBeUndefined();
    expect(await checkEcoSupport('fr', {})).toEqual({ ok: false, reason: 'unsupported' });
  });

  it('présent mais availability() inutilisable : repli (unavailable)', async () => {
    const { scope } = fakeScope((s) => (s === 'ko' ? 'unavailable' : 'available'));
    expect(await checkEcoSupport('fr', scope)).toEqual({ ok: false, reason: 'unavailable' });
  });

  it('availability() qui lève : repli (unavailable)', async () => {
    const scope = { Translator: { availability: () => Promise.reject(new Error('boom')), create: vi.fn() } };
    expect(await checkEcoSupport('fr', scope)).toEqual({ ok: false, reason: 'unavailable' });
  });

  it('toutes les paires disponibles ou téléchargeables : utilisable ; la paire source = cible est ignorée', async () => {
    const seen: string[] = [];
    const { scope } = fakeScope((s, t) => (seen.push(`${s}>${t}`), s === 'ja' ? 'downloadable' : 'available'));
    expect(await checkEcoSupport('en-GB', scope)).toEqual({ ok: true });
    expect(seen).toEqual(['ja>en', 'ko>en', 'zh>en']);
  });
});

describe('glossaire côté client', () => {
  const glossary = [{ source: '霊力', target: 'reiryoku', avoid: ['force spirituelle'] }];

  it('protège le terme source puis remet le rendu imposé', () => {
    const { text, used } = protectGlossaryTerms('霊力が高まる', glossary);
    expect(text).toBe('⟦0⟧が高まる');
    expect(restoreGlossaryTerms('⟦0⟧ augmente', used)).toBe('reiryoku augmente');
  });

  it('jeton perdu par le traducteur : remplace les rendus proscrits', () => {
    const { used } = protectGlossaryTerms('霊力', glossary);
    expect(restoreGlossaryTerms('Sa Force Spirituelle augmente', used)).toBe('Sa reiryoku augmente');
  });

  it('sans terme présent : texte inchangé', () => {
    expect(protectGlossaryTerms('こんにちは', glossary)).toEqual({ text: 'こんにちは', used: [] });
  });
});

describe('translateBubblesLocally', () => {
  it('traduit sur l’appareil, applique le glossaire et libère le traducteur', async () => {
    const { scope } = fakeScope(() => 'available', (t) => `FR(${t})`);
    const out = await translateBubblesLocally([bubble('霊力が高まる'), bubble('おはよう')], {
      sourceLang: 'ja',
      targetLang: 'fr',
      glossary: [{ source: '霊力', target: 'reiryoku' }],
      scope,
    });
    expect(out.translated).toBe(2);
    expect(out.failed).toBe(0);
    expect(out.bubbles[0]).toMatchObject({ sourceText: '霊力が高まる', translatedText: 'FR(reiryokuが高まる)' });
    expect(out.bubbles[0]?.status).toBeUndefined();
    expect(out.bubbles[1]?.translatedText).toBe('FR(おはよう)');
  });

  it('une bulle en échec garde son texte d’origine, les autres sont traduites', async () => {
    const { scope } = fakeScope(
      () => 'available',
      (t) => {
        if (t === 'x') throw new Error('modèle indisponible');
        return `FR(${t})`;
      },
    );
    const out = await translateBubblesLocally([bubble('x'), bubble('y'), bubble('  ')], { sourceLang: 'ko', targetLang: 'fr', scope });
    expect(out).toMatchObject({ translated: 1, failed: 2 });
    expect(out.bubbles.map((b) => b.status)).toEqual(['untranslated', undefined, 'untranslated']);
    expect(out.bubbles[0]?.translatedText).toBe('x');
  });

  it('sans API : lève (l’appelant garde le texte source)', async () => {
    await expect(translateBubblesLocally([bubble('a')], { sourceLang: 'ja', targetLang: 'fr', scope: {} })).rejects.toThrow();
  });
});
