// Lot 312 : onomatopée dessinée sur le dessin effacée (reconstruction par exemplaires) et redessinée en place ; bulle translucide nettoyée
// et lettrée à l'intérieur ; recherche décalée évitée quand la boîte est bien calée. Uniquement des images synthétiques.
import { describe, expect, it } from 'vitest';
import { inpaintPatches, locateInterior, renderShapedPage, sfxImpossible, SFX_IMPOSSIBLE_COVER, SFX_IMPOSSIBLE_DETAIL } from '../src/index.js';
import type { PxRect, RelBox, Rgb } from '../src/index.js';
import { MemorySurface } from './helpers.js';

const rel = (r: PxRect, w: number, h: number): RelBox => ({ x: r.x / w, y: r.y / h, w: r.width / w, h: r.height / h });
const BLACK: Rgb = { r: 8, g: 8, b: 8 };
const WHITE: Rgb = { r: 252, g: 252, b: 252 };
const lum = (c: Rgb): number => 0.299 * c.r + 0.587 * c.g + 0.114 * c.b;

/** Dessin chargé : bandes diagonales colorées de 14 px (beaucoup de contours structurels : l'ancien garde-fou renonçait à effacer). */
function texturedArt(w: number, h: number): { surface: MemorySurface; truth: (x: number, y: number) => Rgb } {
  const truth = (x: number, y: number): Rgb => {
    const k = Math.floor((x + y) / 14) % 3;
    return k === 0 ? { r: 200, g: 60, b: 60 } : k === 1 ? { r: 60, g: 90, b: 190 } : { r: 230, g: 200, b: 70 };
  };
  const s = new MemorySurface(w, h);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) s.fillRect({ x, y, width: 1, height: 1 }, truth(x, y));
  return { surface: s, truth };
}

/** Glyphes d'onomatopée : barres obliques au cœur noir et au liseré blanc de `rim` px. */
function drawSfx(s: MemorySurface, box: PxRect, rim: number): PxRect[] {
  const strokes: PxRect[] = [];
  for (let i = 0; i < 5; i++) strokes.push({ x: box.x + 8 + i * 30, y: box.y + 6 + (i % 2) * 8, width: 14, height: box.height - 20 });
  strokes.push({ x: box.x + 8, y: box.y + box.height / 2 - 6, width: box.width - 20, height: 12 });
  for (const r of strokes) s.fillRect({ x: r.x - rim, y: r.y - rim, width: r.width + 2 * rim, height: r.height + 2 * rim }, WHITE);
  for (const r of strokes) s.fillRect(r, BLACK);
  return strokes;
}

