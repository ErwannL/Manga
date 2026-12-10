import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { FLOATERS, GREETINGS, GREETING_INTERVAL_MS, staticGreeting } from '../src/data/greetings';

const home = readFileSync(fileURLToPath(new URL('../src/views/Home.astro', import.meta.url)), 'utf8');

describe('bulle de salutation de la section langues', () => {
  it('onze salutations, chacune avec son attribut lang, l’arabe en rtl', () => {
    expect(GREETINGS.map((g) => g.text)).toEqual(['Bonjour', 'Hello', 'こんにちは', '안녕하세요', '你好', 'Hola', 'Ciao', 'Olá', 'Hallo', 'Привет', 'مرحبا']);
    expect(GREETINGS.every((g) => g.lang.length >= 2)).toBe(true);
    expect(GREETINGS.filter((g) => g.rtl).map((g) => g.lang)).toEqual(['ar']);
  });

  it('rythme d’environ 1,8 s', () => {
    expect(GREETING_INTERVAL_MS).toBe(1800);
  });

  it('texte statique (mouvement réduit) : langue de la page en premier', () => {
    expect(staticGreeting('fr')).toBe('Bonjour · Hello · こんにちは');
    expect(staticGreeting('en')).toBe('Hello · Bonjour · こんにちは');
  });

  it('puces flottantes : japonais, coréen, chinois, FR, EN', () => {
    expect(FLOATERS.map((f) => f.text)).toEqual(['日本語', '한국어', '中文', 'FR', 'EN']);
  });

  it('la vue : puces décoratives (aria-hidden), bulle non annoncée en direct, étiquette via i18n', () => {
    expect(home).toContain('class="lang-floaters" aria-hidden="true"');
    expect(home).toContain('aria-live="off"');
    expect(home).toContain("t.t('home.lang.greetLabel')");
  });
});
