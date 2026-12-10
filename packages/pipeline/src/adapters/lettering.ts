import { cleanShapedBubbles, letterShapedBubbles, pxToRel } from '@manga/lettering';
import type { RenderOptions, ShapedBubbleSpec, Surface } from '@manga/lettering';
import type { Bubble, Cleaner, Letterer, Page, Translation } from '../types.js';

/**
 * Pont entre une `Page` (octets encodés) et une `Surface` de dessin. Le pipeline reste sans DOM :
 * l'environnement fournit l'implémentation (canvas dans un navigateur, `@napi-rs/canvas`, sharp…).
 */
export interface RasterBackend {
  /** Décode la page et retourne une surface modifiable. */
  open(page: Page): Promise<Surface>;
  /** Ré-encode la surface en `Page` (mêmes dimensions que `source`, `index` conservé). */
  export(surface: Surface, source: Page): Promise<Page>;
}

/** Bulle du pipeline (pixels) vers entrée du nettoyage et du lettrage en forme (relatif à l'image). */
function specOf(page: Page, bubble: Bubble, text: string): ShapedBubbleSpec {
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
export class SurfaceCleaner implements Cleaner {
  constructor(
    private readonly backend: RasterBackend,
    private readonly options: RenderOptions = {},
  ) {}

  async clean(page: Page, bubbles: Bubble[]): Promise<Page> {
    if (bubbles.length === 0) return page;
    const surface = await this.backend.open(page);
    cleanShapedBubbles(
      surface,
      bubbles.map((b) => specOf(page, b, '')),
      this.options,
    );
    return this.backend.export(surface, page);
  }
}

/** Dessine les traductions dans la forme de chaque bulle, à la plus grande taille qui tient, avec la typographie de sa voix. Opt-in : remplace `NoopLetterer`. */
export class SurfaceLetterer implements Letterer {
  constructor(
    private readonly backend: RasterBackend,
    private readonly options: RenderOptions = {},
  ) {}

  async letter(page: Page, placements: Array<{ bubble: Bubble; translation: Translation }>): Promise<Page> {
    if (placements.length === 0) return page;
    const surface = await this.backend.open(page);
    letterShapedBubbles(
      surface,
      placements.map((p) => specOf(page, p.bubble, p.translation.text)),
      this.options,
    );
    return this.backend.export(surface, page);
  }
}
