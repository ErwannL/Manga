import { luminance, textColorFor } from './background.js';
import { relToPx } from './geometry.js';
import { fitInShape } from './fit-shape.js';
import type { ShapeFitResult } from './fit-shape.js';
import { analyzeInterior, contourDarkness, frameLineMask, glyphFallback, glyphFallbackPatch, inkResidue, interiorPatch, interiorTextShape, locateInterior, opaqueInteriorPatch, translucentPatch } from './interior.js';
import type { PaintPatch } from './interior.js';
import { kindFromStyle, textLookFor, voiceFromStyle } from './look.js';
import type { TextLook } from './look.js';
import { clampRect, colorDistance, growRect, intersectRect, sampleRing } from './mask.js';
import type { PanelBounds } from './onart.js';
import { analyzeOnArt, drawnPatch, inpaintResidual, onArtPatch, panelBounds, pickCaptionRect, sfxArtPatch, toneSeam, unrotatedSize } from './onart.js';
import { floodComponent } from './pixelops.js';
import type { RenderOptions } from './render.js';
import { insetShape, shapeBounds, shapeFromBubble } from './shape.js';
import { shareBubble, touchingBubbles } from './shared-bubble.js';
import type { BubbleBoxes } from './shared-bubble.js';
import type { MaskShape, Shape } from './shape.js';
import type { LetterKind, LetterShape, LetterStyle, LetterVoice, PxRect, RelBox, RelPoint, Rgb, Surface, TextStyle } from './types.js';

/** Une bulle à nettoyer puis lettrer dans sa forme. */
export interface ShapedBubbleSpec {
  /** Boîte de la bulle (ou de la zone de texte quand il n'y a pas de bulle). */
  bbox: RelBox;
  /** Boîte SERRÉE du texte d'origine : point de départ de la recherche des glyphes (affinée sur les pixels). */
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
  /** Texte d'origine vertical (japonais) : la traduction horizontale est lettrée dans tout l'intérieur, plus haut que large. */
  vertical?: boolean | undefined;
  /** Zone coupée par le bord de la plage traduite : ni nettoyée ni lettrée (pas de demi-bulle). */
  partial?: boolean | undefined;
  /** Taille de police imposée (px) ; sinon la plus grande qui tient. */
  fontSize?: number | null | undefined;
}

/**
 * `fill` : texte d'une bulle effacé à l'intérieur de son contour (glyphes seuls, jamais le trait) ; `erase` : texte posé sur un fond
 * uni ou en dégradé doux, effacé par reconstruction puis redessiné dans le même style ; `caption` : le texte d'origine est conservé et
 * la traduction est écrite en légende au calme à côté (dessin chargé) ; `skip` : zone coupée par le bord de la plage, rien n'est fait.
 */
export type CleanMode = 'fill' | 'erase' | 'caption' | 'skip';

