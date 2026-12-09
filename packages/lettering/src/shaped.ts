import { WHITE, sampleBubbleBackground, textColorFor } from './background.js';
import { fitInShape } from './fit-shape.js';
import type { ShapeFitResult } from './fit-shape.js';
import type { RenderOptions } from './render.js';
import { boundsRect, containsPoint, insetShape, scaleShape, shapeBounds, shapeFromBubble } from './shape.js';
import type { Shape } from './shape.js';
import type { LetterStyle, Pixels, RelBox, RelPoint, Rgb, Surface, TextStyle } from './types.js';

/** Une bulle à nettoyer puis lettrer dans sa forme. */
export interface ShapedBubbleSpec {
  bbox: RelBox;
  /** Contour de la bulle (relatif à l'image) ; absent : ellipse inscrite dans `bbox`. */
  polygon?: readonly RelPoint[] | undefined;
  text: string;
  /** Absent : dialogue ordinaire. */
  style?: LetterStyle | undefined;
  /** Taille de police imposée (px) ; sinon la plus grande qui tient. */
  fontSize?: number | null | undefined;
}

export interface ShapedPlan {
  /** Contour détecté (ou ellipse inscrite). */
  shape: Shape;
  /** Zone remplie par le nettoyage : le contour de la bulle, un peu réduit pour garder le trait. */
  cleanShape: Shape;
  /** Zone où le texte doit tenir : `cleanShape` réduite de la marge intérieure. */
  textShape: Shape;
  background: Rgb;
}

export interface ShapedReport extends ShapedPlan {
  /** Indice de la bulle dans les `specs` fournies (les bulles vides ou sans bbox n'ont pas de rapport). */
  index: number;
  fit: ShapeFitResult;
  textStyle: TextStyle;
  /** Texte réellement dessiné (casse appliquée). */
  text: string;
}

const clamp = (n: number, min: number, max: number): number => Math.min(max, Math.max(min, n));

/** Style typographique : italique pour la pensée, police d'affichage en capitales pour cris et onomatopées. */
export function textStyleFor(style: LetterStyle | undefined): TextStyle {
  switch (style) {
    case 'thought':
      return { family: 'comic', bold: true, italic: true };
    case 'shout':
    case 'sfx':
      return { family: 'display', bold: false, italic: false };
    default:
      return { family: 'comic', bold: true, italic: false };
  }
}

/** Casse du lettrage : naturelle (celle de la traduction) sauf cris et onomatopées, en capitales. */
export function applyCase(text: string, style: LetterStyle | undefined): string {
  return style === 'shout' || style === 'sfx' ? text.toLocaleUpperCase('fr') : text;
}

/**
 * Couleur de fond de la bulle : médiane des pixels de l'intérieur de la zone nettoyée (le texte en couvre une minorité),
 * avec la couronne extérieure (entre 80 % et 100 % de la zone) comme garde-fou pour les bulles très chargées.
 */
function sampleShapeBackground(region: Pixels, originX: number, originY: number, shape: Shape): Rgb {
  const core = scaleShape(shape, 0.8);
  const global = (x: number, y: number): [number, number] => [originX + x + 0.5, originY + y + 0.5];
  return sampleBubbleBackground(region, {
    interior: (x, y) => containsPoint(shape, ...global(x, y)),
    rim: { mask: (x, y) => containsPoint(shape, ...global(x, y)) && !containsPoint(core, ...global(x, y)) },
  });
}

/** Zones de nettoyage et de texte d'une bulle, ou undefined si sa bbox est vide. */
export function planShapedBubble(surface: Surface, spec: ShapedBubbleSpec, options: RenderOptions = {}): ShapedPlan | undefined {
  const shape = shapeFromBubble(spec.bbox, spec.polygon, spec.style, surface.width, surface.height);
  if (!shape) return undefined;
  const b = shapeBounds(shape);
  const small = Math.min(b.right - b.left, b.bottom - b.top);
  const cleanShape = insetShape(shape, options.margin ?? clamp(Math.round(small * 0.04), 2, 8));
  const textShape = insetShape(cleanShape, options.padding ?? Math.max(3, Math.round(small * 0.08)));
  const area = boundsRect(cleanShape, surface.width, surface.height);
  const background = area ? sampleShapeBackground(surface.getPixels(area), area.x, area.y, cleanShape) : WHITE;
  return { shape, cleanShape, textShape, background };
}

function fillPlan(surface: Surface, plan: ShapedPlan): void {
  if (surface.fillShape) {
    surface.fillShape(plan.cleanShape, plan.background);
    return;
  }
  const rect = boundsRect(plan.cleanShape, surface.width, surface.height);
  if (rect) surface.fillRect(rect, plan.background);
}

/** Efface le texte d'origine : remplit chaque forme par la couleur de fond échantillonnée dans la bulle. */
export function cleanShapedBubbles(surface: Surface, specs: readonly ShapedBubbleSpec[], options: RenderOptions = {}): ShapedPlan[] {
  // Tous les échantillons avant tout remplissage, pour que des bulles voisines ne se contaminent pas.
  const plans = specs.map((s) => planShapedBubble(surface, s, options));
  const done: ShapedPlan[] = [];
  for (const plan of plans) {
    if (!plan) continue;
    fillPlan(surface, plan);
    done.push(plan);
  }
  return done;
}

/** Dessine chaque traduction dans la forme de sa bulle (taille auto, césure, centrage). */
export function letterShapedBubbles(
  surface: Surface,
  specs: readonly ShapedBubbleSpec[],
  options: RenderOptions = {},
  plans?: ReadonlyArray<ShapedPlan | undefined>,
): ShapedReport[] {
  const reports: ShapedReport[] = [];
  specs.forEach((spec, i) => {
    const plan = plans?.[i] ?? planShapedBubble(surface, spec, options);
    if (!plan || spec.text.trim() === '') return;
    const textStyle = textStyleFor(spec.style);
    surface.useTextStyle?.(textStyle);
    surface.useTextDirection?.(options.rtl ? 'rtl' : 'ltr');
    const text = applyCase(spec.text, spec.style);
    const fit = fitInShape({
      shape: plan.textShape,
      text,
      measureText: (t, px) => surface.measureText(t, px),
      ...(options.minFont !== undefined ? { minFont: options.minFont } : {}),
      ...(options.maxFont !== undefined ? { maxFont: options.maxFont } : {}),
      ...(options.lineHeight !== undefined ? { lineHeight: options.lineHeight } : {}),
      ...(spec.fontSize ? { fontSize: spec.fontSize } : {}),
      ...(options.lang ? { lang: options.lang } : {}),
    });
    const color = options.textColor ?? textColorFor(plan.background);
    for (const line of fit.lines) surface.drawText(line.text, line.centerX, line.top, fit.fontSize, color);
    reports.push({ ...plan, index: i, fit, textStyle, text });
  });
  return reports;
}

/** Page localisée dans la forme des bulles : nettoyage de toutes les bulles puis lettrage. */
export function renderShapedPage(surface: Surface, specs: readonly ShapedBubbleSpec[], options: RenderOptions = {}): ShapedReport[] {
  const plans = specs.map((s) => planShapedBubble(surface, s, options));
  for (const plan of plans) if (plan) fillPlan(surface, plan);
  return letterShapedBubbles(surface, specs, options, plans);
}
