// Lot 308 : bulle translucide, halos JPEG, glyphes collés au contour, inclinaison d'une onomatopée, taille du texte d'une petite bulle.
import { describe, expect, it } from 'vitest';
import { analyzeInterior, cleanShapedBubbles, estimateTilt, planShapedBubble, renderShapedPage } from '../src/index.js';
import type { PxRect, RelBox, Rgb, ShapedBubbleSpec } from '../src/index.js';
import { MemorySurface } from './helpers.js';

const rel = (r: PxRect, w: number, h: number): RelBox => ({ x: r.x / w, y: r.y / h, w: r.width / w, h: r.height / h });
const WHITE: Rgb = { r: 255, g: 255, b: 255 };
const OUTLINE: Rgb = { r: 15, g: 15, b: 15 };
const W = 420;
const H = 320;

const inEllipse = (box: PxRect, x: number, y: number, grow = 0): boolean => {
  const dx = (x + 0.5 - (box.x + box.width / 2)) / (box.width / 2 + grow);
  const dy = (y + 0.5 - (box.y + box.height / 2)) / (box.height / 2 + grow);
  return dx * dx + dy * dy <= 1;
};

const set = (s: MemorySurface, x: number, y: number, c: Rgb): void => s.fillRect({ x, y, width: 1, height: 1 }, c);
const mix = (a: Rgb, b: Rgb, t: number): Rgb => ({ r: Math.round(a.r * (1 - t) + b.r * t), g: Math.round(a.g * (1 - t) + b.g * t), b: Math.round(a.b * (1 - t) + b.b * t) });
const lum = (c: Rgb): number => 0.299 * c.r + 0.587 * c.g + 0.114 * c.b;

/** Dessin : bandes diagonales colorées. */
function art(w = W, h = H): MemorySurface {
  const s = new MemorySurface(w, h);
  for (let y = 0; y < h; y++)
    for (let x = 0; x < w; x++) {
      const k = Math.floor((x + y) / 14) % 3;
      set(s, x, y, k === 0 ? { r: 200, g: 60, b: 60 } : k === 1 ? { r: 60, g: 90, b: 190 } : { r: 230, g: 200, b: 70 });
    }
  return s;
}

describe('bulle translucide sur dessin texturé', () => {
  const box: PxRect = { x: 60, y: 50, width: 300, height: 190 };
  const text: PxRect = { x: 110, y: 120, width: 108, height: 30 };
  const ring = { cx: 330, cy: 136, r: 6 };
  const bars: PxRect[] = [0, 1, 2, 3, 4, 5, 6, 7, 8].map((i) => ({ x: text.x + i * 12, y: text.y, width: 5, height: 30 }));

  function build(): { s: MemorySurface; expected: (x: number, y: number) => Rgb } {
    const s = art();
    const base = art();
    const expected = (x: number, y: number): Rgb => mix(base.pixel(x, y), WHITE, 0.84);
    for (let y = box.y; y < box.y + box.height; y++)
      for (let x = box.x; x < box.x + box.width; x++) {
        if (!inEllipse(box, x, y)) continue;
        const inner = inEllipse({ x: box.x + 3, y: box.y + 3, width: box.width - 6, height: box.height - 6 }, x, y);
        set(s, x, y, inner ? expected(x, y) : OUTLINE);
      }
    for (const b of bars) s.fillRect(b, OUTLINE);
    // Ponctuation : petit rond (`。`) à droite du texte, loin du bloc de glyphes.
    for (let y = ring.cy - ring.r; y <= ring.cy + ring.r; y++)
      for (let x = ring.cx - ring.r; x <= ring.cx + ring.r; x++) {
        const d = Math.hypot(x - ring.cx, y - ring.cy);
        if (d <= ring.r && d >= ring.r - 2) set(s, x, y, OUTLINE);
      }
    return { s, expected };
  }

  it('glyphes et ponctuation effacés, le fond translucide reconstruit à partir des pixels voisins, contour intact', () => {
    const { s, expected } = build();
    const [plan] = cleanShapedBubbles(s, [{ bbox: rel(box, W, H), textBox: rel(text, W, H), text: 'Haha', kind: 'bubble', shape: 'oval' }]);
    expect(plan?.mode).toBe('fill');
    let worst = 0;
    for (const b of bars) for (let y = b.y - 5; y < b.y + b.height + 5; y++) for (let x = b.x - 5; x < b.x + b.width + 5; x++) worst = Math.max(worst, Math.abs(lum(s.pixel(x, y)) - lum(expected(x, y))));
    for (let y = ring.cy - ring.r - 3; y <= ring.cy + ring.r + 3; y++) for (let x = ring.cx - ring.r - 3; x <= ring.cx + ring.r + 3; x++) worst = Math.max(worst, Math.abs(lum(s.pixel(x, y)) - lum(expected(x, y))));
    // Aucune trace sombre ni fantôme marqué (reconstruction lisse, écart faible au fond translucide attendu).
    expect(worst).toBeLessThan(40);
    for (const [x, y] of [
      [box.x + 1, box.y + box.height / 2],
      [box.x + box.width / 2, box.y + 1],
    ] as Array<[number, number]>)
      expect(s.pixel(Math.floor(x), Math.floor(y))).toEqual(OUTLINE);
  });

  it('la ponctuation à côté du texte fait partie de l’encre trouvée', () => {
    const { s } = build();
    const an = analyzeInterior(s, { seed: text, bbox: box, barrier: 'ellipse' });
    expect(an).toBeDefined();
    expect(an!.ink.x + an!.ink.width).toBeGreaterThan(ring.cx);
  });
});

