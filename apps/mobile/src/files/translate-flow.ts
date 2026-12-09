import { ApiError } from '@manga/client-core';
import type { ReadingDirection, ReadingMode } from '@manga/shared';

const READING_KEY = 'manga.reading.direction';

/** Sens de lecture -> réglage envoyé au pipeline (`manga` : droite→gauche, `comics` : gauche→droite, `webtoon` : vertical). */
export function readingModeForDirection(direction: ReadingDirection): ReadingMode {
  return direction === 'rtl' ? 'manga' : direction === 'ttb' ? 'webtoon' : 'comics';
}

export const isReadingDirection = (v: unknown): v is ReadingDirection => v === 'rtl' || v === 'ltr' || v === 'ttb';

/** Réglage de sens de lecture mémorisé (non sensible) ; valeur absente ou inconnue -> undefined. */
export function loadReadingDirection(storage: Pick<Storage, 'getItem'>): ReadingDirection | undefined {
  try {
    const v = storage.getItem(READING_KEY);
    return isReadingDirection(v) ? v : undefined;
  } catch {
    return undefined;
  }
}

export function saveReadingDirection(storage: Pick<Storage, 'setItem'>, direction: ReadingDirection): void {
  try {
    storage.setItem(READING_KEY, direction);
  } catch {
    // stockage indisponible : le réglage vaut pour la session
  }
}

export type FailureKind =
  /** Quota épuisé : on arrête tout. */
  | 'quota'
  /** Session expirée : on arrête et on se reconnecte. */
  | 'unauthorized'
  /** Réseau ou limite de débit : inutile d'insister sur les pages suivantes. */
  | 'transient'
  /** Problème propre à cette page (illisible, trop lourde…) : on passe à la suivante. */
  | 'page';

export function classifyFailure(e: unknown): FailureKind {
  if (e instanceof ApiError) {
    if (e.code === 'QUOTA_EXCEEDED' || e.status === 402) return 'quota';
    if (e.status === 401) return 'unauthorized';
    if (e.code === 'NETWORK' || e.code === 'RATE_LIMITED' || e.status === 429 || e.status >= 500) return 'transient';
  }
  return 'page';
}

export interface SequenceHooks {
  /** `position` : rang (1..total) de la page en cours dans cette série. */
  onStart(index: number, position: number, total: number): void;
  onPageError(index: number, error: unknown): void;
  /** Lue avant chaque page : vrai quand l'utilisateur a cliqué sur « Arrêter ». */
  stopRequested(): boolean;
}

export interface SequenceResult {
  /** Pages traduites avec succès. */
  done: number;
  stoppedBy?: 'user' | 'quota' | 'unauthorized' | 'transient';
  error?: unknown;
}

/**
 * Traduit les pages une par une, dans l'ordre. S'arrête sur demande, sur quota épuisé, session expirée ou panne
 * réseau ; une page défectueuse est signalée puis sautée.
 */
export async function translateSequentially(
  indices: readonly number[],
  translateOne: (index: number) => Promise<void>,
  hooks: SequenceHooks,
): Promise<SequenceResult> {
  let done = 0;
  for (const [i, index] of indices.entries()) {
    if (hooks.stopRequested()) return { done, stoppedBy: 'user' };
    hooks.onStart(index, i + 1, indices.length);
    try {
      await translateOne(index);
      done++;
    } catch (e) {
      const kind = classifyFailure(e);
      if (kind !== 'page') return { done, stoppedBy: kind, error: e };
      hooks.onPageError(index, e);
    }
  }
  return { done };
}
