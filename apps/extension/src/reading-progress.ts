/**
 * Calculs du bandeau de lecture (avancement, temps restant, attente trop longue), sans DOM pour être testés seuls.
 */

/** Part de la barre réservée au parcours du chapitre (chargement des images) ; le reste suit la traduction. */
export const SCOUT_SHARE = 0.08;

export interface ReadingState {
  /** Part du chapitre déjà parcourue (0..1). */
  scouted: number;
  /** Images connues du chapitre. */
  total: number;
  /** Images terminées, quel que soit le résultat. */
  done: number;
  /** Avancement des images en cours, en « équivalent images » (une image à moitié traduite compte 0,5). */
  partial: number;
}

const clamp = (n: number): number => Math.min(1, Math.max(0, n));

/** Part traduite des images connues (0..1). */
export function translatedRatio(s: ReadingState): number {
  return s.total > 0 ? clamp((s.done + s.partial) / s.total) : 0;
}

/**
 * Avancement affiché (0..1). Pendant le parcours, le nombre d'images n'est pas encore connu : la part traduite est
 * pondérée par la part parcourue. Le bandeau, lui, ne revient jamais en arrière.
 */
export function readingRatio(s: ReadingState): number {
  const scouted = clamp(s.scouted);
  return SCOUT_SHARE * scouted + (1 - SCOUT_SHARE) * translatedRatio(s) * scouted;
}

/** Avant cela, l'estimation du temps restant ne vaut rien. */
const ETA_MIN_ELAPSED_MS = 8000;
const ETA_MIN_RATIO = 0.08;

/** Minutes restantes (0 = moins d'une minute), d'après la vitesse observée ; `undefined` s'il est trop tôt pour le dire. */
export function minutesLeft(elapsedMs: number, ratio: number): number | undefined {
  if (elapsedMs < ETA_MIN_ELAPSED_MS || ratio < ETA_MIN_RATIO) return undefined;
  const left = (elapsedMs / ratio) * (1 - clamp(ratio));
  return left < 50_000 ? 0 : Math.max(1, Math.round(left / 60_000));
}

/** Sans aucun progrès depuis ce temps : le bandeau propose clairement de commencer à lire. */
export const SLOW_MS = 25_000;
/** Sans aucun progrès depuis ce temps : le bandeau se lève tout seul, la suite arrive pendant la lecture. */
export const RELEASE_MS = 75_000;
/** Même chose quand il ne reste presque rien (une image qui traîne ne retient pas tout le chapitre). */
export const RELEASE_TAIL_MS = 30_000;
const TAIL_RATIO = 0.9;

export type Patience = 'ok' | 'slow' | 'release';

/** Que faire après `idleMs` sans progrès, avec `ratio` du chapitre déjà traduit. */
export function patience(idleMs: number, ratio: number): Patience {
  if (idleMs >= (ratio >= TAIL_RATIO ? RELEASE_TAIL_MS : RELEASE_MS)) return 'release';
  return idleMs >= SLOW_MS ? 'slow' : 'ok';
}
