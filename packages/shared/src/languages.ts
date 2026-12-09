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

export const TARGET_LANGUAGES = [
  { code: 'fr', label: 'Français', labelFr: 'Français', tier: 'recommended' },
  { code: 'en', label: 'English', labelFr: 'Anglais', tier: 'recommended' },
  { code: 'es', label: 'Español', labelFr: 'Espagnol', tier: 'beta' },
  { code: 'pt-BR', label: 'Português (Brasil)', labelFr: 'Portugais (Brésil)', tier: 'beta' },
  { code: 'pt-PT', label: 'Português (Portugal)', labelFr: 'Portugais (Portugal)', tier: 'beta' },
  { code: 'de', label: 'Deutsch', labelFr: 'Allemand', tier: 'beta' },
  { code: 'it', label: 'Italiano', labelFr: 'Italien', tier: 'beta' },
  { code: 'nl', label: 'Nederlands', labelFr: 'Néerlandais', tier: 'beta' },
  { code: 'pl', label: 'Polski', labelFr: 'Polonais', tier: 'beta' },
  { code: 'ru', label: 'Русский', labelFr: 'Russe', tier: 'beta' },
  { code: 'uk', label: 'Українська', labelFr: 'Ukrainien', tier: 'beta' },
  { code: 'tr', label: 'Türkçe', labelFr: 'Turc', tier: 'beta' },
  { code: 'ar', label: 'العربية', labelFr: 'Arabe', tier: 'beta', rtl: true },
  { code: 'he', label: 'עברית', labelFr: 'Hébreu', tier: 'beta', rtl: true },
  { code: 'fa', label: 'فارسی', labelFr: 'Persan', tier: 'beta', rtl: true },
  { code: 'ur', label: 'اردو', labelFr: 'Ourdou', tier: 'beta', rtl: true },
  { code: 'hi', label: 'हिन्दी', labelFr: 'Hindi', tier: 'beta' },
  { code: 'bn', label: 'বাংলা', labelFr: 'Bengali', tier: 'beta' },
  { code: 'mr', label: 'मराठी', labelFr: 'Marathi', tier: 'beta' },
  { code: 'ta', label: 'தமிழ்', labelFr: 'Tamoul', tier: 'beta' },
  { code: 'te', label: 'తెలుగు', labelFr: 'Télougou', tier: 'beta' },
  { code: 'gu', label: 'ગુજરાતી', labelFr: 'Goudjarati', tier: 'beta' },
  { code: 'kn', label: 'ಕನ್ನಡ', labelFr: 'Kannada', tier: 'beta' },
  { code: 'ml', label: 'മലയാളം', labelFr: 'Malayalam', tier: 'beta' },
  { code: 'pa', label: 'ਪੰਜਾਬੀ', labelFr: 'Pendjabi', tier: 'beta' },
  { code: 'ne', label: 'नेपाली', labelFr: 'Népalais', tier: 'beta' },
  { code: 'si', label: 'සිංහල', labelFr: 'Cingalais', tier: 'beta' },
  { code: 'id', label: 'Bahasa Indonesia', labelFr: 'Indonésien', tier: 'beta' },
  { code: 'ms', label: 'Bahasa Melayu', labelFr: 'Malais', tier: 'beta' },
  { code: 'vi', label: 'Tiếng Việt', labelFr: 'Vietnamien', tier: 'beta' },
  { code: 'th', label: 'ไทย', labelFr: 'Thaï', tier: 'beta' },
  { code: 'tl', label: 'Tagalog', labelFr: 'Tagalog', tier: 'beta' },
  { code: 'km', label: 'ខ្មែរ', labelFr: 'Khmer', tier: 'beta' },
  { code: 'lo', label: 'ລາວ', labelFr: 'Lao', tier: 'beta' },
  { code: 'my', label: 'မြန်မာ', labelFr: 'Birman', tier: 'beta' },
  { code: 'mn', label: 'Монгол', labelFr: 'Mongol', tier: 'beta' },
  { code: 'ja', label: '日本語', labelFr: 'Japonais', tier: 'beta' },
  { code: 'ko', label: '한국어', labelFr: 'Coréen', tier: 'beta' },
  { code: 'zh-Hans', label: '简体中文', labelFr: 'Chinois simplifié', tier: 'beta' },
  { code: 'zh-Hant', label: '繁體中文', labelFr: 'Chinois traditionnel', tier: 'beta' },
  { code: 'sv', label: 'Svenska', labelFr: 'Suédois', tier: 'beta' },
  { code: 'no', label: 'Norsk', labelFr: 'Norvégien', tier: 'beta' },
  { code: 'da', label: 'Dansk', labelFr: 'Danois', tier: 'beta' },
  { code: 'fi', label: 'Suomi', labelFr: 'Finnois', tier: 'beta' },
  { code: 'is', label: 'Íslenska', labelFr: 'Islandais', tier: 'beta' },
  { code: 'cs', label: 'Čeština', labelFr: 'Tchèque', tier: 'beta' },
  { code: 'sk', label: 'Slovenčina', labelFr: 'Slovaque', tier: 'beta' },
  { code: 'hu', label: 'Magyar', labelFr: 'Hongrois', tier: 'beta' },
  { code: 'ro', label: 'Română', labelFr: 'Roumain', tier: 'beta' },
  { code: 'bg', label: 'Български', labelFr: 'Bulgare', tier: 'beta' },
  { code: 'el', label: 'Ελληνικά', labelFr: 'Grec', tier: 'beta' },
  { code: 'sr', label: 'Српски', labelFr: 'Serbe', tier: 'beta' },
  { code: 'hr', label: 'Hrvatski', labelFr: 'Croate', tier: 'beta' },
  { code: 'bs', label: 'Bosanski', labelFr: 'Bosniaque', tier: 'beta' },
  { code: 'sl', label: 'Slovenščina', labelFr: 'Slovène', tier: 'beta' },
  { code: 'mk', label: 'Македонски', labelFr: 'Macédonien', tier: 'beta' },
  { code: 'sq', label: 'Shqip', labelFr: 'Albanais', tier: 'beta' },
  { code: 'lt', label: 'Lietuvių', labelFr: 'Lituanien', tier: 'beta' },
  { code: 'lv', label: 'Latviešu', labelFr: 'Letton', tier: 'beta' },
  { code: 'et', label: 'Eesti', labelFr: 'Estonien', tier: 'beta' },
  { code: 'mt', label: 'Malti', labelFr: 'Maltais', tier: 'beta' },
  { code: 'ga', label: 'Gaeilge', labelFr: 'Irlandais', tier: 'beta' },
  { code: 'cy', label: 'Cymraeg', labelFr: 'Gallois', tier: 'beta' },
  { code: 'ca', label: 'Català', labelFr: 'Catalan', tier: 'beta' },
  { code: 'eu', label: 'Euskara', labelFr: 'Basque', tier: 'beta' },
  { code: 'gl', label: 'Galego', labelFr: 'Galicien', tier: 'beta' },
  { code: 'ka', label: 'ქართული', labelFr: 'Géorgien', tier: 'beta' },
  { code: 'hy', label: 'Հայերեն', labelFr: 'Arménien', tier: 'beta' },
  { code: 'az', label: 'Azərbaycanca', labelFr: 'Azéri', tier: 'beta' },
  { code: 'kk', label: 'Қазақша', labelFr: 'Kazakh', tier: 'beta' },
  { code: 'uz', label: 'Oʻzbekcha', labelFr: 'Ouzbek', tier: 'beta' },
  { code: 'sw', label: 'Kiswahili', labelFr: 'Swahili', tier: 'beta' },
  { code: 'af', label: 'Afrikaans', labelFr: 'Afrikaans', tier: 'beta' },
  { code: 'zu', label: 'isiZulu', labelFr: 'Zoulou', tier: 'beta' },
  { code: 'am', label: 'አማርኛ', labelFr: 'Amharique', tier: 'beta' },
  { code: 'ha', label: 'Hausa', labelFr: 'Haoussa', tier: 'beta' },
] as const satisfies readonly TargetLanguageInfo[];

