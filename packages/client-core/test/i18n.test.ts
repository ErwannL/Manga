import { describe, expect, it } from 'vitest';
import { API_ERROR_CODES, placeholdersOf, resolveLocale } from '@manga/shared';
import { ApiError, DICTIONARIES, I18nError, appTranslator, en, errorText, fr, frTranslator, translatorFor } from '../src/index.js';

const keys = (dict: Record<string, string>): string[] => Object.keys(dict).sort();

describe('dictionnaires fr / en (extension et mobile)', () => {
  it('ont exactement les mêmes clés', () => {
    expect(keys(en)).toEqual(keys(fr));
    expect(Object.keys(DICTIONARIES).sort()).toEqual(['en', 'fr']);
  });

  it('n’ont aucune valeur vide', () => {
    for (const [lang, dict] of Object.entries({ fr, en })) {
      const empty = Object.entries(dict).filter(([, v]) => v.trim() === '');
      expect(empty, `valeurs vides en ${lang}`).toEqual([]);
    }
  });

  it('utilisent les mêmes paramètres {…} dans les deux langues', () => {
    for (const key of Object.keys(fr) as Array<keyof typeof fr>) {
      expect(placeholdersOf(en[key]), key).toEqual(placeholdersOf(fr[key]));
    }
  });

  it('ont des pluriels complets (x_one et x_other) dans les deux langues', () => {
    for (const dict of [fr, en] as Array<Record<string, string>>) {
      for (const key of Object.keys(dict)) {
        if (key.endsWith('_one')) expect(dict[`${key.slice(0, -4)}_other`], key).toBeDefined();
        if (key.endsWith('_other')) expect(dict[`${key.slice(0, -6)}_one`], key).toBeDefined();
      }
    }
  });

  it('l’anglais n’est pas une copie du français (hors noms propres et symboles)', () => {
    const same = Object.keys(fr).filter((k) => fr[k as keyof typeof fr] === en[k as keyof typeof en]);
    // Autonymes, symboles et libellés identiques dans les deux langues.
    const allowed = new Set(['uiLang.fr', 'uiLang.en', 'ed.field.x', 'ed.field.y', 'common.email', 'ed.defaultFileName', 'wf.crumb.page', 'mobile.quota.withCredits', 'wf.event.transition', 'wf.event.transitionComment', 'popup.key.placeholder']);
    expect(same.filter((k) => !allowed.has(k))).toEqual([]);
  });
});

describe('traducteur', () => {
  it('interpole les paramètres', () => {
    expect(frTranslator.t('ed.bubble', { n: 3 })).toBe('Bulle 3');
    expect(appTranslator('en').t('ed.bubble', { n: 3 })).toBe('Bubble 3');
  });

  it('choisit le pluriel selon la langue (0 est singulier en français, pluriel en anglais)', () => {
    const f = appTranslator('fr');
    const e = appTranslator('en');
    expect(f.tn('common.bubblesTranslated', 0)).toBe('0 bulle traduite');
    expect(f.tn('common.bubblesTranslated', 1)).toBe('1 bulle traduite');
    expect(f.tn('common.bubblesTranslated', 2)).toBe('2 bulles traduites');
    expect(e.tn('common.bubblesTranslated', 0)).toBe('0 bubbles translated');
    expect(e.tn('common.bubblesTranslated', 1)).toBe('1 bubble translated');
  });

  it('« Langue de l’interface » : fr / en imposés, auto suit le navigateur, repli français', () => {
    expect(resolveLocale('fr', 'en-US')).toBe('fr');
    expect(resolveLocale('en', 'fr-FR')).toBe('en');
    expect(resolveLocale('auto', 'en-GB')).toBe('en');
    expect(resolveLocale('auto', ['de-DE', 'en-US', 'fr'])).toBe('en');
    expect(resolveLocale('auto', 'fr-CA')).toBe('fr');
    expect(resolveLocale('auto', 'ja-JP')).toBe('fr');
    expect(resolveLocale(undefined, undefined)).toBe('fr');
    expect(resolveLocale('klingon', 'en-US')).toBe('en');
    expect(translatorFor('auto', 'en-US').locale).toBe('en');
    expect(translatorFor('fr', 'en-US').locale).toBe('fr');
  });
});

describe('errorText', () => {
  it('traduit les erreurs techniques et réseau, garde le message du serveur', () => {
    const e = appTranslator('en');
    expect(errorText(new I18nError('err.canvas'), e)).toBe('Canvas unavailable');
    expect(new I18nError('err.canvas').message).toBe('Canvas indisponible');
    expect(errorText(new ApiError(0, 'NETWORK', 'x'), e)).toBe('Cannot reach the API');
    expect(errorText(new ApiError(402, 'QUOTA_EXCEEDED', 'Quota épuisé'), e)).toMatch(/^Page quota used up/);
    expect(errorText(new ApiError(418, 'NOUVEAU_CODE', 'Message serveur'), e)).toBe('Message serveur');
    expect(errorText('?', e)).toBe('Unexpected error');
  });
});

describe('messages des codes d’erreur de l’API', () => {
  it('chaque code partagé a un message fr et en non vide', () => {
    for (const code of API_ERROR_CODES) {
      const key = `apiErr.${code}` as keyof typeof fr;
      expect(fr[key]?.trim(), `fr:${code}`).toBeTruthy();
      expect(en[key]?.trim(), `en:${code}`).toBeTruthy();
    }
  });

  it('errorText traduit un code connu selon la langue et garde le message serveur pour un code inconnu', () => {
    const e = new ApiError(401, 'INVALID_CREDENTIALS', 'Email ou mot de passe incorrect');
    expect(errorText(e, appTranslator('en'))).toBe('Incorrect email or password.');
    expect(errorText(e, appTranslator('fr'))).toBe('Email ou mot de passe incorrect.');
    expect(errorText(new ApiError(418, 'NOUVEAU_CODE', 'Message serveur'), appTranslator('en'))).toBe('Message serveur');
  });
});
