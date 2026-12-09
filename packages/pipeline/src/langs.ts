import type { LANGS, TargetLanguageCode } from '@manga/shared';

export type Lang = (typeof LANGS)[number];

/** Langues sources prises en charge par l'OCR en v1. */
export const SOURCE_LANGS = ['ja', 'ko', 'zh', 'en'] as const satisfies readonly Lang[];
export type SourceLang = (typeof SOURCE_LANGS)[number];

/** Langues cibles : la liste fermée de `@manga/shared` (fr et en recommandées, le reste en bêta). */
export type { TargetLanguageCode };
export { isTargetLanguage } from '@manga/shared';
