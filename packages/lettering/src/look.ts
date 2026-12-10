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
  /** Voix douce (murmure) : texte adouci vers le fond (aucune police fine n'est embarquée, l'effet « léger » passe par la couleur). */
  soft?: boolean;
}

/** Voix déduite de l'ancien `style` quand le détecteur ne la fournit pas. */
export function voiceFromStyle(style: LetterStyle | undefined): LetterVoice {
  return style === 'thought' ? 'thought' : style === 'shout' ? 'shout' : 'normal';
}

/** Nature déduite de l'ancien `style` quand le détecteur ne la fournit pas. */
export function kindFromStyle(style: LetterStyle | undefined): LetterKind {
  return style === 'sfx' ? 'sfx' : style === 'narration' ? 'narration' : 'bubble';
}

/**
 * Typographie d'une zone de texte selon sa voix et sa nature :
 * - cri : police d'affichage, capitales, plus gros ; murmure : italique fin, plus petit ;
 * - voix robotique : chasse fixe, capitales ; voix démoniaque : police d'affichage lourde (contour), capitales ;
 * - pensée : italique ; onomatopée : police d'affichage en capitales ; narration : police BD, plus grande ; panneau : police BD sobre.
 */
export function textLookFor(input: { kind?: LetterKind | undefined; voice?: LetterVoice | undefined; style?: LetterStyle | undefined }): TextLook {
  const voice = input.voice ?? voiceFromStyle(input.style);
  const kind = input.kind ?? kindFromStyle(input.style);
  if (kind === 'sfx') return { style: { family: 'display', bold: false, italic: false }, upper: true, sizeFactor: 1, heavy: false };
  switch (voice) {
    case 'shout':
      return { style: { family: 'display', bold: false, italic: false }, upper: true, sizeFactor: 1.3, heavy: false };
    case 'whisper':
      return { style: { family: 'comic', bold: false, italic: true }, upper: false, sizeFactor: 0.8, heavy: false, soft: true };
    case 'robotic':
      return { style: { family: 'mono', bold: true, italic: false }, upper: true, sizeFactor: 0.9, lineHeight: 1.2, heavy: false };
    case 'demonic':
      return { style: { family: 'display', bold: false, italic: false }, upper: true, sizeFactor: 1.1, heavy: true };
    case 'thought':
      return { style: { family: 'comic', bold: true, italic: true }, upper: false, sizeFactor: 1, heavy: false };
    case 'sign':
      return { style: { family: 'comic', bold: false, italic: false }, upper: false, sizeFactor: 0.9, heavy: false };
    default:
      return { style: { family: 'comic', bold: true, italic: false }, upper: false, sizeFactor: kind === 'narration' ? 1.4 : 1, heavy: false };
  }
}
