import type { ShapeFitResult } from './fit-shape.js';
import type { PaintPatch } from './interior.js';
import type { TextLook } from './look.js';
import type { PanelBounds } from './onart.js';
import type { RenderOptions } from './render.js';
import type { BubbleBoxes } from './shared-bubble.js';
import type { Shape } from './shape.js';
import type { LetterKind, LetterShape, LetterStyle, LetterVoice, PxRect, RelBox, RelPoint, Rgb, Surface, TextStyle } from './types.js';
/** Une bulle à nettoyer puis lettrer dans sa forme. */
export interface ShapedBubbleSpec {
    /** Boîte de la bulle (ou de la zone de texte quand il n'y a pas de bulle). */
    bbox: RelBox;
    /** Boîte SERRÉE du texte d'origine : point de départ de la recherche des glyphes (affinée sur les pixels). */
    textBox?: RelBox | undefined;
    /** Contour de la bulle (relatif à l'image) ; absent : ellipse inscrite dans `bbox`. */
    polygon?: readonly RelPoint[] | undefined;
    text: string;
    /** Absent : dialogue ordinaire. */
    style?: LetterStyle | undefined;
    kind?: LetterKind | undefined;
    shape?: LetterShape | undefined;
    voice?: LetterVoice | undefined;
    /** Fond de la bulle et encre d'origine (`#rrggbb`) vus par le modèle : indices, les pixels font foi. */
    fill?: string | undefined;
    ink?: string | undefined;
    /** Texte d'origine : sert à estimer la taille des caractères d'origine (la traduction n'est pas lettrée beaucoup plus petite). */
    sourceText?: string | undefined;
    /** Texte d'origine vertical (japonais) : la traduction horizontale est lettrée dans tout l'intérieur, plus haut que large. */
    vertical?: boolean | undefined;
    /** Zone coupée par le bord de la plage traduite : ni nettoyée ni lettrée (pas de demi-bulle). */
    partial?: boolean | undefined;
    /** Taille de police imposée (px) ; sinon la plus grande qui tient. */
    fontSize?: number | null | undefined;
}
/**
 * `fill` : texte d'une bulle effacé à l'intérieur de son contour (glyphes seuls, jamais le trait) ; `erase` : texte posé sur un fond
 * uni ou en dégradé doux, effacé par reconstruction puis redessiné dans le même style ; `caption` : le texte d'origine est conservé et
 * la traduction est écrite en légende au calme à côté (dessin chargé) ; `skip` : zone coupée par le bord de la plage, rien n'est fait.
 */
export type CleanMode = 'fill' | 'erase' | 'caption' | 'skip';
export interface ShapedPlan {
    /** Contour détecté (ou ellipse inscrite). */
    shape: Shape;
    /** Boîte englobante de la zone peinte par le nettoyage (la peinture elle-même suit les glyphes, jamais un rectangle). */
    cleanShape: Shape;
    /** Zone où le texte doit tenir : l'intérieur réel de la bulle (masque), sinon une forme inscrite. */
    textShape: Shape;
    /** Couleur de remplissage (couleur de la bulle). */
    background: Rgb;
    mode: CleanMode;
    /** Étendue du texte d'origine (px), affinée sur les pixels. */
    textRect: PxRect;
    /** Boîte englobante de la peinture (px). */
    maskRect: PxRect;
    kind: LetterKind;
    look: TextLook;
    /** Taille estimée des caractères d'origine (px), 0 si inconnue. */
    sourceGlyph: number;
    /** Zone de la légende en mode `caption`. */
    captionRect?: PxRect;
    /** Peinture de nettoyage : pixels RGBA sur un rectangle, alpha nul hors de la zone à effacer. */
    patch?: PaintPatch;
    /** Intérieur trouvé par les pixels : `closed` (contour fermé), `bounded` (contour ouvert, borné par la boîte), `glyphs` (glyphes seuls). */
    interior?: 'closed' | 'bounded' | 'glyphs';
    /** Mode `erase` : couleurs et inclinaison du texte d'origine, reprises par la traduction. */
    /** Texte redessiné sur place : couleurs, inclinaison (radians) et épaisseur du contour (fraction de la taille de police). */
    redraw?: {
        fill: Rgb;
        outline?: Rgb;
        angle: number;
        strokeEm: number;
        srcWidth?: number;
        room?: {
            x: number;
            y: number;
        };
        shadow?: boolean;
        panel?: PxRect;
    };
    /** Bord gauche (px) des lignes d'origine quand elles sont alignées à gauche (fenêtre de statut, message, lettre) ; absent : centré. */
    leftEdge?: number;
    /** Texte de rectangle (bandeau) : la taille maximale suit la hauteur de la zone. */
    boxy?: boolean;
    /** Texte sur le dessin : densité de contours autour des glyphes (mesure de « dessin chargé »). */
    edgeDensity?: number;
    /** Texte sur le dessin : part du voisinage occupée par du détail structuré (visage, personnage). */
    detail?: number;
}
export interface ShapedReport extends ShapedPlan {
    /** Indice de la bulle dans les `specs` fournies (les bulles vides ou sans bbox n'ont pas de rapport). */
    index: number;
    fit: ShapeFitResult;
    textStyle: TextStyle;
    /** Texte réellement dessiné (casse appliquée). */
    text: string;
}
/** Style typographique historique (selon `style` seul). */
export declare function textStyleFor(style: LetterStyle | undefined): TextStyle;
/** Casse du lettrage : naturelle (celle de la traduction) sauf cris et onomatopées, en capitales. */
export declare function applyCase(text: string, style: LetterStyle | undefined): string;
/** Rapport de contraste WCAG entre deux couleurs. */
export declare function contrastRatio(a: Rgb, b: Rgb): number;
/**
 * Part de contours structurels (visage, personnage) du voisinage au-delà de laquelle un texte libre (pas une onomatopée, voir
 * `SFX_IMPOSSIBLE_DETAIL`) posé sur le dessin n'est pas effacé : on garde l'original et on écrit une légende. En dessous, fond lisse, grainé, fumé ou éclaboussé : effacement et lettrage sur place.
 */
