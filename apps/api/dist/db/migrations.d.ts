/** Sous-ensemble de `pg.Client` nécessaire aux migrations. */
export interface MigrationClient {
    query(text: string, values?: unknown[]): Promise<{
        rows: Array<Record<string, unknown>>;
        rowCount: number | null;
    }>;
}
export declare const MIGRATIONS_DIR: string;
/** Applique les fichiers migrations/*.sql dans l'ordre, une seule fois chacun (idempotent). */
export declare function applyMigrations(client: MigrationClient, log?: (message: string) => void, dir?: string): Promise<string[]>;
