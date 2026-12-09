import { describe, expect, it } from 'vitest';
import type { Bubble } from '@manga/shared';
import {
  DEFAULT_MAX_IMAGE_LONG_SIDE,
  estimateImageTokens,
  fitWithin,
  pickSmallest,
  prepareForUpload,
  sanitizeMaxLongSide,
} from '../src/downscale.js';
import type { EncodedImage, Rasterizer, Size } from '../src/downscale.js';
import { computeOverlayLayout } from '../src/overlay-layout.js';

const blob = (size: number, type: string): Blob => new Blob([new Uint8Array(size)], { type });
const IMG: EncodedImage = { mimeType: 'image/png', data: btoa('original-bytes') };

describe('fitWithin : dimensions réduites', () => {
  it('ramène le côté long au plafond en conservant le ratio', () => {
    expect(fitWithin({ width: 1600, height: 2400 }, 1568)).toEqual({ width: 1045, height: 1568 });
    expect(fitWithin({ width: 2400, height: 1600 }, 1568)).toEqual({ width: 1568, height: 1045 });
    expect(fitWithin({ width: 3000, height: 3000 }, 1000)).toEqual({ width: 1000, height: 1000 });
  });

  it('n’agrandit jamais une petite image (ni au plafond exact)', () => {
    expect(fitWithin({ width: 800, height: 1200 }, 1568)).toEqual({ width: 800, height: 1200 });
    expect(fitWithin({ width: 1000, height: 1568 }, 1568)).toEqual({ width: 1000, height: 1568 });
  });

  it('garde au moins 1 px sur un bandeau très allongé', () => {
    expect(fitWithin({ width: 10, height: 20_000 }, 1568)).toEqual({ width: 1, height: 1568 });
  });
});

describe('réglage maxImageLongSide', () => {
  it('vaut 1568 par défaut, est arrondi et borné', () => {
    expect(DEFAULT_MAX_IMAGE_LONG_SIDE).toBe(1568);
    expect(sanitizeMaxLongSide(undefined)).toBe(1568);
    expect(sanitizeMaxLongSide('1000')).toBe(1568);
    expect(sanitizeMaxLongSide(Number.NaN)).toBe(1568);
    expect(sanitizeMaxLongSide(1000.4)).toBe(1000);
    expect(sanitizeMaxLongSide(10)).toBe(256);
    expect(sanitizeMaxLongSide(99_999)).toBe(4096);
  });
});

describe('estimateImageTokens : largeur × hauteur / 750, plafonné côté API', () => {
  it('compte une page 1600×2400 comme 1045×1568 (l’API la réduit elle-même)', () => {
    expect(estimateImageTokens({ width: 1045, height: 1568 })).toBe(Math.ceil((1045 * 1568) / 750));
    expect(estimateImageTokens({ width: 1600, height: 2400 })).toBe(estimateImageTokens({ width: 1045, height: 1568 }));
    expect(estimateImageTokens({ width: 800, height: 1200 })).toBe(1280);
  });
});

describe('pickSmallest : choix du format', () => {
  it('prend le plus léger entre PNG et WebP', () => {
    const best = pickSmallest([{ blob: blob(900, 'image/png') }, { blob: blob(400, 'image/webp') }]);
    expect(best?.mimeType).toBe('image/webp');
    const png = pickSmallest([{ blob: blob(300, 'image/png') }, { blob: blob(400, 'image/webp') }]);
    expect(png?.mimeType).toBe('image/png');
  });

  it('ignore un type que le navigateur n’a pas produit et un blob vide', () => {
    expect(pickSmallest([{ blob: blob(10, 'application/octet-stream') }, { blob: blob(0, 'image/png') }])).toBeUndefined();
    expect(pickSmallest([{ blob: blob(500, 'image/png') }, { blob: blob(100, '') }])?.mimeType).toBe('image/png');
  });
});

/** Doublure : mémorise les appels et renvoie les blobs prévus par type demandé. */
function fakeRaster(source: Size, produced: Record<string, Blob | undefined>): Rasterizer & { requests: string[][]; sizes: Size[] } {
  const requests: string[][] = [];
  const sizes: Size[] = [];
  return {
    requests,
    sizes,
    decode: () => Promise.resolve(source),
    encode: (_image, size, types) => {
      requests.push(types.map((t) => t.type));
      sizes.push(size);
      return Promise.resolve(
        types.map((t) => ({ blob: produced[t.type] ?? blob(50_000, 'image/png') /* type inconnu : repli PNG du navigateur */ })),
      );
    },
    toBase64: (b) => Promise.resolve(`b64:${b.type}:${b.size}`),
  };
}

