import { describe, expect, it } from 'vitest';
import { grayMorph } from '../src/glyph-refine.js';
import { dilate3, dilateDisk, distanceToZero, erodeDisk, fillHoles, floodComponent, floodOutside } from '../src/pixelops.js';
import { labelRuns } from '../src/runs.js';

// Les noyaux de calcul sont écrits pour la vitesse : chacun est comparé ici à sa définition, écrite naïvement, sur des masques tirés au
// hasard (graine fixe) de formes et de densités variées.

function random(seed: number): () => number {
  let a = seed;
  return () => {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

interface Case {
  name: string;
  w: number;
  h: number;
  mask: Uint8Array;
}

const cases: Case[] = [];
for (const [w, h] of [[1, 1], [1, 17], [23, 1], [2, 2], [31, 24], [40, 57]] as const)
  for (const density of [0, 0.02, 0.4, 0.75, 0.98, 1]) {
    const rand = random(w * 1000 + h * 10 + Math.round(density * 100));
    cases.push({ name: `${w}x${h} à ${density}`, w, h, mask: Uint8Array.from({ length: w * h }, () => (rand() < density ? 1 : 0)) });
  }
{
  // Grands aplats percés de rectangles : la forme des vraies bulles.
  const rand = random(7);
  const w = 60;
  const h = 48;
  const mask = new Uint8Array(w * h).fill(1);
  for (let k = 0; k < 9; k++) {
    const x0 = Math.floor(rand() * w);
    const y0 = Math.floor(rand() * h);
    for (let y = y0; y < Math.min(h, y0 + 9); y++) for (let x = x0; x < Math.min(w, x0 + 4); x++) mask[y * w + x] = 0;
  }
  cases.push({ name: 'aplat percé', w, h, mask });
}

const each = (w: number, h: number, value: (x: number, y: number) => number): number[] => {
  const out: number[] = [];
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) out.push(value(x, y));
  return out;
};

/** Distance au carré du plus proche pixel qui vérifie `hit`. */
function nearest(w: number, h: number, x: number, y: number, hit: (i: number) => boolean): number {
  let best = Infinity;
  for (let yy = 0; yy < h; yy++) for (let xx = 0; xx < w; xx++) if (hit(yy * w + xx)) best = Math.min(best, (xx - x) ** 2 + (yy - y) ** 2);
  return best;
}

/** Composantes (4 voisins), écrites au plus simple : numéro de composante par pixel, -1 hors du masque. */
function components(mask: Uint8Array, w: number, h: number): Int32Array {
  const id = new Int32Array(w * h).fill(-1);
  let next = 0;
  for (let i = 0; i < id.length; i++) {
    if (!mask[i] || id[i]! >= 0) continue;
    const queue = [i];
    id[i] = next;
    while (queue.length > 0) {
      const p = queue.pop()!;
      const x = p % w;
      for (const q of [x > 0 ? p - 1 : -1, x < w - 1 ? p + 1 : -1, p - w, p + w])
        if (q >= 0 && q < id.length && mask[q] && id[q]! < 0) {
          id[q] = next;
          queue.push(q);
        }
    }
    next++;
  }
  return id;
}

/** Même partition des pixels, quels que soient les numéros. */
function samePartition(a: ArrayLike<number>, b: ArrayLike<number>): boolean {
  const ab = new Map<number, number>();
  const ba = new Map<number, number>();
  for (let i = 0; i < a.length; i++) {
    const p = a[i]!;
    const q = b[i]!;
    if ((p < 0) !== (q < 0)) return false;
    if ((ab.get(p) ?? q) !== q || (ba.get(q) ?? p) !== p) return false;
    ab.set(p, q);
    ba.set(q, p);
  }
  return true;
}

describe('noyaux de calcul comparés à leur définition', () => {
  it.each(cases)('distance au vide : $name', ({ w, h, mask }) => {
    const got = distanceToZero(mask, w, h);
    // Le bord de l'image compte comme du vide, un pixel au-delà.
    const want = each(w, h, (x, y) => {
      if (!mask[y * w + x]) return 0;
      const edge = Math.min(x + 1, y + 1, w - x, h - y);
      return Math.fround(Math.min(edge, Math.sqrt(nearest(w, h, x, y, (i) => !mask[i]))));
    });
    expect([...got]).toEqual(want);
  });

  it.each(cases)('disques : $name', ({ w, h, mask }) => {
    for (const r of [1, 1.5, 2, 3, 6.3, 11]) {
      expect([...dilateDisk(mask, w, h, r)], `dilatation ${r}`).toEqual(each(w, h, (x, y) => (nearest(w, h, x, y, (i) => mask[i] === 1) <= r * r ? 1 : 0)));
      expect([...erodeDisk(mask, w, h, r, true)], `érosion ${r}`).toEqual(each(w, h, (x, y) => (nearest(w, h, x, y, (i) => !mask[i]) > r * r ? 1 : 0)));
    }
  });

  it.each(cases)('dilatation 3x3, libre ou bornée : $name', ({ w, h, mask }) => {
    const rand = random(w + h);
    const within = Uint8Array.from(mask, () => (rand() < 0.7 ? 1 : 0));
    for (const bound of [undefined, within]) {
      let want = [...mask];
      for (let step = 1; step <= 3; step++) {
        const prev = want;
        want = each(w, h, (x, y) => {
          const i = y * w + x;
          if (prev[i]) return 1;
          if (bound && !bound[i]) return 0;
          for (let yy = Math.max(0, y - 1); yy <= Math.min(h - 1, y + 1); yy++) for (let xx = Math.max(0, x - 1); xx <= Math.min(w - 1, x + 1); xx++) if (prev[yy * w + xx]) return 1;
          return 0;
        });
        expect([...dilate3(mask, w, h, step, bound)], `${step} pas, ${bound ? 'bornée' : 'libre'}`).toEqual(want);
      }
    }
  });

  it.each(cases)('composantes par plages et par remplissage : $name', ({ w, h, mask }) => {
    const want = components(mask, w, h);
    const runs = labelRuns(mask, w, h);
    const byRuns = new Int32Array(w * h).fill(-1);
    for (let i = 0; i < runs.count; i++) for (let x = runs.x0[i]!; x < runs.x1[i]!; x++) byRuns[runs.y[i]! * w + x] = runs.label[i]!;
    expect(samePartition(byRuns, want)).toBe(true);

    const seen = new Uint8Array(w * h);
    const byFlood = new Int32Array(w * h).fill(-1);
    for (let i = 0; i < mask.length; i++) {
      if (!mask[i] || seen[i]) continue;
      const c = floodComponent(mask, w, h, i, seen);
      for (const p of c.pixels) byFlood[p] = i;
      expect(c.touchesBorder).toBe([...c.pixels].some((p) => p % w === 0 || p % w === w - 1 || p < w || p >= w * (h - 1)));
    }
    expect(samePartition(byFlood, want)).toBe(true);
  });

  it.each(cases)('extérieur et trous : $name', ({ w, h, mask }) => {
    const id = components(Uint8Array.from(mask, (v) => (v ? 0 : 1)), w, h);
    const open = new Set<number>();
    for (let i = 0; i < id.length; i++) {
      const x = i % w;
      const y = (i - x) / w;
      if (id[i]! >= 0 && (x === 0 || y === 0 || x === w - 1 || y === h - 1)) open.add(id[i]!);
    }
    const outside = [...id].map((v) => (open.has(v) ? 1 : 0));
    expect([...floodOutside(mask, w, h)]).toEqual(outside);
    expect([...fillHoles(mask, w, h)]).toEqual(outside.map((v) => 1 - v));
  });

  it('extrémum glissant', () => {
    const rand = random(3);
    for (const [w, h, r] of [[1, 1, 2], [9, 4, 3], [30, 22, 1], [30, 22, 10], [12, 41, 5]] as const) {
      const src = Float32Array.from({ length: w * h }, () => rand() * 255);
      for (const kind of ['max', 'min'] as const) {
        const want = each(w, h, (x, y) => {
          let v = kind === 'max' ? -Infinity : Infinity;
          for (let yy = Math.max(0, y - r); yy <= Math.min(h - 1, y + r); yy++)
            for (let xx = Math.max(0, x - r); xx <= Math.min(w - 1, x + r); xx++) v = kind === 'max' ? Math.max(v, src[yy * w + xx]!) : Math.min(v, src[yy * w + xx]!);
          return v;
        });
        expect([...grayMorph(src, w, h, r, kind)], `${kind} ${w}x${h} rayon ${r}`).toEqual(want);
      }
    }
  });
});
