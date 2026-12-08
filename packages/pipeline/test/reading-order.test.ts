import { describe, expect, it } from 'vitest';
import { readingDirectionFor, sortReadingOrder } from '../src/reading-order.js';
import type { Bubble } from '../src/types.js';

const bub = (id: string, x: number, y: number, w = 100, h = 100): Bubble => ({
  id,
  bbox: { x, y, width: w, height: h },
  readingOrder: -1,
});

// Deux rangées : haut (A droite, B gauche), bas (C droite, D gauche).
const grid = [bub('D', 0, 500), bub('A', 500, 0), bub('C', 500, 510), bub('B', 0, 10)];

describe('sortReadingOrder', () => {
  it('rtl : haut→bas, droite→gauche dans une rangée', () => {
    const sorted = sortReadingOrder(grid, 'rtl');
    expect(sorted.map((b) => b.id)).toEqual(['A', 'B', 'C', 'D']);
    expect(sorted.map((b) => b.readingOrder)).toEqual([0, 1, 2, 3]);
  });

  it('ltr : haut→bas, gauche→droite', () => {
    expect(sortReadingOrder(grid, 'ltr').map((b) => b.id)).toEqual(['B', 'A', 'D', 'C']);
  });

  it('ne modifie pas l\'entrée et reste déterministe', () => {
    const before = JSON.stringify(grid);
    const a = sortReadingOrder(grid, 'rtl');
    expect(JSON.stringify(grid)).toBe(before);
    expect(sortReadingOrder([...grid].reverse(), 'rtl')).toEqual(a);
  });

  it('une bulle décalée verticalement reste dans sa rangée', () => {
    const sorted = sortReadingOrder([bub('L', 0, 40), bub('R', 500, 0)], 'rtl');
    expect(sorted.map((b) => b.id)).toEqual(['R', 'L']);
  });
});

describe('readingDirectionFor', () => {
  it('défauts par langue et surcharge', () => {
    expect(readingDirectionFor('ja')).toBe('rtl');
    expect(readingDirectionFor('ko')).toBe('ltr');
    expect(readingDirectionFor('zh')).toBe('ltr');
    expect(readingDirectionFor('ja', { ja: 'ltr' })).toBe('ltr');
    expect(readingDirectionFor('zh', { zh: 'rtl' })).toBe('rtl');
  });
});
