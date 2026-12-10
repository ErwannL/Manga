import { WHITE, luminance, sampleBubbleBackground, textColorFor } from './background.js';
import { relToPx } from './geometry.js';
import { fitInShape } from './fit-shape.js';
import type { ShapeFitResult } from './fit-shape.js';
import { kindFromStyle, textLookFor, voiceFromStyle } from './look.js';
import type { TextLook } from './look.js';
import {
  applyFeather,
  clampRect,
  dilatedMask,
  dilationPad,
  edgeInterpolatedPixels,
  flatPixels,
  floodInterior,
  growRect,
  inkExtent,
  intersectRect,
  sampleRing,
  unionRect,
} from './mask.js';
import type { FloodRegion } from './mask.js';
import type { RenderOptions } from './render.js';
import { boundsRect, containsPoint, insetShape, scaleShape, shapeBounds, shapeFromBubble } from './shape.js';
import type { Shape } from './shape.js';
import type { LetterKind, LetterShape, LetterStyle, LetterVoice, Pixels, PxRect, RelBox, RelPoint, Rgb, Surface, TextStyle } from './types.js';

/** Une bulle à nettoyer puis lettrer dans sa forme. */
export interface ShapedBubbleSpec {
  /** Boîte de la bulle (ou de la zone de texte quand il n'y a pas de bulle). */
  bbox: RelBox;
  /** Boîte SERRÉE du texte d'origine : zone à effacer. Absente : l'étendue du texte est déduite des pixels de `bbox`. */
  textBox?: RelBox | undefined;
  /** Contour de la bulle (relatif à l'image) ; absent : ellipse inscrite dans `bbox`. */
  polygon?: readonly RelPoint[] | undefined;
  text: string;
  /** Absent : dialogue ordinaire. */
  style?: LetterStyle | undefined;
  kind?: LetterKind | undefined;
  shape?: LetterShape | undefined;
  voice?: LetterVoice | undefined;
  /** Fond de la bulle et encre d'origine (`#rrggbb`) vus par le modèle : indices, les pixels font foi. */
  fill?: string | undefined;
  ink?: string | undefined;
  /** Texte d'origine : sert à estimer la taille des caractères d'origine (la traduction n'est pas lettrée beaucoup plus petite). */
  sourceText?: string | undefined;
  /** Taille de police imposée (px) ; sinon la plus grande qui tient. */
  fontSize?: number | null | undefined;
}

/**
 * `fill` : aplat de la couleur de la bulle sur le masque (texte dans une bulle) ; `feather` : remplissage par les bords du
 * dessin (aplat ou dégradé), bord adouci (texte sans bulle sur fond uni ou doux) ; `caption` : le texte d'origine est
 * conservé et la traduction est écrite en légende à côté (onomatopées, texte libre sur un dessin chargé).
 */
export type CleanMode = 'fill' | 'feather' | 'caption';

