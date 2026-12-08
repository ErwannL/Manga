import type { ImageMimeType } from '@manga/shared';

export interface ImageSize {
  width: number;
  height: number;
}

const valid = (width: number, height: number): ImageSize | undefined =>
  width > 0 && height > 0 && width <= 65_535 && height <= 65_535 ? { width, height } : undefined;

function pngSize(b: Buffer): ImageSize | undefined {
  // Signature (8) + longueur (4) + « IHDR » (4) puis largeur et hauteur sur 4 octets chacune.
  if (b.length < 24 || b.subarray(12, 16).toString('latin1') !== 'IHDR') return undefined;
  return valid(b.readUInt32BE(16), b.readUInt32BE(20));
}

function jpegSize(b: Buffer): ImageSize | undefined {
  let i = 2;
  while (i + 9 < b.length) {
    if (b[i] !== 0xff) return undefined;
    const marker = b[i + 1] ?? 0;
    if (marker === 0xff) {
      i += 1;
      continue;
    }
    // SOF0..SOF15 hors DHT (C4), JPG (C8) et DAC (CC).
    if (marker >= 0xc0 && marker <= 0xcf && marker !== 0xc4 && marker !== 0xc8 && marker !== 0xcc) {
      return valid(b.readUInt16BE(i + 7), b.readUInt16BE(i + 5));
    }
    if (marker === 0xd8 || (marker >= 0xd0 && marker <= 0xd7) || marker === 0x01) {
      i += 2;
      continue;
    }
    i += 2 + b.readUInt16BE(i + 2);
  }
  return undefined;
}

function webpSize(b: Buffer): ImageSize | undefined {
  if (b.length < 30) return undefined;
  const chunk = b.subarray(12, 16).toString('latin1');
  if (chunk === 'VP8X') return valid(1 + b.readUIntLE(24, 3), 1 + b.readUIntLE(27, 3));
  if (chunk === 'VP8L') {
    const bits = b.readUInt32LE(21);
    return valid((bits & 0x3fff) + 1, ((bits >> 14) & 0x3fff) + 1);
  }
  if (chunk === 'VP8 ') return valid(b.readUInt16LE(26) & 0x3fff, b.readUInt16LE(28) & 0x3fff);
  return undefined;
}

/** Dimensions lues dans l'en-tête de l'image (sans la décoder). `undefined` si illisible. */
export function readImageSize(bytes: Buffer, mimeType: ImageMimeType): ImageSize | undefined {
  try {
    if (mimeType === 'image/png') return pngSize(bytes);
    if (mimeType === 'image/jpeg') return jpegSize(bytes);
    return webpSize(bytes);
  } catch {
    return undefined;
  }
}
