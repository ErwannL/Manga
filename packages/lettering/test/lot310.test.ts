// Lot 310 : onomatopée redessinée à ~90-100 % de la largeur d'origine ; bande colorée d'une bulle translucide non délavée.
import { describe, expect, it } from 'vitest';
import { cleanShapedBubbles, dropRedundantSpecs, inpaintByCluster, renderShapedPage } from '../src/index.js';
import type { PxRect, RelBox, Rgb, ShapedBubbleSpec } from '../src/index.js';
import { MemorySurface } from './helpers.js';

const rel = (r: PxRect, w: number, h: number): RelBox => ({ x: r.x / w, y: r.y / h, w: r.width / w, h: r.height / h });
const WHITE: Rgb = { r: 255, g: 255, b: 255 };
const BLACK: Rgb = { r: 12, g: 12, b: 12 };

function sfxPage(w: number, h: number, ink: PxRect): MemorySurface {
  const s = new MemorySurface(w, h, { r: 120, g: 20, b: 30 });
  const t = 4;
  const count = 5;
  // Largeur entière : à une abscisse fractionnaire, la surface d'essai décalerait les canaux de couleur (liserés bleus, verts, rouges).
  const gw = Math.floor((ink.width - 2 * t - 4 * 12) / count);
  for (let c = 0; c < count; c++) {
    const r: PxRect = { x: ink.x + t + c * (gw + 12), y: ink.y + t, width: gw, height: ink.height - 2 * t };
    s.fillRect({ x: r.x - t, y: r.y - t, width: r.width + 2 * t, height: r.height + 2 * t }, BLACK);
    s.fillRect(r, WHITE);
  }
  return s;
}

describe('onomatopée redessinée : taille', () => {
  it('une traduction courte est agrandie jusqu’à ~95 % de la largeur d’origine, sans sortir de la case', () => {
    const W = 520;
    const H = 260;
    const ink: PxRect = { x: 160, y: 90, width: 200, height: 60 };
    const s = sfxPage(W, H, ink);
    const spec: ShapedBubbleSpec = { bbox: rel(ink, W, H), textBox: rel(ink, W, H), text: 'Boum', kind: 'sfx', style: 'sfx', shape: 'none' };
    const reports = renderShapedPage(s, [spec]);
    expect(reports).toHaveLength(1);
    const widest = Math.max(...s.texts.map((t) => s.measureText(t.text, t.fontPx)));
    expect(widest).toBeGreaterThanOrEqual(0.85 * ink.width);
    expect(widest).toBeLessThanOrEqual(ink.width * 1.02);
    for (const t of s.texts) {
      const half = s.measureText(t.text, t.fontPx) / 2;
      expect(t.centerX - half).toBeGreaterThanOrEqual(4);
      expect(t.centerX + half).toBeLessThanOrEqual(W - 4);
      expect(t.top).toBeGreaterThanOrEqual(4);
      expect(t.top + t.fontPx).toBeLessThanOrEqual(H - 4);
    }
  });

  it('près du cadre : la croissance s’arrête au cadre de la case', () => {
    const W = 340;
    const H = 130;
    const ink: PxRect = { x: 30, y: 30, width: 280, height: 60 };
    const s = sfxPage(W, H, ink);
    const spec: ShapedBubbleSpec = { bbox: rel(ink, W, H), textBox: rel(ink, W, H), text: 'Bam', kind: 'sfx', style: 'sfx', shape: 'none' };
    renderShapedPage(s, [spec]);
    for (const t of s.texts) {
      const half = s.measureText(t.text, t.fontPx) / 2;
      expect(t.centerX - half).toBeGreaterThanOrEqual(4);
      expect(t.centerX + half).toBeLessThanOrEqual(W - 4);
      expect(t.top).toBeGreaterThanOrEqual(4);
      expect(t.top + t.fontPx).toBeLessThanOrEqual(H - 4);
    }
  });
});

