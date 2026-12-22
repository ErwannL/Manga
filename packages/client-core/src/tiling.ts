import { MAX_STRIP_TILES, STRIP_ASPECT_THRESHOLD, editDistance, isTallStrip, orderByReading } from '@manga/shared';
import type { Bubble, ReadingDirection } from '@manga/shared';
import { ENCODE_QUALITY, fitWithin, pickSmallest } from './downscale.js';
import type { EncodedImage, PreparedImage, Rasterizer, Size } from './downscale.js';
import { prepareForUpload } from './downscale.js';
import { I18nError } from './i18n/index.js';

/**
 * Bandes verticales (webtoon, manhwa) : une image dont hauteur / largeur dépasse `STRIP_ASPECT_THRESHOLD` n'est jamais
 * réduite d'un bloc (le texte deviendrait illisible pour le modèle) mais découpée en tranches qui se recouvrent, traduites
 * une à une (dans l'ordre : les tranches précédentes servent de contexte), puis refusionnées en coordonnées de la bande.
 */
export { MAX_STRIP_TILES, STRIP_ASPECT_THRESHOLD, isTallStrip };

/** Hauteur d'une tranche = largeur × ce rapport (avant réduction au côté long maximal). */
export const TILE_HEIGHT_RATIO = 1.4;
/** Part de la hauteur d'une tranche partagée avec la suivante (au minimum). */
export const TILE_OVERLAP = 0.25;
/**
 * Recouvrement minimal en part de la LARGEUR de la bande : au moins la hauteur d'une grande bulle de webtoon (≈ 0,3 × largeur),
 * pour qu'une bulle coupée par le bord bas d'une tranche soit vue entière par la suivante.
 */
export const MIN_TILE_OVERLAP_WIDTH_RATIO = 0.35;
/** Au-delà de `MAX_STRIP_TILES` tranches, la hauteur des tranches grandit jusqu'à ce facteur ; au-delà, la fin de la bande n'est pas traduite. */
export const MAX_TILE_GROWTH = 2;

/** Tranche : lignes `[y, y + height)` de l'image d'origine, pleine largeur. */
export interface Tile {
  index: number;
  y: number;
  height: number;
}

export interface TilePlan {
  size: Size;
  tiles: Tile[];
  /** Vrai si la bande est trop longue pour `maxTiles` tranches : les lignes au-delà de `coveredHeight` ne sont pas traduites. */
  truncated: boolean;
  /** Hauteur (px) effectivement couverte par les tranches. */
  coveredHeight: number;
}

export interface TileOptions {
  heightRatio?: number;
  /** 0..0,5 : recouvrement minimal entre deux tranches consécutives, en part de la hauteur d'une tranche. */
  overlap?: number;
  maxTiles?: number;
}

/**
 * Découpe une bande en tranches de hauteur ≈ largeur × 1,4, recouvrement ≥ 12 %, réparties régulièrement ; la dernière
 * s'aligne sur le bas de l'image. Une image qui tient dans une tranche en donne une seule. Au plus `maxTiles` tranches :
 * au-delà, les tranches grandissent (jusqu'à ×2), puis la fin de la bande est ignorée (`truncated`).
 */
export function planTiles(size: Size, options: TileOptions = {}): TilePlan {
  const { width, height } = size;
  const maxTiles = Math.max(1, Math.min(MAX_STRIP_TILES, Math.floor(options.maxTiles ?? MAX_STRIP_TILES)));
  const baseHeight = Math.max(1, Math.round(width * (options.heightRatio ?? TILE_HEIGHT_RATIO)));
  if (height <= baseHeight) return { size, tiles: [{ index: 0, y: 0, height }], truncated: false, coveredHeight: height };

  // Recouvrement : la part demandée, relevée pour atteindre au moins MIN_TILE_OVERLAP_WIDTH_RATIO × largeur.
  const overlap = Math.min(0.5, Math.max(0, options.overlap ?? TILE_OVERLAP, (width * MIN_TILE_OVERLAP_WIDTH_RATIO) / baseHeight));
  const keep = 1 - overlap;
  // Hauteur minimale pour couvrir toute la bande avec `maxTiles` tranches.
  const fitHeight = Math.ceil(height / (1 + (maxTiles - 1) * keep));
  const tileHeight = Math.min(height, Math.min(baseHeight * MAX_TILE_GROWTH, Math.max(baseHeight, fitHeight)));
  const needed = 1 + Math.ceil((height - tileHeight) / (tileHeight * keep));
  if (needed <= 1) return { size, tiles: [{ index: 0, y: 0, height }], truncated: false, coveredHeight: height };

  if (needed <= maxTiles) {
    const count = Math.max(2, needed);
    const span = height - tileHeight;
    const tiles = Array.from({ length: count }, (_, i): Tile => ({ index: i, y: Math.round((i * span) / (count - 1)), height: tileHeight }));
    return { size, tiles, truncated: false, coveredHeight: height };
  }
  // Trop longue : tranches au pas nominal, la fin n'est pas couverte.
  const step = tileHeight * keep;
  const tiles = Array.from({ length: maxTiles }, (_, i): Tile => ({ index: i, y: Math.round(i * step), height: tileHeight }));
  const last = tiles[tiles.length - 1];
  return { size, tiles, truncated: true, coveredHeight: last ? Math.min(height, last.y + last.height) : 0 };
}