describe('onomatopée sur un dessin texturé', () => {
  const W = 360;
  const H = 260;
  const box: PxRect = { x: 90, y: 70, width: 170, height: 110 };

  it('les glyphes (cœur et liseré) disparaissent : aucun pixel de glyphe résiduel au-delà du seuil de contraste', () => {
    const { surface: s, truth } = texturedArt(W, H);
    drawSfx(s, box, 4);
    const [r] = renderShapedPage(s, [{ bbox: rel(box, W, H), textBox: rel(box, W, H), text: 'Paf !', sourceText: '啪', kind: 'sfx', voice: 'shout' }]);
    expect(r?.mode).toBe('erase');
    expect(r?.captionRect).toBeUndefined();
    // Résidu : pixel de la zone des glyphes encore très éloigné du vrai dessin (noir du cœur ou blanc du liseré).
    let residue = 0;
    let total = 0;
    for (let y = box.y - 6; y < box.y + box.height + 6; y++)
      for (let x = box.x - 6; x < box.x + box.width + 6; x++) {
        total++;
        const p = s.pixel(x, y);
        if (Math.abs(lum(p) - lum(truth(x, y))) > 70) residue++;
      }
    expect(residue / total).toBeLessThan(0.002);
  });

  it('la traduction est redessinée en place : capitales, police d’affichage, cœur et liseré repris, centrée sur l’original et presque aussi large', () => {
    const { surface: s } = texturedArt(W, H);
    drawSfx(s, box, 4);
    const [r] = renderShapedPage(s, [{ bbox: rel(box, W, H), textBox: rel(box, W, H), text: 'Paf !', sourceText: '啪', kind: 'sfx', voice: 'shout' }]);
    expect(s.texts.map((t) => t.text).join('')).toBe('PAF !');
    expect(r?.textStyle.family).toBe('display');
    expect(lum(r!.redraw!.fill)).toBeLessThan(60);
    expect(lum(r!.redraw!.outline!)).toBeGreaterThan(200);
    const t = s.texts[0]!;
    expect(Math.abs(t.centerX - (box.x + box.width / 2))).toBeLessThan(0.1 * box.width);
    const width = s.measureText(t.text, t.fontPx);
    expect(width).toBeGreaterThan(0.75 * box.width);
  });

  it('cas impossible seulement : masque > 60 % de la boîte ET voisinage très détaillé', () => {
    expect(SFX_IMPOSSIBLE_COVER).toBe(0.6);
    const ink = { x: 0, y: 0, width: 10, height: 10 };
    const dense = new Uint8Array(100).fill(1);
    const sparse = new Uint8Array(100);
    for (let i = 0; i < 30; i++) sparse[i] = 1;
    expect(sfxImpossible({ erase: dense, ink, detail: SFX_IMPOSSIBLE_DETAIL + 0.1 })).toBe(true);
    expect(sfxImpossible({ erase: sparse, ink, detail: SFX_IMPOSSIBLE_DETAIL + 0.1 })).toBe(false);
    expect(sfxImpossible({ erase: dense, ink, detail: 0.2 })).toBe(false);
  });

  it('onomatopée coupée par le bord de l’image : les glyphes qui touchent le bord sont effacés aussi', () => {
    const { surface: s, truth } = texturedArt(W, H);
    const cut: PxRect = { x: 90, y: H - 100, width: 170, height: 100 };
    // Barres qui descendent jusqu'au bord bas de l'image.
    for (let i = 0; i < 5; i++) {
      s.fillRect({ x: cut.x + 8 + i * 30 - 4, y: cut.y, width: 22, height: 100 }, WHITE);
      s.fillRect({ x: cut.x + 8 + i * 30, y: cut.y + 4, width: 14, height: 96 }, BLACK);
    }
    renderShapedPage(s, [{ bbox: rel(cut, W, H), textBox: rel(cut, W, H), text: 'Paf', sourceText: '啪', kind: 'sfx' }]);
    let dark = 0;
    for (let y = H - 8; y < H; y++) for (let x = cut.x; x < cut.x + cut.width; x++) if (lum(s.pixel(x, y)) < lum(truth(x, y)) - 70) dark++;
    expect(dark).toBe(0);
  });
});

describe('reconstruction par exemplaires', () => {
  it('prolonge des rayures à travers un trou (pas une plaque lissée)', () => {
    const w = 120;
    const h = 90;
    const data = new Uint8ClampedArray(w * h * 4);
    const stripe = (x: number): number => (Math.floor(x / 6) % 2 === 0 ? 40 : 210);
    for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) data.set([stripe(x), stripe(x), stripe(x), 255], (y * w + x) * 4);
    const hole = new Uint8Array(w * h);
    for (let y = 35; y < 55; y++) for (let x = 30; x < 90; x++) hole[y * w + x] = 1;
    const src = new Uint8Array(w * h).fill(1);
    const rgb = inpaintPatches(data, w, h, hole, src, 7);
    let err = 0;
    let n = 0;
    for (let y = 35; y < 55; y++)
      for (let x = 30; x < 90; x++) {
        err += Math.abs(rgb[(y * w + x) * 3]! - stripe(x));
        n++;
      }
    // Une diffusion donnerait ~125 partout (erreur moyenne ~85) ; les rayures sont reconstruites.
    expect(err / n).toBeLessThan(25);
  });
});

