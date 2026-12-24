// Lot 314 : deux bulles qui se touchent sans trait entre elles, et bouts de lettres oubliés par l'effacement. Uniquement des images
// synthétiques.
import { describe, expect, it } from 'vitest';
import { cleanShapedBubbles, fitInShape, renderShapedPage, shareBubble, trimUnsealedGlyphs } from '../src/index.js';
import type { MaskShape, PxRect, RelBox, Rgb, ShapedBubbleSpec } from '../src/index.js';
import { MemorySurface, mono } from './helpers.js';

const PEACH: Rgb = { r: 255, g: 199, b: 135 };
const BLACK: Rgb = { r: 12, g: 12, b: 14 };
const rel = (r: PxRect, s: MemorySurface): RelBox => ({ x: r.x / s.width, y: r.y / s.height, w: r.width / s.width, h: r.height / s.height });
const move = (r: PxRect, dx: number, dy: number): PxRect => ({ ...r, x: r.x + dx, y: r.y + dy });
const grow = (r: PxRect, m: number): PxRect => ({ x: r.x - m, y: r.y - m, width: r.width + 2 * m, height: r.height + 2 * m });
const within = (r: PxRect, x: number, y: number): boolean => x >= r.x && x < r.x + r.width && y >= r.y && y < r.y + r.height;
const inOval = (b: PxRect, x: number, y: number): boolean => ((x + 0.5 - b.x - b.width / 2) / (b.width / 2)) ** 2 + ((y + 0.5 - b.y - b.height / 2) / (b.height / 2)) ** 2 <= 1;

function each(r: PxRect, f: (x: number, y: number) => void): void {
  for (let y = r.y; y < r.y + r.height; y++) for (let x = r.x; x < r.x + r.width; x++) f(x, y);
}
const count = (s: MemorySurface, r: PxRect, c: Rgb, tol = 60): number => {
  let n = 0;
  each(r, (x, y) => {
    const p = s.pixel(x, y);
    if (Math.max(Math.abs(p.r - c.r), Math.abs(p.g - c.g), Math.abs(p.b - c.b)) <= tol) n++;
  });
  return n;
};

/** Ligne de « lettres » reliées, une sur quatre montante et une sur six descendante ; renvoie son étendue. */
function letters(s: MemorySurface, x: number, y: number, n: number, size = 32): PxRect {
  const t = 6;
  const w = Math.round(size * 0.55);
  const step = Math.round(size * 0.75);
  const low = Math.round(size * 0.3);
  const foot = Math.round(size * 0.85);
  for (let i = 0; i < n; i++) {
    const left = x + i * step;
    const top = y + (i % 4 === 0 ? 0 : low);
    s.fillRect({ x: left, y: top, width: t, height: y + (i % 6 === 3 ? size : foot) - top }, BLACK);
    s.fillRect({ x: left, y: y + low, width: w, height: t }, BLACK);
    s.fillRect({ x: left, y: y + foot - t, width: w, height: t }, BLACK);
  }
  return { x, y, width: (n - 1) * step + w, height: size };
}

/** Deux bulles ovales de couleur `fill` sur un dessin ; `line` : le contour de la seconde passe devant la première. */
function twoBubbles(a: PxRect, b: PxRect, line = false, fill: Rgb = PEACH): MemorySurface {
  const s = new MemorySurface(760, 760);
  each({ x: 0, y: 0, width: 760, height: 760 }, (x, y) => {
    const inside = (r: PxRect, m: number): boolean => inOval(grow(r, m), x, y);
    if (line ? inside(b, 0) && !inside(b, -4) : (inside(a, 0) || inside(b, 0)) && !inside(a, -4) && !inside(b, -4)) s.fillRect({ x, y, width: 1, height: 1 }, BLACK);
    else if (inside(a, -4) || inside(b, -4)) s.fillRect({ x, y, width: 1, height: 1 }, fill);
    else if (inside(a, 0)) s.fillRect({ x, y, width: 1, height: 1 }, BLACK);
    else s.fillRect({ x, y, width: 1, height: 1 }, Math.floor((x + 2 * y) / 26) % 2 === 0 ? { r: 125, g: 70, b: 80 } : { r: 90, g: 85, b: 96 });
  });
  return s;
}

const TOP: PxRect = { x: 140, y: 40, width: 420, height: 300 };
const BOTTOM: PxRect = { x: 160, y: 320, width: 460, height: 380 };
/** Trois lignes de texte dans la première bulle, quatre dans la seconde ; renvoie leurs étendues. */
function writeBoth(s: MemorySurface): [PxRect, PxRect] {
  const block = (box: PxRect, rows: number, n: number): PxRect => {
    const at = { x: Math.round(box.x + box.width / 2 - n * 12), y: Math.round(box.y + box.height / 2 - rows * 24) };
    const lines = Array.from({ length: rows }, (_, k) => letters(s, at.x, at.y + 48 * k, n));
    return { ...lines[0]!, height: 48 * (rows - 1) + 32 };
  };
  return [block(TOP, 3, 10), block(BOTTOM, 4, 13)];
}
const spec = (s: MemorySurface, box: PxRect, text: PxRect, source: string): ShapedBubbleSpec => ({ bbox: rel(box, s), textBox: rel(grow(text, 3), s), text: 'Une réplique traduite.', sourceText: source, kind: 'bubble', shape: 'oval', fill: '#ffc787' });
const SOURCES = ['Lorem ipsum dolor sit amet nunc elit', 'Consectetur adipiscing elit sed do eiusmod tempor incididunt'] as const;

