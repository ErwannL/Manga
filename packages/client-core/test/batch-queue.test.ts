import { describe, expect, it } from 'vitest';
import { runBatchQueue } from '../src/batch-queue.js';
import type { BatchOutcome } from '../src/batch-queue.js';

const tick = (): Promise<void> => new Promise((r) => setTimeout(r, 0));

describe('runBatchQueue', () => {
  it('traite dans l’ordre avec au plus 2 tâches simultanées', async () => {
    const started: number[] = [];
    let running = 0;
    let peak = 0;
    const summary = await runBatchQueue([0, 1, 2, 3, 4], async (n) => {
      started.push(n);
      peak = Math.max(peak, ++running);
      await tick();
      running--;
      return 'translated';
    });
    expect(started).toEqual([0, 1, 2, 3, 4]);
    expect(peak).toBe(2);
    expect(summary).toMatchObject({ done: 5, total: 5, translated: 5, cached: 0, end: 'completed' });
  });

  it('ne compte pas les résultats du cache comme des traductions (quota)', async () => {
    const outcomes: BatchOutcome[] = ['cached', 'translated', 'cached', 'error'];
    const progress: number[] = [];
    const s = await runBatchQueue(outcomes, (o) => Promise.resolve(o), { concurrency: 1, onProgress: (p) => progress.push(p.done) });
    expect(s).toMatchObject({ translated: 1, cached: 2, failed: 1, done: 4, end: 'completed' });
    expect(progress).toEqual([1, 2, 3, 4]);
  });

  it('s’arrête proprement sur Stop : les tâches en cours finissent, aucune nouvelle ne démarre', async () => {
    const ctrl = new AbortController();
    const started: number[] = [];
    const s = await runBatchQueue([0, 1, 2, 3, 4, 5], async (n) => {
      started.push(n);
      if (n === 1) ctrl.abort();
      await tick();
      return 'translated';
    }, { signal: ctrl.signal });
    expect(started).toEqual([0, 1]);
    expect(s).toMatchObject({ done: 2, total: 6, end: 'stopped' });
  });

  it('un signal déjà annulé ne lance rien', async () => {
    const ctrl = new AbortController();
    ctrl.abort();
    const s = await runBatchQueue([1, 2], () => Promise.resolve<BatchOutcome>('translated'), { signal: ctrl.signal });
    expect(s).toMatchObject({ done: 0, end: 'stopped' });
  });

  it('s’arrête sur quota épuisé, sans lancer la suite', async () => {
    const started: number[] = [];
    const s = await runBatchQueue([0, 1, 2, 3, 4], (n) => {
      started.push(n);
      return Promise.resolve<BatchOutcome>(n === 1 ? 'quota' : 'translated');
    }, { concurrency: 1 });
    expect(started).toEqual([0, 1]);
    expect(s).toMatchObject({ done: 2, translated: 1, end: 'quota' });
  });

  it('une exception du worker compte comme une erreur et n’interrompt pas la file', async () => {
    const s = await runBatchQueue([0, 1, 2], (n) => (n === 1 ? Promise.reject(new Error('x')) : Promise.resolve<BatchOutcome>('translated')));
    expect(s).toMatchObject({ failed: 1, translated: 2, end: 'completed' });
  });

  it('liste vide : terminé immédiatement', async () => {
    expect(await runBatchQueue([], () => Promise.resolve<BatchOutcome>('translated'))).toMatchObject({ total: 0, end: 'completed' });
  });
});