export interface ShapedPlan {
  /** Contour détecté (ou ellipse inscrite). */
  shape: Shape;
  /** Zone effacée par le nettoyage : le masque de texte (boîte serrée dilatée), rectangle. Sans effet en mode `caption`. */
  cleanShape: Shape;
  /** Zone où le texte doit tenir. */
  textShape: Shape;
  /** Couleur de remplissage (couleur de la bulle, ou médiane de l'anneau autour du masque). */
  background: Rgb;
  mode: CleanMode;
  /** Étendue du texte d'origine (px). */
  textRect: PxRect;
  /** Masque de nettoyage (px). */
  maskRect: PxRect;
  kind: LetterKind;
  look: TextLook;
  /** Taille estimée des caractères d'origine (px), 0 si inconnue. */
  sourceGlyph: number;
  /** Zone de la légende en mode `caption`. */
  captionRect?: PxRect;
  /** Remplissage des bords en dégradé (anneau non uni) plutôt qu'en aplat. */
  gradient?: boolean;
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

/** Style typographique historique (selon `style` seul). */
export function textStyleFor(style: LetterStyle | undefined): TextStyle {
  return textLookFor({ style }).style;
}

/** Casse du lettrage : naturelle (celle de la traduction) sauf cris et onomatopées, en capitales. */
export function applyCase(text: string, style: LetterStyle | undefined): string {
  return style === 'shout' || style === 'sfx' ? text.toLocaleUpperCase('fr') : text;
}

function parseHex(hex: string | undefined): Rgb | undefined {
  if (!hex || !/^#[0-9a-fA-F]{6}$/.test(hex)) return undefined;
  return { r: parseInt(hex.slice(1, 3), 16), g: parseInt(hex.slice(3, 5), 16), b: parseInt(hex.slice(5, 7), 16) };
}

/** Rapport de contraste WCAG entre deux couleurs. */
export function contrastRatio(a: Rgb, b: Rgb): number {
  const la = luminance(a);
  const lb = luminance(b);
  return (Math.max(la, lb) + 0.05) / (Math.min(la, lb) + 0.05);
}

/** Dans un ellipse (rayon `scale` fois celui de la boîte) ? */
function inEllipse(box: PxRect, x: number, y: number, scale: number): boolean {
  const dx = (x - (box.x + box.width / 2)) / ((box.width / 2) * scale);
  const dy = (y - (box.y + box.height / 2)) / ((box.height / 2) * scale);
  return dx * dx + dy * dy <= 1;
}

const corners = (r: PxRect): Array<[number, number]> => [
  [r.x, r.y],
  [r.x + r.width, r.y],
  [r.x, r.y + r.height],
  [r.x + r.width, r.y + r.height],
];

/** Part du rayon de la forme réservée au trait et aux picots du bord, selon le contour. */
const SHAPE_INSET: Record<LetterShape, number> = { oval: 0.1, cloud: 0.12, jagged: 0.15, rect: 0.06, none: 0.03 };

/** Rayon (part de l'ellipse de la boîte) dans lequel le masque doit rester : les picots et nuages ont un bord intérieur plus rentré. */
const ELLIPSE_SAFE: Record<LetterShape, number> = { oval: 0.94, rect: 1, none: 1, cloud: 0.88, jagged: 0.82 };

/** Taille de police minimale lisible, proportionnelle à la largeur de la page. */
const legibleMin = (surface: Surface): number => clamp(Math.round(surface.width * 0.012), 9, 14);

/** Étendue du texte d'origine : boîte serrée du modèle, sinon déduite des pixels de la bulle (nettoyage des anciens résultats sans boîte serrée). */
function textExtent(surface: Surface, bboxPx: PxRect, textPx: PxRect | undefined, framed: boolean, bubbleBackground: () => Rgb): PxRect {
  if (textPx && textPx.width >= 3 && textPx.height >= 3) return textPx;
  const { width: W, height: H } = surface;
  if (framed) {
    // Dans une bulle : on cherche l'encre à l'intérieur de la boîte, un peu rentrée pour ignorer le trait du contour.
    const mx = Math.max(2, Math.round(bboxPx.width * 0.05));
    const my = Math.max(2, Math.round(bboxPx.height * 0.05));
    const search = clampRect({ x: bboxPx.x + mx, y: bboxPx.y + my, width: bboxPx.width - 2 * mx, height: bboxPx.height - 2 * my }, W, H);
    const found = search ? inkExtent(surface, search, bubbleBackground()) : undefined;
    return found ?? clampRect({ x: bboxPx.x + mx, y: bboxPx.y + my, width: bboxPx.width - 2 * mx, height: bboxPx.height - 2 * my }, W, H) ?? bboxPx;
  }
  // Texte sans bulle : la boîte du modèle est souvent trop courte (jambages, ombre) ; on cherche l'encre un peu au-delà.
  const search = clampRect(growRect(bboxPx, Math.round(bboxPx.width * 0.1) + 2, Math.round(bboxPx.height * 0.12) + 2), W, H);
  if (!search) return bboxPx;
  const ring = sampleRing(surface, search, 4, 1);
  const found = inkExtent(surface, search, ring.median);
  // Un résultat démesuré par rapport à la boîte du modèle est du dessin pris pour de l'encre : on garde la boîte.
  return found && found.width * found.height <= 1.8 * bboxPx.width * bboxPx.height ? found : bboxPx;
}

interface Sampled {
  background: Rgb;
}

/** Fond d'une bulle : médiane de l'intérieur de la bulle hors masque ; à défaut, médiane de l'intérieur avec garde-fou du bord. */
function bubbleFill(surface: Surface, shape: Shape, mask: PxRect): Sampled {
  const area = boundsRect(shape, surface.width, surface.height);
  if (!area) return { background: WHITE };
  const px: Pixels = surface.getPixels(area);
  const core = scaleShape(shape, 0.8);
  const g = (x: number, y: number): [number, number] => [area.x + x + 0.5, area.y + y + 0.5];
  const outside = (x: number, y: number): boolean => {
    const [gx, gy] = g(x, y);
    return !(gx >= mask.x && gx < mask.x + mask.width && gy >= mask.y && gy < mask.y + mask.height);
  };
  let n = 0;
  for (let y = 0; y < px.height && n < 40; y++) for (let x = 0; x < px.width && n < 40; x++) if (outside(x, y) && containsPoint(shape, ...g(x, y))) n++;
  const rim = { mask: (x: number, y: number): boolean => containsPoint(shape, ...g(x, y)) && !containsPoint(core, ...g(x, y)) };
  const interior = n >= 40 ? (x: number, y: number): boolean => outside(x, y) && containsPoint(shape, ...g(x, y)) : (x: number, y: number): boolean => containsPoint(shape, ...g(x, y));
  return { background: sampleBubbleBackground(px, { interior, rim }) };
}

/** Légende d'une onomatopée ou d'un texte libre conservé : zone libre à côté du texte d'origine (dessous, dessus, droite, gauche). */
function captionArea(surface: Surface, text: PxRect): PxRect {
  const { width: W, height: H } = surface;
  const w = Math.round(clamp(Math.max(text.width, W * 0.22), 120, Math.min(W * 0.8, 440)));
  const h = Math.round(clamp(text.height * 0.6, 26, 110));
  const cx = text.x + text.width / 2;
  const cy = text.y + text.height / 2;
  const gap = 3;
  const shiftX = (x: number): number => clamp(x, 0, Math.max(0, W - w));
  const candidates: PxRect[] = [
    { x: shiftX(cx - w / 2), y: text.y + text.height + gap, width: w, height: h },
    { x: shiftX(cx - w / 2), y: text.y - gap - h, width: w, height: h },
    { x: text.x + text.width + gap, y: clamp(cy - h / 2, 0, Math.max(0, H - h)), width: w, height: h },
    { x: text.x - gap - w, y: clamp(cy - h / 2, 0, Math.max(0, H - h)), width: w, height: h },
  ];
  const ok = candidates.find((c) => c.x >= 0 && c.y >= 0 && c.x + c.width <= W && c.y + c.height <= H);
  const pick = ok ?? candidates[0]!;
  return clampRect(pick, W, H) ?? pick;
}

/** Zones de nettoyage et de texte d'une bulle, ou undefined si sa bbox est vide. */
export function planShapedBubble(surface: Surface, spec: ShapedBubbleSpec, options: RenderOptions = {}): ShapedPlan | undefined {
  const { width: W, height: H } = surface;
  const bboxPx = relToPx(spec.bbox, W, H);
  if (!bboxPx) return undefined;
  const textPx = spec.textBox ? relToPx(spec.textBox, W, H) : undefined;
  const kind = spec.kind ?? kindFromStyle(spec.style);
  const voice = spec.voice ?? voiceFromStyle(spec.style);
  const look = textLookFor({ kind, voice, style: spec.style });
  let shapeHint: LetterShape = spec.shape ?? (kind === 'bubble' ? 'oval' : kind === 'narration' ? (spec.polygon ? 'rect' : 'none') : 'none');
  // Bandeau hérité sans forme : si le bord intérieur de sa boîte est un aplat, c'est un cadre rectangulaire.
  if (!spec.shape && kind === 'narration' && !spec.polygon) {
    const inner = growRect(bboxPx, -8, -8);
    if (inner.width > 8 && inner.height > 8 && sampleRing(surface, inner, 3, 0).spread <= 6) shapeHint = 'rect';
  }
  // Texte dans un contour (bulle ou bandeau cadré) : on remplit avec la couleur de la bulle ; sinon avec celle du dessin autour.
  const framed = (kind === 'bubble' || kind === 'narration') && (shapeHint !== 'none' || spec.polygon !== undefined);
  const bubbleShape = shapeFromBubble(spec.bbox, spec.polygon, kind === 'narration' || shapeHint === 'rect' ? 'narration' : undefined, W, H);
  if (!bubbleShape) return undefined;

  const bubbleBg = (): Rgb => bubbleFill(surface, bubbleShape, { x: 0, y: 0, width: 0, height: 0 }).background;
  let ext = textExtent(surface, bboxPx, textPx, framed, bubbleBg);
  // Intérieur réel de la bulle (le trait du contour arrête la diffusion) : la boîte du modèle est souvent décalée ou trop grande,
  // alors que les glyphes, eux, sont des trous exacts dans le fond de la bulle.
  let interior: FloodRegion | undefined;
  if (framed) {
    const lim = clampRect(growRect(bboxPx, Math.round(bboxPx.width * 0.25), Math.round(bboxPx.height * 0.25)), W, H);
    const flooded = lim ? floodInterior(surface, ext, bubbleFill(surface, bubbleShape, ext).background, lim) : undefined;
    // Plausible : pas démesuré par rapport à la boîte du modèle.
    if (flooded && flooded.bounds.width * flooded.bounds.height <= 2.2 * bboxPx.width * bboxPx.height) {
      interior = flooded;
      if (flooded.ink) ext = flooded.ink;
    }
  }
  // Dans un contour, le masque s'arrête en deçà du trait (quelques px à l'intérieur de la boîte), sauf si le texte lui-même y touche.
  const outline = clamp(Math.round(0.03 * Math.min(bboxPx.width, bboxPx.height)), 2, 5);
  const clipBox = unionRect(clampRect(growRect(bboxPx, -outline, -outline), W, H) ?? bboxPx, ext);

  // Masque : boîte serrée dilatée. Dans un contour, jamais au-delà de la bulle (le trait est préservé) ni hors de sa forme.
  let mask = dilatedMask(ext, W, H);
  if (framed && interior) {
    // Intérieur connu : le masque reste dans la zone diffusée (jamais sur le trait), sa taille réduite par paliers au besoin.
    const inside = (m: PxRect): boolean => [...corners(m), [m.x + m.width / 2, m.y], [m.x + m.width / 2, m.y + m.height], [m.x, m.y + m.height / 2], [m.x + m.width, m.y + m.height / 2]].every(([x, y]) => interior!.contains(x! - (x! >= m.x + m.width ? 1 : 0), y! - (y! >= m.y + m.height ? 1 : 0)));
    const full = dilationPad(ext);
    mask = ext;
    for (const k of [1, 0.6, 0.3]) {
      const m = dilatedMask(ext, W, H, Math.round(full * k));
      if (inside(m)) {
        mask = m;
        break;
      }
    }
  } else if (framed) {
    mask = intersectRect(mask, clipBox) ?? ext;
    if (bubbleShape.kind !== 'rect') {
      const inside = (x: number, y: number): boolean => (bubbleShape.kind === 'polygon' ? containsPoint(bubbleShape, x, y) : inEllipse(clipBox, x, y, ELLIPSE_SAFE[shapeHint]));
      const full = dilationPad(ext);
      for (const k of [1, 0.6, 0.3, 0]) {
        const m = intersectRect(dilatedMask(ext, W, H, Math.round(full * k)), clipBox) ?? ext;
        mask = m;
        if (corners(m).every(([x, y]) => inside(x, y))) break;
      }
    }
  }

  let mode: CleanMode;
  let background: Rgb;
  let gradient = false;
  if (framed) {
    mode = 'fill';
    background = bubbleFill(surface, bubbleShape, mask).background;
  } else {
    const ring = sampleRing(surface, mask, 4, 2);
    background = ring.median;
    gradient = ring.spread > 2.5;
    const policy = options.sfxPolicy ?? 'caption';
    if (kind === 'sfx' || kind === 'free_text') {
      // Texte posé sur le dessin : on ne l'efface que si le fond est quasi uni (ou si l'effacement est demandé).
      mode = policy === 'erase' || (kind === 'free_text' && ring.spread <= 14) ? 'feather' : 'caption';
    } else {
      mode = 'feather';
    }
  }

  // Taille des caractères d'origine : surface du texte / nombre de caractères (case ~ 1 x 1,25).
  const chars = [...(spec.sourceText ?? '').replace(/\s+/g, '')].length;
  const sourceGlyph = chars > 0 ? Math.sqrt((ext.width * ext.height) / (chars * 1.25)) : 0;
  const cleanShape: Shape = { kind: 'rect', x: mask.x, y: mask.y, width: mask.width, height: mask.height };
  if (mode === 'caption') {
    const captionRect = captionArea(surface, ext);
    const captionShape: Shape = { kind: 'rect', x: captionRect.x, y: captionRect.y, width: captionRect.width, height: captionRect.height };
    return { shape: bubbleShape, cleanShape, textShape: captionShape, background, mode, textRect: ext, maskRect: mask, kind, look, sourceGlyph, captionRect };
  }

  // Zone du texte traduit : la bulle (réunie au masque, qui est effacé) ; sans bulle, uniquement le masque effacé.
  const region = framed ? (interior ? unionRect(interior.bounds, mask) : unionRect(bboxPx, mask)) : mask;
  const regionClamped = clampRect(region, W, H) ?? region;
  let shape: Shape;
  if (framed && spec.polygon && bubbleShape.kind === 'polygon') shape = bubbleShape;
  else if (framed && shapeHint !== 'rect' && !(kind === 'narration')) {
    shape = { kind: 'ellipse', cx: regionClamped.x + regionClamped.width / 2, cy: regionClamped.y + regionClamped.height / 2, rx: regionClamped.width / 2, ry: regionClamped.height / 2 };
  } else {
    shape = { kind: 'rect', x: regionClamped.x, y: regionClamped.y, width: regionClamped.width, height: regionClamped.height };
  }
  const b = shapeBounds(shape);
  const small = Math.min(b.right - b.left, b.bottom - b.top);
  const inset = options.padding ?? Math.max(framed ? 3 : 2, Math.round(small * SHAPE_INSET[framed ? shapeHint : 'none']));
  const textShape = insetShape(shape, inset);
  return { shape, cleanShape, textShape, background, mode, textRect: ext, maskRect: mask, kind, look, sourceGlyph, ...(gradient ? { gradient } : {}) };
}

/** Peint le masque : aplat de la couleur de la bulle, ou prolongement des bords du dessin avec un bord adouci. */
function paintPlan(surface: Surface, plan: ShapedPlan, options: RenderOptions): void {
  if (plan.mode === 'caption') return;
  const mask = plan.maskRect;
  if (plan.mode === 'fill') {
    surface.fillRect(mask, plan.background);
    return;
  }
  const feather = options.featherPx ?? clamp(Math.round(dilationPad(plan.textRect) * 0.7), 2, 10);
  if (!surface.drawPixels) {
    surface.fillRect(mask, plan.background);
    return;
  }
  const area = clampRect(growRect(mask, feather, feather), surface.width, surface.height) ?? mask;
  const rgba = plan.gradient ? edgeInterpolatedPixels(surface, area, plan.background) : flatPixels(area, plan.background);
  applyFeather(rgba, area, mask, feather);
  surface.drawPixels(area, rgba);
}

/** Efface le texte d'origine : masque de texte rempli par la couleur de la bulle ou par le prolongement du dessin. */
export function cleanShapedBubbles(surface: Surface, specs: readonly ShapedBubbleSpec[], options: RenderOptions = {}): ShapedPlan[] {
  // Tous les échantillons avant tout remplissage, pour que des bulles voisines ne se contaminent pas.
  const plans = specs.map((s) => planShapedBubble(surface, s, options));
  const done: ShapedPlan[] = [];
  for (const plan of plans) {
    if (!plan) continue;
    paintPlan(surface, plan, options);
    done.push(plan);
  }
  return done;
}

/** Couleur du texte : encre vue par le modèle si elle contraste assez avec le fond, sinon noir ou blanc. */
function inkFor(background: Rgb, hint: string | undefined, look: TextLook): Rgb {
  if (look.heavy) return textColorFor(background);
  const ink = parseHex(hint);
  return ink && contrastRatio(ink, background) >= 4.5 ? ink : textColorFor(background);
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
    const { look } = plan;
    const caption = plan.mode === 'caption';
    // Fond sous la légende : c'est le dessin, on l'échantillonne là où elle sera écrite.
    let background = plan.background;
    if (caption && plan.captionRect) background = sampleRing(surface, plan.captionRect, 3, 0).median;
    const crisp = caption ? textColorFor(background) : inkFor(background, spec.ink, look);
    // Murmure : texte adouci de 30 % vers le fond.
    const fg: Rgb = look.soft
      ? { r: Math.round(crisp.r * 0.7 + background.r * 0.3), g: Math.round(crisp.g * 0.7 + background.g * 0.3), b: Math.round(crisp.b * 0.7 + background.b * 0.3) }
      : crisp;
    const textStyle: TextStyle = { ...look.style };
    if (caption) {
      textStyle.strokeEm = 0.16;
      textStyle.strokeColor = luminance(fg) > 0.5 ? { r: 0, g: 0, b: 0 } : { r: 255, g: 255, b: 255 };
    } else if (look.heavy) {
      textStyle.strokeEm = 0.05;
      textStyle.strokeColor = fg;
    }
    surface.useTextStyle?.(textStyle);
    surface.useTextDirection?.(options.rtl ? 'rtl' : 'ltr');
    const text = look.upper ? spec.text.toLocaleUpperCase('fr') : spec.text;

    const bounds = shapeBounds(plan.textShape);
    const height = bounds.bottom - bounds.top;
    const boxy = plan.textShape.kind === 'rect';
    const minFont = options.minFont ?? legibleMin(surface);
    let maxFont: number;
    if (options.maxFont !== undefined) maxFont = options.maxFont;
    else if (caption) maxFont = Math.max(minFont, Math.min(height * 0.7, plan.textRect.height * 0.55));
    else {
      maxFont = Math.max(minFont, Math.round((boxy ? 0.85 : 0.3) * height * look.sizeFactor));
      // Petite bulle : la traduction peut être lettrée à peu près à la taille d'origine (si elle y tient).
      if (plan.sourceGlyph > 0) maxFont = Math.max(maxFont, Math.round(plan.sourceGlyph * 1.05 * look.sizeFactor));
      // Texte sans bulle : jamais beaucoup plus gros que le texte d'origine.
      if (plan.kind !== 'bubble' || boxy) {
        let cap = Math.round(plan.textRect.height * 1.25 * Math.min(look.sizeFactor, 1.15));
        if (plan.sourceGlyph > 0) cap = Math.min(cap, Math.round(plan.sourceGlyph * 1.3 * Math.min(look.sizeFactor, 1.15)));
        maxFont = Math.min(maxFont, Math.max(minFont, cap));
      }
    }
    const fitWith = (shape: typeof plan.textShape, min: number): ShapeFitResult =>
      fitInShape({
        shape,
        text,
        measureText: (t, px) => surface.measureText(t, px),
        minFont: min,
        maxFont: Math.max(min, maxFont),
        ...(look.lineHeight !== undefined && options.lineHeight === undefined ? { lineHeight: look.lineHeight } : {}),
        ...(options.lineHeight !== undefined ? { lineHeight: options.lineHeight } : {}),
        ...(spec.fontSize ? { fontSize: spec.fontSize } : {}),
        ...(options.lang ? { lang: options.lang } : {}),
      });
    let fit = fitWith(plan.textShape, minFont);
    // Rien ne tient à la taille lisible : la zone de texte est élargie une fois (bulle uniquement, la zone effacée suit).
    if (!fit.fits && !caption && plan.kind === 'bubble') {
      const grown = scaleShape(plan.textShape, 1.14);
      const again = fitWith(grown, minFont);
      if (again.fits) fit = again;
    }
    for (const line of fit.lines) surface.drawText(line.text, line.centerX, line.top, fit.fontSize, fg);
    reports.push({ ...plan, index: i, fit, textStyle, text });
  });
  return reports;
}

/** Page localisée dans la forme des bulles : nettoyage de toutes les bulles puis lettrage. */
export function renderShapedPage(surface: Surface, specs: readonly ShapedBubbleSpec[], options: RenderOptions = {}): ShapedReport[] {
  const plans = specs.map((s) => planShapedBubble(surface, s, options));
  for (const plan of plans) if (plan) paintPlan(surface, plan, options);
  return letterShapedBubbles(surface, specs, options, plans);
}

