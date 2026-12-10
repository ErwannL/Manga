/*
  Bulle de salutation de la section « langues » : l'héroïne dit bonjour dans plusieurs langues.
  Les textes sont des données (pas de la traduction du site) : chaque mot est affiché dans SA langue, avec son attribut lang.
*/
export interface Greeting {
  text: string;
  lang: string;
  rtl?: boolean;
}

export const GREETINGS: readonly Greeting[] = [
  { text: 'Bonjour', lang: 'fr' },
  { text: 'Hello', lang: 'en' },
  { text: 'こんにちは', lang: 'ja' },
  { text: '안녕하세요', lang: 'ko' },
  { text: '你好', lang: 'zh' },
  { text: 'Hola', lang: 'es' },
  { text: 'Ciao', lang: 'it' },
  { text: 'Olá', lang: 'pt' },
  { text: 'Hallo', lang: 'de' },
  { text: 'Привет', lang: 'ru' },
  { text: 'مرحبا', lang: 'ar', rtl: true },
];

/** Intervalle entre deux salutations (ms). */
export const GREETING_INTERVAL_MS = 1800;

/** Texte statique (mouvement réduit, ou sans script) : la langue de la page d'abord. */
export function staticGreeting(lang: 'fr' | 'en'): string {
  const order = lang === 'fr' ? ['fr', 'en', 'ja'] : ['en', 'fr', 'ja'];
  return order.map((code) => GREETINGS.find((g) => g.lang === code)?.text ?? '').join(' · ');
}

/** Puces de langues qui flottent autour de l'héroïne (décoratives). */
export const FLOATERS: readonly { text: string; lang: string }[] = [
  { text: '日本語', lang: 'ja' },
  { text: '한국어', lang: 'ko' },
  { text: '中文', lang: 'zh' },
  { text: 'FR', lang: 'fr' },
  { text: 'EN', lang: 'en' },
];