describe('deux bulles qui se touchent sans trait entre elles', () => {
  it.each([
    ['boîtes justes', 0, 0],
    ['boîtes trop hautes', 0, -40],
    ['boîtes trop basses et à droite', 18, 36],
  ])('%s : chacune est effacée et lettrée chez elle', (_name, dx, dy) => {
    const s = twoBubbles(TOP, BOTTOM);
    const [a, b] = writeBoth(s);
    const reports = renderShapedPage(s, [spec(s, move(TOP, dx, dy), move(a, dx, dy), SOURCES[0]), spec(s, move(BOTTOM, dx, dy), move(b, dx, dy), SOURCES[1])]);
    expect(reports.map((r) => r.mode)).toEqual(['fill', 'fill']);
    // L'étendue du texte trouvé est celle du texte d'origine, à 2 px près.
    for (const [i, t] of [a, b].entries()) {
      const { textRect } = reports[i]!;
      expect(Math.abs(textRect.y - t.y)).toBeLessThanOrEqual(2);
      expect(Math.abs(textRect.height - t.height)).toBeLessThanOrEqual(4);
      expect(Math.abs(textRect.width - t.width)).toBeLessThanOrEqual(4);
      expect(count(s, grow(t, 2), PEACH)).toBe((t.width + 4) * (t.height + 4));
    }
    // Chaque ligne de la traduction est écrite dans sa bulle, jamais à cheval sur la voisine ou le dessin.
    for (const [i, box] of [TOP, BOTTOM].entries())
      for (const l of reports[i]!.fit.lines) {
        const half = mono(l.text, reports[i]!.fit.fontSize) / 2;
        expect(inOval(box, l.centerX - half, l.top + reports[i]!.fit.fontSize / 2)).toBe(true);
        expect(inOval(box, l.centerX + half, l.top + reports[i]!.fit.fontSize / 2)).toBe(true);
      }
  });

  it('ne touche ni au contour commun ni au dessin', () => {
    const s = twoBubbles(TOP, BOTTOM);
    const [a, b] = writeBoth(s);
    const before = Uint8ClampedArray.from(s.data);
    cleanShapedBubbles(s, [spec(s, move(TOP, 0, -40), move(a, 0, -40), SOURCES[0]), spec(s, move(BOTTOM, 0, -40), move(b, 0, -40), SOURCES[1])]);
    let changed = 0;
    each({ x: 0, y: 0, width: s.width, height: s.height }, (x, y) => {
      if (within(grow(a, 12), x, y) || within(grow(b, 12), x, y)) return;
      const o = (y * s.width + x) * 4;
      if (before[o] !== s.data[o] || before[o + 1] !== s.data[o + 1] || before[o + 2] !== s.data[o + 2]) changed++;
    });
    expect(changed).toBe(0);
  });
});

describe('partage de la zone commune', () => {
  it('coupe au col, sans recouvrement, et laisse à chaque bulle tout son texte', () => {
    const s = twoBubbles(TOP, BOTTOM);
    const [a, b] = writeBoth(s);
    const up = -30;
    const first = { bbox: move(TOP, 0, up), text: move(a, 0, up) };
    const second = { bbox: move(BOTTOM, 0, up), text: move(b, 0, up) };
    const mine = shareBubble(s, first, [second])!;
    const theirs = shareBubble(s, second, [first])!;
    expect(mine.rect).toEqual(theirs.rect);
    expect(mine.mine.every((v, i) => v + theirs.mine[i]! === 1)).toBe(true);
    expect(mine.text).toEqual(a);
    expect(theirs.text).toEqual(b);
    // Les deux ovales se rejoignent vers y = 330 : la part du haut s'arrête là, celle du bas y commence.
    expect(Math.abs(mine.bbox.y + mine.bbox.height - 330)).toBeLessThanOrEqual(8);
    expect(Math.abs(theirs.bbox.y - 330)).toBeLessThanOrEqual(12);
  });

  it.each([
    ['blanc, entre deux bulles de couleur', PEACH, { r: 255, g: 255, b: 255 }],
    ['de la couleur des bulles', { r: 255, g: 255, b: 255 }, { r: 255, g: 255, b: 255 }],
  ])('un jour %s n’est ni du texte ni effacé', (_name, fill, inside) => {
    const s = twoBubbles(TOP, BOTTOM, false, fill);
    const [a, b] = writeBoth(s);
    // Fente de 90 px au col, cernée par le trait des deux bulles.
    const gap: PxRect = { x: 330, y: 318, width: 90, height: 18 };
    s.fillRect(gap, BLACK);
    s.fillRect(grow(gap, -4), inside);
    const before = s.getPixels(grow(gap, 1)).data;
    const up = -30;
    const color = fill === PEACH ? '#ffc787' : '#ffffff';
    const specs = [spec(s, move(TOP, 0, up), move(a, 0, up), SOURCES[0]), spec(s, move(BOTTOM, 0, up), move(b, 0, up), SOURCES[1])].map((q) => ({ ...q, fill: color }));
    const plans = cleanShapedBubbles(s, specs);
    expect(plans.map((p) => [p.mode, p.textRect])).toEqual([['fill', a], ['fill', b]]);
    expect(s.getPixels(grow(gap, 1)).data).toEqual(before);
    expect(count(s, grow(a, 2), BLACK) + count(s, grow(b, 2), BLACK)).toBe(0);
  });

  it('rien à partager quand un trait sépare les bulles, ou quand la voisine est loin', () => {
    const s = twoBubbles(TOP, BOTTOM, true);
    const [a, b] = writeBoth(s);
    expect(shareBubble(s, { bbox: TOP, text: a }, [{ bbox: BOTTOM, text: b }])).toBeUndefined();
    const open = twoBubbles(TOP, BOTTOM);
    writeBoth(open);
    expect(shareBubble(open, { bbox: TOP, text: a }, [{ bbox: { x: 10, y: 680, width: 80, height: 60 }, text: { x: 20, y: 690, width: 40, height: 20 } }])).toBeUndefined();
  });

  it('rien à partager quand la zone sort de la fenêtre : c’est le fond de la page', () => {
    const s = new MemorySurface(900, 900, PEACH);
    const a = letters(s, 380, 380, 6);
    const b = letters(s, 380, 480, 6);
    expect(shareBubble(s, { bbox: grow(a, 30), text: a }, [{ bbox: grow(b, 30), text: b }])).toBeUndefined();
  });
});

