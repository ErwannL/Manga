import type { Pixels, Rgb } from './types.js';

export interface SampleOptions {
  /** Distance (px) entre le bord de la zone et l'anneau d'échantillonnage. Défaut : 0. */
  inset?: number;
  /** Épaisseur (px) de l'anneau. Défaut : 3. */
  band?: number;
  /** Si fourni, remplace l'anneau : seuls les pixels (x, y) de la région pour lesquels il retourne vrai sont échantillonnés. */
  mask?: (x: number, y: number) => boolean;
}

export const WHITE: Rgb = { r: 255, g: 255, b: 255 };

interface Bucket {
  n: number;
  r: number;
  g: number;
  b: number;
}

/**
 * Couleur de fond dominante, échantillonnée sur le bord de la zone (un anneau, donc loin du texte
 * qui est au centre de la bulle). Les couleurs sont regroupées par seaux de 16 niveaux par canal :
 * le seau le plus fréquent gagne, et le résultat est la moyenne de ses pixels. Les pixels
 * transparents sont ignorés ; sans pixel exploitable, retourne du blanc.
 */
export function sampleBackground(region: Pixels, options: SampleOptions = {}): Rgb {
  const { width, height, data } = region;
  if (width <= 0 || height <= 0) return WHITE;
  const maxInset = Math.max(0, Math.floor((Math.min(width, height) - 1) / 2));
  const from = Math.min(Math.max(0, Math.floor(options.inset ?? 0)), maxInset);
  const to = Math.min(from + Math.max(1, Math.floor(options.band ?? 3)), maxInset + 1);

  const buckets = new Map<number, Bucket>();
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const d = Math.min(x, y, width - 1 - x, height - 1 - y);
      if (options.mask ? !options.mask(x, y) : d < from || d >= to) continue;
      const o = (y * width + x) * 4;
      if ((data[o + 3] ?? 255) < 128) continue;
      const r = data[o] ?? 0;
      const g = data[o + 1] ?? 0;
      const b = data[o + 2] ?? 0;
      const key = ((r >> 4) << 8) | ((g >> 4) << 4) | (b >> 4);
      const bucket = buckets.get(key);
      if (bucket) {
        bucket.n++;
        bucket.r += r;
        bucket.g += g;
        bucket.b += b;
      } else {
        buckets.set(key, { n: 1, r, g, b });
      }
    }
  }
  let best: Bucket | undefined;
  for (const bucket of buckets.values()) if (!best || bucket.n > best.n) best = bucket;
  if (!best) return WHITE;
  return { r: Math.round(best.r / best.n), g: Math.round(best.g / best.n), b: Math.round(best.b / best.n) };
}

const channel = (v: number): number => {
  const s = v / 255;
  return s <= 0.03928 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4;
};

/** Luminance relative WCAG. */
export const luminance = (c: Rgb): number => 0.2126 * channel(c.r) + 0.7152 * channel(c.g) + 0.0722 * channel(c.b);

/** Noir ou blanc, selon le meilleur contraste sur ce fond. */
export function textColorFor(background: Rgb): Rgb {
  return luminance(background) > 0.179 ? { r: 17, g: 17, b: 17 } : { r: 255, g: 255, b: 255 };
}