export interface PreparedTile {
  tile: Tile;
  /** Image à envoyer à l'API : côté long ≤ `maxLongSide`. */
  image: EncodedImage;
  sentSize: Size;
}

export interface PreparedStrip {
  originalSize: Size;
  plan: TilePlan;
  tiles: PreparedTile[];
}

export type PreparedInput = { kind: 'page'; prepared: PreparedImage } | { kind: 'strip'; strip: PreparedStrip };

async function encodeBest(
  image: EncodedImage,
  size: Size,
  crop: { x: number; y: number; width: number; height: number },
  raster: Rasterizer,
): Promise<EncodedImage | undefined> {
  const first = await raster.encode(image, size, [{ type: 'image/png' }, { type: 'image/webp', quality: ENCODE_QUALITY }], crop);
  let best = pickSmallest(first);
  if (!first.some((c) => c.blob.type === 'image/webp')) {
    const jpeg = await raster.encode(image, size, [{ type: 'image/jpeg', quality: ENCODE_QUALITY }], crop);
    best = pickSmallest([...first, ...jpeg]);
  }
  return best ? { mimeType: best.mimeType, data: await raster.toBase64(best.blob) } : undefined;
}

/** Découpe l'image en tranches prêtes à l'envoi (chacune réduite au côté long ≤ `maxLongSide`). Lève si une tranche ne s'encode pas. */
export async function prepareStrip(
  image: EncodedImage,
  originalSize: Size,
  maxLongSide: number,
  raster: Rasterizer,
  options: TileOptions = {},
): Promise<PreparedStrip> {
  const plan = planTiles(originalSize, options);
  const tiles: PreparedTile[] = [];
  for (const tile of plan.tiles) {
    const sentSize = fitWithin({ width: originalSize.width, height: tile.height }, maxLongSide);
    const encoded = await encodeBest(image, sentSize, { x: 0, y: tile.y, width: originalSize.width, height: tile.height }, raster);
    if (!encoded) throw new I18nError('err.tileEncode', { n: tile.index + 1 });
    tiles.push({ tile, image: encoded, sentSize });
  }
  return { originalSize, plan, tiles };
}

/**
 * Point d'entrée commun (extension, PWA) : une bande verticale (hauteur / largeur > 2,5) est découpée en tranches ;
 * toute autre image est réduite d'un bloc comme avant (`prepareForUpload`). Illisible : renvoyée telle quelle (page).
 * `tileOptions` : découpe des tranches (par exemple des tranches plus hautes pour une bande déjà assemblée par l'extension).
 */
export async function prepareImage(image: EncodedImage, maxLongSide: number, raster: Rasterizer, tileOptions: TileOptions = {}): Promise<PreparedInput> {
  let size: Size;
  try {
    size = await raster.decode(image);
  } catch {
    return { kind: 'page', prepared: await prepareForUpload(image, maxLongSide, raster) };
  }
  if (isTallStrip(size)) {
    try {
      return { kind: 'strip', strip: await prepareStrip(image, size, maxLongSide, raster, tileOptions) };
    } catch {
      /* découpe impossible : repli sur la réduction d'un bloc */
    }
  }
  return { kind: 'page', prepared: await prepareForUpload(image, maxLongSide, raster) };
}

// ---------------------------------------------------------------------------------------------------------------------
// Fusion des bulles des tranches, en coordonnées relatives de la bande entière.

