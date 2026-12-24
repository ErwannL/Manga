import { renderShapedPageSteps } from '@manga/lettering';
import type { PlanCache, ShapedBubbleSpec, ShapedReport, Surface } from '@manga/lettering';
import { langRenderOptions } from '@manga/client-core';
import type { EditDoc } from './state.js';

/** Bulles éditées vers entrées du lettrage en forme (mêmes règles que l'overlay : contour, style, taille imposée). */
export function specsFromDoc(doc: EditDoc): ShapedBubbleSpec[] {
  return doc.bubbles.map((b) => ({
    bbox: b.bbox,
    polygon: b.polygon,
    style: b.style,
    text: b.text,
    fontSize: b.fontSize,
    textBox: b.textBox,
    kind: b.kind,
    shape: b.shape,
    voice: b.voice,
    fill: b.fill,
    ink: b.ink,
    sourceText: b.sourceText,
  }));
}

/**
 * Rendu de la page localisée sur une surface : nettoyage dans la forme de chaque bulle (couleur de fond
 * échantillonnée) puis lettrage ajusté à la forme. Fonction commune à l'aperçu et à l'export PNG. `cache` : analyses gardées d'un rendu à
 * l'autre de la même image, pour qu'une correction de texte ne fasse pas réanalyser toute la page.
 */
export function renderEditedPage(surface: Surface, doc: EditDoc, lang?: string, cache?: PlanCache): ShapedReport[] {
  const steps = renderShapedPageSteps(surface, specsFromDoc(doc), langRenderOptions(lang), cache);
  for (;;) {
    const step = steps.next();
    if (step.done) return step.value;
  }
}

/** Identifiants des bulles dont le texte ne tient pas dans la forme (même à la taille minimale, ou à la taille imposée). */
export function overflowingIds(doc: EditDoc, reports: readonly ShapedReport[]): Set<string> {
  const ids = new Set<string>();
  for (const r of reports) {
    const bubble = doc.bubbles[r.index];
    if (bubble && !r.fit.fits) ids.add(bubble.id);
  }
  return ids;
}
