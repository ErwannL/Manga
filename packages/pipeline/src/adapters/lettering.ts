import { cleanBubbles, letterBubbles, pxToRel } from '@manga/lettering';
import type { BubbleSpec, RenderOptions, Surface } from '@manga/lettering';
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

const rel = (page: Page, bubble: Bubble) => pxToRel(bubble.bbox, page.width, page.height);

/** Efface le texte d'origine (couleur de fond dominante du bord de chaque bulle). Opt-in : remplace `NoopCleaner`. */
export class SurfaceCleaner implements Cleaner {
  constructor(
    private readonly backend: RasterBackend,
    private readonly options: RenderOptions = {},
  ) {}

  async clean(page: Page, bubbles: Bubble[]): Promise<Page> {
    if (bubbles.length === 0) return page;
    const surface = await this.backend.open(page);
    cleanBubbles(
      surface,
      bubbles.map((b) => rel(page, b)),
      this.options,
    );
    return this.backend.export(surface, page);
  }
}

/** Dessine les traductions, centrées, à la plus grande taille qui tient. Opt-in : remplace `NoopLetterer`. */
export class SurfaceLetterer implements Letterer {
  constructor(
    private readonly backend: RasterBackend,
    private readonly options: RenderOptions = {},
  ) {}

  async letter(page: Page, placements: Array<{ bubble: Bubble; translation: Translation }>): Promise<Page> {
    if (placements.length === 0) return page;
    const surface = await this.backend.open(page);
    const specs: BubbleSpec[] = placements.map((p) => ({ bbox: rel(page, p.bubble), text: p.translation.text }));
    letterBubbles(surface, specs, this.options);
    return this.backend.export(surface, page);
  }
}
