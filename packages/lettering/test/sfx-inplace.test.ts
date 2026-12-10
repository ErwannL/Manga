// Lot 309 : onomatopée redessinée sur place (fond texturé), cadre de case respecté, ponctuation près de la queue effacée sans fantôme.
import { describe, expect, it } from 'vitest';
import { cleanShapedBubbles, inpaintTextured, planShapedBubble, redrawRect, renderShapedPage, shapeBounds } from '../src/index.js';
import type { PxRect, RelBox, Rgb, ShapedBubbleSpec } from '../src/index.js';
import { MemorySurface } from './helpers.js';

const rel = (r: PxRect, w: number, h: number): RelBox => ({ x: r.x / w, y: r.y / h, w: r.width / w, h: r.height / h });
const set = (s: MemorySurface, x: number, y: number, c: Rgb): void => s.fillRect({ x, y, width: 1, height: 1 }, c);
const lum = (c: Rgb): number => 0.299 * c.r + 0.587 * c.g + 0.114 * c.b;
const WHITE: Rgb = { r: 255, g: 255, b: 255 };
const BLACK: Rgb = { r: 12, g: 12, b: 12 };

/** Bruit déterministe dans [-1, 1]. */
const noise = (x: number, y: number): number => {
  let h = (x * 374761393 + y * 668265263) >>> 0;
  h = Math.imul(h ^ (h >>> 13), 1274126177) >>> 0;
  return ((h ^ (h >>> 16)) >>> 0) / 2147483648 - 1;
};

/** Dégradé rouge sombre grainé (papier peint) : la valeur attendue du fond en (x, y), sans le grain. */
const redAt = (x: number, y: number): Rgb => ({ r: 120 + Math.round(y * 0.25), g: 18, b: 28 });

function texturedPage(w: number, h: number): MemorySurface {
  const s = new MemorySurface(w, h);
  for (let y = 0; y < h; y++)
    for (let x = 0; x < w; x++) {
      const b = redAt(x, y);
      const n = Math.round(noise(x, y) * 10);
      set(s, x, y, { r: b.r + n, g: b.g + Math.round(n / 2), b: b.b + Math.round(n / 2) });
    }
  return s;
}

/** Lettres en blocs : remplissage blanc, contour noir de `t` px (style « onomatopée »). */
function drawSfx(s: MemorySurface, x0: number, y0: number, count: number, t = 4): PxRect {
  for (let c = 0; c < count; c++) {
    const r: PxRect = { x: x0 + c * 40, y: y0, width: 28, height: 44 };
    s.fillRect({ x: r.x - t, y: r.y - t, width: r.width + 2 * t, height: r.height + 2 * t }, BLACK);
    s.fillRect(r, WHITE);
  }
  return { x: x0 - t, y: y0 - t, width: (count - 1) * 40 + 28 + 2 * t, height: 44 + 2 * t };
}

