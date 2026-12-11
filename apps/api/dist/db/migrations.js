import { readdir, readFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import path from 'node:path';
import { migrateSeriesMemory } from '@manga/series-memory';
export const MIGRATIONS_DIR = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../migrations');
/** Applique les fichiers migrations/*.sql dans l'ordre, une seule fois chacun (idempotent). */
export async function applyMigrations(client, log = console.log, dir = MIGRATIONS_DIR) {
    const files = (await readdir(dir)).filter((f) => f.endsWith('.sql')).sort();
    await client.query('CREATE TABLE IF NOT EXISTS schema_migrations (name text PRIMARY KEY, applied_at timestamptz NOT NULL DEFAULT now())');
    // Tables sm_* de la mémoire de série (idempotent) : requises par les clés étrangères de 002+.
    await migrateSeriesMemory(client);
    const applied = [];
    for (const file of files) {
        const done = await client.query('SELECT 1 FROM schema_migrations WHERE name = $1', [file]);
        if (done.rowCount)
            continue;
        const sql = await readFile(path.join(dir, file), 'utf8');
        await client.query('BEGIN');
        try {
            await client.query(sql);
            await client.query('INSERT INTO schema_migrations (name) VALUES ($1)', [file]);
            await client.query('COMMIT');
            log(`migration appliquée : ${file}`);
            applied.push(file);
        }
        catch (err) {
            await client.query('ROLLBACK');
            throw err;
        }
    }
    return applied;
}
//# sourceMappingURL=migrations.js.map