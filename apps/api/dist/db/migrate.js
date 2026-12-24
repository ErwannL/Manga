import pg from 'pg';
import { selectMigrationUrl } from './connection.js';
import { applyMigrations } from './migrations.js';
/**
 * Applique les fichiers migrations/*.sql dans l'ordre, une seule fois chacun.
 * Utilise `DATABASE_URL_DIRECT` (connexion directe Neon) si présente, sinon `DATABASE_URL`.
 */
async function main() {
    const url = selectMigrationUrl(process.env);
    if (!url)
        throw new Error('DATABASE_URL (ou DATABASE_URL_DIRECT) est requis pour migrer');
    const client = new pg.Client({ connectionString: url });
    await client.connect();
    try {
        await applyMigrations(client);
    }
    finally {
        await client.end();
    }
}
main().catch((err) => {
    console.error(err);
    process.exit(1);
});
//# sourceMappingURL=migrate.js.map