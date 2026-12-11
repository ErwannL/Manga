/** Voix déduite de l'ancien `style` quand le détecteur ne la fournit pas. */
export function voiceFromStyle(style) {
    return style === 'thought' ? 'thought' : style === 'shout' ? 'shout' : 'normal';
}
/** Nature déduite de l'ancien `style` quand le détecteur ne la fournit pas. */
export function kindFromStyle(style) {
    return style === 'sfx' ? 'sfx' : style === 'narration' ? 'narration' : 'bubble';
}
/**
 * Typographie d'une zone de texte selon sa voix et sa nature :
 * - cri : police d'affichage, capitales, plus gros ; murmure : italique fin, plus petit ;
 * - voix robotique : chasse fixe, capitales ; voix démoniaque : police d'affichage lourde (contour), capitales ;
 * - pensée : italique ; onomatopée : police d'affichage en capitales ; narration : police BD, plus grande ; panneau : police BD sobre.
 */
export function textLookFor(input) {
    const voice = input.voice ?? voiceFromStyle(input.style);
    const kind = input.kind ?? kindFromStyle(input.style);
    if (kind === 'sfx')
        return { style: { family: 'display', bold: false, italic: false }, upper: true, sizeFactor: 1, heavy: false };
    switch (voice) {
        case 'shout':
            return { style: { family: 'display', bold: false, italic: false }, upper: true, sizeFactor: 1.3, heavy: false };
        case 'whisper':
            return { style: { family: 'comic', bold: false, italic: true, light: true }, upper: false, sizeFactor: 0.8, heavy: false, soft: true };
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
//# sourceMappingURL=look.js.map