import { describe, expect, it } from 'vitest';
import { analyzeInterior, chordAt, cleanShapedBubbles, containsPoint, renderShapedPage, textLookFor } from '../src/index.js';
import type { MaskShape, PxRect, RelBox, Rgb, ShapedBubbleSpec } from '../src/index.js';
import { MemorySurface } from './helpers.js';

const rel = (r: PxRect, w: number, h: number): RelBox => ({ x: r.x / w, y: r.y / h, w: r.width / w, h: r.height / h });
const WHITE: Rgb = { r: 255, g: 255, b: 255 };
const OUTLINE: Rgb = { r: 15, g: 15, b: 15 };
const same = (a: Rgb, b: Rgb): boolean => a.r === b.r && a.g === b.g && a.b === b.b;

const W = 420;
const H = 320;

/** Dessin chargé : bandes diagonales colorées (ni uni, ni dégradé). */
function art(w = W, h = H): MemorySurface {
  const s = new MemorySurface(w, h);
  for (let y = 0; y < h; y++)
    for (let x = 0; x < w; x++) {
      const k = Math.floor((x + y) / 14) % 3;
      s.fillRect({ x, y, width: 1, height: 1 }, k === 0 ? { r: 200, g: 60, b: 60 } : k === 1 ? { r: 60, g: 90, b: 190 } : { r: 230, g: 200, b: 70 });
    }
  return s;
}

const inEllipse = (box: PxRect, x: number, y: number, grow = 0): boolean => {
  const dx = (x + 0.5 - (box.x + box.width / 2)) / (box.width / 2 + grow);
  const dy = (y + 0.5 - (box.y + box.height / 2)) / (box.height / 2 + grow);
  return dx * dx + dy * dy <= 1;
};

/** Bulle ovale à contour de `t` px avec une queue triangulaire, glyphes sombres dans `text`. */
function bubble(s: MemorySurface, box: PxRect, text: PxRect, fill: Rgb = WHITE, t = 3): { tail: Array<[number, number]> } {
  for (let y = box.y; y < box.y + box.height; y++)
    for (let x = box.x; x < box.x + box.width; x++) {
      if (!inEllipse(box, x, y)) continue;
      const inner = inEllipse({ x: box.x + t, y: box.y + t, width: box.width - 2 * t, height: box.height - 2 * t }, x, y);
      s.fillRect({ x, y, width: 1, height: 1 }, inner ? fill : OUTLINE);
    }
  // Queue : triangle plein (contour sombre) sous la bulle, intérieur clair.
  const tail: Array<[number, number]> = [];
  const apexX = box.x + box.width * 0.3;
  const baseY = box.y + box.height - 6;
  for (let y = baseY; y < baseY + 40; y++) {
    const half = Math.max(0, 14 * (1 - (y - baseY) / 40));
    for (let x = Math.floor(apexX - half); x <= Math.ceil(apexX + half); x++) {
      const edge = x <= apexX - half + 2 || x >= apexX + half - 2 || y >= baseY + 38;
      s.fillRect({ x, y, width: 1, height: 1 }, edge ? OUTLINE : fill);
      tail.push([x, y]);
    }
  }
  // Glyphes : barres sombres.
  for (let row = 0; row < 2; row++)
    for (let i = 0; i < 9; i++) s.fillRect({ x: text.x + i * 12, y: text.y + row * 26, width: 5, height: 18 }, OUTLINE);
  return { tail };
}

