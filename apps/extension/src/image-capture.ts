import { IMAGE_MIME_TYPES, MAX_IMAGE_BYTES } from '@manga/shared';
import type { ImageMimeType } from '@manga/shared';
import type { FetchImageReply } from './messages.js';

export interface CapturedImage {
  mimeType: ImageMimeType;
  data: string;
}

const isAllowedMime = (t: string): t is ImageMimeType => (IMAGE_MIME_TYPES as readonly string[]).includes(t);

export function blobToBase64(blob: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => {
      const url = String(reader.result);
      resolve(url.slice(url.indexOf(',') + 1));
    };
    reader.onerror = () => reject(new Error('Lecture de l’image impossible'));
    reader.readAsDataURL(blob);
  });
}

export function base64ToBlob(data: string, mimeType: string): Blob {
  const bin = atob(data);
  const bytes = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
  return new Blob([bytes], { type: mimeType });
}

const toBlob = (canvas: HTMLCanvasElement, type: string, quality?: number): Promise<Blob | null> =>
  new Promise((resolve) => canvas.toBlob(resolve, type, quality));

/** Encode une source dessinable en PNG, puis en JPEG / réduit si le résultat dépasse la limite de l'API. */
async function encodeCanvas(source: CanvasImageSource, width: number, height: number): Promise<Blob> {
  let scale = 1;
  for (let attempt = 0; attempt < 6; attempt++) {
    const canvas = document.createElement('canvas');
    canvas.width = Math.max(1, Math.round(width * scale));
    canvas.height = Math.max(1, Math.round(height * scale));
    const ctx = canvas.getContext('2d');
    if (!ctx) throw new Error('Canvas indisponible');
    ctx.drawImage(source, 0, 0, canvas.width, canvas.height);
    // Peut lever SecurityError si l'image « salit » le canvas (CORS) : géré par l'appelant.
    const png = await toBlob(canvas, 'image/png');
    if (png && png.size <= MAX_IMAGE_BYTES) return png;
    const jpeg = await toBlob(canvas, 'image/jpeg', 0.9);
    if (jpeg && jpeg.size <= MAX_IMAGE_BYTES) return jpeg;
    scale *= 0.7;
  }
  throw new Error('Image trop volumineuse (max 8 Mo)');
}

async function fetchBlobDirect(src: string): Promise<Blob | undefined> {
  try {
    const res = await fetch(src);
    return res.ok ? await res.blob() : undefined;
  } catch {
    return undefined;
  }
}

async function fetchBlobViaBackground(src: string): Promise<Blob | undefined> {
  const reply = (await chrome.runtime.sendMessage({ type: 'fetch-image', url: src })) as FetchImageReply | undefined;
  return reply?.ok ? base64ToBlob(reply.data, reply.mimeType) : undefined;
}

async function fromBlob(blob: Blob): Promise<CapturedImage> {
  const type = blob.type.split(';')[0]?.trim() ?? '';
  if (isAllowedMime(type) && blob.size <= MAX_IMAGE_BYTES) return { mimeType: type, data: await blobToBase64(blob) };
  const bitmap = await createImageBitmap(blob);
  const encoded = await encodeCanvas(bitmap, bitmap.width, bitmap.height);
  return { mimeType: encoded.type === 'image/jpeg' ? 'image/jpeg' : 'image/png', data: await blobToBase64(encoded) };
}

async function fromElement(img: HTMLImageElement): Promise<CapturedImage | undefined> {
  if (!img.complete || img.naturalWidth === 0) return undefined;
  try {
    const encoded = await encodeCanvas(img, img.naturalWidth, img.naturalHeight);
    return { mimeType: encoded.type === 'image/jpeg' ? 'image/jpeg' : 'image/png', data: await blobToBase64(encoded) };
  } catch {
    return undefined; // canvas « tainted » ou indisponible
  }
}

/**
 * Récupère les octets de l'image d'une page : fetch depuis le content script (même origine / CORS),
 * sinon canvas, sinon téléchargement par le service worker. Formats hors png/jpeg/webp (svg, gif, avif)
 * sont ré-encodés via canvas.
 */
export async function captureImage(img: HTMLImageElement): Promise<CapturedImage> {
  const src = img.currentSrc || img.src;
  if (!src) throw new Error('Image sans source');

  const direct = await fetchBlobDirect(src);
  if (direct) {
    const type = direct.type.split(';')[0]?.trim() ?? '';
    if (isAllowedMime(type) && direct.size <= MAX_IMAGE_BYTES) return fromBlob(direct);
    const viaCanvas = await fromElement(img);
    if (viaCanvas) return viaCanvas;
    return fromBlob(direct);
  }
  const viaCanvas = await fromElement(img);
  if (viaCanvas) return viaCanvas;
  const viaBackground = await fetchBlobViaBackground(src);
  if (viaBackground) return fromBlob(viaBackground);
  throw new Error("Impossible de lire cette image (accès refusé par le site)");
}
