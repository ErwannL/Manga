import { describe, expect, it } from 'vitest';
import type { Pool } from 'pg';
import { PostgresSeriesMemoryStore, migrateSeriesMemory, type Queryable } from '../src/index.js';

/** Faux client : enregistre les requêtes ; aucune base réelle requise. */
function fakeDb(rows: Array<Record<string, unknown>> = []): Queryable & { calls: Array<{ text: string; values: unknown[] | undefined }> } {
  const calls: Array<{ text: string; values: unknown[] | undefined }> = [];
  return {
    calls,
    query(text, values) {
      calls.push({ text, values });
      return Promise.resolve({ rows, rowCount: rows.length });
    },
  };
}

describe('PostgresSeriesMemoryStore', () => {
  it('accepte un pg.Pool (compatibilité de type)', () => {
    const useIt = (pool: Pool): PostgresSeriesMemoryStore => new PostgresSeriesMemoryStore(pool as unknown as Queryable);
    expect(typeof useIt).toBe('function');
  });

  it('passe toutes les valeurs en paramètres, jamais concaténées dans le SQL', async () => {
    const evil = "x'); DROP TABLE sm_glossary; --";
    const db = fakeDb([{ data: { id: 'g', seriesId: 's', sourceTerm: evil, translations: { fr: 'a' }, category: 'other', locked: false, avoid: {} } }]);
    const store = new PostgresSeriesMemoryStore(db);
    await store.upsertGlossaryEntry({ id: 'g', seriesId: 's', sourceTerm: evil, translations: { fr: 'a' } });
    await store.listGlossary(evil);
    await store.deleteGlossaryEntry(evil, evil);
    for (const c of db.calls) {
      expect(c.text).not.toContain('DROP TABLE');
      expect(c.values?.length).toBeGreaterThan(0);
      expect(c.text).toMatch(/\$1/);
    }
    expect(db.calls[0]?.values).toContain('x\'); drop table sm_glossary; --');
  });

  it('migrate exécute le fichier SQL', async () => {
    const db = fakeDb();
    await migrateSeriesMemory(db);
    expect(db.calls[0]?.text).toContain('CREATE TABLE IF NOT EXISTS sm_glossary');
  });
});
