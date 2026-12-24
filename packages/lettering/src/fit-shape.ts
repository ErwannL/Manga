import { fitText } from './fit.js';
import { DEFAULT_LINE_HEIGHT } from './fit.js';
import { isSpacelessLang, splitWords } from './wrap.js';
import { chordAt, shapeBounds, shapeCenter } from './shape.js';
import type { Chord, Shape } from './shape.js';

export interface ShapeFitInput {
  /** Zone de texte (déjà réduite des marges) : le texte ne doit pas en sortir. */
  shape: Shape;
  text: string;
  /** Largeur d'une ligne à une taille de police donnée. */
  measureText: (text: string, fontPx: number) => number;
  minFont?: number;
  /** Défaut : 22 % de la hauteur de la forme (un texte de BD ne remplit jamais toute la bulle). */
  maxFont?: number;
  /** Interligne en multiple de la taille de police. Défaut : 1,15. */
  lineHeight?: number;
  /** Impose une taille (correction manuelle) : pas de recherche. */
  fontSize?: number;
  /** Langue du texte (BCP-47) : césure par mots (thaï, khmer, japonais…) et par graphème. */
  lang?: string;
  /** Garde les retours à la ligne du texte (fenêtre de statut, liste, lettre) ; sinon ce sont des espaces. */
  keepBreaks?: boolean;
}

export interface PlacedLine {
  text: string;
  /** Milieu horizontal de la ligne (milieu de la corde de la forme à cette hauteur). */
  centerX: number;
  /** Haut de la ligne (le texte occupe `[top, top + fontSize]`). */
  top: number;
  /** Largeur mesurée (px). */
  width: number;
}

export interface ShapeFitResult {
  fontSize: number;
  lines: PlacedLine[];
  lineHeightPx: number;
  /** false si même la plus petite taille ne tient pas : le texte est alors dessiné au mieux, hors garantie. */
  fits: boolean;
}

export const SHAPE_MIN_FONT = 8;

interface Token {
  text: string;
  /** Collé au précédent (après un trait d'union) : pas d'espace entre les deux. */
  glue: boolean;
  /** Commence une nouvelle ligne (retour à la ligne voulu). */
  hard?: boolean;
}

/**
 * Découpe en unités de césure : coupure aux espaces ordinaires et après les traits d'union
 * (« peut-être » → « peut- » / « être »). Les espaces insécables (U+00A0, U+202F) ne coupent pas :
 * « bon ! » et « Quoi ? » restent d'un bloc. Les retours à la ligne du texte source sont des espaces, sauf avec `keepBreaks`.
 */
export function tokenize(text: string, lang?: string, keepBreaks = false): Token[] {
  if (keepBreaks)
    return text.split(/\s*[\r\n]+\s*/).flatMap((line, i) => tokenize(line, lang).map((t, k) => (i > 0 && k === 0 ? { ...t, hard: true } : t)));
  const out: Token[] = [];
  // Typographie française : espace insécable avant « ? ! : ; » et autour des guillemets (jamais de ligne qui commence par « ? »).
  const tight = isSpacelessLang(lang) ? text : text.replace(/[ \t]+([?!:;»])/g, '\u00A0$1').replace(/(«)[ \t]+/g, '$1\u00A0');
  for (const word of tight.split(/[ \t\r\n]+/)) {
    if (word === '') continue;
    if (isSpacelessLang(lang)) {
      splitWords(word, lang).forEach((part, i) => out.push({ text: part, glue: i > 0 }));
      continue;
    }
    word.split(/(?<=[-‐–])(?=[^-‐–])/).forEach((part, i) => out.push({ text: part, glue: i > 0 }));
  }
  return out;
}

/** Remplissage glouton avec une largeur propre à chaque ligne ; undefined si un mot ne tient pas ou s'il manque des lignes. */
function wrapLimited(tokens: readonly Token[], limits: readonly number[], measure: (s: string) => number): string[] | undefined {
  const lines: string[] = [];
  let line = '';
  for (const tok of tokens) {
    if (tok.hard && line !== '') {
      lines.push(line);
      line = '';
    }
    const limit = limits[lines.length];
    if (limit === undefined) return undefined;
    const candidate = line === '' ? tok.text : `${line}${tok.glue ? '' : ' '}${tok.text}`;
    if (measure(candidate) <= limit) {
      line = candidate;
      continue;
    }
    if (line === '') return undefined;
    lines.push(line);
    const next = limits[lines.length];
    if (next === undefined || measure(tok.text) > next) return undefined;
    line = tok.text;
  }
  if (line !== '') lines.push(line);
  return lines.length <= limits.length ? lines : undefined;
}

interface Slot extends Chord {
  top: number;
}

/** Cordes disponibles pour `count` lignes de taille `size`, bloc centré verticalement dans la forme. */
function slotsFor(shape: Shape, count: number, size: number, lineHeightPx: number): Slot[] | undefined {
  const center = shapeCenter(shape);
  const top0 = center.y - (count * lineHeightPx) / 2;
  const slots: Slot[] = [];
  for (let i = 0; i < count; i++) {
    // L'em (hauteur `size`) est centré dans la boîte de ligne : c'est lui qui doit rester dans la forme.
    const top = top0 + i * lineHeightPx + (lineHeightPx - size) / 2;
    const chord = chordAt(shape, top, top + size);
    if (!chord) return undefined;
    slots.push({ ...chord, top });
  }
  return slots;
}

const widthOf = (c: Chord): number => c.right - c.left;

