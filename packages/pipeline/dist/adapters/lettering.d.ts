import type { RenderOptions, Surface } from '@manga/lettering';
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
/** Efface le texte d'origine (masque de la boîte serrée dilatée : aplat de la couleur de la bulle, ou prolongement du fond ; onomatopées conservées). Opt-in : remplace `NoopCleaner`. */
export declare class SurfaceCleaner implements Cleaner {
    private readonly backend;
    private readonly options;
    constructor(backend: RasterBackend, options?: RenderOptions);
    clean(page: Page, bubbles: Bubble[]): Promise<Page>;
}
/** Dessine les traductions dans la forme de chaque bulle, à la plus grande taille qui tient, avec la typographie de sa voix. Opt-in : remplace `NoopLetterer`. */
export declare class SurfaceLetterer implements Letterer {
    private readonly backend;
    private readonly options;
    constructor(backend: RasterBackend, options?: RenderOptions);
    letter(page: Page, placements: Array<{
        bubble: Bubble;
        translation: Translation;
    }>): Promise<Page>;
}
