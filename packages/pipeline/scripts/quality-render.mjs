// Rendu hors navigateur d'une page localisée (nettoyage + lettrage) avec le même cœur que l'extension : `renderShapedPage` de
// @manga/lettering sur la `LayerSurface` de @manga/client-core, posée sur @napi-rs/canvas. Utilisé par les scripts d'essai.
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createCanvas, loadImage, GlobalFonts, Path2D, ImageData } from '@napi-rs/canvas';
import sharp from 'sharp';
import { renderShapedPage } from '@manga/lettering';
import { LayerSurface, COMIC_FAMILY, DISPLAY_FAMILY, LIGHT_FAMILY } from '@manga/client-core';

globalThis.Path2D = Path2D;

const here = path.dirname(fileURLToPath(import.meta.url));
const fontsDir = path.join(here, '..', '..', '..', 'apps', 'extension', 'assets', 'fonts');
let fontsReady = false;

/** Enregistre les polices BD embarquées dans l'extension (mêmes familles que dans le navigateur). */
export function ensureFonts() {
  if (fontsReady) return;
  GlobalFonts.registerFromPath(path.join(fontsDir, 'comic-neue-700.woff2'), COMIC_FAMILY);
  // Murmure : vraie police fine italique (Comic Neue Light Italic), sous un nom de famille à part comme dans l'extension.
  GlobalFonts.registerFromPath(path.join(fontsDir, 'comic-neue-300-italic.woff2'), LIGHT_FAMILY);
  // L'italique gras reste synthétisé ici (deux fichiers de même graisse sous un seul nom : la sélection de @napi-rs/canvas prendrait l'italique pour tout).
  GlobalFonts.registerFromPath(path.join(fontsDir, 'bangers-400.woff2'), DISPLAY_FAMILY);
  fontsReady = true;
}

/** `LayerSurface` hors DOM : `drawPixels` passe par un canvas temporaire de @napi-rs/canvas. */
class NodeSurface extends LayerSurface {
  drawPixels(rect, rgba) {
    const tmp = createCanvas(rect.width, rect.height);
    tmp.getContext('2d').putImageData(new ImageData(new Uint8ClampedArray(rgba), rect.width, rect.height), 0, 0);
    this.target.drawImage(tmp, rect.x, rect.y);
  }
}

/**
 * Page localisée : l'image d'origine (octets) + couche de nettoyage/lettrage des `specs` (bbox relatives).
 * @returns {Promise<{ canvas: import('@napi-rs/canvas').Canvas, reports: any[] }>}
 */
export async function renderLocalized(imageBytes, specs, { lang = 'fr', sfxPolicy, width, height } = {}) {
  ensureFonts();
  const png = await sharp(imageBytes).png().toBuffer();
  const img = await loadImage(png);
  const w = width ?? img.width;
  const h = height ?? img.height;
  const source = createCanvas(w, h);
  const sctx = source.getContext('2d');
  sctx.drawImage(img, 0, 0);
  const layer = createCanvas(w, h);
  const lctx = layer.getContext('2d');
  const reports = renderShapedPage(new NodeSurface(sctx, lctx, w, h, lang), specs, sfxPolicy ? { sfxPolicy } : {});
  const out = createCanvas(w, h);
  const octx = out.getContext('2d');
  octx.drawImage(img, 0, 0);
  octx.drawImage(layer, 0, 0);
  return { canvas: out, reports };
}

/** Assemble des panneaux (canvas ou images) côte à côte et les écrit en WebP. */
export async function writeSideBySide(panels, file, { gap = 12, quality = 82 } = {}) {
  const h = Math.max(...panels.map((p) => p.height));
  const w = panels.reduce((n, p) => n + p.width, 0) + gap * (panels.length - 1);
  const out = createCanvas(w, h);
  const c = out.getContext('2d');
  c.fillStyle = '#222';
  c.fillRect(0, 0, w, h);
  let x = 0;
  for (const p of panels) {
    c.drawImage(p, x, 0);
    x += p.width + gap;
  }
  await sharp(out.toBuffer('image/png')).webp({ quality }).toFile(file);
}

export async function loadPanel(file) {
  return loadImage(await sharp(await readFile(file)).png().toBuffer());
}

/** Bulle du pipeline (pixels) + traduction vers entrée de `renderShapedPage` (bbox relatives). */
export function specFromPixels(b, text, size, sourceText) {
  const rel = (r) => ({ x: r.x / size.width, y: r.y / size.height, w: r.width / size.width, h: r.height / size.height });
  return {
    bbox: rel(b.bbox),
    text,
    ...(b.textBox ? { textBox: rel(b.textBox) } : {}),
    ...(b.style ? { style: b.style } : {}),
    ...(b.kind ? { kind: b.kind } : {}),
    ...(b.shape ? { shape: b.shape } : {}),
    ...(b.voice ? { voice: b.voice } : {}),
    ...(b.fill ? { fill: b.fill } : {}),
    ...(b.ink ? { ink: b.ink } : {}),
    ...(sourceText ? { sourceText } : {}),
    ...(b.orientation === 'vertical' ? { vertical: true } : {}),
  };
}
