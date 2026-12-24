import { PlanCache } from '@manga/lettering';
import type { ShapedReport } from '@manga/lettering';
import { LayerSurface } from '@manga/client-core';
import { renderEditedPage } from './page-render.js';
import type { EditDoc } from './state.js';
import { I18nError } from '@manga/client-core';

/**
 * Rendu canvas de la page éditée : mêmes surface (`LayerSurface`), polices embarquées et fonctions de forme
 * que l'overlay. Les pixels d'origine sont lus dans une copie intacte de l'image, jamais dans le canvas affiché :
 * un re-rendu (correction de texte) ne ré-échantillonne donc pas un fond déjà nettoyé.
 */
export class PageRenderer {
  private readonly source: CanvasRenderingContext2D;
  private readonly target: CanvasRenderingContext2D;
  private readonly plans = new PlanCache();

  constructor(
    private readonly canvas: HTMLCanvasElement,
    private readonly image: CanvasImageSource,
    /** Langue cible (BCP-47) : pile de polices, césure et direction du texte. */
    private readonly lang?: string,
  ) {
    const copy = document.createElement('canvas');
    copy.width = canvas.width;
    copy.height = canvas.height;
    const source = copy.getContext('2d', { willReadFrequently: true });
    const target = canvas.getContext('2d');
    if (!source || !target) throw new I18nError('err.canvas');
    source.drawImage(image, 0, 0, canvas.width, canvas.height);
    this.source = source;
    this.target = target;
  }

  /** Dessine l'image d'origine puis nettoie et lettre toutes les bulles ; retourne le rapport de chaque bulle lettrée. */
  render(doc: EditDoc): ShapedReport[] {
    const { canvas, target } = this;
    target.clearRect(0, 0, canvas.width, canvas.height);
    target.drawImage(this.image, 0, 0, canvas.width, canvas.height);
    return renderEditedPage(new LayerSurface(this.source, target, canvas.width, canvas.height, this.lang), doc, this.lang, this.plans);
  }
}
