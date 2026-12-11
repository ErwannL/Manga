import type { LANGS, TargetLanguageCode } from '@manga/shared';
export type Lang = (typeof LANGS)[number];
/** Langues sources prises en charge par l'OCR en v1. */
export declare const SOURCE_LANGS: readonly ["ja", "ko", "zh", "en"];
export type SourceLang = (typeof SOURCE_LANGS)[number];
/** Langues cibles : la liste fermée de `@manga/shared` (fr et en recommandées, le reste en bêta). */
export type { TargetLanguageCode };
export { isTargetLanguage } from '@manga/shared';
/** Étiquette de langue lue dans une sortie de modèle : sous-étiquette principale en minuscules (`zh-Hant` → `zh`) ; `und` si illisible. */
export declare function normalizeLangTag(raw: unknown): string;
/** Langue prise en charge (liste de `@manga/shared`) pour une étiquette, ou undefined (langue inconnue : acceptée mais sans traitement dédié). */
export declare function toKnownLang(tag: string): Lang | undefined;
/** Vrai si l'étiquette détectée est la langue cible (même sous-étiquette principale) : rien à traduire. */
export declare function isTargetLangTag(tag: string | undefined, target: string): boolean;
