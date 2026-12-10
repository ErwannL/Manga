/** Fenêtre de rendu du défilement continu (webtoon) : quelles pages charger, lesquelles libérer. Logique pure. */

export interface LazyOptions {
  /** Pages chargées d'avance de chaque côté des pages visibles. */
  ahead: number;
  /** Pages gardées de chaque côté des pages visibles ; au-delà, elles sont libérées (borne la mémoire). */
  keep: number;
}

export const DEFAULT_LAZY: LazyOptions = { ahead: 1, keep: 3 };

export interface LazyPlan {
  load: number[];
  release: number[];
}

/**
 * `visible` : pages qui touchent la zone visible (indices à partir de 0). Charge celles de la fenêtre
 * [min - ahead, max + ahead] pas encore chargées ; libère les chargées hors de [min - keep, max + keep].
 * Sans page visible, rien ne bouge. Les pages à charger sont triées par proximité des pages visibles.
 */
export function planLazyWindow(visible: Iterable<number>, loaded: ReadonlySet<number>, total: number, opts: LazyOptions = DEFAULT_LAZY): LazyPlan {
  const vis = [...visible].filter((i) => i >= 0 && i < total);
  if (vis.length === 0) return { load: [], release: [] };
  const min = Math.min(...vis);
  const max = Math.max(...vis);
  const load: number[] = [];
  for (let i = Math.max(0, min - opts.ahead); i <= Math.min(total - 1, max + opts.ahead); i++) if (!loaded.has(i)) load.push(i);
  const distance = (i: number): number => (i < min ? min - i : i > max ? i - max : 0);
  load.sort((a, b) => distance(a) - distance(b) || a - b);
  const release = [...loaded].filter((i) => i < min - opts.keep || i > max + opts.keep).sort((a, b) => a - b);
  return { load, release };
}