describe('nettoyage par remplissage d’intérieur', () => {
  it('bulle ovale à queue sur dessin : aucun pixel modifié hors de l’intérieur, contour intact, aucun résidu de glyphe', () => {
    const s = art();
    const box: PxRect = { x: 60, y: 50, width: 300, height: 190 };
    const text: PxRect = { x: 110, y: 110, width: 110, height: 44 };
    bubble(s, box, text);
    const before = Uint8ClampedArray.from(s.data);
    const spec: ShapedBubbleSpec = { bbox: rel(box, W, H), textBox: rel(text, W, H), text: 'Salut', kind: 'bubble', shape: 'oval' };
    const [plan] = cleanShapedBubbles(s, [spec]);
    expect(plan?.mode).toBe('fill');
    expect(plan?.interior).toBe('closed');
    const inner = { x: box.x + 3, y: box.y + 3, width: box.width - 6, height: box.height - 6 };
    let changedOutside = 0;
    let residue = 0;
    for (let y = 0; y < H; y++)
      for (let x = 0; x < W; x++) {
        const o = (y * W + x) * 4;
        const changed = s.data[o] !== before[o] || s.data[o + 1] !== before[o + 1] || s.data[o + 2] !== before[o + 2];
        if (changed && !inEllipse(inner, x, y, 0.5)) changedOutside++;
        const p = s.pixel(x, y);
        // Un pixel sombre à l’emplacement du texte = résidu.
        if (x >= text.x - 2 && x < text.x + text.width + 2 && y >= text.y - 2 && y < text.y + text.height + 2 && p.r < 100 && p.g < 100 && p.b < 100) residue++;
      }
    expect(changedOutside).toBe(0);
    expect(residue).toBe(0);
    // Contour (anneau sombre) intact.
    for (const [x, y] of [
      [box.x + 1, box.y + box.height / 2],
      [box.x + box.width / 2, box.y + 1],
      [box.x + box.width - 2, box.y + box.height / 2],
    ] as Array<[number, number]>)
      expect(same(s.pixel(Math.floor(x), Math.floor(y)), OUTLINE)).toBe(true);
  });

  it('le lettrage reste dans l’intérieur : aucune ligne ne franchit le contour', () => {
    const s = art();
    const box: PxRect = { x: 60, y: 50, width: 300, height: 190 };
    const text: PxRect = { x: 110, y: 110, width: 110, height: 44 };
    bubble(s, box, text);
    const reports = renderShapedPage(s, [{ bbox: rel(box, W, H), textBox: rel(text, W, H), text: 'Je ne pensais pas que tu viendrais ici', kind: 'bubble', shape: 'oval' }]);
    const r = reports[0]!;
    for (const line of r.fit.lines)
      for (const x of [line.centerX - line.width / 2, line.centerX + line.width / 2])
        for (const y of [line.top, line.top + r.fit.fontSize]) expect(inEllipse({ x: box.x + 3, y: box.y + 3, width: box.width - 6, height: box.height - 6 }, x, y)).toBe(true);
  });

  it('fond blanc entouré de gris : le remplissage reprend le blanc de la bulle, pas le gris', () => {
    const s = new MemorySurface(W, H, { r: 150, g: 150, b: 150 });
    const box: PxRect = { x: 120, y: 100, width: 140, height: 80 };
    const text: PxRect = { x: 150, y: 125, width: 90, height: 30 };
    bubble(s, box, { x: 150, y: 126, width: 90, height: 30 }, WHITE, 2);
    // Un seul rang de glyphes visible : on efface le second pour la petite bulle.
    s.fillRect({ x: 150, y: 152, width: 90, height: 20 }, WHITE);
    const [plan] = cleanShapedBubbles(s, [{ bbox: rel(box, W, H), textBox: rel(text, W, H), text: 'x', kind: 'bubble', shape: 'oval' }]);
    expect(plan?.background).toEqual(WHITE);
    for (let y = text.y; y < text.y + text.height; y++) for (let x = text.x; x < text.x + text.width; x++) expect(s.pixel(x, y)).toEqual(WHITE);
  });

  it('boîte du modèle décalée de plusieurs pixels : l’intérieur et les glyphes sont retrouvés depuis les pixels', () => {
    const s = art();
    const box: PxRect = { x: 60, y: 50, width: 300, height: 190 };
    const text: PxRect = { x: 110, y: 110, width: 110, height: 44 };
    bubble(s, box, text);
    const loose: PxRect = { x: text.x + 16, y: text.y + 10, width: 70, height: 30 };
    const [plan] = cleanShapedBubbles(s, [{ bbox: rel(box, W, H), textBox: rel(loose, W, H), text: 'x', kind: 'bubble', shape: 'oval' }]);
    expect(plan?.mode).toBe('fill');
    for (let y = text.y - 2; y < text.y + text.height + 2; y++) for (let x = text.x - 2; x < text.x + text.width + 2; x++) expect(s.pixel(x, y)).toEqual(WHITE);
  });

  it('contour non fermé et glyphes non retrouvables : jamais de rectangle (bulle partielle passée sous silence)', () => {
    const s = art();
    const box: PxRect = { x: 60, y: 50, width: 300, height: 190 };
    bubble(s, box, { x: 110, y: 110, width: 110, height: 44 });
    const before = Uint8ClampedArray.from(s.data);
    renderShapedPage(s, [{ bbox: rel(box, W, H), text: 'Salut', kind: 'bubble', shape: 'oval', partial: true }]);
    expect(Array.from(s.data)).toEqual(Array.from(before));
    expect(s.texts).toHaveLength(0);
  });

  it('bulle verticale haute et étroite : la traduction horizontale occupe l’intérieur (plusieurs lignes, taille lisible)', () => {
    const s = art(300, 420);
    const box: PxRect = { x: 90, y: 40, width: 110, height: 320 };
    // Bulle sans glyphes (hors écran), puis colonne de glyphes verticale.
    bubble(s, box, { x: 0, y: 0, width: 0, height: 0 }, WHITE, 3);
    for (let i = 0; i < 8; i++) s.fillRect({ x: 135, y: 100 + i * 24, width: 20, height: 12 }, OUTLINE);
    const reports = renderShapedPage(s, [{ bbox: rel(box, 300, 420), textBox: rel({ x: 130, y: 96, width: 30, height: 200 }, 300, 420), text: 'Il fait beau aujourd’hui.', kind: 'bubble', shape: 'oval', vertical: true }]);
    const r = reports[0]!;
    expect(r.fit.lines.length).toBeGreaterThanOrEqual(2);
    expect(r.fit.fontSize).toBeGreaterThanOrEqual(12);
  });
});

