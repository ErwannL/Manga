import { prepareImage, DEFAULT_MAX_IMAGE_LONG_SIDE } from '@manga/client-core';
import type { EncodedImage, PreparedInput } from '@manga/client-core';
import { blobToBase64, canvasRasterizer } from './raster.js';
import { checkPickedFile, fitsApiLimit, isApiMime } from './logic.js';

export interface LoadedImage {
  /** Image affichée sous l'overlay (le fichier d'origine, ou sa conversion JPEG si le format n'est pas pris en charge). */
  displayBlob: Blob;
  /** Page réduite d'un bloc, ou bande verticale (webtoon) découpée en tranches. */
  input: PreparedInput;
}

/** Convertit un format non pris en charge par l'API (HEIC d'un iPhone…) en JPEG via le décodeur du navigateur. */
async function convertToJpeg(file: Blob): Promise<Blob> {
  const bitmap = await createImageBitmap(file);
  try {
    const canvas = new OffscreenCanvas(bitmap.width, bitmap.height);
    const ctx = canvas.getContext('2d');
    if (!ctx) throw new Error('Canvas indisponible');
    ctx.drawImage(bitmap, 0, 0);
    return await canvas.convertToBlob({ type: 'image/jpeg', quality: 0.92 });
  } finally {
    bitmap.close();
  }
}

/**
 * Fichier choisi -> image prête à envoyer : contrôle, conversion éventuelle, puis réduction côté client
 * (même logique que l'extension : côté long <= 1568 px, PNG ou WebP selon le plus léger ; une bande verticale est découpée en tranches). Tout reste en mémoire :
 * rien n'est écrit sur disque ni mis en cache par l'application.
 */
export async function loadPickedImage(file: File): Promise<LoadedImage> {
  const check = checkPickedFile(file);
  if (!check.ok) throw new Error(check.message);
  let displayBlob: Blob = file;
  if (check.needsConversion) {
    try {
      displayBlob = await convertToJpeg(file);
    } catch {
      throw new Error("Format d'image non pris en charge par ce navigateur (PNG, JPEG ou WebP).");
    }
  }
  const mimeType = displayBlob.type;
  if (!isApiMime(mimeType)) throw new Error("Format d'image non pris en charge (PNG, JPEG ou WebP).");
  const encoded: EncodedImage = { mimeType, data: await blobToBase64(displayBlob) };
  const input = await prepareImage(encoded, DEFAULT_MAX_IMAGE_LONG_SIDE, canvasRasterizer);
  const images = input.kind === 'page' ? [input.prepared.image] : input.strip.tiles.map((t) => t.image);
  if (!images.every((i) => fitsApiLimit(i.data))) throw new Error('Image trop lourde pour être envoyée (8 Mo maximum après réduction).');
  return { displayBlob, input };
}