describe('prepareForUpload', () => {
  it('réduit une grande page, choisit WebP s’il est plus léger et garde l’original pour le cache', async () => {
    const raster = fakeRaster({ width: 1600, height: 2400 }, { 'image/png': blob(900, 'image/png'), 'image/webp': blob(400, 'image/webp') });
    const out = await prepareForUpload(IMG, 1568, raster);
    expect(out).toMatchObject({
      resized: true,
      originalSize: { width: 1600, height: 2400 },
      sentSize: { width: 1045, height: 1568 },
      image: { mimeType: 'image/webp', data: 'b64:image/webp:400' },
      original: IMG,
    });
    expect(raster.requests).toEqual([['image/png', 'image/webp']]);
    expect(raster.sizes).toEqual([{ width: 1045, height: 1568 }]);
  });

  it('choisit PNG quand il est plus léger que WebP (aplats de manga)', async () => {
    const raster = fakeRaster({ width: 2000, height: 3000 }, { 'image/png': blob(300, 'image/png'), 'image/webp': blob(800, 'image/webp') });
    expect((await prepareForUpload(IMG, 1568, raster)).image.mimeType).toBe('image/png');
  });

  it('retombe sur JPEG (0.9) si le navigateur ne sait pas encoder en WebP', async () => {
    // WebP non supporté : le navigateur renvoie du PNG pour `image/webp`.
    const raster = fakeRaster(
      { width: 1600, height: 2400 },
      { 'image/png': blob(900, 'image/png'), 'image/webp': blob(900, 'image/png'), 'image/jpeg': blob(250, 'image/jpeg') },
    );
    const out = await prepareForUpload(IMG, 1568, raster);
    expect(out.image.mimeType).toBe('image/jpeg');
    expect(raster.requests).toEqual([['image/png', 'image/webp'], ['image/jpeg']]);
  });

  it('ne touche pas une image déjà assez petite : mêmes octets, rien d’encodé', async () => {
    const raster = fakeRaster({ width: 800, height: 1200 }, {});
    const out = await prepareForUpload(IMG, 1568, raster);
    expect(out).toEqual({ image: IMG, originalSize: { width: 800, height: 1200 }, sentSize: { width: 800, height: 1200 }, resized: false });
    expect(raster.requests).toEqual([]);
  });

  it('envoie l’original si le décodage ou l’encodage échoue (jamais d’échec de traduction pour cela)', async () => {
    const failing: Rasterizer = {
      decode: () => Promise.reject(new Error('décodage impossible')),
      encode: () => Promise.reject(new Error('x')),
      toBase64: () => Promise.reject(new Error('x')),
    };
    expect((await prepareForUpload(IMG, 1568, failing)).image).toBe(IMG);
    const encodeFails: Rasterizer = { ...failing, decode: () => Promise.resolve({ width: 3000, height: 4000 }) };
    const out = await prepareForUpload(IMG, 1568, encodeFails);
    expect(out.image).toBe(IMG);
    expect(out.resized).toBe(false);
  });
});

describe('remise à l’échelle : coordonnées relatives', () => {
  const bubble: Bubble = {
    bbox: { x: 0.08, y: 0.06, w: 0.34, h: 0.18 },
    polygon: [
      { x: 0.1, y: 0.1 },
      { x: 0.4, y: 0.1 },
      { x: 0.25, y: 0.2 },
    ],
    sourceText: 'テスト',
    translatedText: 'Test',
  };

  it('l’overlay ne dépend que de la taille affichée, jamais de la taille envoyée', () => {
    const viewport = { width: 1280, height: 4000 };
    const shown = { left: 10, top: 20, width: 640, height: 960 };
    // Mêmes bulles relatives que l'image envoyée fasse 1045×1568 ou 1600×2400 : la mise en page est identique.
    const layout = computeOverlayLayout(shown, [bubble], viewport);
    expect(layout.blocks[0]).toMatchObject({ left: Math.round(0.08 * 640), top: Math.round(0.06 * 960), width: Math.round(0.34 * 640) });
    expect(computeOverlayLayout(shown, [bubble], viewport)).toEqual(layout);
  });

  it('une bbox relative donne les mêmes pixels d’origine quelle que soit la taille envoyée', () => {
    const toPx = (b: Bubble, size: Size) => ({ x: b.bbox.x * size.width, w: b.bbox.w * size.width });
    const sent = { width: 1045, height: 1568 };
    const original = { width: 1600, height: 2400 };
    // Le serveur divise par la taille ENVOYÉE : appliquer le relatif à l'original donne la même zone, à l'échelle près.
    const scaled = toPx(bubble, original);
    expect(scaled.x / original.width).toBeCloseTo(toPx(bubble, sent).x / sent.width, 10);
    expect(scaled.w).toBeCloseTo(0.34 * 1600, 6);
  });
});
