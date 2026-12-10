import { describe, expect, it } from 'vitest';
import { planLazyWindow } from '../src/files/lazy-window.js';

describe('fenêtre de rendu du webtoon', () => {
  it('charge les pages visibles et la suivante, rien d’autre', () => {
    expect(planLazyWindow([0, 1], new Set(), 100)).toEqual({ load: [0, 1, 2], release: [] });
  });

  it('charge d’abord les pages visibles, puis les voisines', () => {
    expect(planLazyWindow([5], new Set(), 100).load).toEqual([5, 4, 6]);
  });

  it('ne recharge pas ce qui l’est déjà', () => {
    expect(planLazyWindow([5], new Set([4, 5, 6]), 100)).toEqual({ load: [], release: [] });
  });

  it('libère les pages éloignées (plus de 3 de la zone visible) : mémoire bornée', () => {
    const plan = planLazyWindow([20], new Set([5, 6, 16, 17, 20, 23, 24, 30]), 100);
    expect(plan.release).toEqual([5, 6, 16, 24, 30]);
    expect(plan.load).toEqual([19, 21]);
  });

  it('borne la fenêtre aux limites du document', () => {
    expect(planLazyWindow([0], new Set(), 3).load).toEqual([0, 1]);
    expect(planLazyWindow([2], new Set(), 3).load).toEqual([2, 1]);
  });

  it('sans page visible : rien ne change', () => {
    expect(planLazyWindow([], new Set([1, 2]), 10)).toEqual({ load: [], release: [] });
    expect(planLazyWindow([99], new Set([1]), 10)).toEqual({ load: [], release: [] });
  });

  it('le nombre de pages chargées reste borné sur un long défilement', () => {
    const loaded = new Set<number>();
    let peak = 0;
    for (let top = 0; top < 300; top++) {
      const plan = planLazyWindow([top, top + 1], loaded, 300);
      for (const i of plan.release) loaded.delete(i);
      for (const i of plan.load) loaded.add(i);
      peak = Math.max(peak, loaded.size);
    }
    expect(peak).toBeLessThanOrEqual(9);
  });
});
