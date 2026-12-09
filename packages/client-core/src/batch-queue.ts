/**
 * File de traduction « toute la page » : traite les éléments dans l'ordre, avec une concurrence limitée.
 * Pure (aucune dépendance au DOM ni à chrome.*) pour être testée seule.
 *
 * - `cached` : résultat servi par le cache local (aucun appel de traduction, donc aucun quota consommé) ;
 * - `translated` : appel de traduction effectué (quota consommé) ;
 * - `quota` : quota épuisé, on ne lance plus rien (les tâches déjà en cours se terminent) ;
 * - `error` : échec sur cet élément, on continue avec les suivants.
 */
export type BatchOutcome = 'translated' | 'cached' | 'error' | 'quota';

export type BatchEnd = 'completed' | 'stopped' | 'quota';

export interface BatchProgress {
  /** Éléments terminés (quel que soit le résultat). */
  done: number;
  total: number;
  translated: number;
  cached: number;
  failed: number;
}

export interface BatchSummary extends BatchProgress {
  end: BatchEnd;
}

export interface BatchOptions {
  /** Nombre de tâches simultanées (2 par défaut, minimum 1). */
  concurrency?: number;
  /** Arrêt demandé par l'utilisateur : plus aucune tâche n'est lancée ; celles en cours se terminent. */
  signal?: AbortSignal;
  onProgress?: (p: BatchProgress) => void;
}

export const DEFAULT_BATCH_CONCURRENCY = 2;

export async function runBatchQueue<T>(
  items: readonly T[],
  worker: (item: T, index: number) => Promise<BatchOutcome>,
  opts: BatchOptions = {},
): Promise<BatchSummary> {
  const total = items.length;
  const concurrency = Math.max(1, Math.floor(opts.concurrency ?? DEFAULT_BATCH_CONCURRENCY));
  const state: BatchProgress = { done: 0, total, translated: 0, cached: 0, failed: 0 };
  let next = 0;
  let quotaHit = false;

  const lane = async (): Promise<void> => {
    while (!quotaHit && opts.signal?.aborted !== true && next < total) {
      const index = next++;
      let outcome: BatchOutcome;
      try {
        outcome = await worker(items[index] as T, index);
      } catch {
        outcome = 'error';
      }
      state.done++;
      if (outcome === 'translated') state.translated++;
      else if (outcome === 'cached') state.cached++;
      else if (outcome === 'quota') quotaHit = true;
      else state.failed++;
      opts.onProgress?.({ ...state });
    }
  };

  await Promise.all(Array.from({ length: Math.min(concurrency, total) }, lane));
  const end: BatchEnd = quotaHit ? 'quota' : state.done < total ? 'stopped' : 'completed';
  return { ...state, end };
}