export declare const BUSY_DETAIL = 0.3;
/**
 * Onomatopée sur le dessin impossible à effacer proprement (seul cas où elle garde une légende) : ses glyphes dilatés couvrent plus de
 * `SFX_IMPOSSIBLE_COVER` (60 %) de sa boîte ET le voisinage est un dessin très détaillé (part de contours structurels au-delà de
 * `SFX_IMPOSSIBLE_DETAIL`, un visage en gros plan). Partout ailleurs, même sur un personnage ou un vêtement, elle est effacée par
 * reconstruction et la traduction est redessinée par-dessus, grande, dans le même style : elle masque le reste de la reconstruction.
 */
export declare const SFX_IMPOSSIBLE_COVER = 0.6;
export declare const SFX_IMPOSSIBLE_DETAIL = 0.45;
/** Vrai si l'onomatopée analysée tombe dans le cas « impossible » (voir `SFX_IMPOSSIBLE_COVER`). */
export declare function sfxImpossible(an: {
    erase: Uint8Array;
    ink: PxRect;
    detail: number;
}): boolean;
/** Raccord (écart au voisin non peint rapporté à l'écart naturel du dessin) au-delà duquel un effacement sur le dessin est jugé abîmé. */
export declare const DAMAGED_SEAM_RATIO = 2;
/** Zone reconstruite bien plus lisse (énergie de gradient / voisinage < ce seuil) que le dessin autour (énergie > `DAMAGED_RING_ENERGY`) : plaque floue ou en blocs. */
export declare const DAMAGED_ENERGY_RATIO = 0.4;
export declare const DAMAGED_RING_ENERGY = 8;
/** Surface peinte (px) à partir de laquelle une zone lissée sur un dessin chargé se voit (une petite zone sur du grain ne se voit pas). */
export declare const DAMAGED_MIN_AREA = 20000;
/** Rupture de ton (0..255, voir `toneSeam`) au bord d'une pièce au-delà de laquelle l'effacement est jugé raté. */
export declare const DAMAGED_TONE = 45;
/**
 * Vrai si la pièce de nettoyage d'une bulle à fond uni n'est pas propre : trop de ses pixels peints restent éloignés de la couleur du
 * fond (reste de glyphes, trait de cadre mal reconstruit, halo). Une pièce propre est quasi uniforme : moins de 1 % d'écart sur les
 * bulles saines, plus de 4 % sur celles à moitié effacées.
 */
export declare function patchIsDirty(patch: {
    rect: PxRect;
    rgba: Uint8ClampedArray;
} | undefined, fill: Rgb): boolean;
/** Zones de nettoyage et de texte d'une bulle, ou undefined si sa bbox est vide. */
export declare function planShapedBubble(surface: Surface, spec: ShapedBubbleSpec, options?: RenderOptions, others?: readonly PxRect[], exclude?: readonly PxRect[], neighbours?: readonly BubbleBoxes[]): ShapedPlan | undefined;
/**
 * Régions à ne ni nettoyer ni lettrer (marquées `partial`) : (1) un fragment (texte court, ou texte contenu dans celui de l'autre) dont
 * la boîte est presque entièrement dans celle d'une région plus grande est un doublon de détection (il serait lettré par-dessus l'autre), sauf
 * si leurs textes sont à deux endroits différents : c'est alors une petite bulle (« Non. ») posée au coin d'une grande ;
 * (2) une « traduction » identique au texte d'origine (logo, marque, mot déjà latin) : le dessin n'est pas touché.
 */
