import { readFileSync, readdirSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import * as api from '../src/index.js';

const pkg = JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8')) as {
  version: string;
  exports: Record<string, unknown>;
  dependencies: Record<string, string>;
};

describe('API publique figée (1.x)', () => {
  it('exporte exactement ces valeurs (ajout = mineure, retrait = cassant, voir README)', () => {
    expect(Object.keys(api).sort()).toEqual(
      [
        'CharacterSchema',
        'ConsistencyChecker',
        'GLOSSARY_CATEGORIES',
        'GlossaryEntrySchema',
        'InMemorySeriesMemoryStore',
        'LangCode',
        'PostgresSeriesMemoryStore',
        'RecurringExpressionSchema',
        'SERIES_MEMORY_MIGRATION_PATH',
        'SeriesMemoryService',
        'SeriesSchema',
        'containsTerm',
        'findViolations',
        'migrateSeriesMemory',
        'parseCharacter',
        'parseExpression',
        'parseGlossaryEntry',
        'parseSeries',
        'replaceTerm',
        'termKey',
        'termRegex',
      ].sort(),
    );
  });

  it('a un seul point d’entrée et une version 1.x', () => {
    expect(Object.keys(pkg.exports)).toEqual(['.']);
    expect(pkg.version).toMatch(/^1\.\d+\.\d+$/);
  });

  it('ne dépend que de zod et pg, et aucun source n’importe Manga ni Fastify', () => {
    expect(Object.keys(pkg.dependencies).sort()).toEqual(['pg', 'zod']);
    const dir = new URL('../src/', import.meta.url);
    for (const file of readdirSync(dir)) {
      const code = readFileSync(new URL(file, dir), 'utf8');
      expect(code, file).not.toMatch(/from ['"](@manga\/|fastify|@fastify)/);
    }
  });
});
