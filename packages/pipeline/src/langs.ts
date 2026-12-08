import type { LANGS } from '@manga/shared';

export type Lang = (typeof LANGS)[number];

/** Langues sources prises en charge par l'OCR en v1. */
export const SOURCE_LANGS = ['ja', 'ko', 'zh', 'en'] as const satisfies readonly Lang[];
export type SourceLang = (typeof SOURCE_LANGS)[number];

export const TARGET_LANGS = ['fr', 'en'] as const;