export declare function dropRedundantSpecs(specs: readonly ShapedBubbleSpec[]): ShapedBubbleSpec[];
/**
 * Demi-étendues (px) disponibles autour du centre de `rect` avant de toucher le cadre de la case (marge et contour compris) : le texte
 * redessiné peut grandir sur place, sans se décaler, jusqu'à ces limites.
 */
export declare function redrawRoom(surface: Surface, ink: PxRect, rect: PxRect, outlineWidth: number): {
    x: number;
    y: number;
};
/**
 * Boîte droite (avant rotation autour de son centre) du texte redessiné : la taille du texte d'origine redressé, à peine élargie
 * (+12 % en largeur, +10 % en hauteur), centrée sur le centre d'origine ; réduite puis décalée pour que la boîte tournée (contour compris)
 * reste dans la case, à `PANEL_MARGIN` px de son cadre.
 */
export declare function redrawRect(surface: Surface, ink: PxRect, angle: number, outlineWidth: number, panel?: PanelBounds): PxRect;
/**
 * Plans déjà calculés, d'un rendu à l'autre de la MÊME page : quand les bulles arrivent par morceaux (tranches d'une bande), seules les
 * nouvelles sont analysées. Le plan ne dépend pas de la traduction, seulement de l'image, de la bulle et de ses voisines.
 */
export declare class PlanCache {
    private entries;
    /** Plan encore valable pour cette bulle et ces voisines. Une légende cherche sa place au large : toutes les voisines comptent. */
    get(key: string, near: string, all: string): {
        plan: ShapedPlan | undefined;
    } | undefined;
    set(key: string, near: string, all: string, plan: ShapedPlan | undefined): void;
    /** Oublie les bulles absentes du dernier rendu. */
    keepOnly(keys: ReadonlySet<string>): void;
    get size(): number;
}
/** Efface le texte d'origine : glyphes dilatés reconstruits à l'intérieur de la bulle (ou sur le fond uni), jamais hors de l'intérieur. */
export declare function cleanShapedBubbles(surface: Surface, allSpecs: readonly ShapedBubbleSpec[], options?: RenderOptions): ShapedPlan[];
/** Dessine chaque traduction dans la forme de sa bulle (taille auto, césure, centrage). */
export declare function letterShapedBubbles(surface: Surface, allSpecs: readonly ShapedBubbleSpec[], options?: RenderOptions, plans?: ReadonlyArray<ShapedPlan | undefined>): ShapedReport[];
/** Page localisée dans la forme des bulles : nettoyage de toutes les bulles puis lettrage. */
export declare function renderShapedPage(surface: Surface, allSpecs: readonly ShapedBubbleSpec[], options?: RenderOptions): ShapedReport[];
/**
 * `renderShapedPage` par étapes : rend la main après l'analyse de chaque bulle (de loin le plus long), puis peint et lettre toute la page
 * d'un coup, à la dernière étape. Tant que le rendu n'est pas fini, rien n'est dessiné : on peut l'abandonner. `cache` : voir `PlanCache`.
 */
export declare function renderShapedPageSteps(surface: Surface, allSpecs: readonly ShapedBubbleSpec[], options?: RenderOptions, cache?: PlanCache): Generator<void, ShapedReport[]>;
/**
 * Première moitié d'un rendu : l'analyse de chaque bulle, une par étape. C'est de loin la plus longue, et elle ne fait que lire des pixels
 * (`getPixels`) : elle peut tourner hors de la page, sans canvas ni polices. Le résultat (données simples et tableaux typés) se donne à
 * `drawShapedPageSteps` avec les mêmes bulles et les mêmes options.
 */
export declare function planShapedPageSteps(surface: Surface, allSpecs: readonly ShapedBubbleSpec[], options?: RenderOptions, cache?: PlanCache): Generator<void, Array<ShapedPlan | undefined>>;
/** Seconde moitié : efface le texte d'origine puis écrit les traductions, une bulle par étape. Ne relit pas les pixels de la page. */
export declare function drawShapedPageSteps(surface: Surface, allSpecs: readonly ShapedBubbleSpec[], options: RenderOptions, plans: ReadonlyArray<ShapedPlan | undefined>): Generator<void, ShapedReport[]>;
