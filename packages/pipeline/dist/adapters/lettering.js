import { cleanShapedBubbles, letterShapedBubbles, pxToRel } from '@manga/lettering';
/** Bulle du pipeline (pixels) vers entrée du nettoyage et du lettrage en forme (relatif à l'image). */
function specOf(page, bubble, text) {
    return {
        bbox: pxToRel(bubble.bbox, page.width, page.height),
        text,
        ...(bubble.textBox ? { textBox: pxToRel(bubble.textBox, page.width, page.height) } : {}),
        ...(bubble.polygon ? { polygon: bubble.polygon.map((p) => ({ x: p.x / page.width, y: p.y / page.height })) } : {}),
        ...(bubble.style ? { style: bubble.style } : {}),
        ...(bubble.kind ? { kind: bubble.kind } : {}),
        ...(bubble.shape ? { shape: bubble.shape } : {}),
        ...(bubble.voice ? { voice: bubble.voice } : {}),
        ...(bubble.fill ? { fill: bubble.fill } : {}),
        ...(bubble.ink ? { ink: bubble.ink } : {}),
    };
}
/** Efface le texte d'origine (masque de la boîte serrée dilatée : aplat de la couleur de la bulle, ou prolongement du fond ; onomatopées conservées). Opt-in : remplace `NoopCleaner`. */
export class SurfaceCleaner {
    backend;
    options;
    constructor(backend, options = {}) {
        this.backend = backend;
        this.options = options;
    }
    async clean(page, bubbles) {
        if (bubbles.length === 0)
            return page;
        const surface = await this.backend.open(page);
        cleanShapedBubbles(surface, bubbles.map((b) => specOf(page, b, '')), this.options);
        return this.backend.export(surface, page);
    }
}
/** Dessine les traductions dans la forme de chaque bulle, à la plus grande taille qui tient, avec la typographie de sa voix. Opt-in : remplace `NoopLetterer`. */
export class SurfaceLetterer {
    backend;
    options;
    constructor(backend, options = {}) {
        this.backend = backend;
        this.options = options;
    }
    async letter(page, placements) {
        if (placements.length === 0)
            return page;
        const surface = await this.backend.open(page);
        letterShapedBubbles(surface, placements.map((p) => specOf(page, p.bubble, p.translation.text)), this.options);
        return this.backend.export(surface, page);
    }
}
//# sourceMappingURL=lettering.js.map