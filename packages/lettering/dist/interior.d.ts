import type { MaskShape } from './shape.js';
import type { Pixels, PxRect, Rgb, Surface } from './types.js';
/** Écart de couleur (plus grand écart par canal) au-delà duquel un pixel n'est plus « du fond de la bulle ». */
export declare const FILL_TOLERANCE = 40;
export interface InteriorAnalysis {
    /** Fenêtre d'analyse (coordonnées de la surface). */
    rect: PxRect;
    pixels: Pixels;
    /** 1 = intérieur de la bulle, glyphes compris, trait du contour exclu. */
    interior: Uint8Array;
    /** 1 = pixels d'encre (hors fond) : glyphes, ponctuation et parties collées au contour (jamais le contour). */
    glyph: Uint8Array;
    /** 1 = halo des glyphes (anti-crénelage, artefacts JPEG) à effacer en plus. */
    halo: Uint8Array;
    /** 1 = zone peignable : l'intérieur élargi à ce que le contour fermé enferme (bande translucide), hors contour. */
    reach: Uint8Array;
    fill: Rgb;
    /** Boîte exacte des glyphes (coordonnées de la surface). */
    ink: PxRect;
    /** `closed` : contour fermé ; `bounded` : contour ouvert, intérieur borné par la forme de la boîte du modèle. */
    closure: 'closed' | 'bounded';
    /** Zone partagée avec une bulle voisine : 1 = pixel de cette bulle, 0 = de la voisine. Le partage n'a pas de trait. */
    mine?: Uint8Array;
}
export interface InteriorInput {
    /** Boîte (approximative) du texte : point de départ de la recherche. */
    seed: PxRect;
    /** Boîte de la bulle. */
    bbox: PxRect;
    barrier: 'ellipse' | 'rect';
    /** Couleur de fond indiquée par le modèle (candidate parmi d'autres). */
    hint?: Rgb | undefined;
    tol?: number;
    /**
     * Boîte candidate d'une recherche décalée : le fond peut déborder de la fenêtre (deux bulles se touchent, contour interrompu) ; il est
     * alors rogné à la forme de la boîte un peu élargie plutôt que refusé.
     */
    clipLeak?: boolean;
    /** Seul un contour fermé est utile (recherche décalée) : la recherche « contour ouvert », coûteuse, est sautée. */
    closedOnly?: boolean;
    /** Couleur de fond trouvée : `false` arrête l'analyse avant l'affinage des glyphes (résultat `undefined`). */
    accept?: (fill: Rgb) => boolean;
    /** Part de cette bulle dans une zone qu'elle partage avec des voisines (`shareBubble`) : rien n'est cherché ni effacé au-delà. */
    share?: {
        rect: PxRect;
        mine: Uint8Array;
    };
}
/** Seaux de couleur les plus fréquents (16 niveaux par canal) d'une zone : couleurs candidates du fond. */
export declare function candidateColors(px: Pixels, inRegion: Uint8Array, max: number): Rgb[];
/** 1 sur les pixels à plus de `tol` de la couleur `c` (plus grand écart par canal). */
export declare function farFrom(px: Pixels, c: Rgb, tol: number): Uint8Array;
/**
 * Tente de trouver l'intérieur de la bulle autour de `input.seed`. Pour chaque couleur candidate du fond : pixels proches de la
 * couleur, érodés de k px (k = 1, 2, 3 : ferme les brèches du trait de moins de 2k px), composante qui recouvre le plus la zone de
 * recherche, rendue à sa taille (dilatation géodésique), trous remplis (les glyphes). Meilleur score = le plus de glyphes enfermés.
 * Contour ouvert (la diffusion déborde de la fenêtre) : on borne par la forme de la boîte du modèle. Undefined si rien de plausible.
 */
export declare function analyzeInterior(surface: Surface, input: InteriorInput): InteriorAnalysis | undefined;
/**
 * Retire des glyphes ceux des lignes où l'intérieur n'est pas fermé par un trait sombre. Une bulle dont le contour se confond avec
 * un bord de case laisse l'intérieur déborder, borné seulement par l'ellipse de la boîte du modèle : les traits du décor qu'il recouvre
 * ne sont pas du texte. Une ligne est « scellée » quand chaque plage de l'intérieur a un pixel sombre (écart au fond > 90) à ses deux bouts.
 * On garde la plus grande étendue de lignes scellées (trous ≤ 8 lignes) ; les glyphes au-delà ne sont retirés que s'ils pèsent au plus 40 %.
 */
