/**
 * Noyau d'internationalisation partagé (extension, PWA mobile, site) : langues d'interface, résolution de la langue,
 * interpolation et traducteur typé. Le français est la langue par défaut ; chaque application fournit ses
 * dictionnaires fr/en, dont le typage impose que chaque clé existe dans les deux langues.
 */
export declare const LOCALES: readonly ["fr", "en"];
export type Locale = (typeof LOCALES)[number];
export declare const DEFAULT_LOCALE: Locale;
/** Réglage « Langue de l'interface » : `auto` suit `navigator.language`. */
export declare const UI_LANGUAGE_PREFS: readonly ["auto", "fr", "en"];
export type UiLanguagePref = (typeof UI_LANGUAGE_PREFS)[number];
export declare const isLocale: (value: unknown) => value is Locale;
export declare const isUiLanguagePref: (value: unknown) => value is UiLanguagePref;
/** Langue de l'interface déduite d'une liste de langues du navigateur : la première langue prise en charge, sinon le français. */
export declare function localeFromNavigator(languages: string | readonly string[] | undefined): Locale;
/** `pref` fr/en : imposé ; `auto` (ou valeur inconnue) : selon `navigator.language(s)`. */
export declare function resolveLocale(pref: unknown, navigatorLanguages?: string | readonly string[]): Locale;
export type MessageParams = Readonly<Record<string, string | number>>;
/** Remplace `{nom}` par la valeur du paramètre ; un paramètre absent laisse le marqueur tel quel. */
export declare function interpolate(template: string, params?: MessageParams): string;
/** Noms de paramètres `{x}` d'un message (pour vérifier que fr et en en utilisent les mêmes). */
export declare function placeholdersOf(template: string): string[];
/** Clés `x_one` : `x` désigne alors une paire `x_one` / `x_other` choisie par la règle de pluriel de la langue. */
export type PluralBase<K extends string> = K extends `${infer B}_one` ? B : never;
export interface Translator<K extends string> {
    readonly locale: Locale;
    t(key: K, params?: MessageParams): string;
    /** Message au pluriel : `n` est aussi disponible comme paramètre `{n}`. */
    tn(base: PluralBase<K>, n: number, params?: MessageParams): string;
}
export type Dictionaries<K extends string> = Readonly<Record<Locale, Readonly<Record<K, string>>>>;
export declare function createTranslator<K extends string>(dictionaries: Dictionaries<K>, locale: Locale): Translator<K>;
