import { z } from 'zod';

/** Code de langue libre (ex. `ja`, `fr`) : le cœur ne dépend d'aucune liste de langues. */
export const LangCode = z.string().trim().min(2).max(16);

const LangMap = z.record(LangCode, z.string().trim().min(1));

export const SeriesSchema = z.object({
  id: z.string().min(1),
  name: z.string().trim().min(1),
  sourceLang: LangCode.optional(),
  description: z.string().optional(),
});
export type Series = z.infer<typeof SeriesSchema>;

export const CharacterSchema = z.object({
  id: z.string().min(1),
  seriesId: z.string().min(1),
  /** Nom dans la langue source. */
  sourceName: z.string().trim().min(1),
  /** Nom traduit, par langue cible. */
  names: LangMap.default({}),
  /** Autres façons de désigner le personnage dans le texte source (surnoms, titres). */
  aliases: z.array(z.string().trim().min(1)).default([]),
  gender: z.enum(['male', 'female', 'other', 'unknown']).optional(),
  pronouns: z.string().optional(),
  /** Registre de langage utilisé par le personnage. */
  register: z.enum(['tutoiement', 'vouvoiement', 'mixed']).optional(),
  /** Tics verbaux, expressions favorites. */
  verbalTics: z.array(z.string()).default([]),
  notes: z.string().optional(),
});
export type Character = z.infer<typeof CharacterSchema>;
export type CharacterInput = z.input<typeof CharacterSchema>;

export const GLOSSARY_CATEGORIES = ['character', 'place', 'technique', 'item', 'organization', 'honorific', 'other'] as const;

export const GlossaryEntrySchema = z.object({
  id: z.string().min(1),
  seriesId: z.string().min(1),
  sourceTerm: z.string().trim().min(1),
  /** Traduction imposée, par langue cible. */
  translations: LangMap,
  category: z.enum(GLOSSARY_CATEGORIES).default('other'),
  /** Verrouillé : écart interdit, corrigé automatiquement par le vérificateur. */
  locked: z.boolean().default(false),
  /** Rendus déjà vus à proscrire, par langue cible (permet la correction par remplacement). */
  avoid: z.record(LangCode, z.array(z.string().trim().min(1))).default({}),
  notes: z.string().optional(),
});
export type GlossaryEntry = z.infer<typeof GlossaryEntrySchema>;
export type GlossaryEntryInput = z.input<typeof GlossaryEntrySchema>;

export const RecurringExpressionSchema = z.object({
  id: z.string().min(1),
  seriesId: z.string().min(1),
  source: z.string().trim().min(1),
  /** Rendu choisi, par langue cible. */
  renderings: LangMap,
  examples: z.array(z.string()).default([]),
});
export type RecurringExpression = z.infer<typeof RecurringExpressionSchema>;
export type RecurringExpressionInput = z.input<typeof RecurringExpressionSchema>;
