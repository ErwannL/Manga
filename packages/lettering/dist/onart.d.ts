import type { PaintPatch } from './interior.js';
import type { Pixels, PxRect, Rgb, Surface } from './types.js';
/** Part maximale de pixels de contour pour qu'un fond soit jugé « uni ou dégradé doux ». */
export declare const SMOOTH_EDGE_DENSITY = 0.05;
export interface OnArtAnalysis {
    rect: PxRect;
    pixels: Pixels;
    /** Pixels des glyphes (remplissage et contour). */
    glyph: Uint8Array;
    /** Glyphes dilatés : zone à reconstruire. */
    erase: Uint8Array;
    fillColor: Rgb;
    outlineColor?: Rgb;
    /** Inclinaison du texte d'origine (radians, 0 si pas fiable). */
    angle: number;
    smooth: boolean;
    edgeDensity: number;
    /** Part du voisinage (hors glyphes) occupée par du détail structuré : contours forts et continus d'un visage ou d'un personnage, pas du grain. */
    detail: number;
    /** Boîte des glyphes (coordonnées de la surface). */
    ink: PxRect;
    /** Épaisseur moyenne (px) du contour des glyphes (0 sans contour). */
    outlineWidth: number;
    /** Halo lumineux ou ombre autour des lettres : couleur au ras du texte et rayon (px). */
    glow?: {
        color: Rgb;
        radius: number;
    };
    /** Lettres reconnues à leur construction (cœur cerné d'un liseré, ou composantes nettes contenues dans la boîte), pas à la seule couleur. */
    drawn?: boolean;
}
/** Carte des contours (laplacien 4 voisins au-delà de `threshold`) : 1 = contour. Les bords de la fenêtre ne sont pas évalués. */
export declare function edgeMap(px: Pixels, threshold?: number): Uint8Array;
/** Gradient (plus grand écart par canal, différences centrées) d'une copie lissée en 3x3 : le grain et les artefacts JPEG disparaissent, les contours du dessin restent. */
export declare function structureMap(px: Pixels, threshold: number): Uint8Array;
/**
 * Inclinaison (radians, sens horaire, 0 si inutile ou peu fiable) des lignes d'un texte, d'après le masque de ses glyphes. Les composantes
 * connexes sont regroupées en lignes (profil de projection à l'angle qui aligne le mieux les lignes) ; chaque ligne d'au moins 3
 * composantes donne une droite de base (régression des centres) ; l'angle est la médiane des lignes, sinon celui du profil. Plage 2..20°.
 */
export declare function estimateTilt(mask: Uint8Array, w: number, h: number): number;
/** Ce que le modèle a lu d'un texte : son encre, et son nombre de caractères sans les espaces. */
export interface OnArtHints {
    ink?: Rgb | undefined;
    chars?: number | undefined;
}
/**
 * Analyse un texte sur le dessin : `ext` est sa boîte (modèle ou pixels), `exclude` celles des autres textes de la page. Undefined si aucun
 * glyphe n'est trouvé.
 */
export declare function analyzeOnArt(surface: Surface, ext: PxRect, exclude?: readonly PxRect[], hints?: OnArtHints): OnArtAnalysis | undefined;
/**
 * Efface les glyphes : reconstruction du fond à partir des pixels voisins, bord adouci de 1 px. Fond lisse (aplat, dégradé) : diffusion
 * harmonique. Fond texturé (grain, fumée, éclaboussures) : diffusion pour les basses fréquences, grain recopié depuis des pièces voisines.
 */
export declare function onArtPatch(an: OnArtAnalysis): PaintPatch;
/**
 * Rupture de ton au bord d'une pièce peinte : par tuile le long du bord, écart entre la couleur moyenne juste dedans (peinte) et juste
 * dehors (dessin d'origine), moins l'écart naturel du dessin entre deux bandes voisines (rayures, plis) ; on rend le 80e centile. Le grain
 * et la trame se compensent dans les moyennes : seul un morceau du mauvais endroit (visage clair recopié sur une nuit) ressort.
 */