export interface TileBubbles {
  tile: Tile;
  /** Bulles telles que renvoyées par l'API : coordonnées relatives (0..1) à la tranche. */
  bubbles: readonly Bubble[];
}

function stripBox(box: Bubble['bbox'], oy: number, ky: number): Bubble['bbox'] {
  const y = Math.min(1, Math.max(0, oy + box.y * ky));
  return { x: box.x, y, w: box.w, h: Math.min(box.h * ky, 1 - y) };
}

/** Bulle d'une tranche exprimée dans le repère de la bande (relatif 0..1 à la bande entière). */
export function bubbleToStrip(bubble: Bubble, tile: Tile, stripHeight: number): Bubble {
  const ky = tile.height / stripHeight;
  const oy = tile.y / stripHeight;
  const clamp01 = (n: number): number => Math.min(1, Math.max(0, n));
  const y = clamp01(oy + bubble.bbox.y * ky);
  return {
    ...bubble,
    bbox: { x: bubble.bbox.x, y, w: bubble.bbox.w, h: Math.min(bubble.bbox.h * ky, 1 - y) },
    ...(bubble.polygon ? { polygon: bubble.polygon.map((p) => ({ x: p.x, y: clamp01(oy + p.y * ky) })) } : {}),
    ...(bubble.textBox ? { textBox: stripBox(bubble.textBox, oy, ky) } : {}),
  };
}

const normalizeText = (s: string): string => s.normalize('NFKC').toLowerCase().replace(/[\s\p{P}\p{S}]+/gu, '');

function bigramStats(a: string, b: string): { common: number; na: number; nb: number } | undefined {
  const x = [...normalizeText(a)];
  const y = [...normalizeText(b)];
  if (x.length < 2 || y.length < 2) return undefined;
  const grams = (t: string[]): Map<string, number> => {
    const m = new Map<string, number>();
    for (let i = 0; i < t.length - 1; i++) {
      const g = `${t[i]}${t[i + 1]}`;
      m.set(g, (m.get(g) ?? 0) + 1);
    }
    return m;
  };
  const ga = grams(x);
  const gb = grams(y);
  let common = 0;
  for (const [g, n] of ga) common += Math.min(n, gb.get(g) ?? 0);
  return { common, na: x.length - 1, nb: y.length - 1 };
}

/** Similarité 0..1 de deux textes (coefficient de Dice sur les bigrammes de caractères, après normalisation). Vide : 0. */
export function textSimilarity(a: string, b: string): number {
  const x = normalizeText(a);
  const y = normalizeText(b);
  if (x === '' || y === '') return 0;
  const stats = bigramStats(a, b);
  if (!stats) return x === y ? 1 : 0;
  return (2 * stats.common) / (stats.na + stats.nb);
}

/** Part du plus court texte retrouvée dans l'autre (0..1) : un texte coupé par le bord d'une tranche est « contenu » dans l'entier. */
export function textContainment(a: string, b: string): number {
  const x = normalizeText(a);
  const y = normalizeText(b);
  if (x === '' || y === '') return 0;
  const stats = bigramStats(a, b);
  if (!stats) return x === y ? 1 : 0;
  return stats.common / Math.min(stats.na, stats.nb);
}

interface Box {
  x: number;
  y: number;
  w: number;
  h: number;
}

/** Surface d'intersection / surface de l'union, et d'intersection / surface de la plus petite boîte. */
export function overlapRatios(a: Box, b: Box): { iou: number; overMin: number } {
  const w = Math.min(a.x + a.w, b.x + b.w) - Math.max(a.x, b.x);
  const h = Math.min(a.y + a.h, b.y + b.h) - Math.max(a.y, b.y);
  if (w <= 0 || h <= 0) return { iou: 0, overMin: 0 };
  const inter = w * h;
  const areaA = a.w * a.h;
  const areaB = b.w * b.h;
  const union = areaA + areaB - inter;
  const min = Math.min(areaA, areaB);
  return { iou: union > 0 ? inter / union : 0, overMin: min > 0 ? inter / min : 0 };
}