describe('lignes d’une bulle entaillée par sa voisine', () => {
  it('restent centrées sur l’axe du texte d’origine tant qu’elles tiennent', () => {
    // Rectangle de 200 px dont le quart droit manque sur la moitié haute.
    const data = new Uint8Array(200 * 100);
    each({ x: 0, y: 0, width: 200, height: 100 }, (x, y) => (data[y * 200 + x] = y < 50 && x >= 150 ? 0 : 1));
    const shape: MaskShape = { kind: 'mask', x: 0, y: 0, width: 200, height: 100, data, pivotX: 100 };
    const fit = (axisX?: number): number[] => fitInShape({ text: 'aa bbbbbbbb', shape: axisX === undefined ? shape : { ...shape, axisX }, measureText: mono, fontSize: 40, lang: 'fr' }).lines.map((l) => l.centerX);
    expect(fit()).toEqual([75, 100]);
    expect(fit(100)).toEqual([100, 100]);
    // Trop près du bord : la ligne reste dans la forme.
    expect(fit(145)[0]).toBe(130);
  });
});

describe('lignes clairsemées hors de la zone fermée', () => {
  /** Fond clair, ouvert à gauche et à droite sur 40 lignes en haut et fermé par deux traits plus bas ; un mot à cheval sur la limite. */
  const scene = (): { s: MemorySurface; interior: Uint8Array; glyph: Uint8Array } => {
    const s = new MemorySurface(200, 200, PEACH);
    s.fillRect({ x: 10, y: 60, width: 3, height: 130 }, BLACK);
    s.fillRect({ x: 187, y: 60, width: 3, height: 130 }, BLACK);
    const interior = new Uint8Array(200 * 200);
    each({ x: 13, y: 5, width: 174, height: 180 }, (x, y) => (interior[y * 200 + x] = 1));
    return { s, interior, glyph: new Uint8Array(200 * 200) };
  };
  const ink = (glyph: Uint8Array, r: PxRect): void => each(r, (x, y) => (glyph[y * 200 + x] = 1));

  it('garde le haut des lettres d’un mot dont l’essentiel est dans la zone fermée, point du i compris', () => {
    const { s, interior, glyph } = scene();
    ink(glyph, { x: 40, y: 50, width: 110, height: 24 });
    ink(glyph, { x: 60, y: 36, width: 5, height: 14 });
    ink(glyph, { x: 100, y: 40, width: 5, height: 5 });
    const before = Uint8Array.from(glyph);
    trimUnsealedGlyphs({ pixels: s.getPixels({ x: 0, y: 0, width: 200, height: 200 }), interior, glyph, fill: PEACH }, 200, 200);
    expect(glyph).toEqual(before);
  });

  it('retire toujours un trait du décor isolé au-dessus', () => {
    const { s, interior, glyph } = scene();
    ink(glyph, { x: 40, y: 80, width: 110, height: 24 });
    ink(glyph, { x: 60, y: 12, width: 20, height: 3 });
    trimUnsealedGlyphs({ pixels: s.getPixels({ x: 0, y: 0, width: 200, height: 200 }), interior, glyph, fill: PEACH }, 200, 200);
    expect(glyph[13 * 200 + 65]).toBe(0);
    expect(glyph[90 * 200 + 60]).toBe(1);
  });
});