describe('inpaintByCluster', () => {
  it('une bande colorée à côté du blanc : chaque zone effacée garde sa teinte, sans gris mélangé', () => {
    const w = 80;
    const h = 40;
    const rgb = new Float32Array(w * h * 3);
    const known = new Uint8Array(w * h).fill(1);
    const unknown = new Uint8Array(w * h);
    for (let y = 0; y < h; y++)
      for (let x = 0; x < w; x++) {
        rgb.set(x < 40 ? [255, 255, 255] : [200, 60, 60], (y * w + x) * 3);
        // Zone effacée à cheval sur la frontière blanc / bande.
        if (y >= 15 && y < 25 && x >= 30 && x < 50) unknown[y * w + x] = 1;
      }
    inpaintByCluster(rgb, w, h, unknown, known, 40);
    for (let y = 15; y < 25; y++) {
      expect(rgb[(y * w + 33) * 3 + 1]!).toBeGreaterThan(245);
      expect(Math.abs(rgb[(y * w + 47) * 3 + 1]! - 60)).toBeLessThan(8);
    }
  });

  it('une seule teinte : même résultat qu’un aplat', () => {
    const w = 30;
    const h = 30;
    const rgb = new Float32Array(w * h * 3).fill(180);
    const known = new Uint8Array(w * h).fill(1);
    const unknown = new Uint8Array(w * h);
    for (let y = 10; y < 20; y++) for (let x = 10; x < 20; x++) unknown[y * w + x] = 1;
    inpaintByCluster(rgb, w, h, unknown, known, 40);
    expect(Math.round(rgb[(15 * w + 15) * 3]!)).toBe(180);
  });
});

describe('nettoyage sans régression', () => {
  it('bulle blanche simple : texte effacé', () => {
    const s = new MemorySurface(200, 120);
    s.fillRect({ x: 80, y: 50, width: 40, height: 10 }, BLACK);
    const bb: PxRect = { x: 70, y: 40, width: 60, height: 30 };
    const spec: ShapedBubbleSpec = { bbox: rel(bb, 200, 120), text: 'x', kind: 'bubble', shape: 'none' };
    cleanShapedBubbles(s, [spec]);
    expect(s.pixel(100, 55).r).toBeGreaterThan(200);
  });
});

describe('régions redondantes', () => {
  const box = (x: number, y: number, w: number, h: number): RelBox => ({ x, y, w, h });
  const spec = (bbox: RelBox, text: string, sourceText: string): ShapedBubbleSpec => ({ bbox, text, sourceText, kind: 'free_text', style: 'speech', shape: 'none' });

  it('un fragment contenu dans une région plus grande est écarté ; une ponctuation seule dès un recouvrement partiel', () => {
    const big = spec(box(0.1, 0.1, 0.5, 0.3), 'Haa...', '하아...');
    const frag = spec(box(0.12, 0.28, 0.45, 0.1), 'Ouf...', 'OF...');
    const dots = spec(box(0.3, 0.05, 0.4, 0.1), '…', '…');
    const other = spec(box(0.1, 0.6, 0.3, 0.1), 'Bonjour', '你好吗朋友们你');
    const out = dropRedundantSpecs([big, frag, dots, other]);
    expect(out.map((s) => s.partial === true)).toEqual([false, true, true, false]);
  });

  it('petite bulle posée au coin d’une grande : son texte est ailleurs, elle est gardée', () => {
    const big = { ...spec(box(0.1, 0.1, 0.6, 0.4), 'Tu viens avec moi ?', '나랑 같이 갈래?'), textBox: box(0.2, 0.2, 0.4, 0.2) };
    const small = { ...spec(box(0.55, 0.38, 0.14, 0.1), 'Non.', '아니'), textBox: box(0.61, 0.41, 0.05, 0.03) };
    const same = { ...small, textBox: box(0.5, 0.35, 0.05, 0.03) };
    expect(dropRedundantSpecs([big, small])[1]?.partial).toBeUndefined();
    expect(dropRedundantSpecs([big, same])[1]?.partial).toBe(true);
  });

  it('une traduction identique au texte d’origine (logo, marque) n’est ni effacée ni redessinée', () => {
    const logo = spec(box(0.1, 0.1, 0.2, 0.1), 'UFC', 'UFC');
    expect(dropRedundantSpecs([logo])[0]?.partial).toBe(true);
    const s = new MemorySurface(200, 100);
    expect(renderShapedPage(s, [logo])).toHaveLength(0);
    expect(s.texts).toHaveLength(0);
  });
});
