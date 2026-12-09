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

/**
 * Couleur médiane (par canal) des pixels opaques de l'intérieur de la bulle (les pixels de `mask`, sinon toute la région).
 * Le texte d'origine couvre une minorité des pixels : la médiane donne la couleur du papier de la bulle, blanche,
 * jaune pâle, grise ou sombre (pages couleur, webtoon, manhua), sans supposer du blanc. Histogramme de 256 niveaux par
 * canal : O(n). Sans pixel exploitable, retourne du blanc.
 */
export function sampleMedianColor(region: Pixels, mask?: (x: number, y: number) => boolean): Rgb {
  const { width, height, data } = region;
  const hist = [new Uint32Array(256), new Uint32Array(256), new Uint32Array(256)] as const;
  let n = 0;
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      if (mask && !mask(x, y)) continue;
      const o = (y * width + x) * 4;
      if ((data[o + 3] ?? 255) < 128) continue;
      hist[0][data[o] ?? 0] = (hist[0][data[o] ?? 0] ?? 0) + 1;
      hist[1][data[o + 1] ?? 0] = (hist[1][data[o + 1] ?? 0] ?? 0) + 1;
      hist[2][data[o + 2] ?? 0] = (hist[2][data[o + 2] ?? 0] ?? 0) + 1;
      n++;
    }
  }
  if (n === 0) return WHITE;
  const half = n / 2;
  const median = (h: Uint32Array): number => {
    let acc = 0;
    for (let v = 0; v < 256; v++) {
      acc += h[v] ?? 0;
      if (acc >= half) return v;
    }
    return 255;
  };
  return { r: median(hist[0]), g: median(hist[1]), b: median(hist[2]) };
}

/** Écart de luminance au-delà duquel la médiane est jugée polluée par le texte (bulle très chargée) et le bord l'emporte. */
const TEXT_HEAVY_LUMINANCE_GAP = 0.3;

/**
 * Fond d'une bulle pour le nettoyage : médiane de l'intérieur (`interior`, défaut : toute la région), avec garde-fou :
 * si la médiane est très éloignée en luminance de la couleur dominante du bord (`rim`, anneau de la bulle), c'est que
 * le texte couvre plus de la moitié de la zone et la couleur du bord est préférée.
 */
export function sampleBubbleBackground(
  region: Pixels,
  options: { interior?: (x: number, y: number) => boolean; rim?: SampleOptions } = {},
): Rgb {
  const median = sampleMedianColor(region, options.interior);
  const rim = sampleBackground(region, options.rim ?? { inset: 0, band: 3 });
  return Math.abs(luminance(median) - luminance(rim)) > TEXT_HEAVY_LUMINANCE_GAP ? rim : median;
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
