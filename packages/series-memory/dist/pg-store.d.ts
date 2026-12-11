import { type Character, type GlossaryEntry, type RecurringExpression, type Series } from './model.js';
import { type SeriesInput, type SeriesMemoryStore } from './store.js';
/** Sous-ensemble de `pg.Pool` / `pg.Client` utilisé par le store (requêtes toujours paramétrées). */
export interface Queryable {
    query(text: string, values?: unknown[]): Promise<{
        rows: Array<Record<string, unknown>>;
        rowCount: number | null;
    }>;
}
/** Applique la migration (idempotente). À appeler au démarrage ou depuis un outil de migration. */
export declare function migrateSeriesMemory(db: Queryable): Promise<void>;
/** Chemin du fichier SQL, pour les outils de migration externes. */
export declare const SERIES_MEMORY_MIGRATION_PATH: string;
export declare class PostgresSeriesMemoryStore implements SeriesMemoryStore {
    private readonly db;
    constructor(db: Queryable);
    upsertSeries(input: SeriesInput): Promise<Series>;
    getSeries(id: string): Promise<Series | undefined>;
    listSeries(): Promise<Series[]>;
    deleteSeries(id: string): Promise<boolean>;
    upsertCharacter(input: Parameters<SeriesMemoryStore['upsertCharacter']>[0]): Promise<Character>;
    listCharacters(seriesId: string): Promise<Character[]>;
    deleteCharacter(seriesId: string, id: string): Promise<boolean>;
    upsertGlossaryEntry(input: Parameters<SeriesMemoryStore['upsertGlossaryEntry']>[0]): Promise<GlossaryEntry>;
    listGlossary(seriesId: string): Promise<GlossaryEntry[]>;
    deleteGlossaryEntry(seriesId: string, id: string): Promise<boolean>;
    upsertExpression(input: Parameters<SeriesMemoryStore['upsertExpression']>[0]): Promise<RecurringExpression>;
    listExpressions(seriesId: string): Promise<RecurringExpression[]>;
    deleteExpression(seriesId: string, id: string): Promise<boolean>;
}