describe('onomatopée sur fond texturé', () => {
  const W = 420;
  const H = 260;

  it('effacée et redessinée sur place : aucun pixel de glyphe ne subsiste, le grain du fond est reconstruit', () => {
    const s = texturedPage(W, H);
    const ink = drawSfx(s, 110, 100, 5);
    const spec: ShapedBubbleSpec = { bbox: rel(ink, W, H), textBox: rel(ink, W, H), text: 'Haaa…', kind: 'sfx', style: 'sfx', shape: 'none' };
    const plan = planShapedBubble(s, spec);
    expect(plan?.mode).toBe('erase');
    expect(plan?.redraw?.fill).toEqual(WHITE);
    expect(lum(plan!.redraw!.outline!)).toBeLessThan(40);
    cleanShapedBubbles(s, [spec]);
    let residual = 0;
    let sum = 0;
    let sum2 = 0;
    let n = 0;
    for (let y = ink.y - 2; y < ink.y + ink.height + 2; y++)
      for (let x = ink.x - 2; x < ink.x + ink.width + 2; x++) {
        const p = s.pixel(x, y);
        // Blanc de remplissage ou noir de contour : trace de glyphe.
        if (lum(p) > 120 || lum(p) < 25) residual++;
        const d = p.r - redAt(x, y).r;
        sum += d;
        sum2 += d * d;
        n++;
      }
    expect(residual).toBe(0);
    const mean = sum / n;
    const sd = Math.sqrt(sum2 / n - mean * mean);
    // Ton moyen retrouvé, et un grain (ni aplat lisse, ni bruit exagéré) proche de celui d'origine (écart-type ~5,8).
    expect(Math.abs(mean)).toBeLessThan(6);
    expect(sd).toBeGreaterThan(2.5);
    expect(sd).toBeLessThan(10);
  });

  it('inpaintTextured : sur un aplat sans grain, simple diffusion (aucune pièce copiée)', () => {
    const w = 60;
    const h = 40;
    const data = new Uint8ClampedArray(w * h * 4).fill(200);
    const unknown = new Uint8Array(w * h);
    const usable = new Uint8Array(w * h).fill(1);
    for (let y = 15; y < 25; y++) for (let x = 20; x < 40; x++) {
      unknown[y * w + x] = 1;
      usable[y * w + x] = 0;
    }
    const res = inpaintTextured(data, w, h, unknown, usable);
    expect(res.tiles).toBe(0);
    expect(Math.round(res.rgb[(20 * w + 30) * 3]!)).toBe(200);
  });
});

describe('onomatopée près du cadre de la case', () => {
  const W = 480;
  const H = 300;

  it('la traduction (plus longue) reste dans la case, à distance du cadre', () => {
    // Gouttière crème, cadre noir de 4 px à x = 20 et y = 20, case rouge grainée.
    const s = texturedPage(W, H);
    s.fillRect({ x: 0, y: 0, width: 20, height: H }, { r: 244, g: 240, b: 228 });
    s.fillRect({ x: 0, y: 0, width: W, height: 20 }, { r: 244, g: 240, b: 228 });
    s.fillRect({ x: 20, y: 20, width: 4, height: H - 20 }, BLACK);
    s.fillRect({ x: 20, y: 20, width: W - 20, height: 4 }, BLACK);
    const ink = drawSfx(s, 40, 60, 3);
    const spec: ShapedBubbleSpec = { bbox: rel(ink, W, H), textBox: rel(ink, W, H), text: 'Haaaaaaa…', kind: 'sfx', style: 'sfx', shape: 'none' };
    const plan = planShapedBubble(s, spec);
    expect(plan?.mode).toBe('erase');
    const b = shapeBounds(plan!.textShape);
    // Boîte du texte dans la case (cadre intérieur à x = 24, y = 24) et pas plus large que l'original + 12 %.
    expect(b.left).toBeGreaterThanOrEqual(24 + 4);
    expect(b.top).toBeGreaterThanOrEqual(24 + 4);
    expect(b.right - b.left).toBeLessThanOrEqual(Math.ceil(ink.width * 1.12) + 1);
    const reports = renderShapedPage(s, [spec]);
    expect(reports).toHaveLength(1);
    for (const t of s.texts) {
      const half = s.measureText(t.text, t.fontPx) / 2;
      expect(t.centerX - half).toBeGreaterThanOrEqual(24);
      expect(t.top).toBeGreaterThanOrEqual(24);
    }
    // Le cadre n'est pas touché par l'effacement.
    for (let y = 30; y < 200; y += 7) expect(lum(s.pixel(21, y))).toBeLessThan(40);
  });

  it('redrawRect : texte incliné collé au bord de l’image, boîte tournée ramenée dedans', () => {
    const s = new MemorySurface(300, 200, { r: 90, g: 20, b: 30 });
    const ink: PxRect = { x: 2, y: 10, width: 200, height: 70 };
    const angle = (10 * Math.PI) / 180;
    const r = redrawRect(s, ink, angle, 3);
    const c = Math.cos(angle);
    const sn = Math.sin(angle);
    const ex = (r.width * c + r.height * sn) / 2;
    const ey = (r.width * sn + r.height * c) / 2;
    const cx = r.x + r.width / 2;
    const cy = r.y + r.height / 2;
    expect(cx - ex).toBeGreaterThanOrEqual(4 - 1);
    expect(cy - ey).toBeGreaterThanOrEqual(4 - 1);
    expect(cx + ex).toBeLessThanOrEqual(300 - 4 + 1);
  });
});

