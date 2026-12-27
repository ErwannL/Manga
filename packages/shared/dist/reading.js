/** Au-delà de ce rapport hauteur/largeur, une image est une bande verticale (webtoon) à découper en tranches. */
export const STRIP_ASPECT_THRESHOLD = 2.5;
/** Vrai pour une bande verticale : hauteur / largeur strictement supérieure à `STRIP_ASPECT_THRESHOLD`. */
export function isTallStrip(size, threshold = STRIP_ASPECT_THRESHOLD) {
    return size.width > 0 && size.height / size.width > threshold;
}
/** Sens imposé par un réglage explicite ; `auto` (ou absent) renvoie undefined. */
export function directionForMode(mode) {
    switch (mode) {
        case 'manga':
            return 'rtl';
        case 'webtoon':
            return 'ttb';
        case 'comics':
            return 'ltr';
        default:
            return undefined;
    }
}
/**
 * Sens de lecture par défaut selon le format : bande verticale → `ttb` (toute langue) ; japonais → `rtl` ;
 * coréen, chinois, anglais, français (pages) → `ltr`. Un réglage explicite (`manga`/`webtoon`/`comics`) l'emporte.
 */
export function resolveReadingDirection(input) {
    const forced = directionForMode(input.mode);
    if (forced)
        return forced;
    if (input.width && input.height && isTallStrip({ width: input.width, height: input.height }))
        return 'ttb';
    return input.sourceLang === 'ja' ? 'rtl' : 'ltr';
}
/**
 * Trie `items` dans l'ordre de lecture. `rtl`/`ltr` : rangées (bandes horizontales) de haut en bas, une bulle appartenant à
 * la rangée courante si son centre vertical tombe dans la bande de la première bulle de la rangée ; dans une rangée,
 * droite→gauche (`rtl`) ou gauche→droite. `ttb` : centre vertical croissant. Déterministe (départage par `tie`).
 * Renvoie une copie ; ne modifie pas l'entrée.
 */
export function orderByReading(items, box, direction, tie = () => '') {
    const cx = (t) => box(t).x + box(t).w / 2;
    const cy = (t) => box(t).y + box(t).h / 2;
    const cmpTie = (a, b) => tie(a).localeCompare(tie(b));
    if (direction === 'ttb')
        return [...items].sort((a, b) => cy(a) - cy(b) || cx(a) - cx(b) || cmpTie(a, b));
    const byTop = [...items].sort((a, b) => box(a).y - box(b).y || cmpTie(a, b));
    const rows = [];
    let bandBottom = -Infinity;
    for (const item of byTop) {
        const row = rows[rows.length - 1];
        if (row !== undefined && cy(item) <= bandBottom) {
            row.push(item);
        }
        else {
            rows.push([item]);
            bandBottom = box(item).y + box(item).h;
        }
    }
    const sign = direction === 'rtl' ? -1 : 1;
    return rows.flatMap((row) => row.sort((a, b) => sign * (cx(a) - cx(b)) || cmpTie(a, b)));
}
//# sourceMappingURL=reading.js.map