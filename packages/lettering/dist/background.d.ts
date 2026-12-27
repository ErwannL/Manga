import type { Pixels, Rgb } from './types.js';
export interface SampleOptions {
    /** Distance (px) entre le bord de la zone et l'anneau d'échantillonnage. Défaut : 0. */
    inset?: number;
    /** Épaisseur (px) de l'anneau. Défaut : 3. */
    band?: number;
    /** Si fourni, remplace l'anneau : seuls les pixels (x, y) de la région pour lesquels il retourne vrai sont échantillonnés. */
    mask?: (x: number, y: number) => boolean;
}
export declare const WHITE: Rgb;
/**
 * Couleur de fond dominante, échantillonnée sur le bord de la zone (un anneau, donc loin du texte
 * qui est au centre de la bulle). Les couleurs sont regroupées par seaux de 16 niveaux par canal :
 * le seau le plus fréquent gagne, et le résultat est la moyenne de ses pixels. Les pixels
 * transparents sont ignorés ; sans pixel exploitable, retourne du blanc.
 */
export declare function sampleBackground(region: Pixels, options?: SampleOptions): Rgb;
/**
 * Couleur médiane (par canal) des pixels opaques de l'intérieur de la bulle (les pixels de `mask`, sinon toute la région).
 * Le texte d'origine couvre une minorité des pixels : la médiane donne la couleur du papier de la bulle, blanche,
 * jaune pâle, grise ou sombre (pages couleur, webtoon, manhua), sans supposer du blanc. Histogramme de 256 niveaux par
 * canal : O(n). Sans pixel exploitable, retourne du blanc.
 */
export declare function sampleMedianColor(region: Pixels, mask?: (x: number, y: number) => boolean): Rgb;
/**
 * Fond d'une bulle pour le nettoyage : médiane de l'intérieur (`interior`, défaut : toute la région), avec garde-fou :
 * si la médiane est très éloignée en luminance de la couleur dominante du bord (`rim`, anneau de la bulle), c'est que
 * le texte couvre plus de la moitié de la zone et la couleur du bord est préférée.
 */
export declare function sampleBubbleBackground(region: Pixels, options?: {
    interior?: (x: number, y: number) => boolean;
    rim?: SampleOptions;
}): Rgb;
/** Luminance relative WCAG. */
export declare const luminance: (c: Rgb) => number;
/** Noir ou blanc, selon le meilleur contraste sur ce fond. */
export declare function textColorFor(background: Rgb): Rgb;