describe('ponctuation près de la queue d’une bulle translucide', () => {
  it('le « 。 » voisin d’un trait fin du décor est effacé sans tache grise, le contour reste intact', () => {
    const W = 360;
    const H = 220;
    const s = new MemorySurface(W, H, { r: 180, g: 170, b: 150 });
    const box: PxRect = { x: 40, y: 40, width: 260, height: 130 };
    const t = 3;
    const inE = (r: PxRect, x: number, y: number): boolean => {
      const dx = (x + 0.5 - (r.x + r.width / 2)) / (r.width / 2);
      const dy = (y + 0.5 - (r.y + r.height / 2)) / (r.height / 2);
      return dx * dx + dy * dy <= 1;
    };
    const inner: PxRect = { x: box.x + t, y: box.y + t, width: box.width - 2 * t, height: box.height - 2 * t };
    const tail = (x: number, y: number): boolean => x >= 290 && x <= 320 && Math.abs(y - 105) <= (320 - x) * 0.5;
    const BG: Rgb = { r: 246, g: 246, b: 246 };
    const LINE: Rgb = { r: 214, g: 216, b: 224 };
    const outline: Array<[number, number]> = [];
    for (let y = 0; y < H; y++)
      for (let x = 0; x < W; x++) {
        if (inE(inner, x, y)) {
          // Décor vu par transparence : trait vertical clair de 3 px à x = 262..264.
          set(s, x, y, x >= 262 && x <= 264 ? LINE : BG);
        } else if (inE(box, x, y) || tail(x, y)) {
          set(s, x, y, BLACK);
          if (inE(box, x, y) && !tail(x, y)) outline.push([x, y]);
        }
      }
    const text: PxRect = { x: 110, y: 90, width: 120, height: 30 };
    for (let i = 0; i < 10; i++) s.fillRect({ x: text.x + i * 12, y: text.y, width: 5, height: 30 }, BLACK);
    // « 。 » à 3 px du trait du décor, près du bord droit (côté queue).
    const ring = { cx: 274, cy: 112, r: 6 };
    for (let y = ring.cy - ring.r; y <= ring.cy + ring.r; y++)
      for (let x = ring.cx - ring.r; x <= ring.cx + ring.r; x++) {
        const d = Math.hypot(x - ring.cx, y - ring.cy);
        if (d <= ring.r && d >= ring.r - 2) set(s, x, y, BLACK);
      }
    const [plan] = cleanShapedBubbles(s, [{ bbox: rel(box, W, H), textBox: rel(text, W, H), text: 'Hahaha.', kind: 'bubble', shape: 'oval' }]);
    expect(plan?.mode).toBe('fill');
    let grey = 0;
    for (let y = ring.cy - ring.r - 4; y <= ring.cy + ring.r + 4; y++)
      for (let x = ring.cx - ring.r - 4; x <= ring.cx + ring.r + 4; x++) {
        if (!inE(inner, x, y) || (x >= 259 && x <= 267)) continue;
        // À plus de 3 px du trait du décor (qui se prolonge, un peu adouci) : fond clair attendu, aucune tache grise ni reste du rond.
        if (lum(s.pixel(x, y)) < 236) grey++;
      }
    expect(grey).toBe(0);
    for (const [x, y] of outline) expect(lum(s.pixel(x, y))).toBeLessThan(60);
  });
});
