import { randomBytes } from 'node:crypto';
import pg from 'pg';
import { afterAll, beforeAll, beforeEach } from 'vitest';
import { applyMigrations } from '../src/db/migrations.js';
import { createPostgresStore } from '../src/repositories/postgres.js';
import type { Store } from '../src/repositories/types.js';

/**
 * Setup exécuté pour chaque fichier de test : crée un schéma Postgres isolé, y applique les migrations
 * DEUX fois (idempotence), expose le store Postgres aux helpers (`makeStore`) et vide les tables entre tests.
 */
declare global {
  var __mangaTestStore: Store | undefined;
  var __mangaTestUrl: string | undefined;
}

const baseUrl = process.env['DATABASE_URL_TEST'];
if (!baseUrl) throw new Error('DATABASE_URL_TEST requis');

const schema = `it_${randomBytes(6).toString('hex')}`;
/** Même base, mais `search_path` forcé sur le schéma isolé pour chaque connexion. */
const schemaUrl = ((): string => {
  const u = new URL(baseUrl);
  u.searchParams.set('options', `-c search_path=${schema}`);
  return u.toString();
})();

let admin: pg.Client;

beforeAll(async () => {
  admin = new pg.Client({ connectionString: baseUrl });
  await admin.connect();
  await admin.query(`CREATE SCHEMA ${schema}`);
  const mig = new pg.Client({ connectionString: schemaUrl });
  await mig.connect();
  try {
    const first = await applyMigrations(mig, () => {});
    if (first.length === 0) throw new Error('aucune migration appliquée au premier passage');
    const second = await applyMigrations(mig, () => {});
    if (second.length !== 0) throw new Error(`migrations non idempotentes : ${second.join(', ')} rejouées`);
  } finally {
    await mig.end();
  }
  globalThis.__mangaTestUrl = schemaUrl;
  globalThis.__mangaTestStore = createPostgresStore(schemaUrl);
});

beforeEach(async () => {
  // CASCADE : sessions, quotas, coûts, séries (sm_*), propriétaires, pages de chapitre.
  await admin.query(`TRUNCATE ${schema}.users, ${schema}.sm_series, ${schema}.billing_events CASCADE`);
});

afterAll(async () => {
  await globalThis.__mangaTestStore?.close();
  globalThis.__mangaTestStore = undefined;
  await admin.query(`DROP SCHEMA IF EXISTS ${schema} CASCADE`);
  await admin.end();
});
