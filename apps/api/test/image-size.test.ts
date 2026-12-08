import { describe, expect, it } from 'vitest';
import { readImageSize } from '../src/services/image-size.js';
import { pngWithSize } from './helpers.js';

describe('readImageSize', () => {
  it('lit un PNG', () => {
    expect(readImageSize(Buffer.from(pngWithSize(640, 960), 'base64'), 'image/png')).toEqual({ width: 640, height: 960 });
  });

  it('lit un JPEG (SOF0 après un segment APP0)', () => {
    const b = Buffer.from([
      0xff, 0xd8, 0xff, 0xe0, 0x00, 0x04, 0x00, 0x00, // SOI + APP0 (longueur 4)
      0xff, 0xc0, 0x00, 0x0b, 0x08, 0x04, 0xb0, 0x03, 0x20, 0x01, 0x01, 0x11, 0x00, // SOF0 : 800 x 1200
    ]);
    expect(readImageSize(b, 'image/jpeg')).toEqual({ width: 800, height: 1200 });
  });

  it('lit un WebP VP8X', () => {
    const b = Buffer.alloc(30);
    b.write('RIFF', 0, 'latin1');
    b.write('WEBP', 8, 'latin1');
    b.write('VP8X', 12, 'latin1');
    b.writeUIntLE(499, 24, 3);
    b.writeUIntLE(799, 27, 3);
    expect(readImageSize(b, 'image/webp')).toEqual({ width: 500, height: 800 });
  });

  it('renvoie undefined pour un en-tête tronqué ou invalide', () => {
    expect(readImageSize(Buffer.from([0x89, 0x50, 0x4e, 0x47]), 'image/png')).toBeUndefined();
    expect(readImageSize(Buffer.from([0xff, 0xd8, 0xff]), 'image/jpeg')).toBeUndefined();
    expect(readImageSize(Buffer.alloc(40), 'image/webp')).toBeUndefined();
    expect(readImageSize(Buffer.from(pngWithSize(0, 10), 'base64'), 'image/png')).toBeUndefined();
  });
});