export interface ShapedPlan {
  /** Contour détecté (ou ellipse inscrite). */
  shape: Shape;
  /** Boîte englobante de la zone peinte par le nettoyage (la peinture elle-même suit les glyphes, jamais un rectangle). */
  cleanShape: Shape;
  /** Zone où le texte doit tenir : l'intérieur réel de la bulle (masque), sinon une forme inscrite. */
  textShape: Shape;
  /** Couleur de remplissage (couleur de la bulle). */
  background: Rgb;
  mode: CleanMode;
  /** Étendue du texte d'origine (px), affinée sur les pixels. */
  textRect: PxRect;
  /** Boîte englobante de la peinture (px). */
  maskRect: PxRect;
  kind: LetterKind;
  look: TextLook;
  /** Taille estimée des caractères d'origine (px), 0 si inconnue. */
  sourceGlyph: number;
  /** Zone de la légende en mode `caption`. */
  captionRect?: PxRect;
  /** Peinture de nettoyage : pixels RGBA sur un rectangle, alpha nul hors de la zone à effacer. */
  patch?: PaintPatch;
  /** Intérieur trouvé par les pixels : `closed` (contour fermé), `bounded` (contour ouvert, borné par la boîte), `glyphs` (glyphes seuls). */
  interior?: 'closed' | 'bounded' | 'glyphs';
  /** Mode `erase` : couleurs et inclinaison du texte d'origine, reprises par la traduction. */
  /** Texte redessiné sur place : couleurs, inclinaison (radians) et épaisseur du contour (fraction de la taille de police). */
  redraw?: { fill: Rgb; outline?: Rgb; angle: number; strokeEm: number; srcWidth?: number; room?: { x: number; y: number }; shadow?: boolean; panel?: PxRect };
  /** Bord gauche (px) des lignes d'origine quand elles sont alignées à gauche (fenêtre de statut, message, lettre) ; absent : centré. */
  leftEdge?: number;
  /** Texte de rectangle (bandeau) : la taille maximale suit la hauteur de la zone. */
  boxy?: boolean;
  /** Texte sur le dessin : densité de contours autour des glyphes (mesure de « dessin chargé »). */
  edgeDensity?: number;
  /** Texte sur le dessin : part du voisinage occupée par du détail structuré (visage, personnage). */
  detail?: number;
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

/** Part du rayon de la forme réservée au trait et aux picots du bord, selon le contour (forme de repli). */
const SHAPE_INSET: Record<LetterShape, number> = { oval: 0.1, cloud: 0.12, jagged: 0.15, rect: 0.06, none: 0.03 };

/**
 * Part de contours structurels (visage, personnage) du voisinage au-delà de laquelle un texte libre (pas une onomatopée, voir
 * `SFX_IMPOSSIBLE_DETAIL`) posé sur le dessin n'est pas effacé : on garde l'original et on écrit une légende. En dessous, fond lisse, grainé, fumé ou éclaboussé : effacement et lettrage sur place.
 */
export const BUSY_DETAIL = 0.3;
/** Onomatopée de grande taille (hauteur d'encre en px) : le décor chargé autour pèse moins, on tolère un peu plus de détail avant de renoncer à l'effacer. */
const LARGE_SFX_PX = 100;
const LARGE_SFX_BUSY_BONUS = 0.06;

/**
 * Onomatopée sur le dessin impossible à effacer proprement (seul cas où elle garde une légende) : ses glyphes dilatés couvrent plus de
 * `SFX_IMPOSSIBLE_COVER` (60 %) de sa boîte ET le voisinage est un dessin très détaillé (part de contours structurels au-delà de
 * `SFX_IMPOSSIBLE_DETAIL`, un visage en gros plan). Partout ailleurs, même sur un personnage ou un vêtement, elle est effacée par
 * reconstruction et la traduction est redessinée par-dessus, grande, dans le même style : elle masque le reste de la reconstruction.
 */
export const SFX_IMPOSSIBLE_COVER = 0.6;
export const SFX_IMPOSSIBLE_DETAIL = 0.45;

/** Vrai si l'onomatopée analysée tombe dans le cas « impossible » (voir `SFX_IMPOSSIBLE_COVER`). */
export function sfxImpossible(an: { erase: Uint8Array; ink: PxRect; detail: number }): boolean {
  let covered = 0;
  for (const v of an.erase) covered += v;
  return an.detail > SFX_IMPOSSIBLE_DETAIL && covered > SFX_IMPOSSIBLE_COVER * Math.max(1, an.ink.width * an.ink.height);
}

/** Panneau de taille « affiche » (côtés minimal et maximal de la zone de texte, px) : assez grand pour qu'une légende ait un sens. */
const POSTER_MIN_SIDE = 60;
const POSTER_MIN_LONG = 120;

/** Raccord (écart au voisin non peint rapporté à l'écart naturel du dessin) au-delà duquel un effacement sur le dessin est jugé abîmé. */
export const DAMAGED_SEAM_RATIO = 2;
/** Zone reconstruite bien plus lisse (énergie de gradient / voisinage < ce seuil) que le dessin autour (énergie > `DAMAGED_RING_ENERGY`) : plaque floue ou en blocs. */
export const DAMAGED_ENERGY_RATIO = 0.4;
export const DAMAGED_RING_ENERGY = 8;
/** Surface peinte (px) à partir de laquelle une zone lissée sur un dessin chargé se voit (une petite zone sur du grain ne se voit pas). */
export const DAMAGED_MIN_AREA = 20000;

/** Rupture de ton (0..255, voir `toneSeam`) au bord d'une pièce au-delà de laquelle l'effacement est jugé raté. */
export const DAMAGED_TONE = 45;

/** Taille de police minimale lisible, proportionnelle à la largeur de la page. */
const legibleMin = (surface: Surface): number => clamp(Math.round(surface.width * 0.012), 9, 14);

const rectShape = (r: PxRect): Shape => ({ kind: 'rect', x: r.x, y: r.y, width: r.width, height: r.height });

/** Boîte englobante des pixels peints (alpha > 0) d'une pièce. */
function patchBounds(patch: PaintPatch): PxRect {
  const { rect, rgba } = patch;
  let x0 = rect.width;
  let y0 = rect.height;
  let x1 = -1;
  let y1 = -1;
  for (let y = 0; y < rect.height; y++)
    for (let x = 0; x < rect.width; x++) {
      if ((rgba[(y * rect.width + x) * 4 + 3] ?? 0) === 0) continue;
      if (x < x0) x0 = x;
      if (x > x1) x1 = x;
      if (y < y0) y0 = y;
      if (y > y1) y1 = y;
    }
  return x1 < 0 ? { x: rect.x, y: rect.y, width: 0, height: 0 } : { x: rect.x + x0, y: rect.y + y0, width: x1 - x0 + 1, height: y1 - y0 + 1 };
}

/** Composante de `free` qui contient le pixel de `ink` le plus proche du centre : zone de texte du repli (hors glyphes). */
function fallbackTextShape(free: Uint8Array, rect: PxRect, ink: PxRect): Shape | undefined {
  const w = rect.width;
  const h = rect.height;
  const cx = Math.round(ink.x + ink.width / 2 - rect.x);
  const cy = Math.round(ink.y + ink.height / 2 - rect.y);
  let start = -1;
  for (let r = 0; r < Math.max(w, h) && start < 0; r++) {
    for (let dy = -r; dy <= r && start < 0; dy++)
      for (let dx = -r; dx <= r; dx++) {
        if (Math.max(Math.abs(dx), Math.abs(dy)) !== r) continue;
        const x = cx + dx;
        const y = cy + dy;
        if (x >= 0 && y >= 0 && x < w && y < h && free[y * w + x]) {
          start = y * w + x;
          break;
        }
      }
  }
  if (start < 0) return undefined;
  const comp = new Uint8Array(w * h);
  for (const p of floodComponent(free, w, h, start, new Uint8Array(w * h)).pixels) comp[p] = 1;
  return interiorTextShape(comp, rect);
}

const emptyPlan = (shape: Shape, kind: LetterKind, look: TextLook, bboxPx: PxRect): ShapedPlan => ({
  shape,
  cleanShape: rectShape({ x: bboxPx.x, y: bboxPx.y, width: 0, height: 0 }),
  textShape: shape,
  background: { r: 255, g: 255, b: 255 },
  mode: 'skip',
  textRect: bboxPx,
  maskRect: { x: bboxPx.x, y: bboxPx.y, width: 0, height: 0 },
  kind,
  look,
  sourceGlyph: 0,
});


/** Pixels d'encre résiduelle tolérés après reconstruction d'une bulle translucide (au-delà : aplat opaque). */
const TRANSLUCENT_MAX_RESIDUE = 40;
/** Bulle translucide : part minimale du pourtour faite d'un trait sombre, et décalage maximal (part de la hauteur de la boîte) de la recherche. */
const TRANSLUCENT_MIN_CONTOUR = 0.6;
const TRANSLUCENT_MAX_SHIFT = 0.25;

/** Écart de luminance (0..255) au fond au-delà duquel un pixel de la pièce n'est plus « du fond ». */
const DIRTY_LUM_GAP = 30;
const DIRTY_RATIO = 0.025;
const DIRTY_MIN_PX = 300;

/**
 * Vrai si la pièce de nettoyage d'une bulle à fond uni n'est pas propre : trop de ses pixels peints restent éloignés de la couleur du
 * fond (reste de glyphes, trait de cadre mal reconstruit, halo). Une pièce propre est quasi uniforme : moins de 1 % d'écart sur les
 * bulles saines, plus de 4 % sur celles à moitié effacées.
 */
export function patchIsDirty(patch: { rect: PxRect; rgba: Uint8ClampedArray } | undefined, fill: Rgb): boolean {
  if (!patch) return false;
  const bg = 0.299 * fill.r + 0.587 * fill.g + 0.114 * fill.b;
  const { width: pw, height: ph } = patch.rect;
  const offMask = new Uint8Array(pw * ph);
  let total = 0;
  for (let i = 0; i < pw * ph; i++) {
    const o = i * 4;
    if ((patch.rgba[o + 3] ?? 0) < 128) continue;
    total++;
    const l = 0.299 * (patch.rgba[o] ?? 0) + 0.587 * (patch.rgba[o + 1] ?? 0) + 0.114 * (patch.rgba[o + 2] ?? 0);
    if (Math.abs(l - bg) > DIRTY_LUM_GAP) offMask[i] = 1;
  }
  // Un long trait droit (bord de case reconstruit à travers la bulle) n'est pas un reste de texte.
  const lines = frameLineMask(pw, ph, offMask);
  let off = 0;
  for (let i = 0; i < pw * ph; i++) if (offMask[i] && !lines[i]) off++;
  return off >= DIRTY_MIN_PX && off > DIRTY_RATIO * total;
}

/** Vrai si la zone de texte contient le texte d'origine d'une ligne : des lignes aussi larges que l'encre sur 0,8 fois sa hauteur. */
function maskFitsInk(shape: MaskShape, ink: PxRect): boolean {
  // Seul un texte d'origine sur une ligne est vérifié : un bloc de plusieurs lignes épouse déjà la forme de la bulle.
  if (ink.width < 2.2 * ink.height) return true;
  if (shape.height < 0.8 * ink.height) return false;
  let rowsWide = 0;
  for (let y = 0; y < shape.height; y++) {
    let c = 0;
    for (let x = 0; x < shape.width; x++) c += shape.data[y * shape.width + x] ?? 0;
    if (c >= 0.9 * ink.width) rowsWide++;
  }
  return rowsWide >= 0.8 * ink.height;
}

/** Cœur d'une bulle (70 % centraux de sa boîte) : là où est le texte quand le modèle ne l'a pas dit. */
const coreOf = (surface: Surface, box: PxRect): PxRect =>
  clampRect({ x: box.x + box.width * 0.15, y: box.y + box.height * 0.15, width: box.width * 0.7, height: box.height * 0.7 }, surface.width, surface.height) ?? box;

/** Zones de nettoyage et de texte d'une bulle, ou undefined si sa bbox est vide. */
export function planShapedBubble(surface: Surface, spec: ShapedBubbleSpec, options: RenderOptions = {}, others: readonly PxRect[] = [], exclude: readonly PxRect[] = [], neighbours: readonly BubbleBoxes[] = []): ShapedPlan | undefined {
  const { width: W, height: H } = surface;
  const bboxPx = relToPx(spec.bbox, W, H);
  if (!bboxPx) return undefined;
  const textPx = spec.textBox ? relToPx(spec.textBox, W, H) : undefined;
  const kind = spec.kind ?? kindFromStyle(spec.style);
  const voice = spec.voice ?? voiceFromStyle(spec.style);
  const look = textLookFor({ kind, voice, style: spec.style });
  let shapeHint: LetterShape = spec.shape ?? (kind === 'bubble' ? 'oval' : kind === 'narration' ? (spec.polygon ? 'rect' : 'none') : 'none');
  // Le modèle donne la boîte ET celle du texte, plus petite, sans dire la forme : un cadre (récitatif, bouton, écran).
  const boxed = !spec.shape && !spec.polygon && kind !== 'bubble' && kind !== 'sfx' && voice !== 'sign' && textPx !== undefined && bboxPx.width >= textPx.width + FRAME_PADDING && bboxPx.height >= textPx.height + FRAME_PADDING;
  if (boxed) shapeHint = 'rect';
  // Bandeau hérité sans forme : si le bord intérieur de sa boîte est un aplat, c'est un cadre rectangulaire.
  if (!spec.shape && kind === 'narration' && !spec.polygon) {
    const inner = growRect(bboxPx, -8, -8);
    if (inner.width > 8 && inner.height > 8 && sampleRing(surface, inner, 3, 0).spread <= 6) shapeHint = 'rect';
  }
  const framed = (kind === 'bubble' || kind === 'narration' || boxed) && (shapeHint !== 'none' || spec.polygon !== undefined);
  const bubbleShape = shapeFromBubble(spec.bbox, spec.polygon, kind === 'narration' || shapeHint === 'rect' ? 'narration' : undefined, W, H);
  if (!bubbleShape) return undefined;
  if (spec.partial) return emptyPlan(bubbleShape, kind, look, bboxPx);

  const chars = [...(spec.sourceText ?? '').replace(/\s+/g, '')].length;
  // Taille d'un caractère d'origine : estimation par la surface (caractères carrés), corrigée par la hauteur d'une ligne (un texte
  // latin proportionnel est plus étroit que large-carré : la surface la sous-estime).
  const glyphSize = (ext: PxRect): number => {
    if (chars <= 0) return 0;
    const byArea = Math.sqrt((ext.width * ext.height) / (chars * 1.25));
    const lines = Math.max(1, Math.round(ext.height / (1.3 * byArea)));
    return Math.max(byArea, ext.height / lines / 1.05);
  };
  // Point de départ de la recherche des glyphes : boîte serrée du modèle ; sinon le cœur de la bulle (les pixels font le reste).
  const core = coreOf(surface, bboxPx);
  const seed = textPx && textPx.width >= 3 && textPx.height >= 3 ? textPx : framed ? core : bboxPx;

  const barrier = kind === 'narration' || shapeHint === 'rect' ? 'rect' : 'ellipse';
  const base = { seed, bbox: bboxPx, barrier, hint: parseHex(spec.fill) } as const;
  // Boîte du modèle parfois décalée (jusqu'à une demi-hauteur) : on cherche le vrai amas de glyphes autour d'elle.
  // Une voisine dans la même zone de fond (pas de trait entre les deux) : la bulle est cherchée dans sa part de cette zone.
  const share = framed && neighbours.length > 0 ? shareBubble(surface, { bbox: bboxPx, text: seed }, neighbours, base.hint) : undefined;
  const shared = share && { ...base, seed: share.text, bbox: share.bbox, share };
  const own = shared && analyzeInterior(surface, { ...shared, closedOnly: true });
  const located = own && shared ? { analysis: own, input: shared, dy: 0 } : framed ? locateInterior(surface, base, { chars, others, exclude }) : undefined;
  // « Bulle » annoncée par le modèle, mais sans contour, et trop serrée autour du texte pour en être une : du texte posé sur le dessin.
  const noBubble = framed && !spec.polygon && located?.analysis.closure !== 'closed' && textPx !== undefined && (barrier === 'ellipse' ? overflowsOval(textPx, bboxPx) : kind === 'free_text');
  if (framed && !noBubble) {
    const input = located?.input ?? base;
    const an = located?.analysis;
    if (an) {
      let patch = interiorPatch(an);
      // Jamais d'effacement à moitié. Pièce « sale » (fond non uni : bulle translucide où le dessin se voit au travers) : les glyphes
      // sont reconstruits par exemplaires à partir du voile et du dessin voisins ; s'il reste de l'encre, tout l'intérieur est repeint en
      // aplat de la couleur de la bulle (le contour reste intact). Le texte est toujours lettré dans la bulle, jamais en légende.
      if (patchIsDirty(patch, an.fill)) {
        // Seulement pour une vraie bulle : trait sombre tout autour, trouvée à la boîte du modèle (pas une zone claire du dessin trouvée
        // par la recherche décalée). Sinon, comme avant : l'original reste et la traduction va en légende.
        const dy = located?.dy ?? 0;
        if (contourDarkness(an) < TRANSLUCENT_MIN_CONTOUR || Math.abs(dy) > TRANSLUCENT_MAX_SHIFT * bboxPx.height) return captionPlan(surface, bubbleShape, an.ink, kind, look, glyphSize(an.ink), exclude);
        const veil = translucentPatch(an);
        patch = inkResidue(an, veil) <= TRANSLUCENT_MAX_RESIDUE ? veil : opaqueInteriorPatch(an);
      }
      const inscribed = interiorTextShape(an.interior, an.rect);
      // Bulle entaillée par sa voisine : les lignes restent centrées comme celles du texte d'origine.
      const textShape = inscribed && an.mine ? { ...inscribed, axisX: an.ink.x + an.ink.width / 2 } : inscribed;
      const ink = an.ink;
      const fallbackShape = insetShape(bubbleShape, Math.round(Math.min(bboxPx.width, bboxPx.height) * 0.08));
      const maskRect = patchBounds(patch);
      return {
        shape: bubbleShape,
        cleanShape: rectShape(maskRect),
        // Zone de texte trop exiguë (intérieur translucide ou rogné) pour contenir le texte d'origine : le rectangle de l'encre, un peu élargi.
        textShape: !textShape ? fallbackShape : maskFitsInk(textShape, ink) ? textShape : rectShape(growRect(ink, Math.round(ink.width * 0.04), Math.round(ink.height * 0.1))),
        background: an.fill,
        mode: 'fill',
        textRect: ink,
        maskRect,
        kind,
        look,
        sourceGlyph: glyphSize(ink),
        patch,
        interior: an.closure,
        boxy: barrier === 'rect',
        ...(barrier === 'rect' ? leftEdgeOf(an.glyph, an.rect, ink, textShape ? shapeBounds(textShape) : undefined) : {}),
      };
    }
    const fb = glyphFallback(surface, input);
    if (fb) {
      const patch = glyphFallbackPatch(fb);
      const textShape = fallbackTextShape(fb.free, fb.rect, fb.ink);
      const small = Math.min(bboxPx.width, bboxPx.height);
      const inset = Math.max(3, Math.round(small * SHAPE_INSET[shapeHint === 'none' ? 'oval' : shapeHint]));
      const fallbackShape = insetShape(bubbleShape, inset);
      const maskRect = patchBounds(patch);
      return {
        shape: bubbleShape,
        cleanShape: rectShape(maskRect),
        textShape: textShape ?? fallbackShape,
        background: fb.fill,
        mode: 'fill',
        textRect: fb.ink,
        maskRect,
        kind,
        look,
        sourceGlyph: glyphSize(fb.ink),
        patch,
        interior: 'glyphs',
        boxy: barrier === 'rect',
      };
    }
    // Ni intérieur ni glyphes isolables : le texte d'origine reste, la traduction va en légende.
    return captionPlan(surface, bubbleShape, seed, kind, look, glyphSize(seed), exclude);
  }

  // Texte posé sur le dessin (onomatopée, texte libre, bandeau sans cadre).
  const policy = options.sfxPolicy ?? 'auto';
  const onArtSeed = textPx && textPx.width >= 3 && textPx.height >= 3 ? textPx : bboxPx;
  // Panneau (étiquette d'objet, affiche, couverture) : ni dialogue ni récitatif, jamais repeint. Texte déjà latin : rien à faire. Une lettre,
  // un avis ou un écran que le lecteur doit lire n'est pas un panneau : traité comme un texte libre.
  if (voice === 'sign' && kind !== 'narration' && !isPassage(spec.sourceText, glyphSize(onArtSeed) / W)) {
    const mode = options.signText ?? 'skip';
    const latin = /^[\p{Script=Latin}\p{N}\p{P}\p{S}\s]*$/u.test(spec.sourceText ?? '');
    const poster = Math.min(onArtSeed.width, onArtSeed.height) >= POSTER_MIN_SIDE && Math.max(onArtSeed.width, onArtSeed.height) >= POSTER_MIN_LONG;
    if (latin || (mode === 'skip' && !poster)) return emptyPlan(bubbleShape, kind, look, bboxPx);
    return captionPlan(surface, bubbleShape, onArtSeed, kind, look, glyphSize(onArtSeed), exclude);
  }
  const an = policy === 'caption' ? undefined : analyzeOnArt(surface, onArtSeed, exclude, kind === 'sfx' ? {} : { ink: parseHex(spec.ink), chars });
  // Onomatopée sur le dessin : toujours effacée (reconstruction par exemplaires) et redessinée en place, sauf cas impossible.
  const sfxOnArt = kind === 'sfx' && an !== undefined && !an.smooth && !sfxImpossible(an);
  // Réplique de taille ordinaire, lettres reconnues à leur liseré : peu de dessin à reconstruire, et la traduction en recouvre l'essentiel.
  const smallLine = an?.drawn === true && kind !== 'sfx' && glyphSize(an.ink) <= SMALL_LINE_GLYPH * W;
  const calm = an !== undefined && (an.smooth || smallLine || policy === 'erase' || an.detail <= BUSY_DETAIL + (an.ink.height >= LARGE_SFX_PX ? LARGE_SFX_BUSY_BONUS : 0));
  // Garde-fou qualité : on mesure la pièce de nettoyage réellement produite ; un raccord visible avec le dessin (plaques, blocs sur un
  // personnage ou un vêtement) rend l'effacement pire que le texte d'origine : on garde l'original et on écrit une légende au calme.
  const guarded = an?.drawn && (sfxOnArt || calm) ? drawnPatch(surface, an, exclude) : sfxOnArt ? sfxArtPatch(surface, an, exclude) : calm && policy !== 'erase' ? onArtPatch(an) : undefined;
  const residual = !sfxOnArt && guarded !== undefined && an !== undefined && !an.smooth ? inpaintResidual(an, guarded) : undefined;
  const blotched = residual !== undefined && (residual.seamRatio > DAMAGED_SEAM_RATIO || (residual.energyRatio < DAMAGED_ENERGY_RATIO && residual.ringEnergy > DAMAGED_RING_ENERGY && residual.area >= DAMAGED_MIN_AREA));
  // Onomatopée comprise : une rupture de ton au bord de la pièce (morceau du mauvais endroit) se voit même sous la traduction.
  const damaged = blotched || (policy !== 'erase' && guarded !== undefined && an !== undefined && toneSeam(an, guarded) > (smallLine ? SMALL_LINE_TONE : DAMAGED_TONE));
  if (an && (calm || sfxOnArt) && !damaged) {
    const patch = guarded ?? onArtPatch(an);
    const maskRect = patchBounds(patch);
    // Narration claire sur fond sombre : l'analyse prend parfois l'ombre douce (large, la plus « profonde ») pour le remplissage et le
    // texte clair pour son contour. Hors onomatopée, on rétablit texte clair + ombre douce.
    let fillColor = an.fillColor;
    let outlineColor = an.outlineColor;
    let shadow = false;
    // Petites lettres cernées : seul leur liseré est reconnu. L'encre vue par le modèle dit lequel des deux est le remplissage.
    const seen = kind !== 'sfx' ? parseHex(spec.ink) : undefined;
    if (seen && colorDistance(seen, fillColor) > INK_MISMATCH && (!outlineColor || colorDistance(seen, outlineColor) < colorDistance(seen, fillColor))) [fillColor, outlineColor] = [outlineColor ?? seen, fillColor];
    if (kind !== 'sfx' && outlineColor && luminance(fillColor) < 0.1 && luminance(outlineColor) > 0.6 && luminance(sampleRing(surface, an.ink, 6, 2).median) < 0.25) {
      [fillColor, outlineColor] = [outlineColor, fillColor];
      shadow = true;
    } else if (kind !== 'sfx' && outlineColor && luminance(fillColor) > 0.6 && luminance(outlineColor) < 0.1) {
      // Texte clair cerné de sombre. Un liseré net (lettres reconnues à leur construction, sans halo) reste un contour ; une ombre douce
      // reste une ombre, sauf sur un fond clair où elle ne suffirait pas à lire le texte.
      shadow = (!an.drawn || an.glow !== undefined) && luminance(sampleRing(surface, an.ink, 6, 2).median) < 0.25;
    }
    const angle = Math.abs(an.angle) >= (2 * Math.PI) / 180 && (kind === 'sfx' || couldTilt(an.glyph, an.rect, an.ink, an.angle, chars)) ? an.angle : 0;
    const line = kind !== 'sfx' ? lineBounds(surface, an.ink, an.outlineWidth) : undefined;
    const redrawBox = redrawRect(surface, an.ink, angle, an.outlineWidth, line);
    const textShape = rectShape(redrawBox);
    const upright = unrotatedSize(an.ink, angle);
    // Sans liseré d'origine, sur un fond uni où l'encre se lit bien (lettre, écran), on n'en ajoute pas.
    const ground = sampleRing(surface, an.ink, 6, 2);
    const plain = kind !== 'sfx' && !outlineColor && (an.smooth || ground.spread <= PLAIN_SPREAD) && contrastRatio(fillColor, ground.median) >= 4.5;
    const strokeEm = outlineColor ? clamp((2 * an.outlineWidth) / Math.max(8, upright.height), 0.06, 0.3) : plain ? 0 : 0.12;
    return {
      shape: bubbleShape,
      cleanShape: rectShape(maskRect),
      textShape,
      background: fillColor,
      mode: 'erase',
      textRect: an.ink,
      maskRect,
      kind,
      look,
      sourceGlyph: glyphSize(an.ink),
      patch,
      redraw: {
        fill: fillColor,
        ...(outlineColor ? { outline: outlineColor } : {}),
        ...(shadow ? { shadow: true } : {}),
        angle,
        strokeEm,
        srcWidth: upright.width,
        room: redrawRoom(surface, an.ink, redrawBox, an.outlineWidth),
        ...(line ? { panel: innerPanel(line, an.outlineWidth) } : {}),
      },
      ...(kind !== 'sfx' && angle === 0 ? leftEdgeOf(an.glyph, an.rect, an.ink) : {}),
      boxy: true,
      edgeDensity: an.edgeDensity,
      detail: an.detail,
    };
  }
  const cap = captionPlan(surface, bubbleShape, an?.ink ?? onArtSeed, kind, look, glyphSize(an?.ink ?? onArtSeed), exclude);
  return an ? { ...cap, edgeDensity: an.edgeDensity, detail: an.detail } : cap;
}

/** Texte libre de taille ordinaire : hauteur maximale des caractères (part de la largeur de la page). */
const SMALL_LINE_GLYPH = 0.05;
/** Marge (px, les deux côtés réunis) entre un texte et la boîte de son cadre. */
const FRAME_PADDING = 14;
/** Rupture de ton tolérée pour elle au bord de la pièce : la zone est petite, et la traduction écrite par-dessus. */
const SMALL_LINE_TONE = 90;
/** Écart de couleurs du pourtour en deçà duquel le texte est posé sur un aplat (papier, écran), même si le dessin commence plus loin. */
const PLAIN_SPREAD = 16;
/** Écart de couleur au-delà duquel l'encre trouvée n'est pas celle que le modèle a vue : c'est le liseré des lettres. */
const INK_MISMATCH = 150;

/** Vrai si les coins du texte sortent nettement de l'ovale inscrit dans `box` : cette boîte entoure le texte, pas une bulle. */
function overflowsOval(text: PxRect, box: PxRect): boolean {
  const dx = text.width / Math.max(1, box.width);
  const dy = text.height / Math.max(1, box.height);
  return dx * dx + dy * dy > 1.1;
}

/**
 * Faux si l'inclinaison estimée d'une réplique est impossible : des lignes penchées de `angle` rempliraient le blanc entre elles, et une seule
 * ligne penchée serait plus haute. `chars` : nombre de caractères.
 */
function couldTilt(glyph: Uint8Array, rect: PxRect, ink: PxRect, angle: number, chars: number): boolean {
  // Taille d'un caractère par la surface seule : la hauteur d'une ligne penchée la surestimerait.
  const size = chars > 0 ? Math.sqrt((ink.width * ink.height) / (1.25 * chars)) : 0;
  const drift = ink.width * Math.sin(Math.abs(angle));
  let gap = 0;
  let run = 0;
  for (let y = ink.y - rect.y; y < ink.y - rect.y + ink.height; y++) {
    const from = y * rect.width + ink.x - rect.x;
    if (glyph.subarray(from, from + ink.width).some((v) => v === 1)) run = 0;
    else gap = Math.max(gap, ++run);
  }
  return gap > 0 ? drift <= gap : ink.height >= drift + 0.6 * size;
}

/**
 * Bord gauche des lignes d'un texte aligné à gauche, d'après ses glyphes : débuts de ligne à la même colonne alors que les milieux varient ;
 * sur une seule ligne, texte nettement plus près du bord gauche de sa zone (`room`). Objet vide si le texte est centré ou si on ne sait pas.
 */
function leftEdgeOf(glyph: Uint8Array, rect: PxRect, ink: PxRect, room?: { left: number; right: number }): { leftEdge?: number } {
  const lines: Array<{ x0: number; x1: number; h: number }> = [];
  let open: { x0: number; x1: number; h: number } | undefined;
  for (let y = ink.y - rect.y; y < ink.y - rect.y + ink.height; y++) {
    let x0 = -1;
    let x1 = -1;
    for (let x = ink.x - rect.x; x < ink.x - rect.x + ink.width; x++)
      if (glyph[y * rect.width + x]) {
        if (x0 < 0) x0 = x;
        x1 = x;
      }
    if (x0 < 0) {
      open = undefined;
      continue;
    }
    if (!open) lines.push((open = { x0, x1, h: 0 }));
    open.x0 = Math.min(open.x0, x0);
    open.x1 = Math.max(open.x1, x1);
    open.h++;
  }
  const tallest = Math.max(0, ...lines.map((l) => l.h));
  // Accents et points, séparés de leur ligne par un filet de fond, ne sont pas des lignes.
  const full = lines.filter((l) => l.h >= 0.5 * tallest);
  if (full.length === 1 && room) {
    const before = ink.x - room.left;
    const after = room.right - (ink.x + ink.width);
    return after > 2.5 * Math.max(0, before) + 10 && after - before > 0.15 * (room.right - room.left) ? { leftEdge: ink.x } : {};
  }
  if (full.length < 2) return {};
  const spread = (v: number[]): number => Math.max(...v) - Math.min(...v);
  const aligned = spread(full.map((l) => l.x0)) <= Math.max(3, 0.35 * tallest) && spread(full.map((l) => (l.x0 + l.x1) / 2)) > 0.6 * tallest;
  return aligned ? { leftEdge: rect.x + Math.min(...full.map((l) => l.x0)) } : {};
}

/** Texte suivi : au moins ce nombre de mots, ou d'idéogrammes (écrits sans espaces). */
const PASSAGE_WORDS = 4;
const PASSAGE_IDEOGRAMS = 12;
/** Caractères plus grands que cette part de la largeur de la page : un titre ou une affiche, à regarder plutôt qu'à lire. */
const PASSAGE_MAX_GLYPH = 0.04;

/** Vrai pour un texte écrit dans le décor mais fait pour être lu : lettre, avis, message à l'écran. `glyph` : taille des caractères / largeur de la page. */
function isPassage(text: string | undefined, glyph: number): boolean {
  if (!text || glyph > PASSAGE_MAX_GLYPH) return false;
  const words = text.split(/\s+/).filter((w) => /[\p{L}\p{N}]/u.test(w)).length;
  return words >= PASSAGE_WORDS || (text.match(/[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}]/gu)?.length ?? 0) >= PASSAGE_IDEOGRAMS;
}

