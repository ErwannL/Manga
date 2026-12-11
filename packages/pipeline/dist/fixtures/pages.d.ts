import type { SourceLang } from '../langs.js';
export interface FixtureBubble {
    /** Centre et demi-axes de l'ellipse, en pixels. */
    cx: number;
    cy: number;
    rx: number;
    ry: number;
    /** Texte attendu (vérité terrain pour l'OCR), en une seule ligne logique. */
    text: string;
    /** Lignes telles que dessinées dans la bulle (leur concaténation, espaces ignorés, redonne `text`). */
    lines: string[];
}
export interface FixturePage {
    name: string;
    sourceLang: SourceLang;
    width: number;
    height: number;
    /** Cases (x, y, w, h) : simples cadres gris clair. */
    panels: Array<[number, number, number, number]>;
    bubbles: FixtureBubble[];
}
/** Police libre (SIL OFL 1.1) utilisée pour le rendu : Noto Sans CJK (variantes JP / KR / SC). */
export declare const FIXTURE_FONTS: Record<SourceLang, string>;
/**
 * 4 pages créées par le projet (une par langue source, aucune œuvre existante) : dialogues banals inventés,
 * cases + bulles dessinées par code, texte rendu avec Noto Sans CJK. `pages.json` conserve la vérité terrain.
 */
export declare const FIXTURE_PAGES: FixturePage[];
/** Document HTML (SVG inline) déterministe de la page ; rendu en PNG par `npm run fixtures:generate`. */
export declare function renderFixtureHtml(p: FixturePage): string;
/**
 * Bulle de pensée à bord hérissé (webtoon coréen), créée par le projet : cas de référence pour la qualité de
 * l'affichage superposé (effacement dans la forme, lettrage dans le contour). Dialogue banal inventé, aucune œuvre existante.
 */
export interface OverlayFixture {
    name: string;
    sourceLang: SourceLang;
    width: number;
    height: number;
    /** Case unique (x, y, w, h). */
    panel: [number, number, number, number];
    /** Ellipse de base du contour ; les picots alternent entre 100 % et 90 % du rayon. */
    cx: number;
    cy: number;
    rx: number;
    ry: number;
    spikes: number;
    text: string;
    lines: string[];
    style: 'thought';
    /** Traduction naturelle attendue (français de BD) et calque littéral à éviter. */
    expectedFr: string;
    literalFr: string;
}
export declare const OVERLAY_FIXTURES: OverlayFixture[];
/** Contour hérissé en pixels (2 points par picot), arrondi à 0,1 px pour un JSON stable. */
export declare function overlayFixturePolygon(f: OverlayFixture): Array<{
    x: number;
    y: number;
}>;
/** Document HTML (SVG inline) déterministe de la page de pensée ; rendu en PNG par `npm run fixtures:generate`. */
export declare function renderOverlayFixtureHtml(f: OverlayFixture): string;
