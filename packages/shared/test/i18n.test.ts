import { describe, expect, it } from 'vitest';
import { createTranslator, interpolate, isUiLanguagePref, localeFromNavigator, placeholdersOf, resolveLocale } from '../src/i18n.js';
import { LANGUAGE_MESSAGES, TARGET_LANGUAGES, targetLanguageName, targetLanguageOptionText } from '../src/languages.js';

describe('noyau i18n', () => {
  it('interpolate remplace les paramètres connus et laisse les autres', () => {
    expect(interpolate('{a} et {b}', { a: 1 })).toBe('1 et {b}');
    expect(interpolate('sans paramètre')).toBe('sans paramètre');
    expect(placeholdersOf('{b} {a} {b}')).toEqual(['a', 'b']);
  });

  it('résolution de la langue', () => {
    expect(localeFromNavigator(undefined)).toBe('fr');
    expect(localeFromNavigator(['pt-BR', 'en-GB'])).toBe('en');
    expect(resolveLocale('auto', 'en')).toBe('en');
    expect(resolveLocale('fr', 'en')).toBe('fr');
    expect(isUiLanguagePref('auto')).toBe(true);
    expect(isUiLanguagePref('de')).toBe(false);
  });

  it('createTranslator : traduction, pluriel, paramètre n', () => {
    const tr = createTranslator<'hi' | 'item_one' | 'item_other'>(
      { fr: { hi: 'Salut {name}', item_one: '{n} objet', item_other: '{n} objets' }, en: { hi: 'Hi {name}', item_one: '{n} item', item_other: '{n} items' } },
      'en',
    );
    expect(tr.t('hi', { name: 'Lumi' })).toBe('Hi Lumi');
    expect(tr.tn('item', 1)).toBe('1 item');
    expect(tr.tn('item', 3)).toBe('3 items');
  });
});

describe('langues cibles et interface', () => {
  it('les textes liés aux langues existent en fr et en, sans valeur vide', () => {
    for (const locale of ['fr', 'en'] as const) {
      for (const value of Object.values(LANGUAGE_MESSAGES[locale])) expect(value.trim()).not.toBe('');
    }
    expect(LANGUAGE_MESSAGES.en.qualityStatement).toMatch(/French and English/);
  });

  it('nom de langue : français = labelFr, anglais = nom anglais', () => {
    const es = TARGET_LANGUAGES.find((l) => l.code === 'es');
    expect(es && targetLanguageName(es, 'fr')).toBe('Espagnol');
    expect(es && targetLanguageName(es, 'en')).toBe('Spanish');
    expect(es && targetLanguageOptionText(es, 'en')).toBe('Español (Spanish)');
    expect(es && targetLanguageOptionText(es)).toBe('Español (Espagnol)');
  });
});