const normText = (t: string | undefined): string => (t ?? '').normalize('NFKC').toLocaleLowerCase().replace(/[\s\p{P}\p{S}]+/gu, '');

/** Part (0..1) de l'aire de la plus petite des deux boîtes recouverte par l'autre. */
function containment(a: RelBox, b: RelBox): number {
  const w = Math.min(a.x + a.w, b.x + b.w) - Math.max(a.x, b.x);
  const h = Math.min(a.y + a.h, b.y + b.h) - Math.max(a.y, b.y);
  const small = Math.min(a.w * a.h, b.w * b.h);
  return w > 0 && h > 0 && small > 0 ? (w * h) / small : 0;
}

/** Texte d'au plus ce nombre de caractères (hors ponctuation) : fragment (« LE », « … », « OF ») plutôt qu'une bulle. */
const FRAGMENT_CHARS = 6;
/** Recouvrement (part de la plus petite boîte) au-delà duquel une région est redondante avec une autre. */
const REDUNDANT_OVERLAP = 0.75;
/** Région de ponctuation seule (« … ») : elle appartient à la région voisine dès qu'elles se recouvrent un peu. */
const PUNCT_OVERLAP = 0.3;

/**
 * Régions à ne ni nettoyer ni lettrer (marquées `partial`) : (1) un fragment (texte court, ou texte contenu dans celui de l'autre) dont
 * la boîte est presque entièrement dans celle d'une région plus grande est un doublon de détection (il serait lettré par-dessus l'autre), sauf
 * si leurs textes sont à deux endroits différents : c'est alors une petite bulle (« Non. ») posée au coin d'une grande ;
 * (2) une « traduction » identique au texte d'origine (logo, marque, mot déjà latin) : le dessin n'est pas touché.
 */
