import type { Shape } from './shape.js';

/** Boîte relative à l'image (0..1, origine en haut à gauche), comme les bulles de l'API. */
export interface RelBox {
  x: number;
  y: number;
  w: number;
  h: number;
}

/** Point relatif à l'image (0..1). */
export interface RelPoint {
  x: number;
  y: number;
}

/** Point en pixels. */
export interface PxPoint {
  x: number;
  y: number;
}

/** Rectangle en pixels entiers, origine en haut à gauche. */
export interface PxRect {
  x: number;
  y: number;
  width: number;
  height: number;
}

export interface Rgb {
  r: number;
  g: number;
  b: number;
}

/** Pixels RGBA (4 octets par pixel, ligne par ligne). */
export interface Pixels {
  width: number;
  height: number;
  data: ArrayLike<number>;
}

/**
 * Surface de dessin minimale, implémentée par un canvas (extension) ou tout autre moteur raster.
 * Le cœur n'utilise que ces opérations : il ne dépend ni du DOM ni de Node.
 */
export interface Surface {
  readonly width: number;
  readonly height: number;
  /** Pixels RGBA de la zone demandée (déjà bornée à la surface). */
  getPixels(rect: PxRect): Pixels;
  fillRect(rect: PxRect, color: Rgb): void;
  /** Largeur en pixels de `text` (une seule ligne) à la taille de police donnée. */
  measureText(text: string, fontPx: number): number;
  /** Dessine une ligne centrée horizontalement sur `centerX`, dont le haut est à `top`. */
  drawText(text: string, centerX: number, top: number, fontPx: number, color: Rgb): void;
  /** Choisit la police des mesures et dessins suivants (famille, graisse, italique). Absent : police unique. */
  useTextStyle?(style: TextStyle): void;
  /** Direction du texte des mesures et dessins suivants (canvas : `ctx.direction`). Absent : direction par défaut. */
  useTextDirection?(direction: 'ltr' | 'rtl'): void;
  /** Remplit une forme (ellipse, polygone…) ; absent : le rectangle englobant est rempli par `fillRect`. */
  fillShape?(shape: Shape, color: Rgb): void;
}

/** Police BD (texte courant) ou d'affichage (cris et onomatopées). */
export interface TextStyle {
  family: 'comic' | 'display';
  bold: boolean;
  italic: boolean;
}

/** Nature d'une bulle (mêmes valeurs que `BubbleStyle` de l'API). */
export type LetterStyle = 'speech' | 'thought' | 'shout' | 'sfx' | 'narration';
