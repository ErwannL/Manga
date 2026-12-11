import type { FitResult } from './fit.js';
import type { PxRect, RelBox, Rgb, Surface } from './types.js';
export interface RenderOptions {
    /** Marge (px) entre la bbox et la zone effacée, pour préserver le contour de la bulle. Défaut : 4 % du petit côté (2 à 8 px). */
    margin?: number;
    /** Marge intérieure (px) entre la zone effacée et le texte. Défaut : 6 % du petit côté (2 px minimum). */
    padding?: number;
    minFont?: number;
    maxFont?: number;
    lineHeight?: number;
    /** Couleur du texte ; par défaut noir ou blanc selon le fond. */
    textColor?: Rgb;
    /** Langue du texte lettré (BCP-47) : césure par mots/graphèmes selon l'écriture. */
    lang?: string;
    /**
     * Politique pour une onomatopée ou un texte libre sur le dessin : `auto` (défaut) l'efface et le redessine dans le même style ; un
     * texte libre sur un dessin chargé garde l'original avec une légende au calme ; une onomatopée n'a de légende que dans le cas
     * « impossible » (`SFX_IMPOSSIBLE_COVER` / `SFX_IMPOSSIBLE_DETAIL`) ; `caption` garde toujours l'original ; `erase` l'efface toujours.
     */
    sfxPolicy?: 'auto' | 'caption' | 'erase';
    /**
     * Texte de panneau (voix `sign` : étiquette d'objet, affiche, couverture) : jamais effacé ni repeint. `skip` (défaut) : l'original reste
     * tel quel, sans légende, sauf les affiches de taille lisible qui reçoivent une légende ; `caption` : tout panneau écrit dans une
     * langue non latine reçoit une légende au calme.
     */
    signText?: 'skip' | 'caption';
    /** Écriture de droite à gauche (arabe, hébreu, persan, ourdou) : direction `rtl` sur la surface. */
    rtl?: boolean;
}
export interface BubbleSpec {
    bbox: RelBox;
    text: string;
    /** Taille de police imposée (px) ; sinon la plus grande qui tient. */
    fontSize?: number | null;
}
export interface BubblePlan {
    /** Zone remplie par le nettoyage (px). */
    cleanRect: PxRect;
    /** Zone disponible pour le texte (px). */
    textRect: PxRect;
    background: Rgb;
}
export interface BubbleReport extends BubblePlan {
    fit: FitResult;
}
/** Zones de nettoyage et de texte d'une bulle, ou undefined si la bbox est vide. */
export declare function planBubble(surface: Surface, bbox: RelBox, options?: RenderOptions): BubblePlan | undefined;
/** Efface le texte d'origine : remplit chaque zone par la couleur de fond médiane de son intérieur. */
export declare function cleanBubbles(surface: Surface, boxes: readonly RelBox[], options?: RenderOptions): BubblePlan[];
/** Dessine le texte de chaque bulle, centré, à la plus grande taille qui tient. */
export declare function letterBubbles(surface: Surface, specs: readonly BubbleSpec[], options?: RenderOptions, plans?: ReadonlyArray<BubblePlan | undefined>): BubbleReport[];
/** Page localisée : nettoyage de toutes les bulles puis lettrage. */
export declare function renderLocalizedPage(surface: Surface, specs: readonly BubbleSpec[], options?: RenderOptions): BubbleReport[];