describe('halos JPEG autour du texte', () => {
  it('les pixels grisés jusqu’à ~5 px des glyphes (hors dilatation de 3 px) sont effacés', () => {
    const s = art();
    const box: PxRect = { x: 60, y: 50, width: 300, height: 190 };
    const text: PxRect = { x: 110, y: 120, width: 108, height: 30 };
    for (let y = box.y; y < box.y + box.height; y++)
      for (let x = box.x; x < box.x + box.width; x++) {
        if (!inEllipse(box, x, y)) continue;
        set(s, x, y, inEllipse({ x: box.x + 3, y: box.y + 3, width: box.width - 6, height: box.height - 6 }, x, y) ? WHITE : OUTLINE);
      }
    const bars: PxRect[] = [0, 1, 2, 3, 4, 5, 6, 7, 8].map((i) => ({ x: text.x + i * 12, y: text.y, width: 5, height: 30 }));
    // Halo : gris clair décroissant avec la distance (5 px), comme les artefacts JPEG.
    for (const b of bars)
      for (let y = b.y - 5; y < b.y + b.height + 5; y++)
        for (let x = b.x - 5; x < b.x + b.width + 5; x++) {
          const dx = Math.max(b.x - x, 0, x - (b.x + b.width - 1));
          const dy = Math.max(b.y - y, 0, y - (b.y + b.height - 1));
          const d = Math.max(dx, dy);
          if (d >= 1 && d <= 5 && lum(s.pixel(x, y)) > 250) set(s, x, y, mix(WHITE, OUTLINE, 0.12 - 0.02 * d + 0.02));
        }
    for (const b of bars) s.fillRect(b, OUTLINE);
    cleanShapedBubbles(s, [{ bbox: rel(box, W, H), textBox: rel(text, W, H), text: 'x', kind: 'bubble', shape: 'oval' }]);
    let faint = 0;
    for (const b of bars)
      for (let y = b.y - 5; y < b.y + b.height + 5; y++) for (let x = b.x - 5; x < b.x + b.width + 5; x++) if (lum(s.pixel(x, y)) < 247) faint++;
    expect(faint).toBe(0);
  });
});

describe('glyphe collé au contour', () => {
  it('la partie du glyphe qui touche le trait est effacée, le trait lui-même jamais', () => {
    const s = new MemorySurface(W, H, { r: 150, g: 160, b: 150 });
    const box: PxRect = { x: 60, y: 50, width: 300, height: 190 };
    const t = 4;
    for (let y = box.y; y < box.y + box.height; y++)
      for (let x = box.x; x < box.x + box.width; x++) {
        if (!inEllipse(box, x, y)) continue;
        set(s, x, y, inEllipse({ x: box.x + t, y: box.y + t, width: box.width - 2 * t, height: box.height - 2 * t }, x, y) ? WHITE : OUTLINE);
      }
    // Une ligne de glyphes ; le dernier barreau monte jusqu'au contour du haut (collé).
    const text: PxRect = { x: 130, y: 78, width: 110, height: 30 };
    for (let i = 0; i < 9; i++) s.fillRect({ x: text.x + i * 12, y: text.y, width: 5, height: 30 }, OUTLINE);
    const tx = text.x + 8 * 12 + 1;
    const topY = Math.ceil(box.y + 190 / 2 - Math.sqrt(1 - Math.pow((tx + 2 - (box.x + 150)) / 150, 2)) * 95);
    s.fillRect({ x: tx, y: topY, width: 3, height: text.y - topY + 1 }, OUTLINE);
    const outline: Array<[number, number]> = [];
    for (let y = box.y; y < box.y + box.height; y++)
      for (let x = box.x; x < box.x + box.width; x++) if (inEllipse(box, x, y) && !inEllipse({ x: box.x + t, y: box.y + t, width: box.width - 2 * t, height: box.height - 2 * t }, x, y)) outline.push([x, y]);
    cleanShapedBubbles(s, [{ bbox: rel(box, W, H), textBox: rel(text, W, H), text: 'x', kind: 'bubble', shape: 'oval' }]);
    // Le contour (anneau de 4 px) est intact : tous ses pixels restent sombres.
    for (const [x, y] of outline) expect(lum(s.pixel(x, y))).toBeLessThan(60);
    // La tige collée a disparu hors du trait : à plus de 6 px du contour, plus aucun pixel sombre.
    const inner = { x: box.x + t + 6, y: box.y + t + 6, width: box.width - 2 * (t + 6), height: box.height - 2 * (t + 6) };
    let dark = 0;
    for (let y = box.y; y < box.y + box.height; y++) for (let x = box.x; x < box.x + box.width; x++) if (inEllipse(inner, x, y) && lum(s.pixel(x, y)) < 120) dark++;
    expect(dark).toBe(0);
  });
});