/** Seuils de déduplication des bulles vues par deux tranches (zone de recouvrement). */
export const DEDUP = {
  /** Même bulle : IoU ≥ 0,3 et textes proches. */
  iou: 0.3,
  /** Bulle coupée par le bord d'une tranche : la petite est (presque) contenue dans la grande, textes proches. */
  overMin: 0.6,
  /** Similarité (Dice) minimale des textes lus pour la règle de l'IoU. */
  textSimilarity: 0.5,
  /** Part minimale du texte coupé retrouvée dans le texte entier pour la règle de la bulle contenue. */
  textContainment: 0.8,
  /** Boîtes quasi identiques : doublon même si les textes lus diffèrent. */
  iouIdentical: 0.8,
  /** Deux boîtes de tranches différentes qui se recouvrent à plus de 50 % (IoU) sont la même bulle, quelle que soit la lecture du texte. */
  iouAny: 0.5,
} as const;

/** Vrai si deux bulles (repère commun) désignent la même bulle de la bande. */
export function isDuplicateBubble(a: Bubble, b: Bubble): boolean {
  const { iou, overMin } = overlapRatios(a.bbox, b.bbox);
  if (iou >= DEDUP.iouIdentical || iou >= DEDUP.iouAny) return true;
  if (iou >= DEDUP.iou && textSimilarity(a.sourceText, b.sourceText) >= DEDUP.textSimilarity) return true;
  if (overMin < DEDUP.overMin) return false;
  if (textContainment(a.sourceText, b.sourceText) >= DEDUP.textContainment) return true;
  // Centre de l'une dans la boîte de l'autre et textes courts à une faute d'OCR près (ex. 사제 / 사세) : même bulle.
  return centerInside(a.bbox, b.bbox) && nearlySameShortText(a.sourceText, b.sourceText);
}

const centerInside = (a: Box, b: Box): boolean => {
  const inside = (p: Box, q: Box): boolean => {
    const cx = p.x + p.w / 2;
    const cy = p.y + p.h / 2;
    return cx >= q.x && cx <= q.x + q.w && cy >= q.y && cy <= q.y + q.h;
  };
  return inside(a, b) || inside(b, a);
};

/** Textes d'au plus 8 caractères (hors ponctuation) qui ne diffèrent que d'un caractère : une même lecture de l'OCR à une confusion près. */
function nearlySameShortText(a: string, b: string): boolean {
  const x = normalizeText(a);
  const y = normalizeText(b);
  if (x === '' || y === '' || [...x].length > 8 || [...y].length > 8) return false;
  return editDistance(x, y, 1) <= 1;
}

interface Candidate {
  bubble: Bubble;
  tileIndex: number;
  /** Touche un bord intérieur de sa tranche : probablement coupée. */
  clipped: boolean;
  /** Distance (part de la hauteur de la tranche) entre la bulle et le bord intérieur le plus proche de sa tranche : le modèle situe mieux ce qui est loin du bord. */
  margin: number;
}

/** Écart de marge au-delà duquel la version la plus éloignée du bord de sa tranche est préférée. */
const MARGIN_GAP = 0.04;

/** Préférence entre deux versions d'une même bulle : entière plutôt que coupée, puis texte le plus long, puis la plus éloignée du bord de sa tranche, puis la plus grande, puis la première tranche. */
function better(a: Candidate, b: Candidate): Candidate {
  if (a.clipped !== b.clipped) return a.clipped ? b : a;
  const la = normalizeText(a.bubble.sourceText).length;
  const lb = normalizeText(b.bubble.sourceText).length;
  if (la !== lb) return la > lb ? a : b;
  if (Math.abs(a.margin - b.margin) > MARGIN_GAP) return a.margin > b.margin ? a : b;
  const areaA = a.bubble.bbox.w * a.bubble.bbox.h;
  const areaB = b.bubble.bbox.w * b.bubble.bbox.h;
  if (areaA !== areaB) return areaA > areaB ? a : b;
  return a.tileIndex <= b.tileIndex ? a : b;
}

/**
 * Deux vues de la même bulle : la plus complète l'emporte ; si les deux sont coupées (une par chaque tranche), leur
 * texte le plus long est gardé et la boîte devient l'union des deux vues, plus proche de la bulle entière. Le contour
 * détecté (polygone) n'est alors plus fiable : il est abandonné (le lettrage retombe sur l'ellipse de la boîte).
 */