export function dropRedundantSpecs(specs: readonly ShapedBubbleSpec[]): ShapedBubbleSpec[] {
  const drop = new Set<number>();
  specs.forEach((a, i) => {
    const src = normText(a.sourceText);
    if (src.length >= 2 && src === normText(a.text)) drop.add(i);
  });
  specs.forEach((a, i) => {
    if (a.partial || drop.has(i)) return;
    const areaA = a.bbox.w * a.bbox.h;
    const srcA = normText(a.sourceText);
    specs.forEach((b, j) => {
      if (i === j || b.partial || drop.has(j) || b.bbox.w * b.bbox.h <= areaA) return;
      if (containment(a.bbox, b.bbox) < (srcA === '' ? PUNCT_OVERLAP : REDUNDANT_OVERLAP)) return;
      if (a.textBox && b.textBox && containment(a.textBox, b.textBox) === 0) return;
      const srcB = normText(b.sourceText);
      if ([...srcA].length <= FRAGMENT_CHARS || (srcA !== '' && srcB.includes(srcA))) drop.add(i);
    });
  });
  return specs.map((sp, i) => (drop.has(i) ? { ...sp, partial: true } : sp));
}

/** Marge (px) entre le texte redessiné et le cadre de la case. */
const PANEL_MARGIN = 4;

