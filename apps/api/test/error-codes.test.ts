import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { API_ERROR_CODES } from '@manga/shared';

const srcDir = join(import.meta.dirname, '..', 'src');

function sourceFiles(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const path = join(dir, name);
    return statSync(path).isDirectory() ? sourceFiles(path) : path.endsWith('.ts') ? [path] : [];
  });
}

describe('codes d’erreur de l’API', () => {
  it('tout code émis par le serveur figure dans la liste partagée (donc traduit côté clients)', () => {
    const emitted = new Set<string>();
    for (const file of sourceFiles(srcDir)) {
      const text = readFileSync(file, 'utf8');
      for (const m of text.matchAll(/new AppError\(\s*\d{3},\s*'([A-Z_]+)'/g)) emitted.add(m[1] ?? '');
      for (const m of text.matchAll(/error: '([A-Z_]+)'/g)) emitted.add(m[1] ?? '');
    }
    expect(emitted.size).toBeGreaterThan(20);
    const known = new Set<string>(API_ERROR_CODES);
    expect([...emitted].filter((c) => !known.has(c))).toEqual([]);
  });

  it('la liste ne contient pas de doublon', () => {
    expect(new Set(API_ERROR_CODES).size).toBe(API_ERROR_CODES.length);
  });
});