/**
 * Ouverture morphologique de l'intérieur : le corps de la bulle (le plus gros morceau qui recouvre la graine après érosion de `r`)
 * est gardé, et ce qui n'y tient que par un col de moins de 2 r px (fuite par une brèche du trait) est retiré. Sans effet quand l'érosion
 * vide le corps (bandeau très fin) ou ne le recouvre pas à moitié au moins.
 */
export declare function sealNecks(interior: Uint8Array, inSeed: Uint8Array, w: number, h: number, r: number): void;
/** Dilatation (px) qui joint les lettres d'un mot, points des i compris. */
export declare const WORD_JOIN = 3;
/**
 * Retire des glyphes ceux des lignes où l'intérieur n'est pas fermé par un trait sombre. Une bulle dont le contour se confond avec
 * un bord de case laisse l'intérieur déborder, borné seulement par l'ellipse de la boîte du modèle : les traits du décor qu'il recouvre
 * ne sont pas du texte. Une ligne est « scellée » quand chaque plage de l'intérieur a un pixel sombre (écart au fond > 90) à ses deux bouts.
 * On garde la plus grande étendue de lignes scellées (trous ≤ 8 lignes, marge d'une ligne de texte) ; les lignes de glyphes clairsemées au-delà ne sont retirées
 * que s'il y a un vrai débordement (≥ SEAL_MIN_LEAK lignes non scellées de ce côté).
 */
export declare function trimUnsealedGlyphs(an: {
    pixels: Pixels;
    interior: Uint8Array;
    glyph: Uint8Array;
    fill: Rgb;
}, w: number, h: number): void;
/**
 * Pixels des longs traits droits (cadre de case, bord de bulle rectiligne) : plages continues, horizontales ou verticales, d'au moins
 * `FRAME_RUN` px de pixels `dark` (écartés du fond). Un trait de glyphe est bien plus court. Sert à séparer les glyphes d'un trait qui les touche.
 */
export declare function frameLineMask(w: number, h: number, dark: Uint8Array): Uint8Array;
/**
 * Reprend dans `interior` les caractères voisins du texte trouvé qui dépassent de la forme bornée : amas d'encre petits (taille d'un
 * caractère, au plus 2,2 fois la taille de référence), proches (à moins de deux caractères) du texte, entourés de fond. Le trait du
 * contour, un cadre de case ou un morceau du dessin sont de grands amas ou n'ont pas de fond autour : ils ne sont jamais repris.
 * Deux passes : une ligne reprise permet de reprendre la suivante.
 */
export declare function adoptNearbyInk(px: Pixels, w: number, h: number, interior: Uint8Array, fill: Rgb, tol: number, within?: (i: number, scale: number) => boolean, centerScale?: number): void;
/** Pièce de peinture : un rectangle de pixels RGBA, alpha > 0 seulement là où il faut peindre. */
export interface PaintPatch {
    rect: PxRect;
    rgba: Uint8ClampedArray;
}
/**
 * Peinture de l'intérieur d'une bulle : les glyphes dilatés (`dilation` px, 3 par défaut) sont reconstruits à partir des pixels de fond
 * voisins (aplat, ou dégradé de la bulle), bord adouci de 1 px, le tout borné à l'intérieur : aucun pixel hors de l'intérieur n'est touché.
 */
export declare function interiorPatch(an: InteriorAnalysis, dilation?: number): PaintPatch;
/**
 * Zone où le texte peut être lettré : l'intérieur éloigné du trait de `margin` px, débarrassé des pointes étroites (queue de la bulle)
 * par ouverture d'un disque de 45 % du rayon inscrit ; `pivotX` = colonne du centre inscrit. Undefined si l'intérieur est trop petit.
 */
export declare function interiorTextShape(interior: Uint8Array, rect: PxRect, marginPx?: number): MaskShape | undefined;
export interface GlyphFallback {
    rect: PxRect;
    pixels: Pixels;
    fill: Rgb;
    /** Pixels de glyphe (avant dilatation). */
    glyph: Uint8Array;
    /** Zone « fond ou glyphe » dans la forme de la bulle (pour borner le lettrage). */
    free: Uint8Array;
    ink: PxRect;
}
/**
 * Pas d'intérieur fermé : couleur du fond = mode des pixels du cœur de la bulle (ellipse ou rectangle de la boîte réduite à 85 %),
 * glyphes = pixels éloignés de cette couleur dans la boîte du texte (un peu élargie pour les boîtes mal calées). Undefined si plus de
 * 55 % de la zone s'écarte du fond : c'est du dessin, pas du texte.
 */
