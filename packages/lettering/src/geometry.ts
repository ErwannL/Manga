import type { PxRect, RelBox } from './types.js';

const clamp = (n: number, min: number, max: number): number => Math.min(max, Math.max(min, n));
const finite = (n: number): number => (Number.isFinite(n) ? n : 0);

/** Convertit une bbox relative en pixels, bornée à l'image. Retourne undefined si elle est vide. */
export function relToPx(box: RelBox, imageWidth: number, imageHeight: number): PxRect | undefined {
  const x = clamp(finite(box.x), 0, 1);
  const y = clamp(finite(box.y), 0, 1);
  const w = clamp(finite(box.w), 0, 1 - x);
  const h = clamp(finite(box.h), 0, 1 - y);
  const left = Math.round(x * imageWidth);
  const top = Math.round(y * imageHeight);
  const width = Math.min(Math.round(w * imageWidth), imageWidth - left);
  const height = Math.min(Math.round(h * imageHeight), imageHeight - top);
  return width >= 1 && height >= 1 ? { x: left, y: top, width, height } : undefined;
}

export function pxToRel(rect: PxRect, imageWidth: number, imageHeight: number): RelBox {
  return {
    x: rect.x / imageWidth,
    y: rect.y / imageHeight,
    w: rect.width / imageWidth,
    h: rect.height / imageHeight,
  };
}

/** Réduit un rectangle de `margin` pixels de chaque côté (la marge diminue si le rectangle est trop petit). */
export function inset(rect: PxRect, margin: number): PxRect {
  const m = Math.max(0, Math.min(Math.floor(margin), Math.floor((Math.min(rect.width, rect.height) - 1) / 2)));
  return { x: rect.x + m, y: rect.y + m, width: rect.width - 2 * m, height: rect.height - 2 * m };
}