describe('bulle translucide sur des rayures', () => {
  const W = 420;
  const H = 300;
  const bubble: PxRect = { x: 80, y: 60, width: 260, height: 170 };
  const text: PxRect = { x: 150, y: 105, width: 120, height: 80 };
  const inEllipse = (b: PxRect, x: number, y: number, inset = 0): boolean => {
    const dx = (x + 0.5 - (b.x + b.width / 2)) / (b.width / 2 - inset);
    const dy = (y + 0.5 - (b.y + b.height / 2)) / (b.height / 2 - inset);
    return dx * dx + dy * dy <= 1;
  };
  /** Rayures fines du décor ; voile blanc à 60 % dans la bulle (le décor se voit au travers) ; contour sombre de 3 px. */
  const base = (x: number, y: number): Rgb => (Math.floor((x + y) / 7) % 2 === 0 ? { r: 40, g: 110, b: 60 } : { r: 200, g: 170, b: 90 });
  const veil = (c: Rgb): Rgb => ({ r: Math.round(0.4 * c.r + 0.6 * 250), g: Math.round(0.4 * c.g + 0.6 * 250), b: Math.round(0.4 * c.b + 0.6 * 250) });
  function scene(): MemorySurface {
    const s = new MemorySurface(W, H);
    for (let y = 0; y < H; y++)
      for (let x = 0; x < W; x++) {
        let c = base(x, y);
        if (inEllipse(bubble, x, y)) c = inEllipse(bubble, x, y, 3) ? veil(c) : { r: 30, g: 30, b: 30 };
        s.fillRect({ x, y, width: 1, height: 1 }, c);
      }
    for (let row = 0; row < 3; row++) for (let i = 0; i < 7; i++) s.fillRect({ x: text.x + i * 17, y: text.y + row * 28, width: 8, height: 20 }, { r: 20, g: 20, b: 20 });
    return s;
  }

  it('glyphes effacés (aucun reste sombre), contour intact, traduction lettrée dans la bulle', () => {
    const s = scene();
    const [r] = renderShapedPage(s, [{ bbox: rel(bubble, W, H), textBox: rel(text, W, H), text: 'Haha, c’est quoi ça ?', sourceText: '哈哈哈哈什麼啊晨曦怎麼變成不良少女了', kind: 'bubble', shape: 'oval', fill: '#ffffff' }]);
    expect(r?.mode).toBe('fill');
    expect(r?.captionRect).toBeUndefined();
    // Plus aucun pixel sombre (glyphe) à l'intérieur : le voile le plus sombre a une luminance > 150.
    let dark = 0;
    for (let y = text.y - 4; y < text.y + text.height + 4; y++) for (let x = text.x - 4; x < text.x + text.width + 4; x++) if (lum(s.pixel(x, y)) < 120) dark++;
    expect(dark).toBe(0);
    // Contour intact : les pixels du trait sont toujours sombres.
    let outline = 0;
    let kept = 0;
    for (let y = 0; y < H; y++)
      for (let x = 0; x < W; x++)
        if (inEllipse(bubble, x, y) && !inEllipse(bubble, x, y, 3)) {
          outline++;
          if (lum(s.pixel(x, y)) < 60) kept++;
        }
    expect(kept / outline).toBeGreaterThan(0.97);
    // Texte dans la bulle.
    expect(s.texts.length).toBeGreaterThan(0);
    for (const t of s.texts) {
      expect(inEllipse(bubble, Math.round(t.centerX), Math.round(t.top + t.fontPx / 2))).toBe(true);
    }
  });
});

describe('recherche décalée évitée quand la boîte est bien calée', () => {
  it('contour ouvert, texte au milieu de la boîte : une seule analyse (pas de dizaine d’analyses décalées)', () => {
    const W = 400;
    const H = 300;
    const s = new MemorySurface(W, H, { r: 255, g: 255, b: 255 });
    // Bulle blanche sur fond blanc, contour en arc ouvert (pas fermé) : analyse « bounded ».
    const box: PxRect = { x: 60, y: 60, width: 280, height: 170 };
    for (let a = 0.9; a < Math.PI * 2 - 0.9; a += 0.002) {
      const x = Math.round(box.x + box.width / 2 + Math.cos(a) * (box.width / 2));
      const y = Math.round(box.y + box.height / 2 + Math.sin(a) * (box.height / 2));
      s.fillRect({ x, y, width: 3, height: 3 }, { r: 20, g: 20, b: 20 });
    }
    for (let row = 0; row < 2; row++) for (let i = 0; i < 6; i++) s.fillRect({ x: 140 + i * 22, y: 120 + row * 30, width: 10, height: 20 }, { r: 20, g: 20, b: 20 });
    let reads = 0;
    const counting = { width: W, height: H, getPixels: (r: PxRect) => { reads++; return s.getPixels(r); } };
    const located = locateInterior(counting as never, { seed: { x: 130, y: 110, width: 150, height: 60 }, bbox: box, barrier: 'ellipse', hint: { r: 255, g: 255, b: 255 } }, { chars: 12 });
    expect(located).toBeDefined();
    expect(located?.dy).toBe(0);
    expect(reads).toBeLessThanOrEqual(3);
  });
});