function combine(a: Candidate, b: Candidate): Candidate {
  const winner = better(a, b);
  if (!(a.clipped && b.clipped)) return winner;
  const x0 = Math.min(a.bubble.bbox.x, b.bubble.bbox.x);
  const y0 = Math.min(a.bubble.bbox.y, b.bubble.bbox.y);
  const x1 = Math.max(a.bubble.bbox.x + a.bubble.bbox.w, b.bubble.bbox.x + b.bubble.bbox.w);
  const y1 = Math.max(a.bubble.bbox.y + a.bubble.bbox.h, b.bubble.bbox.y + b.bubble.bbox.h);
  const merged: Bubble = { ...winner.bubble, bbox: { x: x0, y: y0, w: x1 - x0, h: y1 - y0 } };
  delete merged.polygon;
  delete merged.textBox;
  return { ...winner, bubble: merged };
}

/** Marge (part de la hauteur de la tranche) en deçà de laquelle une bulle est considérée comme touchant le bord de la tranche. */
const CLIP_EDGE = 0.01;

export interface MergeOptions {
  /** Ordre final des bulles ; défaut `ttb` (lecture d'une bande verticale). */
  direction?: ReadingDirection;
}

/**
 * Fusionne les bulles des tranches : repère de la bande, déduplication des bulles vues par deux tranches
 * (IoU + similarité du texte lu ; on garde la version entière, sinon la plus complète), tri dans l'ordre de lecture.
 */
export function mergeTileBubbles(stripHeight: number, results: readonly TileBubbles[], options: MergeOptions = {}): Bubble[] {
  const kept: Candidate[] = [];
  const ordered = [...results].sort((a, b) => a.tile.index - b.tile.index);
  const lastIndex = ordered[ordered.length - 1]?.tile.index ?? 0;
  for (const { tile, bubbles } of ordered) {
    for (const raw of bubbles) {
      const top = raw.bbox.y;
      const bottom = raw.bbox.y + raw.bbox.h;
      const clipped = (tile.index > 0 && top <= CLIP_EDGE) || (tile.index < lastIndex && bottom >= 1 - CLIP_EDGE);
      const margin = Math.max(0, Math.min(tile.index > 0 ? top : 1, tile.index < lastIndex ? 1 - bottom : 1));
      const candidate: Candidate = { bubble: bubbleToStrip(raw, tile, stripHeight), tileIndex: tile.index, clipped, margin };
      const at = kept.findIndex((k) => k.tileIndex !== tile.index && isDuplicateBubble(k.bubble, candidate.bubble));
      const existing = at >= 0 ? kept[at] : undefined;
      if (existing === undefined) kept.push(candidate);
      else kept[at] = combine(existing, candidate);
    }
  }
  return orderByReading(
    kept.map((k) => k.bubble),
    (b) => b.bbox,
    options.direction ?? 'ttb',
    (b) => `${b.sourceText}\u0000${b.translatedText}`,
  );
}

// ---------------------------------------------------------------------------------------------------------------------
// Traduction d'une bande, tranche par tranche, dans l'ordre.

export interface TileTranslation {
  bubbles: readonly Bubble[];
  cached?: boolean;
}

export interface TranslateStripDeps {
  /** Traduit une tranche (un appel d'API = une page du quota, sauf cache local). Lève en cas d'échec. */
  translateTile(input: { prepared: PreparedTile; tileIndex: number; tileCount: number; chapterId: string }): Promise<TileTranslation>;
  /** Appelé après chaque tranche avec les bulles fusionnées jusque-là. */
  onProgress?(progress: { done: number; total: number; bubbles: Bubble[] }): void;
  /** Identifiant de chapitre commun aux tranches (contexte) ; défaut : `strip-<uuid>`. */
  chapterId?: string;
  direction?: ReadingDirection;
  /**
   * Tranches envoyées en même temps (défaut 1 : strictement dans l'ordre). Au-delà, la bande arrive bien plus vite, mais
   * une tranche ne profite plus comme contexte du chapitre que des tranches déjà terminées quand elle part.
   */
  concurrency?: number;
  /** Attente avant un nouvel essai (tests). */
  wait?(ms: number): Promise<void>;
}

export interface StripTranslation {
  bubbles: Bubble[];
  tilesDone: number;
  tileCount: number;
  /** Tranches servies par le cache local (donc sans page décomptée). */
  tilesCached: number;
  /** Première erreur : soit propre à une tranche (les autres sont traduites quand même), soit bloquante (voir `translateStrip`). */
  error?: unknown;
  /** Bande trop longue : la fin n'est pas traduite. */
  truncated: boolean;
}