/** Hauteur (px) sur laquelle un trait vertical doit se prolonger pour être un cadre à côté d'une petite ligne de texte. */
const FRAME_CHECK_HEIGHT = 60;
/** Et longueur, au-delà de la largeur du texte (part de celle-ci), pour un trait horizontal. */
const FRAME_CHECK_WIDER = 0.6;

/**
 * Bornes de la case qui contient une réplique posée sur le dessin. Près d'une petite ligne, le moindre trait du dessin est aussi haut que le
 * texte : un cadre doit être plus long, et une « case » à peine plus haute que le texte n'en est pas une.
 */
function lineBounds(surface: Surface, ink: PxRect, outlineWidth: number): PanelBounds {
  const { width: W, height: H } = surface;
  // Prolongé d'un côté ou de l'autre : près d'un coin de la case, le cadre s'arrête.
  const dx = Math.ceil(FRAME_CHECK_WIDER * ink.width);
  const dy = Math.max(Math.ceil(0.3 * ink.height), FRAME_CHECK_HEIGHT - ink.height);
  const longer = (r: PxRect): PanelBounds => panelBounds(surface, clampRect(r, W, H) ?? ink, true);
  const [up, down] = [longer({ ...ink, y: ink.y - dy, height: ink.height + dy }), longer({ ...ink, height: ink.height + dy })];
  const [west, east] = [longer({ ...ink, x: ink.x - dx, width: ink.width + dx }), longer({ ...ink, width: ink.width + dx })];
  const [left, right] = [Math.max(up.left, down.left), Math.min(up.right, down.right)];
  let [top, bottom] = [Math.max(west.top, east.top), Math.min(west.bottom, east.bottom)];
  if (bottom - top < Math.min(3 * ink.height, ink.height + FRAME_CHECK_HEIGHT)) [top, bottom] = [0, H - 1];
  // Un texte écrit au ras d'un cadre, ou à cheval dessus, a au moins sa place d'origine : la traduction ne part pas ailleurs.
  const room = Math.ceil(PANEL_MARGIN + Math.max(2, outlineWidth) + 0.1 * Math.max(ink.height, 0.12 * ink.width));
  return {
    left: Math.max(0, Math.min(left, ink.x - room)),
    right: Math.min(W - 1, Math.max(right, ink.x + ink.width - 1 + room)),
    top: Math.max(0, Math.min(top, ink.y - room)),
    bottom: Math.min(H - 1, Math.max(bottom, ink.y + ink.height - 1 + room)),
  };
}

/** Intérieur d'une case, marge et contour du texte compris. */
function innerPanel(panel: PanelBounds, outlineWidth: number): PxRect {
  const m = Math.ceil(PANEL_MARGIN + Math.max(2, outlineWidth));
  return { x: panel.left + m, y: panel.top + m, width: Math.max(1, panel.right + 1 - panel.left - 2 * m), height: Math.max(1, panel.bottom + 1 - panel.top - 2 * m) };
}

/**
 * Demi-étendues (px) disponibles autour du centre de `rect` avant de toucher le cadre de la case (marge et contour compris) : le texte
 * redessiné peut grandir sur place, sans se décaler, jusqu'à ces limites.
 */
export function redrawRoom(surface: Surface, ink: PxRect, rect: PxRect, outlineWidth: number): { x: number; y: number } {
  const panel = panelBounds(surface, ink);
  const m = PANEL_MARGIN + Math.max(2, outlineWidth);
  const cx = rect.x + rect.width / 2;
  const cy = rect.y + rect.height / 2;
  return {
    x: Math.max(4, Math.min(cx - (panel.left + m), panel.right + 1 - m - cx)),
    y: Math.max(4, Math.min(cy - (panel.top + m), panel.bottom + 1 - m - cy)),
  };
}

/**
 * Boîte droite (avant rotation autour de son centre) du texte redessiné : la taille du texte d'origine redressé, à peine élargie
 * (+12 % en largeur, +10 % en hauteur), centrée sur le centre d'origine ; réduite puis décalée pour que la boîte tournée (contour compris)
 * reste dans la case, à `PANEL_MARGIN` px de son cadre.
 */
export function redrawRect(surface: Surface, ink: PxRect, angle: number, outlineWidth: number, panel: PanelBounds = panelBounds(surface, ink)): PxRect {
  const up = unrotatedSize(ink, angle);
  let bw = up.width * 1.12;
  let bh = up.height * 1.1;
  const m = PANEL_MARGIN + Math.max(2, outlineWidth);
  const innerW = Math.max(8, panel.right - panel.left + 1 - 2 * m);
  const innerH = Math.max(8, panel.bottom - panel.top + 1 - 2 * m);
  const c = Math.cos(Math.abs(angle));
  const s = Math.sin(Math.abs(angle));
  const k = Math.min(1, innerW / (bw * c + bh * s), innerH / (bw * s + bh * c));
  bw *= k;
  bh *= k;
  const ex = (bw * c + bh * s) / 2;
  const ey = (bw * s + bh * c) / 2;
  const cx = clamp(ink.x + ink.width / 2, panel.left + m + ex, panel.right + 1 - m - ex);
  const cy = clamp(ink.y + ink.height / 2, panel.top + m + ey, panel.bottom + 1 - m - ey);
  return { x: Math.round(cx - bw / 2), y: Math.round(cy - bh / 2), width: Math.max(1, Math.round(bw)), height: Math.max(1, Math.round(bh)) };
}

