import { randomUUID } from 'node:crypto';
import {
  CharacterSchema,
  GlossaryEntrySchema,
  RecurringExpressionSchema,
  SeriesSchema,
  type Character,
  type CharacterInput,
  type GlossaryEntry,
  type GlossaryEntryInput,
  type RecurringExpression,
  type RecurringExpressionInput,
  type Series,
} from './model.js';

/** Entrée sans `id` : générée si absente. */
type WithOptionalId<T extends { id: string }> = Omit<T, 'id'> & { id?: string };

export type SeriesInput = WithOptionalId<Series>;

/** Stockage de la mémoire de série. Toutes les opérations sont limitées à une série. */
export interface SeriesMemoryStore {
  upsertSeries(input: SeriesInput): Promise<Series>;
  getSeries(id: string): Promise<Series | undefined>;
  listSeries(): Promise<Series[]>;
  /** Supprime la série et toutes ses entrées. */
  deleteSeries(id: string): Promise<boolean>;

  upsertCharacter(input: WithOptionalId<CharacterInput> & { id?: string }): Promise<Character>;
  listCharacters(seriesId: string): Promise<Character[]>;
  deleteCharacter(seriesId: string, id: string): Promise<boolean>;

  /** Un terme source est unique par série (insensible à la casse) : le réinsérer met l'entrée à jour. */
  upsertGlossaryEntry(input: WithOptionalId<GlossaryEntryInput> & { id?: string }): Promise<GlossaryEntry>;
  listGlossary(seriesId: string): Promise<GlossaryEntry[]>;
  deleteGlossaryEntry(seriesId: string, id: string): Promise<boolean>;

  upsertExpression(input: WithOptionalId<RecurringExpressionInput> & { id?: string }): Promise<RecurringExpression>;
  listExpressions(seriesId: string): Promise<RecurringExpression[]>;
  deleteExpression(seriesId: string, id: string): Promise<boolean>;
}

export const termKey = (term: string): string => term.trim().toLowerCase();

/** Valide une entrée et lui attribue un id. */
export function parseSeries(input: SeriesInput): Series {
  return SeriesSchema.parse({ ...input, id: input.id ?? randomUUID() });
}
export function parseCharacter(input: WithOptionalId<CharacterInput>): Character {
  return CharacterSchema.parse({ ...input, id: input.id ?? randomUUID() });
}
export function parseGlossaryEntry(input: WithOptionalId<GlossaryEntryInput>): GlossaryEntry {
  return GlossaryEntrySchema.parse({ ...input, id: input.id ?? randomUUID() });
}
export function parseExpression(input: WithOptionalId<RecurringExpressionInput>): RecurringExpression {
  return RecurringExpressionSchema.parse({ ...input, id: input.id ?? randomUUID() });
}

/** Implémentation en mémoire (tests, usage local). */
export class InMemorySeriesMemoryStore implements SeriesMemoryStore {
  private readonly series = new Map<string, Series>();
  private readonly characters = new Map<string, Character>();
  private readonly glossary = new Map<string, GlossaryEntry>();
  private readonly expressions = new Map<string, RecurringExpression>();

  private requireSeries(seriesId: string): void {
    if (!this.series.has(seriesId)) throw new Error(`Série inconnue : ${seriesId}`);
  }

  async upsertSeries(input: SeriesInput): Promise<Series> {
    const s = parseSeries(input);
    this.series.set(s.id, s);
    return s;
  }
  async getSeries(id: string): Promise<Series | undefined> {
    return this.series.get(id);
  }
  async listSeries(): Promise<Series[]> {
    return [...this.series.values()];
  }
  async deleteSeries(id: string): Promise<boolean> {
    const existed = this.series.delete(id);
    for (const map of [this.characters, this.glossary, this.expressions] as Array<Map<string, { seriesId: string }>>) {
      for (const [key, v] of map) if (v.seriesId === id) map.delete(key);
    }
    return existed;
  }

  async upsertCharacter(input: WithOptionalId<CharacterInput>): Promise<Character> {
    const c = parseCharacter(input);
    this.requireSeries(c.seriesId);
    this.characters.set(c.id, c);
    return c;
  }
  async listCharacters(seriesId: string): Promise<Character[]> {
    return [...this.characters.values()].filter((c) => c.seriesId === seriesId);
  }
  async deleteCharacter(seriesId: string, id: string): Promise<boolean> {
    const c = this.characters.get(id);
    return c?.seriesId === seriesId && this.characters.delete(id);
  }

  async upsertGlossaryEntry(input: WithOptionalId<GlossaryEntryInput>): Promise<GlossaryEntry> {
    const parsed = parseGlossaryEntry(input);
    this.requireSeries(parsed.seriesId);
    const key = termKey(parsed.sourceTerm);
    // Même terme dans la série : on met à jour l'entrée existante (id conservé).
    const existing = [...this.glossary.values()].find(
      (g) => g.seriesId === parsed.seriesId && termKey(g.sourceTerm) === key && g.id !== parsed.id,
    );
    const entry = existing ? { ...parsed, id: existing.id } : parsed;
    this.glossary.set(entry.id, entry);
    return entry;
  }
  async listGlossary(seriesId: string): Promise<GlossaryEntry[]> {
    return [...this.glossary.values()].filter((g) => g.seriesId === seriesId);
  }
  async deleteGlossaryEntry(seriesId: string, id: string): Promise<boolean> {
    const g = this.glossary.get(id);
    return g?.seriesId === seriesId && this.glossary.delete(id);
  }

  async upsertExpression(input: WithOptionalId<RecurringExpressionInput>): Promise<RecurringExpression> {
    const e = parseExpression(input);
    this.requireSeries(e.seriesId);
    this.expressions.set(e.id, e);
    return e;
  }
  async listExpressions(seriesId: string): Promise<RecurringExpression[]> {
    return [...this.expressions.values()].filter((e) => e.seriesId === seriesId);
  }
  async deleteExpression(seriesId: string, id: string): Promise<boolean> {
    const e = this.expressions.get(id);
    return e?.seriesId === seriesId && this.expressions.delete(id);
  }
}