describe('inclinaison d’une onomatopée', () => {
  /** Lignes de blocs (caractères) inclinées de `deg` degrés (sens horaire), sur une fenêtre `w` x `h`. */
  function tilted(deg: number, lines: number, w = 360, h = 220): Uint8Array {
    const mask = new Uint8Array(w * h);
    const a = (deg * Math.PI) / 180;
    for (let l = 0; l < lines; l++)
      for (let c = 0; c < 8; c++) {
        const u = 30 + c * 36;
        const v = 40 + l * 70;
        for (let dy = 0; dy < 40; dy++)
          for (let dx = 0; dx < 22; dx++) {
            const px = u + dx - 180;
            const py = v + dy - 110;
            const x = Math.round(px * Math.cos(a) - py * Math.sin(a) + 180);
            const y = Math.round(px * Math.sin(a) + py * Math.cos(a) + 110);
            if (x >= 0 && y >= 0 && x < w && y < h) mask[y * w + x] = 1;
          }
      }
    return mask;
  }

  it('une, deux lignes à 4° (sens horaire) et -4° : angle retrouvé à ~1° près', () => {
    for (const lines of [1, 2])
      for (const deg of [4, -4]) {
        const got = (estimateTilt(tilted(deg, lines), 360, 220) * 180) / Math.PI;
        expect(Math.abs(got - deg)).toBeLessThan(1.2);
      }
  });

  it('texte droit : aucune inclinaison', () => {
    expect(estimateTilt(tilted(0, 2), 360, 220)).toBe(0);
  });

  it('le plan « erase » reprend l’inclinaison de 4° (seuil de 2°) pour redessiner la traduction', () => {
    const s = new MemorySurface(W, H, { r: 120, g: 30, b: 40 });
    const mask = tilted(4, 1, 360, 220);
    for (let y = 0; y < 220; y++) for (let x = 0; x < 360; x++) if (mask[y * 360 + x]) set(s, x + 30, y + 40, WHITE);
    const spec: ShapedBubbleSpec = { bbox: rel({ x: 30, y: 40, width: 360, height: 220 }, W, H), text: 'Boum', kind: 'sfx', style: 'sfx', shape: 'none' };
    const plan = planShapedBubble(s, spec);
    expect(plan?.mode).toBe('erase');
    expect(Math.abs((plan!.redraw!.angle * 180) / Math.PI - 4)).toBeLessThan(1.5);
  });
});

describe('taille du texte d’une petite bulle', () => {
  it('la traduction est lettrée à peu près à la taille d’origine quand l’intérieur le permet', () => {
    const s = new MemorySurface(W, H, { r: 120, g: 160, b: 200 });
    const box: PxRect = { x: 80, y: 90, width: 240, height: 110 };
    for (let y = box.y; y < box.y + box.height; y++)
      for (let x = box.x; x < box.x + box.width; x++) if (inEllipse(box, x, y)) set(s, x, y, inEllipse({ x: box.x + 3, y: box.y + 3, width: box.width - 6, height: box.height - 6 }, x, y) ? WHITE : OUTLINE);
    // Texte d'origine : une ligne de 11 caractères proportionnels, hauteur de ligne 28 px (étroit : surface ≪ carré).
    const text: PxRect = { x: 120, y: 131, width: 160, height: 28 };
    for (let i = 0; i < 11; i++) s.fillRect({ x: text.x + i * 14, y: text.y, width: 6, height: 28 }, OUTLINE);
    const reports = renderShapedPage(s, [{ bbox: rel(box, W, H), textBox: rel(text, W, H), text: 'Compris', sourceText: 'Understood', kind: 'bubble', shape: 'oval' }]);
    expect(reports[0]!.fit.fontSize).toBeGreaterThanOrEqual(24);
  });
});