/** Plan « légende » : le texte d'origine reste, la traduction est écrite là où le dessin est le plus calme. */
function captionPlan(surface: Surface, shape: Shape, ext: PxRect, kind: LetterKind, look: TextLook, sourceGlyph: number, avoid: readonly PxRect[] = []): ShapedPlan {
  const { width: W, height: H } = surface;
  const w = Math.round(clamp(Math.max(ext.width, W * 0.22), 120, Math.min(W * 0.8, 440)));
  const h = Math.round(clamp(ext.height * 0.6, 26, 110));
  const picked = pickCaptionRect(surface, ext, Math.min(w, W), Math.min(h, H), avoid);
  const rect = picked?.rect ?? clampRect({ x: ext.x, y: ext.y + ext.height + 3, width: w, height: h }, W, H) ?? ext;
  return {
    shape,
    cleanShape: rectShape({ x: rect.x, y: rect.y, width: 0, height: 0 }),
    textShape: rectShape(rect),
    background: sampleRing(surface, rect, 3, 0).median,
    mode: 'caption',
    textRect: ext,
    maskRect: { x: rect.x, y: rect.y, width: 0, height: 0 },
    kind,
    look,
    sourceGlyph,
    captionRect: rect,
    boxy: true,
  };
}

/** Peint la pièce de nettoyage : composition (bords adoucis) ; sans `drawPixels`, aplat par segments des pixels peints. */
function paintPlan(surface: Surface, plan: ShapedPlan): void {
  if (!plan.patch || plan.mode === 'caption' || plan.mode === 'skip') return;
  const { rect, rgba } = plan.patch;
  if (surface.drawPixels) {
    surface.drawPixels(rect, rgba);
    return;
  }
  for (let y = 0; y < rect.height; y++) {
    let x = 0;
    while (x < rect.width) {
      const o = (y * rect.width + x) * 4;
      if ((rgba[o + 3] ?? 0) < 128) {
        x++;
        continue;
      }
      const start = x;
      const c = { r: rgba[o] ?? 0, g: rgba[o + 1] ?? 0, b: rgba[o + 2] ?? 0 };
      while (x < rect.width && (rgba[(y * rect.width + x) * 4 + 3] ?? 0) >= 128) x++;
      surface.fillRect({ x: rect.x + start, y: rect.y + y, width: x - start, height: 1 }, c);
    }
  }
}

/**
 * Plans déjà calculés, d'un rendu à l'autre de la MÊME page : quand les bulles arrivent par morceaux (tranches d'une bande), seules les
 * nouvelles sont analysées. Le plan ne dépend pas de la traduction, seulement de l'image, de la bulle et de ses voisines.
 */
export class PlanCache {
  private entries = new Map<string, { near: string; all: string; plan: ShapedPlan | undefined }>();

  /** Plan encore valable pour cette bulle et ces voisines. Une légende cherche sa place au large : toutes les voisines comptent. */
  get(key: string, near: string, all: string): { plan: ShapedPlan | undefined } | undefined {
    const e = this.entries.get(key);
    if (!e || e.near !== near || (e.plan?.mode === 'caption' && e.all !== all)) return undefined;
    return e;
  }

  set(key: string, near: string, all: string, plan: ShapedPlan | undefined): void {
    this.entries.set(key, { near, all, plan });
  }

  /** Oublie les bulles absentes du dernier rendu. */
  keepOnly(keys: ReadonlySet<string>): void {
    for (const k of [...this.entries.keys()]) if (!keys.has(k)) this.entries.delete(k);
  }

  get size(): number {
    return this.entries.size;
  }
}

/** Portée (px, puis part du grand côté) au-delà de laquelle une voisine ne change ni l'effacement ni le lettrage d'une bulle. */
const NEIGHBOUR_REACH = 190;
const NEIGHBOUR_SHARE = 0.75;

/**
 * Plans de toutes les bulles (avant tout remplissage) ; chacune connaît les boîtes des autres. Rend la main après chaque bulle analysée :
 * l'appelant peut laisser respirer la page (défilement, animation) ou abandonner.
 */
function* planAll(surface: Surface, specs: readonly ShapedBubbleSpec[], options: RenderOptions, cache?: PlanCache): Generator<void, Array<ShapedPlan | undefined>> {
  const boxes = specs.map((s) => (s.partial ? undefined : relToPx(s.bbox, surface.width, surface.height)));
  // Texte serré des autres bulles, sans marge de bulle : ce qu'une bulle ne doit ni effacer ni lettrer chez sa voisine.
  const tight = specs.map((s) => {
    const t = s.partial || !s.textBox ? undefined : relToPx(s.textBox, surface.width, surface.height);
    return t && t.width >= 3 && t.height >= 3 ? t : undefined;
  });
  const plans: Array<ShapedPlan | undefined> = [];
  const used = new Set<string>();
  for (const [i, s] of specs.entries()) {
    // Les bulles déjà localisées comptent par leur texte réel (la boîte du modèle peut être décalée), les autres par leur boîte.
    const others: PxRect[] = [];
    const exclude: PxRect[] = [];
    boxes.forEach((b, j) => {
      if (j === i || !b) return;
      const done = plans[j];
      if (done && done.mode === 'fill') {
        others.push(growRect(done.textRect, Math.round(done.textRect.width * 0.2), Math.round(done.textRect.height * 0.4)));
        exclude.push(done.textRect);
      } else {
        others.push(b);
        const t = tight[j];
        if (t) exclude.push(growRect(t, 12, 10));
      }
    });
    const box = boxes[i];
    const boxesOf = (j: number): BubbleBoxes | undefined => boxes[j] && { bbox: boxes[j], text: tight[j] ?? coreOf(surface, boxes[j]) };
    const own = boxesOf(i);
    const neighbours = own ? touchingBubbles(own, specs.flatMap((_, j) => (j === i ? [] : (boxesOf(j) ?? [])))) : [];
    const pad = box ? Math.max(NEIGHBOUR_REACH, Math.round(NEIGHBOUR_SHARE * Math.max(box.width, box.height))) : 0;
    const reach = box && growRect(box, pad, pad);
    const close = (r: PxRect): boolean => reach !== undefined && intersectRect(r, reach) !== undefined;
    const key = JSON.stringify([s.bbox, s.polygon, s.textBox, s.kind, s.style, s.shape, s.voice, s.fill, s.sourceText, s.partial, options.sfxPolicy, options.signText]);
    const near = JSON.stringify([others.filter(close), exclude.filter(close), neighbours]);
    const all = JSON.stringify([others, exclude]);
    used.add(key);
    const known = cache?.get(key, near, all);
    if (known) {
      plans.push(known.plan);
      continue;
    }
    const plan = planShapedBubble(surface, s, options, others, exclude, neighbours);
    cache?.set(key, near, all, plan);
    plans.push(plan);
    yield;
  }
  cache?.keepOnly(used);
  return plans;
}

/** Déroule un rendu par étapes d'une traite. */
function finish<T>(steps: Generator<void, T>): T {
  for (;;) {
    const r = steps.next();
    if (r.done) return r.value;
  }
}

/** Efface le texte d'origine : glyphes dilatés reconstruits à l'intérieur de la bulle (ou sur le fond uni), jamais hors de l'intérieur. */
export function cleanShapedBubbles(surface: Surface, allSpecs: readonly ShapedBubbleSpec[], options: RenderOptions = {}): ShapedPlan[] {
  const specs = dropRedundantSpecs(allSpecs);
  // Tous les échantillons avant tout remplissage, pour que des bulles voisines ne se contaminent pas.
  const plans = finish(planAll(surface, specs, options));
  const done: ShapedPlan[] = [];
  for (const plan of plans) {
    if (!plan) continue;
    paintPlan(surface, plan);
    done.push(plan);
  }
  return done;
}

/** Couleur du texte : encre vue par le modèle si elle contraste assez avec le fond, sinon noir ou blanc. */
function inkFor(background: Rgb, hint: string | undefined, look: TextLook): Rgb {
  if (look.heavy) return textColorFor(background);
  const ink = parseHex(hint);
  return ink && contrastRatio(ink, background) >= INK_MIN_CONTRAST ? ink : textColorFor(background);
}

/** Contraste (WCAG, grands caractères) à partir duquel l'encre d'origine est reprise : le blanc d'un message sur fond bleu vif reste blanc. */
const INK_MIN_CONTRAST = 3;

/**
 * Taille de police (px) d'un texte d'origine en caractères latins, d'après la place qu'il occupe et la largeur qu'il aurait dans la police du
 * lettrage ; 0 si on ne sait pas (autre écriture, texte absent). `rect` : son étendue.
 */
function sourceFontPx(surface: Surface, text: string | undefined, rect: PxRect): number {
  const line = (text ?? '').replace(/\s+/g, ' ').trim();
  if (!/\p{Script=Latin}/u.test(line) || /[\p{Script=Han}\p{Script=Hangul}\p{Script=Hiragana}\p{Script=Katakana}]/u.test(line)) return 0;
  const em = surface.measureText(line, 100) / 100;
  if (em <= 0) return 0;
  const single = rect.width / em;
  // Plus haut que deux fois cette taille : plusieurs lignes, remplies à 80 % environ et espacées de 1,2.
  return rect.height < 1.9 * single ? single : Math.sqrt((0.8 * rect.width * rect.height) / (1.2 * em));
}

