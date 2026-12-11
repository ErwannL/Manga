import { wrapText } from './wrap.js';
export const DEFAULT_MIN_FONT = 8;
export const DEFAULT_MAX_FONT = 72;
export const DEFAULT_LINE_HEIGHT = 1.15;
function layoutAt(input, fontSize) {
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
function wordsIntact(input, fontSize) {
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
export function fitText(input) {
    if (input.fontSize !== undefined && input.fontSize > 0)
        return layoutAt(input, input.fontSize);
    const min = Math.max(1, Math.floor(input.minFont ?? DEFAULT_MIN_FONT));
    const max = Math.max(min, Math.floor(input.maxFont ?? DEFAULT_MAX_FONT));
    const strict = wordsIntact(input, min);
    const ok = (r, size) => r.fits && (!strict || wordsIntact(input, size));
    let best = layoutAt(input, min);
    if (!ok(best, min))
        return best;
    let lo = min + 1;
    let hi = max;
    while (lo <= hi) {
        const mid = (lo + hi) >> 1;
        const attempt = layoutAt(input, mid);
        if (ok(attempt, mid)) {
            best = attempt;
            lo = mid + 1;
        }
        else {
            hi = mid - 1;
        }
    }
    return best;
}
//# sourceMappingURL=fit.js.map