/** Meilleure disposition à une taille donnée (le moins de lignes possible, puis lignes équilibrées), ou undefined. */
function layoutAt(input: ShapeFitInput, tokens: readonly Token[], size: number, lineHeight: number): PlacedLine[] | undefined {
  const lineHeightPx = size * lineHeight;
  const bounds = shapeBounds(input.shape);
  const maxLines = Math.max(1, Math.floor((bounds.bottom - bounds.top) / lineHeightPx));
  const measure = (s: string): number => input.measureText(s, size);

  for (let count = 1; count <= maxLines; count++) {
    const slots = slotsFor(input.shape, count, size, lineHeightPx);
    if (!slots) break; // plus de lignes : les lignes extrêmes sortent encore plus de la forme
    let lines = wrapLimited(tokens, slots.map(widthOf), measure);
    if (!lines) continue;
    let placed = slots;
    if (lines.length !== count) {
      // Moins de lignes que prévu : le bloc recentré change de cordes, on revérifie.
      const again = slotsFor(input.shape, lines.length, size, lineHeightPx);
      if (!again || lines.some((l, i) => measure(l) > widthOf(again[i]!))) continue;
      placed = again;
    }
    // Équilibrage : plus petite largeur maximale qui garde le même nombre de lignes (évite « Ça sent pas bon, ça… » / « … »).
    const limits = placed.map(widthOf);
    let lo = 0;
    let hi = Math.max(...limits);
    for (let k = 0; k < 10; k++) {
      const mid = (lo + hi) / 2;
      const capped = wrapLimited(tokens, limits.map((l) => Math.min(l, mid)), measure);
      if (capped && capped.length === lines.length) {
        lines = capped;
        hi = mid;
      } else {
        lo = mid;
      }
    }
    const finalLines = lines;
    return finalLines.map((text, i) => {
      const slot = placed[i]!;
      const width = measure(text);
      const middle = (slot.left + slot.right) / 2;
      const { shape } = input;
      const centerX = shape.kind === 'mask' && shape.axisX !== undefined && width < widthOf(slot) ? Math.min(slot.right - width / 2, Math.max(slot.left + width / 2, shape.axisX)) : middle;
      // L'espace insécable n'a servi qu'à ne pas couper : la ligne est dessinée avec une espace ordinaire (même chasse).
      return { text: text.replaceAll('\u00A0', ' '), centerX, top: slot.top, width };
    });
  }
  return undefined;
}

/** Repli quand rien ne tient : rectangle inscrit (70 %), mots coupés si nécessaire. */
function fallback(input: ShapeFitInput, lineHeight: number): ShapeFitResult {
  const b = shapeBounds(input.shape);
  const c = shapeCenter(input.shape);
  const width = Math.max(1, (b.right - b.left) * 0.7);
  const height = Math.max(1, (b.bottom - b.top) * 0.7);
  const r = fitText({
    text: input.text,
    width,
    height,
    measureText: input.measureText,
    minFont: input.fontSize ?? input.minFont ?? SHAPE_MIN_FONT,
    maxFont: input.fontSize ?? input.minFont ?? SHAPE_MIN_FONT,
    lineHeight,
    ...(input.lang ? { lang: input.lang } : {}),
  });
  const top = c.y - height / 2 + r.offsetY;
  return {
    fontSize: r.fontSize,
    lineHeightPx: r.lineHeightPx,
    fits: false,
    lines: r.lines.map((text, i) => ({
      text,
      centerX: c.x,
      top: top + i * r.lineHeightPx + (r.lineHeightPx - r.fontSize) / 2,
      width: input.measureText(text, r.fontSize),
    })),
  };
}

/**
 * Lettre `text` dans une forme (ellipse, rectangle ou polygone) : recherche dichotomique de la plus
 * grande taille entière pour laquelle chaque ligne, chacune à sa propre hauteur, tient dans la corde
 * de la forme. Césure aux espaces et aux traits d'union, bloc centré verticalement, chaque ligne
 * centrée sur le milieu de sa corde. Garantie : si `fits`, aucune ligne ne dépasse la forme.
 */
export function fitInShape(input: ShapeFitInput): ShapeFitResult {
  const lineHeight = input.lineHeight ?? DEFAULT_LINE_HEIGHT;
  const tokens = tokenize(input.text, input.lang, input.keepBreaks);
  if (tokens.length === 0) return { fontSize: input.minFont ?? SHAPE_MIN_FONT, lines: [], lineHeightPx: 0, fits: true };

  if (input.fontSize !== undefined && input.fontSize > 0) {
    const lines = layoutAt(input, tokens, input.fontSize, lineHeight);
    return lines
      ? { fontSize: input.fontSize, lines, lineHeightPx: input.fontSize * lineHeight, fits: true }
      : fallback(input, lineHeight);
  }

  const b = shapeBounds(input.shape);
  const min = Math.max(1, Math.floor(input.minFont ?? SHAPE_MIN_FONT));
  const max = Math.max(min, Math.floor(input.maxFont ?? Math.max(min, (b.bottom - b.top) * 0.22)));
  let best = layoutAt(input, tokens, min, lineHeight);
  if (!best) return fallback(input, lineHeight);
  let bestSize = min;
  let lo = min + 1;
  let hi = max;
  while (lo <= hi) {
    const mid = (lo + hi) >> 1;
    const attempt = layoutAt(input, tokens, mid, lineHeight);
    if (attempt) {
      best = attempt;
      bestSize = mid;
      lo = mid + 1;
    } else {
      hi = mid - 1;
    }
  }
  return { fontSize: bestSize, lines: best, lineHeightPx: bestSize * lineHeight, fits: true };
}