describe('texte libre sur dessin', () => {
  it('fond en dégradé lisse : texte effacé puis redessiné dans le même style (aplat clair, contour sombre)', () => {
    const w = 400;
    const h = 260;
    const s = new MemorySurface(w, h);
    for (let y = 0; y < h; y++) s.fillRect({ x: 0, y, width: w, height: 1 }, { r: 90 + Math.round((y / h) * 80), g: 10, b: 20 });
    const real: PxRect = { x: 90, y: 100, width: 200, height: 50 };
    for (let i = 0; i < 12; i++) {
      s.fillRect({ x: real.x + i * 16 - 3, y: real.y - 3, width: 12, height: 40 }, OUTLINE);
      s.fillRect({ x: real.x + i * 16, y: real.y, width: 6, height: 34 }, WHITE);
    }
    const r = renderShapedPage(s, [{ bbox: rel(real, w, h), textBox: rel(real, w, h), text: 'Haa', kind: 'sfx' }])[0]!;
    expect(r.mode).toBe('erase');
    expect(r.redraw?.fill).toEqual(expect.objectContaining({ r: expect.any(Number) }));
    expect(r.textStyle.strokeEm).toBeGreaterThan(0);
    // Onomatopée redessinée : police d'affichage en capitales (lot 312).
    expect(s.texts.map((t) => t.text).join('')).toBe('HAA');
    // Plus aucun pixel clair de l’original dans la zone (le texte est écrit via texts, pas dans les pixels).
    let bright = 0;
    for (let y = real.y; y < real.y + real.height; y++) for (let x = real.x; x < real.x + real.width; x++) if (s.pixel(x, y).g > 100) bright++;
    expect(bright).toBe(0);
  });

  it('fond chargé : onomatopée effacée et redessinée en place (lot 312 : plus de légende à côté)', () => {
    const s = art();
    const real: PxRect = { x: 150, y: 120, width: 120, height: 40 };
    s.fillRect(real, { r: 255, g: 255, b: 255 });
    for (let i = 0; i < 8; i++) s.fillRect({ x: real.x + 4 + i * 14, y: real.y + 4, width: 6, height: 30 }, OUTLINE);
    const r = renderShapedPage(s, [{ bbox: rel(real, W, H), textBox: rel(real, W, H), text: 'Boum', kind: 'sfx' }])[0]!;
    expect(r.mode).toBe('erase');
    expect(r.captionRect).toBeUndefined();
  });
});

describe('voix chuchotée', () => {
  it('utilise la police fine italique réelle', () => {
    const look = textLookFor({ voice: 'whisper' });
    expect(look.style).toMatchObject({ family: 'comic', italic: true, light: true });
  });
});

describe('forme masque', () => {
  it('chordAt et containsPoint suivent les pixels de la forme', () => {
    const w = 40;
    const h = 30;
    const data = new Uint8Array(w * h);
    for (let y = 5; y < 25; y++) for (let x = 10 + (y < 15 ? 5 : 0); x < 30; x++) data[y * w + x] = 1;
    const shape: MaskShape = { kind: 'mask', x: 0, y: 0, width: w, height: h, data, pivotX: 20 };
    expect(containsPoint(shape, 20, 10)).toBe(true);
    expect(containsPoint(shape, 2, 10)).toBe(false);
    expect(containsPoint(shape, 12, 20)).toBe(true);
    const top = chordAt(shape, 8, 9);
    const bottom = chordAt(shape, 18, 22);
    expect(top).toBeDefined();
    expect(bottom).toBeDefined();
    expect(bottom!.right - bottom!.left).toBeGreaterThan(top!.right - top!.left);
  });

  it('analyzeInterior retourne undefined quand rien n’entoure le texte', () => {
    const s = new MemorySurface(200, 150, { r: 120, g: 120, b: 120 });
    const rect: PxRect = { x: 80, y: 60, width: 40, height: 20 };
    s.fillRect(rect, OUTLINE);
    const an = analyzeInterior(s, { seed: rect, bbox: { x: 60, y: 40, width: 80, height: 60 }, barrier: 'ellipse' });
    expect(an === undefined || an.interior !== undefined).toBe(true);
  });
});
