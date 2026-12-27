import type { LetterKind, LetterStyle, LetterVoice, TextStyle } from './types.js';
/** Aspect typographique d'une zone de texte : police, casse et échelle de la taille maximale. */
export interface TextLook {
    style: TextStyle;
    /** Capitales (cris, onomatopées, voix robotique ou démoniaque). */
    upper: boolean;
    /** Multiplicateur de la taille maximale de police (cri : plus grand ; murmure : plus petit). */
    sizeFactor: number;
    /** Interligne en multiple de la taille de police ; absent : valeur par défaut. */
    lineHeight?: number;
    /** Texte blanc sur fond noir ou noir sur fond clair, avec une graisse accentuée par un contour de la couleur du texte. */
    heavy: boolean;
    /** Voix douce (murmure) : police fine italique (graisse 300) et texte légèrement adouci vers le fond. */
    soft?: boolean;
}
/** Voix déduite de l'ancien `style` quand le détecteur ne la fournit pas. */
export declare function voiceFromStyle(style: LetterStyle | undefined): LetterVoice;
/** Nature déduite de l'ancien `style` quand le détecteur ne la fournit pas. */
export declare function kindFromStyle(style: LetterStyle | undefined): LetterKind;
/**
 * Typographie d'une zone de texte selon sa voix et sa nature :
 * - cri : police d'affichage, capitales, plus gros ; murmure : italique fin, plus petit ;
 * - voix robotique : chasse fixe, capitales ; voix démoniaque : police d'affichage lourde (contour), capitales ;
 * - pensée : italique ; onomatopée : police d'affichage en capitales ; narration : police BD, plus grande ; panneau : police BD sobre.
 */
export declare function textLookFor(input: {
    kind?: LetterKind | undefined;
    voice?: LetterVoice | undefined;
    style?: LetterStyle | undefined;
}): TextLook;
