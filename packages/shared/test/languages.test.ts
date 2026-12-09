import { describe, expect, it } from 'vitest';
import { TARGET_LANGUAGES } from '../src/languages.js';

describe('TARGET_LANGUAGES', () => {
  it('has unique codes', () => {
    const codes = TARGET_LANGUAGES.map((l) => l.code);
    expect(new Set(codes).size).toBe(codes.length);
  });

  it('uses well-formed BCP-47 codes', () => {
    for (const { code } of TARGET_LANGUAGES) {
      expect(code).toMatch(/^[a-z]{2,3}(-[A-Z][a-z]{3}|-[A-Z]{2})?$/);
    }
  });

  it('has non-empty French and native names', () => {
    for (const l of TARGET_LANGUAGES) {
      expect(l.labelFr.trim()).not.toBe('');
      expect(l.label.trim()).not.toBe('');
    }
  });

  it('recommends exactly fr and en', () => {
    const recommended = TARGET_LANGUAGES.filter((l) => l.tier === 'recommended').map((l) => l.code);
    expect([...recommended].sort()).toEqual(['en', 'fr']);
  });
});