/** Texte redessiné hors onomatopée : taille visée au moins, et au plus, par rapport à l'original. */
const REDRAW_MIN_SCALE = 0.9;
const REDRAW_MAX_SCALE = 1.2;
/** Place que peut prendre une traduction plus longue que l'original : largeur (fois celle d'origine), hauteur (lignes de plus). */
const REDRAW_WIDEN = 1.6;
/** Part de la taille visée à laquelle une traduction reste sur une ligne plutôt que d'en prendre deux. */
const REDRAW_ONE_LINE = 0.8;
const REDRAW_EXTRA_LINES = 2;

/**
 * Zone élargie autour de `box` pour un texte redessiné devenu trop petit : dans la case, sans toucher les zones de texte voisines
 * (`taken`) ; `box` telle quelle quand il n'y a pas la place.
 */
function widenRedraw(box: PxRect, width: number, height: number, panel: PxRect, taken: readonly PxRect[]): PxRect {
  const w = Math.min(Math.max(box.width, width), panel.width);
  const h = Math.min(Math.max(box.height, height), panel.height);
  let area: PxRect = {
    x: clamp(box.x + (box.width - w) / 2, panel.x, panel.x + panel.width - w),
    y: clamp(box.y + (box.height - h) / 2, panel.y, panel.y + panel.height - h),
    width: w,
    height: h,
  };
  for (const t of taken) {
    if (!intersectRect(area, t)) continue;
    const [r, b, tr, tb] = [area.x + area.width, area.y + area.height, t.x + t.width, t.y + t.height];
    const cuts = [
      { ...area, x: tr, width: r - tr },
      { ...area, width: t.x - area.x },
      { ...area, y: tb, height: b - tb },
      { ...area, height: t.y - area.y },
    ].filter((c) => c.x <= box.x && c.y <= box.y && c.x + c.width >= box.x + box.width && c.y + c.height >= box.y + box.height);
    const kept = cuts.sort((p, q) => q.width * q.height - p.width * p.height)[0];
    if (!kept) return box;
    area = kept;
  }
  return area;
}

/** Part de la largeur d'origine visée par une onomatopée redessinée trop petite (90 à 100 % ; on vise 95 %). */
const REDRAW_MIN_WIDTH = 0.9;
const REDRAW_TARGET_WIDTH = 0.95;
/** Agrandissement maximal de la police (une traduction très courte ne devient pas démesurée en hauteur). */
const REDRAW_MAX_GROWTH = 1.6;

/**
 * Onomatopée redessinée plus étroite que l'original (la hauteur de la boîte limitait la police) : on agrandit la police, sur place et autour
 * du centre de la boîte, pour atteindre ~95 % de la largeur d'origine, sans que le bloc (tourné) sorte du cadre de la case.
 */
function growRedraw(
  fit: ShapeFitResult,
  redraw: { srcWidth: number; room: { x: number; y: number }; angle: number },
  bounds: { left: number; right: number; top: number; bottom: number },
): ShapeFitResult {
  const widest = fit.lines.reduce((m, l) => Math.max(m, l.width), 0);
  if (widest <= 0 || widest >= REDRAW_MIN_WIDTH * redraw.srcWidth) return fit;
  const c = Math.cos(Math.abs(redraw.angle));
  const sn = Math.sin(Math.abs(redraw.angle));
  const blockH = fit.lines.length * fit.lineHeightPx;
  const k = Math.min(
    REDRAW_MAX_GROWTH,
    (REDRAW_TARGET_WIDTH * redraw.srcWidth) / widest,
    (2 * redraw.room.x) / (widest * c + blockH * sn),
    (2 * redraw.room.y) / (widest * sn + blockH * c),
  );
  const fontSize = Math.floor(fit.fontSize * k);
  if (fontSize <= fit.fontSize) return fit;
  const f = fontSize / fit.fontSize;
  const cx = (bounds.left + bounds.right) / 2;
  const cy = (bounds.top + bounds.bottom) / 2;
  return {
    ...fit,
    fontSize,
    lineHeightPx: fit.lineHeightPx * f,
    lines: fit.lines.map((l) => ({ ...l, centerX: cx + (l.centerX - cx) * f, top: cy + (l.top - cy) * f, width: l.width * f })),
  };
}

/** Lignes d'un texte aligné à gauche, calées sur le bord gauche d'origine (moins si la plus longue sortirait à droite). */
function alignLeft(fit: ShapeFitResult, leftEdge: number, bounds: { left: number; right: number }): ShapeFitResult {
  const widest = fit.lines.reduce((m, l) => Math.max(m, l.width), 0);
  // Même marge à droite qu'à gauche, si le texte le permet.
  const left = Math.max(bounds.left, Math.min(leftEdge, bounds.right - Math.max(0, leftEdge - bounds.left) - widest, bounds.right - widest));
  return { ...fit, lines: fit.lines.map((l) => ({ ...l, centerX: left + l.width / 2 })) };
}

/** Dessine chaque traduction dans la forme de sa bulle (taille auto, césure, centrage). */
export function letterShapedBubbles(
  surface: Surface,
  allSpecs: readonly ShapedBubbleSpec[],
  options: RenderOptions = {},
  plans?: ReadonlyArray<ShapedPlan | undefined>,
): ShapedReport[] {
  return finish(letterSteps(surface, plans ? allSpecs : dropRedundantSpecs(allSpecs), options, plans));
}

