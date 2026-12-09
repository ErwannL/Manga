import { wrapText } from './wrap.js';

export interface FitInput {
  text: string;
  /** Zone de texte disponible en pixels. */
  width: number;
  height: number;
  /** Largeur d'une ligne à une taille de police donnée (injectée : canvas, table de métriques, etc.). */
  measureText: (text: string, fontPx: number) => number;
  minFont?: number;
  maxFont?: number;
  /** Interligne en multiple de la taille de police. Défaut : 1,15. */
  lineHeight?: number;
  /** Impose une taille (correction manuelle) : pas de recherche. */
  fontSize?: number;
  /** Langue du texte (BCP-47) : active la césure par mots des écritures sans espaces. */
  lang?: string;
}

export interface FitResult {
  fontSize: number;
  lines: string[];
  /** Hauteur d'une ligne (px). */
  lineHeightPx: number;
  /** Hauteur totale du bloc de texte (px). */
  blockHeight: number;
  /** Décalage vertical du bloc pour le centrer dans la zone (px, >= 0 s'il tient). */
  offsetY: number;
  /** false si même la plus petite taille (ou la taille imposée) déborde. */
  fits: boolean;
}

export const DEFAULT_MIN_FONT = 8;
export const DEFAULT_MAX_FONT = 72;
export const DEFAULT_LINE_HEIGHT = 1.15;

function layoutAt(input: FitInput, fontSize: number): FitResult {
  const lineHeight = input.lineHeight ?? DEFAULT_LINE_HEIGHT;
  const lines = wrapText(input.text, input.width, (s) => input.measureText(s, fontSize), input.lang);
  const lineHeightPx = fontSize * lineHeight;
  const blockHeight = lines.length * lineHeightPx;
  const widest = lines.reduce((m, l) => Math.max(m, input.measureText(l, fontSize)), 0);
  return {
    fontSize,
    lines,
    lineHeightPx,
    blockHeight,
    offsetY: (input.height - blockHeight) / 2,
    fits: blockHeight <= input.height && widest <= input.width,
  };
}

/** Aucun mot n'est coupé au milieu (chaque mot tient seul sur une ligne). */
function wordsIntact(input: FitInput, fontSize: number): boolean {
  return input.text
    .split(/\s+/)
    .every((w) => w === '' || input.measureText(w, fontSize) <= input.width);
}

/**
 * Plus grande taille de police entière (entre `minFont` et `maxFont`) pour laquelle le texte, une
 * fois coupé en lignes, tient dans la zone ; recherche binaire (la hauteur du bloc croît avec la
 * taille). On préfère ne pas couper de mot : ce n'est autorisé que si cela est inévitable à la
 * taille minimale (mot très long, texte sans espaces). Le bloc est centré verticalement. Si rien
 * ne tient, retourne `minFont` avec `fits: false`.
 */
export function fitText(input: FitInput): FitResult {
  if (input.fontSize !== undefined && input.fontSize > 0) return layoutAt(input, input.fontSize);
  const min = Math.max(1, Math.floor(input.minFont ?? DEFAULT_MIN_FONT));
  const max = Math.max(min, Math.floor(input.maxFont ?? DEFAULT_MAX_FONT));
  const strict = wordsIntact(input, min);
  const ok = (r: FitResult, size: number): boolean => r.fits && (!strict || wordsIntact(input, size));
  let best = layoutAt(input, min);
  if (!ok(best, min)) return best;
  let lo = min + 1;
  let hi = max;
  while (lo <= hi) {
    const mid = (lo + hi) >> 1;
    const attempt = layoutAt(input, mid);
    if (ok(attempt, mid)) {
      best = attempt;
      lo = mid + 1;
    } else {
      hi = mid - 1;
    }
  }
  return best;
}
