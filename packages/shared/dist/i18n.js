/**
 * Noyau d'internationalisation partagé (extension, PWA mobile, site) : langues d'interface, résolution de la langue,
 * interpolation et traducteur typé. Le français est la langue par défaut ; chaque application fournit ses
 * dictionnaires fr/en, dont le typage impose que chaque clé existe dans les deux langues.
 */
export const LOCALES = ['fr', 'en'];
export const DEFAULT_LOCALE = 'fr';
/** Réglage « Langue de l'interface » : `auto` suit `navigator.language`. */
export const UI_LANGUAGE_PREFS = ['auto', 'fr', 'en'];
export const isLocale = (value) => LOCALES.includes(value);
export const isUiLanguagePref = (value) => UI_LANGUAGE_PREFS.includes(value);
/** Langue de l'interface déduite d'une liste de langues du navigateur : la première langue prise en charge, sinon le français. */
export function localeFromNavigator(languages) {
    const list = typeof languages === 'string' ? [languages] : (languages ?? []);
    for (const tag of list) {
        const primary = tag.toLowerCase().split(/[-_]/)[0];
        if (primary === 'fr' || primary === 'en')
            return primary;
    }
    return DEFAULT_LOCALE;
}
/** `pref` fr/en : imposé ; `auto` (ou valeur inconnue) : selon `navigator.language(s)`. */
export function resolveLocale(pref, navigatorLanguages) {
    if (pref === 'fr' || pref === 'en')
        return pref;
    return localeFromNavigator(navigatorLanguages);
}
/** Remplace `{nom}` par la valeur du paramètre ; un paramètre absent laisse le marqueur tel quel. */
export function interpolate(template, params) {
    if (!params)
        return template;
    return template.replace(/\{(\w+)\}/g, (whole, name) => (name in params ? String(params[name]) : whole));
}
/** Noms de paramètres `{x}` d'un message (pour vérifier que fr et en en utilisent les mêmes). */
export function placeholdersOf(template) {
    return [...new Set([...template.matchAll(/\{(\w+)\}/g)].map((m) => m[1] ?? ''))].sort();
}
export function createTranslator(dictionaries, locale) {
    const dict = dictionaries[locale];
    const rules = new Intl.PluralRules(locale);
    return {
        locale,
        t: (key, params) => interpolate(dict[key], params),
        tn: (base, n, params) => {
            const suffix = rules.select(n) === 'one' ? 'one' : 'other';
            return interpolate(dict[`${base}_${suffix}`], { n, ...params });
        },
    };
}
//# sourceMappingURL=i18n.js.map