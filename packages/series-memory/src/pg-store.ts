import { readFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import {
  CharacterSchema,
  GlossaryEntrySchema,
  RecurringExpressionSchema,
  SeriesSchema,
  type Character,
  type GlossaryEntry,
  type RecurringExpression,
  type Series,
} from './model.js';
import {
  parseCharacter,
  parseExpression,
  parseGlossaryEntry,
  parseSeries,
  termKey,
  type SeriesInput,
  type SeriesMemoryStore,
} from './store.js';

/** Sous-ensemble de `pg.Pool` / `pg.Client` utilisé par le store (requêtes toujours paramétrées). */
export interface Queryable {
  query(text: string, values?: unknown[]): Promise<{ rows: Array<Record<string, unknown>>; rowCount: number | null }>;
}

const MIGRATION_FILE = new URL('../migrations/001_series_memory.sql', import.meta.url);

/** Applique la migration (idempotente). À appeler au démarrage ou depuis un outil de migration. */
export async function migrateSeriesMemory(db: Queryable): Promise<void> {
  const sql = await readFile(fileURLToPath(MIGRATION_FILE), 'utf8');
  await db.query(sql);
}

/** Chemin du fichier SQL, pour les outils de migration externes. */
export const SERIES_MEMORY_MIGRATION_PATH = fileURLToPath(MIGRATION_FILE);

export class PostgresSeriesMemoryStore implements SeriesMemoryStore {
  constructor(private readonly db: Queryable) {}

  async upsertSeries(input: SeriesInput): Promise<Series> {
    const s = parseSeries(input);
    await this.db.query(
      `INSERT INTO sm_series (id, name, source_lang, description) VALUES ($1, $2, $3, $4)
       ON CONFLICT (id) DO UPDATE SET name = EXCLUDED.name, source_lang = EXCLUDED.source_lang, description = EXCLUDED.description`,
      [s.id, s.name, s.sourceLang ?? null, s.description ?? null],
    );
    return s;
  }

  async getSeries(id: string): Promise<Series | undefined> {
    const { rows } = await this.db.query('SELECT id, name, source_lang, description FROM sm_series WHERE id = $1', [id]);
    return rows[0] ? seriesFromRow(rows[0]) : undefined;
  }

  async listSeries(): Promise<Series[]> {
    const { rows } = await this.db.query('SELECT id, name, source_lang, description FROM sm_series ORDER BY created_at, id');
    return rows.map(seriesFromRow);
  }

  async deleteSeries(id: string): Promise<boolean> {
    const r = await this.db.query('DELETE FROM sm_series WHERE id = $1', [id]);
    return (r.rowCount ?? 0) > 0;
  }

  async upsertCharacter(input: Parameters<SeriesMemoryStore['upsertCharacter']>[0]): Promise<Character> {
    const c = parseCharacter(input);
    const r = await this.db.query(
      `INSERT INTO sm_characters (id, series_id, data) VALUES ($1, $2, $3::jsonb)
       ON CONFLICT (id) DO UPDATE SET data = EXCLUDED.data, updated_at = now() WHERE sm_characters.series_id = EXCLUDED.series_id
       RETURNING id`,
      [c.id, c.seriesId, JSON.stringify(c)],
    );
    // Aucune ligne : l'id appartient à une autre série (garde du WHERE) — ne pas prétendre avoir enregistré.
    if (!r.rows[0]) throw new Error(`personnage ${c.id} : id déjà utilisé par une autre série`);
    return c;
  }

  async listCharacters(seriesId: string): Promise<Character[]> {
    const { rows } = await this.db.query('SELECT data FROM sm_characters WHERE series_id = $1 ORDER BY updated_at, id', [seriesId]);
    return rows.map((r) => CharacterSchema.parse(r.data));
  }

  async deleteCharacter(seriesId: string, id: string): Promise<boolean> {
    const r = await this.db.query('DELETE FROM sm_characters WHERE series_id = $1 AND id = $2', [seriesId, id]);
    return (r.rowCount ?? 0) > 0;
  }

  async upsertGlossaryEntry(input: Parameters<SeriesMemoryStore['upsertGlossaryEntry']>[0]): Promise<GlossaryEntry> {
    const g = parseGlossaryEntry(input);
    const key = termKey(g.sourceTerm);
    // 1) mise à jour de l'entrée portant cet id (le terme peut avoir changé).
    const updated = await this.db.query(
      'UPDATE sm_glossary SET term_key = $3, data = $4::jsonb, updated_at = now() WHERE id = $1 AND series_id = $2 RETURNING data',
      [g.id, g.seriesId, key, JSON.stringify(g)],
    );
    if (updated.rows[0]) return GlossaryEntrySchema.parse(updated.rows[0].data);
    // 2) insertion ; si le terme existe déjà dans la série, l'entrée existante est mise à jour (id conservé).
    const { rows } = await this.db.query(
      `INSERT INTO sm_glossary (id, series_id, term_key, data) VALUES ($1, $2, $3, $4::jsonb)
       ON CONFLICT (series_id, term_key) DO UPDATE
         SET data = jsonb_set(EXCLUDED.data, '{id}', to_jsonb(sm_glossary.id)), updated_at = now()
       RETURNING data`,
      [g.id, g.seriesId, key, JSON.stringify(g)],
    );
    return GlossaryEntrySchema.parse(rows[0]?.data);
  }

  async listGlossary(seriesId: string): Promise<GlossaryEntry[]> {
    const { rows } = await this.db.query('SELECT data FROM sm_glossary WHERE series_id = $1 ORDER BY updated_at, id', [seriesId]);
    return rows.map((r) => GlossaryEntrySchema.parse(r.data));
  }

  async deleteGlossaryEntry(seriesId: string, id: string): Promise<boolean> {
    const r = await this.db.query('DELETE FROM sm_glossary WHERE series_id = $1 AND id = $2', [seriesId, id]);
    return (r.rowCount ?? 0) > 0;
  }

  async upsertExpression(input: Parameters<SeriesMemoryStore['upsertExpression']>[0]): Promise<RecurringExpression> {
    const e = parseExpression(input);
    const r = await this.db.query(
      `INSERT INTO sm_expressions (id, series_id, data) VALUES ($1, $2, $3::jsonb)
       ON CONFLICT (id) DO UPDATE SET data = EXCLUDED.data, updated_at = now() WHERE sm_expressions.series_id = EXCLUDED.series_id
       RETURNING id`,
      [e.id, e.seriesId, JSON.stringify(e)],
    );
    if (!r.rows[0]) throw new Error(`expression ${e.id} : id déjà utilisé par une autre série`);
    return e;
  }

  async listExpressions(seriesId: string): Promise<RecurringExpression[]> {
    const { rows } = await this.db.query('SELECT data FROM sm_expressions WHERE series_id = $1 ORDER BY updated_at, id', [seriesId]);
    return rows.map((r) => RecurringExpressionSchema.parse(r.data));
  }

  async deleteExpression(seriesId: string, id: string): Promise<boolean> {
    const r = await this.db.query('DELETE FROM sm_expressions WHERE series_id = $1 AND id = $2', [seriesId, id]);
    return (r.rowCount ?? 0) > 0;
  }
}

function seriesFromRow(row: Record<string, unknown>): Series {
  return SeriesSchema.parse({
    id: row.id,
    name: row.name,
    ...(row.source_lang ? { sourceLang: row.source_lang } : {}),
    ...(row.description ? { description: row.description } : {}),
  });
}