export declare function glyphFallback(surface: Surface, input: InteriorInput): GlyphFallback | undefined;
/** Peinture du repli : glyphes dilatés de 2 px reconstruits à partir des pixels de fond voisins (pas de rectangle). */
export declare function glyphFallbackPatch(fb: GlyphFallback, dilation?: number): PaintPatch;
export interface LocateOptions {
    /** Nombre de caractères du texte d'origine (hors espaces) : taille attendue de l'amas de glyphes ; 0 si inconnu. */
    chars?: number;
    /** Boîtes des AUTRES bulles de la page : l'intérieur retenu ne doit pas être le leur. */
    others?: readonly PxRect[];
    /** Zones de texte des autres bulles, à retirer de l'analyse (le remplissage ne les sépare pas toujours). */
    exclude?: readonly PxRect[];
}
export interface LocatedInterior {
    analysis: InteriorAnalysis;
    /** Entrée utilisée (décalée par rapport à celle demandée quand le modèle a mal calé la boîte). */
    input: InteriorInput;
    /** Décalage vertical (px) retenu par rapport à la boîte du modèle. */
    dy: number;
}
/**
 * Part (0..1) du pourtour de l'intérieur (anneau de 2 px autour) formée de pixels nettement plus sombres que le fond : le trait du
 * contour d'une bulle. Une queue ou une brèche en retire un peu ; une plage claire du dessin n'en a presque pas.
 */
export declare function contourDarkness(an: InteriorAnalysis): number;
/**
 * Retire de l'analyse ce qui tombe dans le cœur (70 % centraux) d'une AUTRE bulle : deux bulles qui se touchent ne sont pas séparées par le
 * remplissage, et le texte de la voisine ne doit pas être effacé (ni lettré) par celle-ci. L'étendue de l'encre est recalculée.
 */
export declare function excludeOtherBubbles(an: InteriorAnalysis, others: readonly PxRect[]): InteriorAnalysis;
/**
 * Intérieur de la bulle, avec recherche autour de la boîte du modèle quand elle est mal calée. L'analyse à la boîte donnée est gardée
 * si le contour est fermé ; sinon (introuvable, ou contour « ouvert » parce que la fenêtre d'analyse coupait la bulle) on rejoue
 * l'analyse avec la boîte et le point de départ décalés verticalement (± jusqu'à une hauteur de bulle). Un candidat n'est retenu que s'il
 * est fermé, si son amas de glyphes a la taille attendue du texte d'origine (nombre d'amas ≈ nombre de caractères), s'il recouvre
 * assez la boîte du modèle et s'il n'est pas l'intérieur d'une autre bulle ; le moins décalé l'emporte à qualité égale.
 */
export declare function locateInterior(surface: Surface, input: InteriorInput, options?: LocateOptions): LocatedInterior | undefined;
/**
 * Bulle translucide (le dessin se voit à travers) : les glyphes (sombres sur le voile clair) sont reconstruits par exemplaires à partir
 * des seuls pixels de l'intérieur hors glyphes : le voile et le dessin qu'il laisse voir sont prolongés, jamais repeints en aplat.
 * Le contour n'est pas touché (hors de l'intérieur). Undefined si l'intérieur n'offre pas de pièce source.
 */
export declare function translucentPatch(an: InteriorAnalysis, dilation?: number): PaintPatch;
/** Repli d'une bulle translucide : tout l'intérieur (contour exclu) repeint en aplat de la couleur claire dominante de la bulle. */
export declare function opaqueInteriorPatch(an: InteriorAnalysis): PaintPatch;
/**
 * Nombre de pixels peints qui ressemblent encore à de l'encre : nettement plus sombres (écart de luminance > `margin`) que le 2e centile
 * des pixels de l'intérieur hors glyphes (le plus sombre du voile ou du dessin vu au travers). 0 = plus aucun reste de glyphe.
 */
export declare function inkResidue(an: InteriorAnalysis, patch: PaintPatch, margin?: number): number;
