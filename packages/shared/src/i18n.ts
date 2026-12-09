/**
 * Noyau d'internationalisation partagé (extension, PWA mobile, site) : langues d'interface, résolution de la langue,
 * interpolation et traducteur typé. Le français est la langue par défaut ; chaque application fournit ses
 * dictionnaires fr/en, dont le typage impose que chaque clé existe dans les deux langues.
 */

export const LOCALES = ['fr', 'en'] as const;
export type Locale = (typeof LOCALES)[number];
export const DEFAULT_LOCALE: Locale = 'fr';

/** Réglage « Langue de l'interface » : `auto` suit `navigator.language`. */
export const UI_LANGUAGE_PREFS = ['auto', 'fr', 'en'] as const;
export type UiLanguagePref = (typeof UI_LANGUAGE_PREFS)[number];

export const isLocale = (value: unknown): value is Locale => (LOCALES as readonly unknown[]).includes(value);
export const isUiLanguagePref = (value: unknown): value is UiLanguagePref => (UI_LANGUAGE_PREFS as readonly unknown[]).includes(value);

/** Langue de l'interface déduite d'une liste de langues du navigateur : la première langue prise en charge, sinon le français. */
export function localeFromNavigator(languages: string | readonly string[] | undefined): Locale {
  const list = typeof languages === 'string' ? [languages] : (languages ?? []);
  for (const tag of list) {
    const primary = tag.toLowerCase().split(/[-_]/)[0];
    if (primary === 'fr' || primary === 'en') return primary;
  }
  return DEFAULT_LOCALE;
}

/** `pref` fr/en : imposé ; `auto` (ou valeur inconnue) : selon `navigator.language(s)`. */
export function resolveLocale(pref: unknown, navigatorLanguages?: string | readonly string[]): Locale {
  if (pref === 'fr' || pref === 'en') return pref;
  return localeFromNavigator(navigatorLanguages);
}

export type MessageParams = Readonly<Record<string, string | number>>;

/** Remplace `{nom}` par la valeur du paramètre ; un paramètre absent laisse le marqueur tel quel. */
export function interpolate(template: string, params?: MessageParams): string {
  if (!params) return template;
  return template.replace(/\{(\w+)\}/g, (whole, name: string) => (name in params ? String(params[name]) : whole));
}

/** Noms de paramètres `{x}` d'un message (pour vérifier que fr et en en utilisent les mêmes). */
export function placeholdersOf(template: string): string[] {
  return [...new Set([...template.matchAll(/\{(\w+)\}/g)].map((m) => m[1] ?? ''))].sort();
}

/** Clés `x_one` : `x` désigne alors une paire `x_one` / `x_other` choisie par la règle de pluriel de la langue. */
export type PluralBase<K extends string> = K extends `${infer B}_one` ? B : never;

export interface Translator<K extends string> {
  readonly locale: Locale;
  t(key: K, params?: MessageParams): string;
  /** Message au pluriel : `n` est aussi disponible comme paramètre `{n}`. */
  tn(base: PluralBase<K>, n: number, params?: MessageParams): string;
}

export type Dictionaries<K extends string> = Readonly<Record<Locale, Readonly<Record<K, string>>>>;

export function createTranslator<K extends string>(dictionaries: Dictionaries<K>, locale: Locale): Translator<K> {
  const dict = dictionaries[locale];
  const rules = new Intl.PluralRules(locale);
  return {
    locale,
    t: (key, params) => interpolate(dict[key], params),
    tn: (base, n, params) => {
      const suffix = rules.select(n) === 'one' ? 'one' : 'other';
      return interpolate(dict[`${base}_${suffix}` as K], { n, ...params });
    },
  };
}
