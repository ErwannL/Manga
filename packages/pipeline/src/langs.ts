import type { LANGS, TargetLanguageCode } from '@manga/shared';

export type Lang = (typeof LANGS)[number];

/** Langues sources prises en charge par l'OCR en v1. */
export const SOURCE_LANGS = ['ja', 'ko', 'zh', 'en'] as const satisfies readonly Lang[];
export type SourceLang = (typeof SOURCE_LANGS)[number];

/** Langues cibles : la liste fermée de `@manga/shared` (fr et en recommandées, le reste en bêta). */
export type { TargetLanguageCode };
export { isTargetLanguage } from '@manga/shared';

const KNOWN: ReadonlySet<string> = new Set(['ja', 'ko', 'zh', 'en', 'fr']);

/** Étiquette de langue lue dans une sortie de modèle : sous-étiquette principale en minuscules (`zh-Hant` → `zh`) ; `und` si illisible. */
export function normalizeLangTag(raw: unknown): string {
  if (typeof raw !== 'string') return 'und';
  const primary = raw.trim().toLowerCase().split(/[-_]/)[0] ?? '';
  return /^[a-z]{2,3}$/.test(primary) ? primary : 'und';
}

/** Langue prise en charge (liste de `@manga/shared`) pour une étiquette, ou undefined (langue inconnue : acceptée mais sans traitement dédié). */
export function toKnownLang(tag: string): Lang | undefined {
  return KNOWN.has(tag) ? (tag as Lang) : undefined;
}

/**
 * Langue probable d'après l'écriture, quand le modèle ne la dit pas ou en donne une hors liste. Idéogrammes seuls : japonais ou chinois, on ne
 * peut pas trancher ; ponctuation seule : rien. `undefined` dans ces deux cas.
 */
export function langFromScript(text: string): SourceLang | undefined {
  if (/\p{Script=Hangul}/u.test(text)) return 'ko';
  if (/[\p{Script=Hiragana}\p{Script=Katakana}]/u.test(text)) return 'ja';
  if (/\p{Script=Han}/u.test(text)) return undefined;
  return /\p{Script=Latin}/u.test(text) ? 'en' : undefined;
}

/** Vrai si l'étiquette détectée est la langue cible (même sous-étiquette principale) : rien à traduire. */
export function isTargetLangTag(tag: string | undefined, target: string): boolean {
  return tag !== undefined && tag !== 'und' && tag === normalizeLangTag(target);
}