export declare function toneSeam(an: OnArtAnalysis, patch: PaintPatch): number;
/** Mesure de la qualité d'un nettoyage sur le dessin (pièce de peinture comparée à son voisinage non peint). */
export interface InpaintResidual {
    /** Écart moyen (plus grand écart par canal) entre un pixel peint au bord de la pièce et son voisin non peint, rapporté à l'écart naturel de deux voisins du dessin (1 = raccord invisible). */
    seamRatio: number;
    /** Énergie de gradient de l'intérieur peint / énergie du dessin voisin : bien en dessous de 1 = zone lissée sur un dessin détaillé. */
    energyRatio: number;
    /** Énergie de gradient (par pixel) du dessin autour de la pièce. */
    ringEnergy: number;
    /** Pixels entièrement peints. */
    area: number;
}
/**
 * Qualité de l'effacement : continuité au bord de la pièce (« raccord ») et énergie de gradient de l'intérieur reconstruit comparée à celle
 * du dessin voisin. Un effacement qui réussit prolonge le dessin (raccord ≈ écart naturel, énergie comparable) ; sur une zone détaillée
 * (visage, vêtement), la reconstruction produit des plaques lissées ou des blocs : raccord élevé, énergie très inférieure.
 */
export declare function inpaintResidual(an: OnArtAnalysis, patch: PaintPatch): InpaintResidual;
/**
 * Emplacement d'une légende `width` x `height` autour de `ext` : le rectangle de plus faible densité de contours (le dessin y est
 * calme : ni visage ni trait fin), pas trop loin du texte, sans recouvrir `ext` ni, si possible, les autres textes (`avoid`). Undefined
 * si rien ne tient dans la surface.
 */
export declare function pickCaptionRect(surface: Surface, ext: PxRect, width: number, height: number, avoid?: readonly PxRect[]): {
    rect: PxRect;
    density: number;
} | undefined;
/** Bornes d'une case (coordonnées de la surface, bornes incluses). */
export interface PanelBounds {
    left: number;
    top: number;
    right: number;
    bottom: number;
}
/**
 * Bornes de la case qui contient `ink` : depuis chaque bord des glyphes, on cherche vers l'extérieur le premier trait de cadre (colonne ou
 * ligne sombre et neutre sur au moins 85 % de l'étendue du texte), sinon le bord de l'image. Le texte redessiné reste dedans.
 * `darkGround` : le sombre qui touche le texte est son fond (nuit, ombre), pas un cadre.
 */
export declare function panelBounds(surface: Surface, ink: PxRect, darkGround?: boolean): PanelBounds;
/**
 * Boîte droite (avant rotation) d'un texte incliné de `angle` dont la boîte englobante vaut `ink` : on inverse
 * W = w·cos + h·sin, H = w·sin + h·cos. Repli sur la hauteur la plus plausible quand l'inversion dégénère (angle proche de 45°, ligne fine).
 */
export declare function unrotatedSize(ink: PxRect, angle: number): {
    width: number;
    height: number;
};
/**
 * Effacement d'un texte reconnu à sa construction : diffusion sur un fond uni ou en dégradé, morceaux du dessin voisin sur un vrai dessin ;
 * entre les deux (aplat bordé de dessin), les deux sont essayés et celui qui se raccorde le mieux est gardé.
 */
export declare function drawnPatch(surface: Surface, an: OnArtAnalysis, exclude?: readonly PxRect[]): PaintPatch;
/**
 * Effacement d'une onomatopée dessinée sur le dessin : le masque des glyphes (cœur et contour, halo compris, élargi de 2 px) est
 * reconstruit par exemplaires (`inpaintPatches`) à partir d'une fenêtre élargie autour du texte : le dessin voisin (vêtement, visage,
 * aplat, décor) est prolongé par de vrais morceaux de lui-même. `exclude` : zones de texte des autres régions, jamais prises comme source.
 */
export declare function sfxArtPatch(surface: Surface, an: OnArtAnalysis, exclude?: readonly PxRect[]): PaintPatch;
