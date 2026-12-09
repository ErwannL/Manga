import type { ImageMimeType } from '@manga/shared';

/** Côté long maximal envoyé à l'API : au-delà d'environ 1568 px, le fournisseur IA réduit lui-même l'image (on paierait des octets pour rien). */
export const DEFAULT_MAX_IMAGE_LONG_SIDE = 1568;
export const MIN_MAX_IMAGE_LONG_SIDE = 256;
export const MAX_MAX_IMAGE_LONG_SIDE = 4096;
/** Qualité des encodages avec perte (WebP, JPEG). */
export const ENCODE_QUALITY = 0.9;

export interface Size {
  width: number;
  height: number;
}

export interface EncodedImage {
  mimeType: ImageMimeType;
  data: string;
}

/** Valeur du réglage `maxImageLongSide` : entier borné, défaut 1568. */
export function sanitizeMaxLongSide(value: unknown): number {
  if (typeof value !== 'number' || !Number.isFinite(value)) return DEFAULT_MAX_IMAGE_LONG_SIDE;
  return Math.min(MAX_MAX_IMAGE_LONG_SIDE, Math.max(MIN_MAX_IMAGE_LONG_SIDE, Math.round(value)));
}

/** Dimensions réduites : côté long <= `maxLongSide`, ratio conservé, jamais d'agrandissement. */
export function fitWithin(size: Size, maxLongSide: number): Size {
  const long = Math.max(size.width, size.height);
  if (long <= maxLongSide) return { width: size.width, height: size.height };
  const scale = maxLongSide / long;
  return { width: Math.max(1, Math.round(size.width * scale)), height: Math.max(1, Math.round(size.height * scale)) };
}

/** Tokens image estimés : largeur × hauteur / 750, après la réduction que fait de toute façon l'API au-delà de `apiCap` px. */
export function estimateImageTokens(size: Size, apiCap = DEFAULT_MAX_IMAGE_LONG_SIDE): number {
  const fitted = fitWithin(size, apiCap);
  return Math.ceil((fitted.width * fitted.height) / 750);
}

export interface Candidate {
  blob: Blob;
}

const SUPPORTED: readonly ImageMimeType[] = ['image/png', 'image/webp', 'image/jpeg'];

/** Le format le plus léger parmi les candidats réellement produits (un navigateur sans WebP renvoie du PNG pour `image/webp`). */
export function pickSmallest(candidates: readonly Candidate[]): { mimeType: ImageMimeType; blob: Blob } | undefined {
  let best: { mimeType: ImageMimeType; blob: Blob } | undefined;
  for (const c of candidates) {
    const produced = c.blob.type.split(';')[0]?.trim() ?? '';
    const mimeType = SUPPORTED.find((m) => m === produced);
    if (!mimeType || c.blob.size === 0) continue;
    if (!best || c.blob.size < best.blob.size) best = { mimeType, blob: c.blob };
  }
  return best;
}

export interface PreparedImage {
  /** Image à envoyer à l'API (réduite si besoin). */
  image: EncodedImage;
  /** Image d'origine, renseignée uniquement si elle a été réduite (sert à la clé du cache local). */
  original?: EncodedImage;
  originalSize: Size;
  sentSize: Size;
  resized: boolean;
}

/** Accès au rendu : canvas natif en production, doublure dans les tests unitaires. */
export interface Rasterizer {
  decode(image: EncodedImage): Promise<Size>;
  /**
   * Dessine l'image à la taille demandée puis l'encode dans chaque type demandé. Avec `crop` (pixels de l'image d'origine),
   * seule cette région est dessinée, mise à l'échelle de `size` (découpe en tranches d'une bande verticale).
   */
  encode(
    image: EncodedImage,
    size: Size,
    types: readonly { type: string; quality?: number }[],
    crop?: { x: number; y: number; width: number; height: number },
  ): Promise<Candidate[]>;
  toBase64(blob: Blob): Promise<string>;
}

/**
 * Réduit l'image avant l'envoi : côté long <= `maxLongSide`, sans agrandir. Choisit entre PNG et WebP (qualité 0.9),
 * ou JPEG si le navigateur ne sait pas encoder en WebP. En cas d'échec, renvoie l'image telle quelle.
 */
export async function prepareForUpload(image: EncodedImage, maxLongSide: number, raster: Rasterizer): Promise<PreparedImage> {
  const unchanged = (size: Size): PreparedImage => ({ image, originalSize: size, sentSize: size, resized: false });
  let originalSize: Size;
  try {
    originalSize = await raster.decode(image);
  } catch {
    return unchanged({ width: 0, height: 0 });
  }
  const target = fitWithin(originalSize, maxLongSide);
  if (target.width === originalSize.width && target.height === originalSize.height) return unchanged(originalSize);
  try {
    const first = await raster.encode(image, target, [{ type: 'image/png' }, { type: 'image/webp', quality: ENCODE_QUALITY }]);
    let best = pickSmallest(first);
    if (!first.some((c) => c.blob.type === 'image/webp')) {
      const jpeg = await raster.encode(image, target, [{ type: 'image/jpeg', quality: ENCODE_QUALITY }]);
      best = pickSmallest([...first, ...jpeg]);
    }
    if (!best) return unchanged(originalSize);
    return {
      image: { mimeType: best.mimeType, data: await raster.toBase64(best.blob) },
      original: image,
      originalSize,
      sentSize: target,
      resized: true,
    };
  } catch {
    return unchanged(originalSize);
  }
}