/** Lettrage, une bulle par étape. */
function* letterSteps(
  surface: Surface,
  specs: readonly ShapedBubbleSpec[],
  options: RenderOptions,
  plans?: ReadonlyArray<ShapedPlan | undefined>,
): Generator<void, ShapedReport[]> {
  const reports: ShapedReport[] = [];
  for (const [i, spec] of specs.entries()) {
    const plan = plans ? plans[i] : planShapedBubble(surface, spec, options);
    if (!plan || plan.mode === 'skip' || spec.text.trim() === '') continue;
    const caption = plan.mode === 'caption';
    const redraw = plan.mode === 'erase';
    // Texte redessiné en place : police BD grasse ; onomatopée : police d'affichage en capitales, comme une onomatopée dessinée.
    const look: TextLook = redraw
      ? plan.kind === 'sfx'
        ? { ...plan.look, style: { family: 'display', bold: false, italic: false }, upper: true, sizeFactor: 1, heavy: false }
        : { ...plan.look, style: { family: 'comic', bold: true, italic: false }, upper: false, sizeFactor: 1, heavy: false }
      : plan.look;
    // Fond sous la légende : c'est le dessin, on l'échantillonne là où elle sera écrite.
    const background = plan.background;
    const crisp = redraw && plan.redraw ? plan.redraw.fill : caption ? textColorFor(background) : inkFor(background, spec.ink, look);
    // Murmure : texte adouci de 20 % vers le fond (la graisse légère de la police fait le reste).
    const fg: Rgb = look.soft
      ? { r: Math.round(crisp.r * 0.8 + background.r * 0.2), g: Math.round(crisp.g * 0.8 + background.g * 0.2), b: Math.round(crisp.b * 0.8 + background.b * 0.2) }
      : crisp;
    const textStyle: TextStyle = { ...look.style };
    if (caption) {
      textStyle.strokeEm = 0.14;
      textStyle.strokeColor = luminance(fg) > 0.5 ? { r: 0, g: 0, b: 0 } : { r: 255, g: 255, b: 255 };
    } else if (redraw && plan.redraw) {
      if (plan.redraw.shadow) {
        // Ombre douce du texte d'origine (blanc à ombre sombre) : flou, pas de contour dur.
        textStyle.shadowEm = 0.3;
        textStyle.shadowColor = plan.redraw.outline ?? { r: 0, g: 0, b: 0 };
      } else {
        textStyle.strokeEm = plan.redraw.strokeEm;
        textStyle.strokeColor = plan.redraw.outline ?? (luminance(fg) > 0.5 ? { r: 17, g: 17, b: 17 } : { r: 255, g: 255, b: 255 });
      }
    } else if (look.heavy) {
      textStyle.strokeEm = 0.05;
      textStyle.strokeColor = fg;
    }
    surface.useTextStyle?.(textStyle);
    surface.useTextDirection?.(options.rtl ? 'rtl' : 'ltr');
    const text = look.upper ? spec.text.toLocaleUpperCase('fr') : spec.text;

    let bounds = shapeBounds(plan.textShape);
    const height = bounds.bottom - bounds.top;
    const boxy = plan.boxy === true || plan.textShape.kind === 'rect';
    const minFont = options.minFont ?? legibleMin(surface);
    // Texte d'origine : l'encre trouvée, ou la boîte du modèle quand l'encre n'en est qu'un morceau.
    const modelRect = spec.textBox ? relToPx(spec.textBox, surface.width, surface.height) : undefined;
    const sourceRect = modelRect && plan.textRect.width < 0.75 * modelRect.width ? modelRect : plan.textRect;
    const sourceFont = redraw || caption ? sourceFontPx(surface, spec.sourceText, sourceRect) : 0;
    let maxFont: number;
    if (options.maxFont !== undefined) maxFont = options.maxFont;
    else if (caption) maxFont = Math.max(minFont, Math.min(height * 0.7, Math.max(plan.textRect.height * 0.55, REDRAW_MIN_SCALE * sourceFont)));
    else if (redraw) maxFont = Math.max(minFont, Math.round(plan.kind !== 'sfx' && sourceFont > 0 ? Math.min(height, REDRAW_MAX_SCALE * sourceFont) : height));
    else {
      maxFont = Math.max(minFont, Math.round((boxy ? 0.85 : 0.3) * height * look.sizeFactor));
      // Petite bulle : la traduction peut être lettrée à peu près à la taille d'origine (si elle y tient).
      if (plan.sourceGlyph > 0) maxFont = Math.max(maxFont, Math.round(plan.sourceGlyph * 1.5 * look.sizeFactor));
      // Texte sans bulle, ou dans une bulle rectangulaire (message, écran) : jamais beaucoup plus gros que le texte d'origine.
      if (plan.kind !== 'bubble' || boxy) {
        let cap = Math.round(plan.textRect.height * 1.25 * Math.min(look.sizeFactor, 1.15));
        if (plan.sourceGlyph > 0) cap = Math.min(cap, Math.round(plan.sourceGlyph * 1.3 * Math.min(look.sizeFactor, 1.15)));
        maxFont = Math.min(maxFont, Math.max(minFont, cap));
      }
    }
    // Fenêtre de statut, liste, lettre : une ligne par élément, comme l'original. Dans une bulle ovale, le texte suit la forme de la bulle.
    const keepBreaks = boxy && plan.kind !== 'sfx';
    // Texte aligné à gauche : la marge d'origine est gardée des deux côtés.
    const margin = plan.leftEdge !== undefined && !redraw ? Math.min(plan.leftEdge - bounds.left, 0.15 * (bounds.right - bounds.left)) : 0;
    const textArea = margin > 0 ? rectShape({ x: bounds.left + margin, y: bounds.top, width: bounds.right - bounds.left - 2 * margin, height }) : plan.textShape;
    const fitWith = (min: number): ShapeFitResult =>
      fitInShape({
        shape: textArea,
        text,
        measureText: (t, px) => surface.measureText(t, px),
        minFont: min,
        maxFont: Math.max(min, maxFont),
        // Onomatopée redessinée : interligne serré, la hauteur des lettres suit celle du texte d'origine.
        ...(redraw && options.lineHeight === undefined ? { lineHeight: 1 } : {}),
        ...(!redraw && look.lineHeight !== undefined && options.lineHeight === undefined ? { lineHeight: look.lineHeight } : {}),
        ...(options.lineHeight !== undefined ? { lineHeight: options.lineHeight } : {}),
        ...(spec.fontSize ? { fontSize: spec.fontSize } : {}),
        ...(options.lang ? { lang: options.lang } : {}),
        keepBreaks,
      });
    let fit = fitWith(minFont);
    // Rien ne tient à la taille lisible : on descend jusqu'à 7 px plutôt que de déborder du contour.
    if (!fit.fits) for (let m = minFont - 1; m >= 7 && !fit.fits; m--) fit = fitWith(m);
    // Texte redessiné jamais plus large que l'original (une traduction longue ne déborde pas de la place du texte d'origine).
    if (redraw && plan.redraw?.srcWidth && fit.lines.length > 0) {
      const widest = fit.lines.reduce((m, l) => Math.max(m, l.width), 0);
      if (widest > 1.02 * plan.redraw.srcWidth && fit.lines.length === 1) {
        const capped = Math.max(minFont, Math.floor((fit.fontSize * 1.0 * plan.redraw.srcWidth) / widest));
        const refit = fitInShape({ shape: plan.textShape, text, measureText: (t, px) => surface.measureText(t, px), minFont: capped, maxFont: capped, lineHeight: 1, ...(options.lang ? { lang: options.lang } : {}) });
        if (refit.lines.length === 1) fit = refit;
      }
    }
    // Traduction plus longue que l'original, donc bien plus petite : elle prend un peu de place autour plutôt que de devenir illisible.
    const wanted = Math.round(REDRAW_MIN_SCALE * sourceFont);
    if (redraw && plan.redraw?.panel && plan.redraw.angle === 0 && !spec.fontSize && options.maxFont === undefined && fit.fontSize < wanted) {
      const box = { x: bounds.left, y: bounds.top, width: bounds.right - bounds.left, height };
      const taken = (plans ?? []).flatMap((p, j) => {
        if (!p || j === i || p.mode === 'skip') return [];
        const b = shapeBounds(p.textShape);
        return [{ x: b.left, y: b.top, width: b.right - b.left, height: b.bottom - b.top }];
      });
      const area = widenRedraw(box, REDRAW_WIDEN * box.width, box.height + REDRAW_EXTRA_LINES * wanted, plan.redraw.panel, taken);
      const within = (shape: PxRect, minimum: number): ShapeFitResult =>
        fitInShape({ shape: rectShape(shape), text, measureText: (t, px) => surface.measureText(t, px), minFont: Math.max(7, Math.floor(minimum)), maxFont: wanted, lineHeight: 1.1, keepBreaks, ...(options.lang ? { lang: options.lang } : {}) });
      // Une seule ligne d'abord, à peine plus petite ; plusieurs si elle n'y tient pas.
      const lineH = Math.min(area.height, 1.2 * wanted);
      const line = within({ ...area, y: area.y + (area.height - lineH) / 2, height: lineH }, REDRAW_ONE_LINE * wanted);
      const wider = line.fits && line.lines.length === 1 ? line : within(area, fit.fontSize);
      if (wider.fits && wider.fontSize > fit.fontSize) {
        fit = wider;
        bounds = shapeBounds(rectShape(area));
      }
    }
    if (plan.leftEdge !== undefined && !options.rtl) fit = alignLeft(fit, plan.leftEdge, bounds);
    if (plan.kind === 'sfx' && redraw && plan.redraw?.srcWidth && plan.redraw.room && fit.fits && fit.lines.length > 0) fit = growRedraw(fit, plan.redraw as Required<Pick<NonNullable<ShapedPlan['redraw']>, 'srcWidth' | 'room' | 'angle'>>, bounds);
    const rotation = redraw && plan.redraw && plan.redraw.angle !== 0 ? { angle: plan.redraw.angle, cx: (bounds.left + bounds.right) / 2, cy: (bounds.top + bounds.bottom) / 2 } : undefined;
    for (const line of fit.lines) surface.drawText(line.text, line.centerX, line.top, fit.fontSize, fg, rotation);
    reports.push({ ...plan, look, index: i, fit, textStyle, text });
    yield;
  }
  return reports;
}

/** Page localisée dans la forme des bulles : nettoyage de toutes les bulles puis lettrage. */
export function renderShapedPage(surface: Surface, allSpecs: readonly ShapedBubbleSpec[], options: RenderOptions = {}): ShapedReport[] {
  return finish(renderShapedPageSteps(surface, allSpecs, options));
}

/**
 * `renderShapedPage` par étapes : rend la main après l'analyse de chaque bulle (de loin le plus long), puis peint et lettre toute la page
 * d'un coup, à la dernière étape. Tant que le rendu n'est pas fini, rien n'est dessiné : on peut l'abandonner. `cache` : voir `PlanCache`.
 */
export function* renderShapedPageSteps(surface: Surface, allSpecs: readonly ShapedBubbleSpec[], options: RenderOptions = {}, cache?: PlanCache): Generator<void, ShapedReport[]> {
  const plans = yield* planShapedPageSteps(surface, allSpecs, options, cache);
  return finish(drawShapedPageSteps(surface, allSpecs, options, plans));
}

/**
 * Première moitié d'un rendu : l'analyse de chaque bulle, une par étape. C'est de loin la plus longue, et elle ne fait que lire des pixels
 * (`getPixels`) : elle peut tourner hors de la page, sans canvas ni polices. Le résultat (données simples et tableaux typés) se donne à
 * `drawShapedPageSteps` avec les mêmes bulles et les mêmes options.
 */
export function planShapedPageSteps(
  surface: Surface,
  allSpecs: readonly ShapedBubbleSpec[],
  options: RenderOptions = {},
  cache?: PlanCache,
): Generator<void, Array<ShapedPlan | undefined>> {
  return planAll(surface, dropRedundantSpecs(allSpecs), options, cache);
}

/** Seconde moitié : efface le texte d'origine puis écrit les traductions, une bulle par étape. Ne relit pas les pixels de la page. */
export function* drawShapedPageSteps(
  surface: Surface,
  allSpecs: readonly ShapedBubbleSpec[],
  options: RenderOptions,
  plans: ReadonlyArray<ShapedPlan | undefined>,
): Generator<void, ShapedReport[]> {
  for (const plan of plans) {
    if (!plan) continue;
    paintPlan(surface, plan);
    yield;
  }
  return yield* letterSteps(surface, dropRedundantSpecs(allSpecs), options, plans);
}