export type TargetLanguageCode = (typeof TARGET_LANGUAGES)[number]['code'];

export const TARGET_LANGUAGE_CODES = TARGET_LANGUAGES.map((l) => l.code) as unknown as readonly [
  TargetLanguageCode,
  ...TargetLanguageCode[],
];

/** Langue par défaut d'un compte. */
export const DEFAULT_TARGET_LANGUAGE: TargetLanguageCode = 'fr';

export const targetLanguageSchema = z.enum(TARGET_LANGUAGE_CODES as unknown as [TargetLanguageCode, ...TargetLanguageCode[]]);

export const isTargetLanguage = (value: unknown): value is TargetLanguageCode =>
  typeof value === 'string' && (TARGET_LANGUAGE_CODES as readonly string[]).includes(value);

export const targetLanguageInfo = (code: string): TargetLanguageInfo | undefined =>
  (TARGET_LANGUAGES as readonly TargetLanguageInfo[]).find((l) => l.code === code);

/** Préférences du compte (GET/PATCH /me/preferences). */
export const preferencesSchema = z.object({ targetLanguage: targetLanguageSchema });
export type Preferences = z.infer<typeof preferencesSchema>;

export const updatePreferencesInputSchema = z.object({ targetLanguage: targetLanguageSchema }).strict();
export type UpdatePreferencesInput = z.infer<typeof updatePreferencesInputSchema>;

