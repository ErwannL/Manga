import { randomUUID } from 'node:crypto';
import { CharacterSchema, GlossaryEntrySchema, RecurringExpressionSchema, SeriesSchema, } from './model.js';
export const termKey = (term) => term.trim().toLowerCase();
/** Valide une entrée et lui attribue un id. */
export function parseSeries(input) {
    return SeriesSchema.parse({ ...input, id: input.id ?? randomUUID() });
}
export function parseCharacter(input) {
    return CharacterSchema.parse({ ...input, id: input.id ?? randomUUID() });
}
export function parseGlossaryEntry(input) {
    return GlossaryEntrySchema.parse({ ...input, id: input.id ?? randomUUID() });
}
export function parseExpression(input) {
    return RecurringExpressionSchema.parse({ ...input, id: input.id ?? randomUUID() });
}
/** Implémentation en mémoire (tests, usage local). */
export class InMemorySeriesMemoryStore {
    series = new Map();
    characters = new Map();
    glossary = new Map();
    expressions = new Map();
    requireSeries(seriesId) {
        if (!this.series.has(seriesId))
            throw new Error(`Série inconnue : ${seriesId}`);
    }
    async upsertSeries(input) {
        const s = parseSeries(input);
        this.series.set(s.id, s);
        return s;
    }
    async getSeries(id) {
        return this.series.get(id);
    }
    async listSeries() {
        return [...this.series.values()];
    }
    async deleteSeries(id) {
        const existed = this.series.delete(id);
        for (const map of [this.characters, this.glossary, this.expressions]) {
            for (const [key, v] of map)
                if (v.seriesId === id)
                    map.delete(key);
        }
        return existed;
    }
    async upsertCharacter(input) {
        const c = parseCharacter(input);
        this.requireSeries(c.seriesId);
        this.characters.set(c.id, c);
        return c;
    }
    async listCharacters(seriesId) {
        return [...this.characters.values()].filter((c) => c.seriesId === seriesId);
    }
    async deleteCharacter(seriesId, id) {
        const c = this.characters.get(id);
        return c?.seriesId === seriesId && this.characters.delete(id);
    }
    async upsertGlossaryEntry(input) {
        const parsed = parseGlossaryEntry(input);
        this.requireSeries(parsed.seriesId);
        const key = termKey(parsed.sourceTerm);
        // Même terme dans la série : on met à jour l'entrée existante (id conservé).
        const existing = [...this.glossary.values()].find((g) => g.seriesId === parsed.seriesId && termKey(g.sourceTerm) === key && g.id !== parsed.id);
        const entry = existing ? { ...parsed, id: existing.id } : parsed;
        this.glossary.set(entry.id, entry);
        return entry;
    }
    async listGlossary(seriesId) {
        return [...this.glossary.values()].filter((g) => g.seriesId === seriesId);
    }
    async deleteGlossaryEntry(seriesId, id) {
        const g = this.glossary.get(id);
        return g?.seriesId === seriesId && this.glossary.delete(id);
    }
    async upsertExpression(input) {
        const e = parseExpression(input);
        this.requireSeries(e.seriesId);
        this.expressions.set(e.id, e);
        return e;
    }
    async listExpressions(seriesId) {
        return [...this.expressions.values()].filter((e) => e.seriesId === seriesId);
    }
    async deleteExpression(seriesId, id) {
        const e = this.expressions.get(id);
        return e?.seriesId === seriesId && this.expressions.delete(id);
    }
}
//# sourceMappingURL=store.js.map