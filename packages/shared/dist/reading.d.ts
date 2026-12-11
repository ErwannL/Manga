import type { ReadingMode } from './schemas.js';
/**
 * Sens de lecture des bulles d'une page.
 * - `rtl` : manga, rangées de haut en bas, droite→gauche dans une rangée.
 * - `ltr` : comics (et manhwa/manhua en pages), rangées de haut en bas, gauche→droite.
 * - `ttb` : webtoon / bande verticale, strictement de haut en bas (centre vertical), gauche→droite en cas d'égalité.
 */
export type ReadingDirection = 'rtl' | 'ltr' | 'ttb';
/** Au-delà de ce rapport hauteur/largeur, une image est une bande verticale (webtoon) à découper en tranches. */
export declare const STRIP_ASPECT_THRESHOLD = 2.5;
export interface ImageSize {
    width: number;
    height: number;
}
/** Vrai pour une bande verticale : hauteur / largeur strictement supérieure à `STRIP_ASPECT_THRESHOLD`. */
export declare function isTallStrip(size: ImageSize, threshold?: number): boolean;
/** Sens imposé par un réglage explicite ; `auto` (ou absent) renvoie undefined. */
export declare function directionForMode(mode: ReadingMode | undefined): ReadingDirection | undefined;
/**
 * Sens de lecture par défaut selon le format : bande verticale → `ttb` (toute langue) ; japonais → `rtl` ;
 * coréen, chinois, anglais, français (pages) → `ltr`. Un réglage explicite (`manga`/`webtoon`/`comics`) l'emporte.
 */
export declare function resolveReadingDirection(input: {
    mode?: ReadingMode | undefined;
    sourceLang?: string | undefined;
    width?: number | undefined;
    height?: number | undefined;
}): ReadingDirection;
/** Boîte quelconque (x, y, largeur, hauteur) dans n'importe quelle unité. */
export interface ReadingBox {
    x: number;
    y: number;
    w: number;
    h: number;
}
/**
 * Trie `items` dans l'ordre de lecture. `rtl`/`ltr` : rangées (bandes horizontales) de haut en bas, une bulle appartenant à
 * la rangée courante si son centre vertical tombe dans la bande de la première bulle de la rangée ; dans une rangée,
 * droite→gauche (`rtl`) ou gauche→droite. `ttb` : centre vertical croissant. Déterministe (départage par `tie`).
 * Renvoie une copie ; ne modifie pas l'entrée.
 */
export declare function orderByReading<T>(items: readonly T[], box: (item: T) => ReadingBox, direction: ReadingDirection, tie?: (item: T) => string): T[];
