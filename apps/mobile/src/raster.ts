import { I18nError } from '@manga/client-core';
import type { Candidate, Rasterizer } from '@manga/client-core';

export function blobToBase64(blob: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => {
      const url = String(reader.result);
      resolve(url.slice(url.indexOf(',') + 1));
    };
    reader.onerror = () => reject(new I18nError('err.readImage'));
    reader.readAsDataURL(blob);
  });
}

export function base64ToBlob(data: string, mimeType: string): Blob {
  const bin = atob(data);
  const bytes = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
  return new Blob([bytes], { type: mimeType });
}

/** Rendu réel de la réduction (même contrat que l'extension, `Rasterizer`) : `OffscreenCanvas`, tout en mémoire. */
export const canvasRasterizer: Rasterizer = {
  async decode(image) {
    const bitmap = await createImageBitmap(base64ToBlob(image.data, image.mimeType));
    const size = { width: bitmap.width, height: bitmap.height };
    bitmap.close();
    return size;
  },
  async encode(image, size, types, crop) {
    const bitmap = await createImageBitmap(base64ToBlob(image.data, image.mimeType));
    try {
      const canvas = new OffscreenCanvas(size.width, size.height);
      const ctx = canvas.getContext('2d');
      if (!ctx) throw new I18nError('err.canvas');
      ctx.imageSmoothingEnabled = true;
      ctx.imageSmoothingQuality = 'high';
      if (crop) ctx.drawImage(bitmap, crop.x, crop.y, crop.width, crop.height, 0, 0, size.width, size.height);
      else ctx.drawImage(bitmap, 0, 0, size.width, size.height);
      const out: Candidate[] = [];
      for (const t of types) {
        // Un type non supporté est remplacé par du PNG par le navigateur : `pickSmallest` lit le type réellement produit.
        out.push({ blob: await canvas.convertToBlob(t.quality === undefined ? { type: t.type } : { type: t.type, quality: t.quality }) });
      }
      return out;
    } finally {
      bitmap.close();
    }
  },
  toBase64: blobToBase64,
};
