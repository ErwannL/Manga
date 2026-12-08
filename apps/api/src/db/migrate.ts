import pg from 'pg';
import { applyMigrations } from './migrations.js';

/** Applique les fichiers migrations/*.sql dans l'ordre, une seule fois chacun. */
async function main(): Promise<void> {
  const url = process.env['DATABASE_URL'];
  if (!url) throw new Error('DATABASE_URL est requis pour migrer');
  const client = new pg.Client({ connectionString: url });
  await client.connect();
  try {
    await applyMigrations(client);
  } finally {
    await client.end();
  }
}

main().catch((err: unknown) => {
  console.error(err);
  process.exit(1);
});
