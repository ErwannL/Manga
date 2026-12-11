/**
 * Langues cibles de traduction : liste FERMÉE (codes BCP-47), validée côté serveur par zod.
 * Seuls le français et l'anglais sont « recommandés » (qualité optimale, testée) ; toutes les autres sont en bêta
 * (qualité variable, aucune garantie). Le pipeline accepte n'importe quelle langue de cette liste.
 */
import { z } from 'zod';
import type { Locale } from './i18n.js';
export type TargetLanguageTier = 'recommended' | 'beta';
export interface TargetLanguageInfo {
    /** Code BCP-47 (ex. `fr`, `pt-BR`, `zh-Hans`). */
    code: string;
    /** Nom dans la langue elle-même (autonyme). */
    label: string;
    /** Nom en français. */
    labelFr: string;
    tier: TargetLanguageTier;
    /** Écriture de droite à gauche. */
    rtl?: boolean;
}
export declare const TARGET_LANGUAGES: readonly [{
    readonly code: "fr";
    readonly label: "Français";
    readonly labelFr: "Français";
    readonly tier: "recommended";
}, {
    readonly code: "en";
    readonly label: "English";
    readonly labelFr: "Anglais";
    readonly tier: "recommended";
}, {
    readonly code: "es";
    readonly label: "Español";
    readonly labelFr: "Espagnol";
    readonly tier: "beta";
}, {
    readonly code: "pt-BR";
    readonly label: "Português (Brasil)";
    readonly labelFr: "Portugais (Brésil)";
    readonly tier: "beta";
}, {
    readonly code: "pt-PT";
    readonly label: "Português (Portugal)";
    readonly labelFr: "Portugais (Portugal)";
    readonly tier: "beta";
}, {
    readonly code: "de";
    readonly label: "Deutsch";
    readonly labelFr: "Allemand";
    readonly tier: "beta";
}, {
    readonly code: "it";
    readonly label: "Italiano";
    readonly labelFr: "Italien";
    readonly tier: "beta";
}, {
    readonly code: "nl";
    readonly label: "Nederlands";
    readonly labelFr: "Néerlandais";
    readonly tier: "beta";
}, {
    readonly code: "pl";
    readonly label: "Polski";
    readonly labelFr: "Polonais";
    readonly tier: "beta";
}, {
    readonly code: "ru";
    readonly label: "Русский";
    readonly labelFr: "Russe";
    readonly tier: "beta";
}, {
    readonly code: "uk";
    readonly label: "Українська";
    readonly labelFr: "Ukrainien";
    readonly tier: "beta";
}, {
    readonly code: "tr";
    readonly label: "Türkçe";
    readonly labelFr: "Turc";
    readonly tier: "beta";
}, {
    readonly code: "ar";
    readonly label: "العربية";
    readonly labelFr: "Arabe";
    readonly tier: "beta";
    readonly rtl: true;
}, {
    readonly code: "he";
    readonly label: "עברית";
    readonly labelFr: "Hébreu";
    readonly tier: "beta";
    readonly rtl: true;
}, {
    readonly code: "fa";
    readonly label: "فارسی";
    readonly labelFr: "Persan";
    readonly tier: "beta";
    readonly rtl: true;
}, {
    readonly code: "ur";
    readonly label: "اردو";
    readonly labelFr: "Ourdou";
    readonly tier: "beta";
    readonly rtl: true;
}, {
    readonly code: "hi";
    readonly label: "हिन्दी";
    readonly labelFr: "Hindi";
    readonly tier: "beta";
}, {
    readonly code: "bn";
    readonly label: "বাংলা";
    readonly labelFr: "Bengali";
    readonly tier: "beta";
}, {
    readonly code: "mr";
    readonly label: "मराठी";
    readonly labelFr: "Marathi";
    readonly tier: "beta";
}, {
    readonly code: "ta";
    readonly label: "தமிழ்";
    readonly labelFr: "Tamoul";
    readonly tier: "beta";
}, {
    readonly code: "te";
    readonly label: "తెలుగు";
    readonly labelFr: "Télougou";
    readonly tier: "beta";
}, {
    readonly code: "gu";
    readonly label: "ગુજરાતી";
    readonly labelFr: "Goudjarati";
    readonly tier: "beta";
}, {
    readonly code: "kn";
    readonly label: "ಕನ್ನಡ";
    readonly labelFr: "Kannada";
    readonly tier: "beta";
}, {
    readonly code: "ml";
    readonly label: "മലയാളം";
    readonly labelFr: "Malayalam";
    readonly tier: "beta";
}, {
    readonly code: "pa";
    readonly label: "ਪੰਜਾਬੀ";
    readonly labelFr: "Pendjabi";
    readonly tier: "beta";
}, {
    readonly code: "ne";
    readonly label: "नेपाली";
    readonly labelFr: "Népalais";
    readonly tier: "beta";
}, {
    readonly code: "si";
    readonly label: "සිංහල";
    readonly labelFr: "Cingalais";
    readonly tier: "beta";
}, {
    readonly code: "id";
    readonly label: "Bahasa Indonesia";
    readonly labelFr: "Indonésien";
    readonly tier: "beta";
}, {
    readonly code: "ms";
    readonly label: "Bahasa Melayu";
    readonly labelFr: "Malais";
    readonly tier: "beta";
}, {
    readonly code: "vi";
    readonly label: "Tiếng Việt";
    readonly labelFr: "Vietnamien";
    readonly tier: "beta";
}, {
    readonly code: "th";
    readonly label: "ไทย";
    readonly labelFr: "Thaï";
    readonly tier: "beta";
}, {
    readonly code: "tl";
    readonly label: "Tagalog";
    readonly labelFr: "Tagalog";
    readonly tier: "beta";
}, {
    readonly code: "km";
    readonly label: "ខ្មែរ";
    readonly labelFr: "Khmer";
    readonly tier: "beta";
}, {
    readonly code: "lo";
    readonly label: "ລາວ";
    readonly labelFr: "Lao";
    readonly tier: "beta";
}, {
    readonly code: "my";
    readonly label: "မြန်မာ";
    readonly labelFr: "Birman";
    readonly tier: "beta";
}, {
    readonly code: "mn";
    readonly label: "Монгол";
    readonly labelFr: "Mongol";
    readonly tier: "beta";
}, {
    readonly code: "ja";
    readonly label: "日本語";
    readonly labelFr: "Japonais";
    readonly tier: "beta";
}, {
    readonly code: "ko";
    readonly label: "한국어";
    readonly labelFr: "Coréen";
    readonly tier: "beta";
}, {
    readonly code: "zh-Hans";
    readonly label: "简体中文";
    readonly labelFr: "Chinois simplifié";
    readonly tier: "beta";
}, {
    readonly code: "zh-Hant";
    readonly label: "繁體中文";
    readonly labelFr: "Chinois traditionnel";
    readonly tier: "beta";
}, {
    readonly code: "sv";
    readonly label: "Svenska";
    readonly labelFr: "Suédois";
    readonly tier: "beta";
}, {
    readonly code: "no";
    readonly label: "Norsk";
    readonly labelFr: "Norvégien";
    readonly tier: "beta";
}, {
    readonly code: "da";
    readonly label: "Dansk";
    readonly labelFr: "Danois";
    readonly tier: "beta";
}, {
    readonly code: "fi";
    readonly label: "Suomi";
    readonly labelFr: "Finnois";
    readonly tier: "beta";
}, {
    readonly code: "is";
    readonly label: "Íslenska";
    readonly labelFr: "Islandais";
    readonly tier: "beta";
}, {
    readonly code: "cs";
    readonly label: "Čeština";
    readonly labelFr: "Tchèque";
    readonly tier: "beta";
}, {
    readonly code: "sk";
    readonly label: "Slovenčina";
    readonly labelFr: "Slovaque";
    readonly tier: "beta";
}, {
    readonly code: "hu";
    readonly label: "Magyar";
    readonly labelFr: "Hongrois";
    readonly tier: "beta";
}, {
    readonly code: "ro";
    readonly label: "Română";
    readonly labelFr: "Roumain";
    readonly tier: "beta";
}, {
    readonly code: "bg";
    readonly label: "Български";
    readonly labelFr: "Bulgare";
    readonly tier: "beta";
}, {
    readonly code: "el";
    readonly label: "Ελληνικά";
    readonly labelFr: "Grec";
    readonly tier: "beta";
}, {
    readonly code: "sr";
    readonly label: "Српски";
    readonly labelFr: "Serbe";
    readonly tier: "beta";
}, {
    readonly code: "hr";
    readonly label: "Hrvatski";
    readonly labelFr: "Croate";
    readonly tier: "beta";
}, {
    readonly code: "bs";
    readonly label: "Bosanski";
    readonly labelFr: "Bosniaque";
    readonly tier: "beta";
}, {
    readonly code: "sl";
    readonly label: "Slovenščina";
    readonly labelFr: "Slovène";
    readonly tier: "beta";
}, {
    readonly code: "mk";
    readonly label: "Македонски";
    readonly labelFr: "Macédonien";
    readonly tier: "beta";
}, {
    readonly code: "sq";
    readonly label: "Shqip";
    readonly labelFr: "Albanais";
    readonly tier: "beta";
}, {
    readonly code: "lt";
    readonly label: "Lietuvių";
    readonly labelFr: "Lituanien";
    readonly tier: "beta";
}, {
    readonly code: "lv";
    readonly label: "Latviešu";
    readonly labelFr: "Letton";
    readonly tier: "beta";
}, {
    readonly code: "et";
    readonly label: "Eesti";
    readonly labelFr: "Estonien";
    readonly tier: "beta";
}, {
    readonly code: "mt";
    readonly label: "Malti";
    readonly labelFr: "Maltais";
    readonly tier: "beta";
}, {
    readonly code: "ga";
    readonly label: "Gaeilge";
    readonly labelFr: "Irlandais";
    readonly tier: "beta";
}, {
    readonly code: "cy";
    readonly label: "Cymraeg";
    readonly labelFr: "Gallois";
    readonly tier: "beta";
}, {
    readonly code: "ca";
    readonly label: "Català";
    readonly labelFr: "Catalan";
    readonly tier: "beta";
}, {
    readonly code: "eu";
    readonly label: "Euskara";
    readonly labelFr: "Basque";
    readonly tier: "beta";
}, {
    readonly code: "gl";
    readonly label: "Galego";
    readonly labelFr: "Galicien";
    readonly tier: "beta";
}, {
    readonly code: "ka";
    readonly label: "ქართული";
    readonly labelFr: "Géorgien";
    readonly tier: "beta";
}, {
    readonly code: "hy";
    readonly label: "Հայերեն";
    readonly labelFr: "Arménien";
    readonly tier: "beta";
}, {
    readonly code: "az";
    readonly label: "Azərbaycanca";
    readonly labelFr: "Azéri";
    readonly tier: "beta";
}, {
    readonly code: "kk";
    readonly label: "Қазақша";
    readonly labelFr: "Kazakh";
    readonly tier: "beta";
}, {
    readonly code: "uz";
    readonly label: "Oʻzbekcha";
    readonly labelFr: "Ouzbek";
    readonly tier: "beta";
}, {
    readonly code: "sw";
    readonly label: "Kiswahili";
    readonly labelFr: "Swahili";
    readonly tier: "beta";
}, {
    readonly code: "af";
    readonly label: "Afrikaans";
    readonly labelFr: "Afrikaans";
    readonly tier: "beta";
}, {
    readonly code: "zu";
    readonly label: "isiZulu";
    readonly labelFr: "Zoulou";
    readonly tier: "beta";
}, {
    readonly code: "am";
    readonly label: "አማርኛ";
    readonly labelFr: "Amharique";
    readonly tier: "beta";
}, {
    readonly code: "ha";
    readonly label: "Hausa";
    readonly labelFr: "Haoussa";
    readonly tier: "beta";
}];
export type TargetLanguageCode = (typeof TARGET_LANGUAGES)[number]['code'];
export declare const TARGET_LANGUAGE_CODES: readonly [TargetLanguageCode, ...TargetLanguageCode[]];
/** Langue par défaut d'un compte. */
export declare const DEFAULT_TARGET_LANGUAGE: TargetLanguageCode;
export declare const targetLanguageSchema: z.ZodEnum<{
    fr: "fr";
    en: "en";
    es: "es";
    "pt-BR": "pt-BR";
    "pt-PT": "pt-PT";
    de: "de";
    it: "it";
    nl: "nl";
    pl: "pl";
    ru: "ru";
    uk: "uk";
    tr: "tr";
    ar: "ar";
    he: "he";
    fa: "fa";
    ur: "ur";
    hi: "hi";
    bn: "bn";
    mr: "mr";
    ta: "ta";
    te: "te";
    gu: "gu";
    kn: "kn";
    ml: "ml";
    pa: "pa";
    ne: "ne";
    si: "si";
    id: "id";
    ms: "ms";
    vi: "vi";
    th: "th";
    tl: "tl";
    km: "km";
    lo: "lo";
    my: "my";
    mn: "mn";
    ja: "ja";
    ko: "ko";
    "zh-Hans": "zh-Hans";
    "zh-Hant": "zh-Hant";
    sv: "sv";
    no: "no";
    da: "da";
    fi: "fi";
    is: "is";
    cs: "cs";
    sk: "sk";
    hu: "hu";
    ro: "ro";
    bg: "bg";
    el: "el";
    sr: "sr";
    hr: "hr";
    bs: "bs";
    sl: "sl";
    mk: "mk";
    sq: "sq";
    lt: "lt";
    lv: "lv";
    et: "et";
    mt: "mt";
    ga: "ga";
    cy: "cy";
    ca: "ca";
    eu: "eu";
    gl: "gl";
    ka: "ka";
    hy: "hy";
    az: "az";
    kk: "kk";
    uz: "uz";
    sw: "sw";
    af: "af";
    zu: "zu";
    am: "am";
    ha: "ha";
}>;
export declare const isTargetLanguage: (value: unknown) => value is TargetLanguageCode;
export declare const targetLanguageInfo: (code: string) => TargetLanguageInfo | undefined;
/** Préférences du compte (GET/PATCH /me/preferences). */
export declare const preferencesSchema: z.ZodObject<{
    targetLanguage: z.ZodEnum<{
        fr: "fr";
        en: "en";
        es: "es";
        "pt-BR": "pt-BR";
        "pt-PT": "pt-PT";
        de: "de";
        it: "it";
        nl: "nl";
        pl: "pl";
        ru: "ru";
        uk: "uk";
        tr: "tr";
        ar: "ar";
        he: "he";
        fa: "fa";
        ur: "ur";
        hi: "hi";
        bn: "bn";
        mr: "mr";
        ta: "ta";
        te: "te";
        gu: "gu";
        kn: "kn";
        ml: "ml";
        pa: "pa";
        ne: "ne";
        si: "si";
        id: "id";
        ms: "ms";
        vi: "vi";
        th: "th";
        tl: "tl";
        km: "km";
        lo: "lo";
        my: "my";
        mn: "mn";
        ja: "ja";
        ko: "ko";
        "zh-Hans": "zh-Hans";
        "zh-Hant": "zh-Hant";
        sv: "sv";
        no: "no";
        da: "da";
        fi: "fi";
        is: "is";
        cs: "cs";
        sk: "sk";
        hu: "hu";
        ro: "ro";
        bg: "bg";
        el: "el";
        sr: "sr";
        hr: "hr";
        bs: "bs";
        sl: "sl";
        mk: "mk";
        sq: "sq";
        lt: "lt";
        lv: "lv";
        et: "et";
        mt: "mt";
        ga: "ga";
        cy: "cy";
        ca: "ca";
        eu: "eu";
        gl: "gl";
        ka: "ka";
        hy: "hy";
        az: "az";
        kk: "kk";
        uz: "uz";
        sw: "sw";
        af: "af";
        zu: "zu";
        am: "am";
        ha: "ha";
    }>;
}, z.core.$strip>;
export type Preferences = z.infer<typeof preferencesSchema>;
export declare const updatePreferencesInputSchema: z.ZodObject<{
    targetLanguage: z.ZodEnum<{
        fr: "fr";
        en: "en";
        es: "es";
        "pt-BR": "pt-BR";
        "pt-PT": "pt-PT";
        de: "de";
        it: "it";
        nl: "nl";
        pl: "pl";
        ru: "ru";
        uk: "uk";
        tr: "tr";
        ar: "ar";
        he: "he";
        fa: "fa";
        ur: "ur";
        hi: "hi";
        bn: "bn";
        mr: "mr";
        ta: "ta";
        te: "te";
        gu: "gu";
        kn: "kn";
        ml: "ml";
        pa: "pa";
        ne: "ne";
        si: "si";
        id: "id";
        ms: "ms";
        vi: "vi";
        th: "th";
        tl: "tl";
        km: "km";
        lo: "lo";
        my: "my";
        mn: "mn";
        ja: "ja";
        ko: "ko";
        "zh-Hans": "zh-Hans";
        "zh-Hant": "zh-Hant";
        sv: "sv";
        no: "no";
        da: "da";
        fi: "fi";
        is: "is";
        cs: "cs";
        sk: "sk";
        hu: "hu";
        ro: "ro";
        bg: "bg";
        el: "el";
        sr: "sr";
        hr: "hr";
        bs: "bs";
        sl: "sl";
        mk: "mk";
        sq: "sq";
        lt: "lt";
        lv: "lv";
        et: "et";
        mt: "mt";
        ga: "ga";
        cy: "cy";
        ca: "ca";
        eu: "eu";
        gl: "gl";
        ka: "ka";
        hy: "hy";
        az: "az";
        kk: "kk";
        uz: "uz";
        sw: "sw";
        af: "af";
        zu: "zu";
        am: "am";
        ha: "ha";
    }>;
}, z.core.$strict>;
export type UpdatePreferencesInput = z.infer<typeof updatePreferencesInputSchema>;
/** Groupes d'affichage des sélecteurs (site, extension) : recommandées d'abord, puis bêta. */
export declare function groupTargetLanguages(): {
    recommended: TargetLanguageInfo[];
    beta: TargetLanguageInfo[];
};
/** Textes d'interface liés aux langues cibles (sélecteurs, avertissement, mention de qualité), par langue d'interface. */
export interface LanguageMessages {
    groupRecommended: string;
    groupBeta: string;
    betaWarning: string;
    qualityStatement: string;
}
export declare const LANGUAGE_MESSAGES: Readonly<Record<Locale, LanguageMessages>>;
export declare const TARGET_LANGUAGE_GROUP_LABELS: {
    readonly recommended: string;
    readonly beta: string;
};
/** Nom de la langue dans la langue d'interface : français = `labelFr` ; anglais = nom anglais (Intl.DisplayNames), repli sur `labelFr`. */
export declare function targetLanguageName(l: TargetLanguageInfo, locale?: Locale): string;
/** Libellé d'option : autonyme, suivi du nom dans la langue d'interface quand il diffère (ex. « Español (Espagnol) », « Español (Spanish) »). */
export declare const targetLanguageOptionText: (l: TargetLanguageInfo, locale?: Locale) => string;
/** Avertissement affiché (aria-live) quand une langue bêta est choisie. */
export declare const BETA_LANGUAGE_WARNING: string;
/** Mention honnête sur la qualité (pages Fonctionnalités et Tarifs). */
export declare const LANGUAGE_QUALITY_STATEMENT: string;
