import { z } from 'zod';
/** Code de langue libre (ex. `ja`, `fr`) : le cœur ne dépend d'aucune liste de langues. */
export declare const LangCode: z.ZodString;
export declare const SeriesSchema: z.ZodObject<{
    id: z.ZodString;
    name: z.ZodString;
    sourceLang: z.ZodOptional<z.ZodString>;
    description: z.ZodOptional<z.ZodString>;
}, z.core.$strip>;
export type Series = z.infer<typeof SeriesSchema>;
export declare const CharacterSchema: z.ZodObject<{
    id: z.ZodString;
    seriesId: z.ZodString;
    sourceName: z.ZodString;
    names: z.ZodDefault<z.ZodRecord<z.ZodString, z.ZodString>>;
    aliases: z.ZodDefault<z.ZodArray<z.ZodString>>;
    gender: z.ZodOptional<z.ZodEnum<{
        unknown: "unknown";
        male: "male";
        female: "female";
        other: "other";
    }>>;
    pronouns: z.ZodOptional<z.ZodString>;
    register: z.ZodOptional<z.ZodEnum<{
        tutoiement: "tutoiement";
        vouvoiement: "vouvoiement";
        mixed: "mixed";
    }>>;
    verbalTics: z.ZodDefault<z.ZodArray<z.ZodString>>;
    notes: z.ZodOptional<z.ZodString>;
}, z.core.$strip>;
export type Character = z.infer<typeof CharacterSchema>;
export type CharacterInput = z.input<typeof CharacterSchema>;
export declare const GLOSSARY_CATEGORIES: readonly ["character", "place", "technique", "item", "organization", "honorific", "other"];
export declare const GlossaryEntrySchema: z.ZodObject<{
    id: z.ZodString;
    seriesId: z.ZodString;
    sourceTerm: z.ZodString;
    translations: z.ZodRecord<z.ZodString, z.ZodString>;
    category: z.ZodDefault<z.ZodEnum<{
        other: "other";
        character: "character";
        place: "place";
        technique: "technique";
        item: "item";
        organization: "organization";
        honorific: "honorific";
    }>>;
    locked: z.ZodDefault<z.ZodBoolean>;
    avoid: z.ZodDefault<z.ZodRecord<z.ZodString, z.ZodArray<z.ZodString>>>;
    notes: z.ZodOptional<z.ZodString>;
}, z.core.$strip>;
export type GlossaryEntry = z.infer<typeof GlossaryEntrySchema>;
export type GlossaryEntryInput = z.input<typeof GlossaryEntrySchema>;
export declare const RecurringExpressionSchema: z.ZodObject<{
    id: z.ZodString;
    seriesId: z.ZodString;
    source: z.ZodString;
    renderings: z.ZodRecord<z.ZodString, z.ZodString>;
    examples: z.ZodDefault<z.ZodArray<z.ZodString>>;
}, z.core.$strip>;
export type RecurringExpression = z.infer<typeof RecurringExpressionSchema>;
export type RecurringExpressionInput = z.input<typeof RecurringExpressionSchema>;
