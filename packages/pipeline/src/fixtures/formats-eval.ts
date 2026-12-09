/** Évaluation d'un essai réel sur les pages « formats » : bulles détectées vs vérité terrain (`fixtures/formats/formats.json`). */

export interface FormatTruthBubble {
  id: string;
  order: number;
  text: string;
  bbox: { x: number; y: number; width: number; height: number };
}

export interface FormatTruth {
  name: string;
  bubbles: FormatTruthBubble[];
}

export interface DetectedBubble {
  bbox: { x: number; y: number; width: number; height: number };
  sourceText: string;
  translatedText: string;
}

export interface FormatMetrics {
  expected: number;
  detected: number;
  /** Bulles attendues appariées à une bulle détectée (centre détecté dans la bulle attendue, élargie de 50 %). */
  matched: number;
  /** Bulles détectées sans bulle attendue correspondante. */
  extra: number;
  /** Lectures OCR identiques au texte attendu (NFKC, espaces ignorés, casse et ponctuation conservées). */
  ocrExact: number;
  /** `ocrExact / expected`. */
  ocrExactRate: number;
  /** Toutes les bulles attendues sont appariées ET l'ordre des bulles détectées suit l'ordre attendu. */
  readingOrderCorrect: boolean;
}

const norm = (s: string): string => s.normalize('NFKC').replace(/\s+/g, '');

/** Apparie chaque bulle attendue à la bulle détectée la plus proche (glouton, un-pour-un), puis calcule les métriques. */
export function evaluateFormat(truth: FormatTruth, detected: readonly DetectedBubble[]): FormatMetrics {
  const center = (b: { x: number; y: number; width: number; height: number }): [number, number] => [b.x + b.width / 2, b.y + b.height / 2];
  const pairs: Array<{ t: number; d: number; dist: number }> = [];
  truth.bubbles.forEach((t, ti) => {
    const [tx, ty] = center(t.bbox);
    detected.forEach((d, di) => {
      const [dx, dy] = center(d.bbox);
      const inside = Math.abs(dx - tx) <= t.bbox.width * 0.75 && Math.abs(dy - ty) <= t.bbox.height * 0.75;
      if (inside) pairs.push({ t: ti, d: di, dist: Math.hypot(dx - tx, dy - ty) });
    });
  });
  pairs.sort((a, b) => a.dist - b.dist);
  const byTruth = new Map<number, number>();
  const usedDetected = new Set<number>();
  for (const p of pairs) {
    if (byTruth.has(p.t) || usedDetected.has(p.d)) continue;
    byTruth.set(p.t, p.d);
    usedDetected.add(p.d);
  }
  let ocrExact = 0;
  for (const [ti, di] of byTruth) {
    const t = truth.bubbles[ti];
    const d = detected[di];
    if (t && d && norm(t.text) === norm(d.sourceText)) ocrExact++;
  }
  // Ordre : les indices attendus des bulles détectées (dans l'ordre rendu) doivent croître.
  const expectedIndexByDetected = new Map<number, number>();
  for (const [ti, di] of byTruth) expectedIndexByDetected.set(di, truth.bubbles[ti]?.order ?? ti);
  const sequence = [...expectedIndexByDetected.entries()].sort((a, b) => a[0] - b[0]).map(([, o]) => o);
  const increasing = sequence.every((v, i) => i === 0 || v > (sequence[i - 1] ?? -1));
  const expected = truth.bubbles.length;
  return {
    expected,
    detected: detected.length,
    matched: byTruth.size,
    extra: detected.length - byTruth.size,
    ocrExact,
    ocrExactRate: expected === 0 ? 0 : Math.round((ocrExact / expected) * 1000) / 1000,
    readingOrderCorrect: byTruth.size === expected && increasing,
  };
}