/** Groupes d'affichage des sélecteurs (site, extension) : recommandées d'abord, puis bêta. */
export function groupTargetLanguages(): { recommended: TargetLanguageInfo[]; beta: TargetLanguageInfo[] } {
  const all = TARGET_LANGUAGES as readonly TargetLanguageInfo[];
  return { recommended: all.filter((l) => l.tier === 'recommended'), beta: all.filter((l) => l.tier === 'beta') };
}

/** Textes d'interface liés aux langues cibles (sélecteurs, avertissement, mention de qualité), par langue d'interface. */
export interface LanguageMessages {
  groupRecommended: string;
  groupBeta: string;
  betaWarning: string;
  qualityStatement: string;
}

export const LANGUAGE_MESSAGES: Readonly<Record<Locale, LanguageMessages>> = {
  fr: {
    groupRecommended: 'Recommandées (plus précises)',
    groupBeta: 'Bêta — qualité variable',
    betaWarning: 'Langue en bêta : la qualité de la traduction peut varier. Le français et l’anglais restent les plus précis.',
    qualityStatement: 'Français et anglais : qualité optimale. Plus de 50 autres langues en bêta.',
  },
  en: {
    groupRecommended: 'Recommended (most accurate)',
    groupBeta: 'Beta — quality varies',
    betaWarning: 'Beta language: translation quality may vary. French and English remain the most accurate.',
    qualityStatement: 'French and English: optimal quality. More than 50 other languages in beta.',
  },
};

export const TARGET_LANGUAGE_GROUP_LABELS = {
  recommended: LANGUAGE_MESSAGES.fr.groupRecommended,
  beta: LANGUAGE_MESSAGES.fr.groupBeta,
} as const;

/** Nom de la langue dans la langue d'interface : français = `labelFr` ; anglais = nom anglais (Intl.DisplayNames), repli sur `labelFr`. */
export function targetLanguageName(l: TargetLanguageInfo, locale: Locale = 'fr'): string {
  if (locale === 'fr') return l.labelFr;
  try {
    const name = new Intl.DisplayNames([locale], { type: 'language' }).of(l.code);
    if (name && name !== l.code) return name;
  } catch {
    /* environnement sans Intl.DisplayNames : repli sur le nom français */
  }
  return l.labelFr;
}

/** Libellé d'option : autonyme, suivi du nom dans la langue d'interface quand il diffère (ex. « Español (Espagnol) », « Español (Spanish) »). */
export const targetLanguageOptionText = (l: TargetLanguageInfo, locale: Locale = 'fr'): string => {
  const name = targetLanguageName(l, locale);
  return l.label === name ? l.label : `${l.label} (${name})`;
};

/** Avertissement affiché (aria-live) quand une langue bêta est choisie. */
export const BETA_LANGUAGE_WARNING = LANGUAGE_MESSAGES.fr.betaWarning;

/** Mention honnête sur la qualité (pages Fonctionnalités et Tarifs). */
export const LANGUAGE_QUALITY_STATEMENT = LANGUAGE_MESSAGES.fr.qualityStatement;