/**
 * Traduit les tranches dans l'ordre (par défaut, la tranche i-1 est traitée avant la i : l'API s'en sert comme contexte du
 * chapitre ; avec `concurrency` > 1, au plus autant à la fois, lancées dans l'ordre), fusionne et dédoublonne.
 *
 * Échec d'une tranche, selon le `code` de l'erreur :
 * - passager (trop de demandes à la fois, réseau, service en panne) : nouvel essai après une attente ;
 * - propre à la tranche (toujours en échec, ou réponse illisible) : les autres tranches sont traduites quand même ;
 * - autre (quota, clé refusée, erreur inconnue) : bloquant, plus aucune tranche n'est lancée et celles en cours finissent.
 * Les bulles des tranches traduites sont renvoyées dans tous les cas, avec la première erreur.
 */
const RATE_LIMIT_WAITS_MS = [5_000, 15_000, 40_000];
const GLITCH_WAITS_MS = [1_000];
/** Attentes successives avant un nouvel essai, par code d'erreur ; un code absent n'est pas réessayé. */
const RETRY_WAITS_MS: Readonly<Record<string, readonly number[]>> = {
  RATE_LIMITED: RATE_LIMIT_WAITS_MS,
  ANTHROPIC_RATE_LIMITED: RATE_LIMIT_WAITS_MS,
  NETWORK: GLITCH_WAITS_MS,
  PIPELINE_FAILED: GLITCH_WAITS_MS,
  PIPELINE_TIMEOUT: GLITCH_WAITS_MS,
};
/** Échecs qui ne disent rien des autres tranches. */
const TILE_ONLY_ERRORS: ReadonlySet<string> = new Set(['PIPELINE_FAILED', 'PIPELINE_TIMEOUT', 'PIPELINE_BAD_OUTPUT']);

const errorCode = (e: unknown): string => {
  const code = typeof e === 'object' && e !== null && 'code' in e ? e.code : undefined;
  return typeof code === 'string' ? code : '';
};

const sleep = (ms: number): Promise<void> => new Promise((resolve) => setTimeout(resolve, ms));

async function withRetries<T>(call: () => Promise<T>, giveUp: () => boolean, wait: (ms: number) => Promise<void>): Promise<T> {
  for (let attempt = 0; ; attempt++) {
    try {
      return await call();
    } catch (e) {
      const ms = RETRY_WAITS_MS[errorCode(e)]?.[attempt];
      if (ms === undefined || giveUp()) throw e;
      await wait(ms);
    }
  }
}

export async function translateStrip(strip: PreparedStrip, deps: TranslateStripDeps): Promise<StripTranslation> {
  const chapterId = deps.chapterId ?? `strip-${globalThis.crypto.randomUUID()}`;
  const results: TileBubbles[] = [];
  const tileCount = strip.tiles.length;
  const concurrency = Math.max(1, Math.min(tileCount, Math.floor(deps.concurrency ?? 1)));
  let tilesCached = 0;
  let error: unknown;
  let blocked = false;
  let next = 0;
  const worker = async (): Promise<void> => {
    while (!blocked && next < tileCount) {
      const prepared = strip.tiles[next++]!;
      try {
        const out = await withRetries(
          () => deps.translateTile({ prepared, tileIndex: prepared.tile.index, tileCount, chapterId }),
          () => blocked,
          deps.wait ?? sleep,
        );
        if (out.cached) tilesCached++;
        results.push({ tile: prepared.tile, bubbles: out.bubbles });
      } catch (e) {
        if (!TILE_ONLY_ERRORS.has(errorCode(e))) blocked = true;
        error ??= e;
        continue;
      }
      const merged = mergeTileBubbles(strip.originalSize.height, results, deps.direction ? { direction: deps.direction } : {});
      deps.onProgress?.({ done: results.length, total: tileCount, bubbles: merged });
    }
  };
  await Promise.all(Array.from({ length: concurrency }, worker));
  return {
    bubbles: mergeTileBubbles(strip.originalSize.height, results, deps.direction ? { direction: deps.direction } : {}),
    tilesDone: results.length,
    tileCount,
    tilesCached,
    truncated: strip.plan.truncated,
    ...(error !== undefined ? { error } : {}),
  };
}
