import { type Character, type CharacterInput, type GlossaryEntry, type GlossaryEntryInput, type RecurringExpression, type RecurringExpressionInput, type Series } from './model.js';
/** Entrée sans `id` : générée si absente. */
type WithOptionalId<T extends {
    id: string;
}> = Omit<T, 'id'> & {
    id?: string;
};
export type SeriesInput = WithOptionalId<Series>;
/** Stockage de la mémoire de série. Toutes les opérations sont limitées à une série. */
export interface SeriesMemoryStore {
    upsertSeries(input: SeriesInput): Promise<Series>;
    getSeries(id: string): Promise<Series | undefined>;
    listSeries(): Promise<Series[]>;
    /** Supprime la série et toutes ses entrées. */
    deleteSeries(id: string): Promise<boolean>;
    upsertCharacter(input: WithOptionalId<CharacterInput> & {
        id?: string;
    }): Promise<Character>;
    listCharacters(seriesId: string): Promise<Character[]>;
    deleteCharacter(seriesId: string, id: string): Promise<boolean>;
    /** Un terme source est unique par série (insensible à la casse) : le réinsérer met l'entrée à jour. */
    upsertGlossaryEntry(input: WithOptionalId<GlossaryEntryInput> & {
        id?: string;
    }): Promise<GlossaryEntry>;
    listGlossary(seriesId: string): Promise<GlossaryEntry[]>;
    deleteGlossaryEntry(seriesId: string, id: string): Promise<boolean>;
    upsertExpression(input: WithOptionalId<RecurringExpressionInput> & {
        id?: string;
    }): Promise<RecurringExpression>;
    listExpressions(seriesId: string): Promise<RecurringExpression[]>;
    deleteExpression(seriesId: string, id: string): Promise<boolean>;
}
export declare const termKey: (term: string) => string;
/** Valide une entrée et lui attribue un id. */
export declare function parseSeries(input: SeriesInput): Series;
export declare function parseCharacter(input: WithOptionalId<CharacterInput>): Character;
export declare function parseGlossaryEntry(input: WithOptionalId<GlossaryEntryInput>): GlossaryEntry;
export declare function parseExpression(input: WithOptionalId<RecurringExpressionInput>): RecurringExpression;
/** Implémentation en mémoire (tests, usage local). */
export declare class InMemorySeriesMemoryStore implements SeriesMemoryStore {
    private readonly series;
    private readonly characters;
    private readonly glossary;
    private readonly expressions;
    private requireSeries;
    upsertSeries(input: SeriesInput): Promise<Series>;
    getSeries(id: string): Promise<Series | undefined>;
    listSeries(): Promise<Series[]>;
    deleteSeries(id: string): Promise<boolean>;
    upsertCharacter(input: WithOptionalId<CharacterInput>): Promise<Character>;
    listCharacters(seriesId: string): Promise<Character[]>;
    deleteCharacter(seriesId: string, id: string): Promise<boolean>;
    upsertGlossaryEntry(input: WithOptionalId<GlossaryEntryInput>): Promise<GlossaryEntry>;
    listGlossary(seriesId: string): Promise<GlossaryEntry[]>;
    deleteGlossaryEntry(seriesId: string, id: string): Promise<boolean>;
    upsertExpression(input: WithOptionalId<RecurringExpressionInput>): Promise<RecurringExpression>;
    listExpressions(seriesId: string): Promise<RecurringExpression[]>;
    deleteExpression(seriesId: string, id: string): Promise<boolean>;
}
export {};
