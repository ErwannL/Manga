// Lettres dessinées sur un dessin chargé : seules les lettres sont effacées, quelle que soit la précision de la boîte annoncée, et le dessin
// voisin de même couleur (cheveux, gouttière) reste intact. Uniquement des images synthétiques.
import { describe, expect, it } from 'vitest';
import { analyzeOnArt, drawnPatch, findOutlinedText, findSolidText, inpaintPatches, renderShapedPage, toneSeam } from '../src/index.js';
import type { PaintPatch, PxRect, RelBox, Rgb } from '../src/index.js';
import { MemorySurface } from './helpers.js';

const W = 420;
const H = 320;
const BLACK: Rgb = { r: 10, g: 10, b: 12 };
const WHITE: Rgb = { r: 250, g: 250, b: 250 };
const rel = (r: PxRect, w = W, h = H): RelBox => ({ x: r.x / w, y: r.y / h, w: r.width / w, h: r.height / h });
const same = (a: Rgb, b: Rgb, tol = 24): boolean => Math.max(Math.abs(a.r - b.r), Math.abs(a.g - b.g), Math.abs(a.b - b.b)) <= tol;

/** Remplit les pixels où `inside` est vrai. */
function paint(s: MemorySurface, box: PxRect, c: Rgb, inside: (x: number, y: number) => boolean = () => true): void {
  for (let y = Math.max(0, box.y); y < Math.min(s.height, box.y + box.height); y++)
    for (let x = Math.max(0, box.x); x < Math.min(s.width, box.x + box.width); x++) if (inside(x, y)) s.fillRect({ x, y, width: 1, height: 1 }, c);
}
const disc = (cx: number, cy: number, r: number) => (x: number, y: number): boolean => (x - cx) ** 2 + (y - cy) ** 2 <= r * r;
const around = (cx: number, cy: number, r: number): PxRect => ({ x: cx - r - 1, y: cy - r - 1, width: 2 * r + 3, height: 2 * r + 3 });

/** Dessin en couleur : bandes concentriques bleu-vert, et une chevelure noire (disque) sur la gauche. */
const artAt = (x: number, y: number): Rgb => {
  if (disc(70, 200, 62)(x, y)) return BLACK;
  const k = Math.floor(Math.hypot(x - 260, y - 190) / 11) % 3;
  return k === 0 ? { r: 60, g: 150, b: 165 } : k === 1 ? { r: 95, g: 185, b: 190 } : { r: 40, g: 115, b: 140 };
};
function artPage(): MemorySurface {
  const s = new MemorySurface(W, H);
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) s.fillRect({ x, y, width: 1, height: 1 }, artAt(x, y));
  return s;
}

/** Trois lettres au cœur noir et au liseré blanc (deux barres et un anneau creux) ; renvoie leur étendue. */
function drawLetters(s: MemorySurface, x0: number, y0: number, fill = BLACK, outline = WHITE, rim = 5): PxRect {
  const bars: PxRect[] = [
    { x: x0 + rim, y: y0 + rim, width: 20, height: 70 },
    { x: x0 + rim + 38, y: y0 + rim, width: 20, height: 70 },
  ];
  const ring = { cx: x0 + rim + 112, cy: y0 + rim + 35, outer: 34, inner: 16 };
  for (const b of bars) s.fillRect({ x: b.x - rim, y: b.y - rim, width: b.width + 2 * rim, height: b.height + 2 * rim }, outline);
  paint(s, around(ring.cx, ring.cy, ring.outer + rim), outline, (x, y) => disc(ring.cx, ring.cy, ring.outer + rim)(x, y) && !disc(ring.cx, ring.cy, ring.inner - rim)(x, y));
  for (const b of bars) s.fillRect(b, fill);
  paint(s, around(ring.cx, ring.cy, ring.outer), fill, (x, y) => disc(ring.cx, ring.cy, ring.outer)(x, y) && !disc(ring.cx, ring.cy, ring.inner)(x, y));
  return { x: x0, y: y0, width: 112 + 34 + 2 * rim, height: 80 };
}

const apply = (s: MemorySurface, p: PaintPatch): void => s.drawPixels(p.rect, p.rgba);

describe('lettres à contour sur un dessin chargé', () => {
  const at = { x: 116, y: 150 };
  const cases: Array<[string, (b: PxRect) => PxRect]> = [
    ['boîte juste', (b) => b],
    ['boîte décalée', (b) => ({ ...b, x: b.x - 24, y: b.y + 16 })],
    ['boîte trop grande, qui mord sur les cheveux', (b) => ({ x: b.x - 40, y: b.y - 25, width: b.width + 70, height: b.height + 50 })],
  ];
  it.each(cases)('%s : toutes les lettres sont effacées, les cheveux noirs voisins restent', (_name, move) => {
    const s = artPage();
    const ink = drawLetters(s, at.x, at.y);
    const an = analyzeOnArt(s, move(ink));
    expect(an?.drawn).toBe(true);
    expect(an?.fillColor.r).toBeLessThan(40);
    expect(an?.outlineColor?.r).toBeGreaterThan(220);
    expect(Math.abs(an!.ink.x - ink.x)).toBeLessThanOrEqual(2);
    expect(Math.abs(an!.ink.width - ink.width)).toBeLessThanOrEqual(3);
    apply(s, drawnPatch(s, an!));
    let hair = 0;
    let left = 0;
    for (let y = 0; y < H; y++)
      for (let x = 0; x < W; x++) {
        const p = s.pixel(x, y);
        if (disc(70, 200, 55)(x, y) && x < at.x - 8 && !same(p, BLACK)) hair++;
        // Reste de lettre : blanc nulle part, noir seulement près des cheveux (que la reconstruction peut prolonger sous la première lettre).
        if (same(p, WHITE, 40) || (x >= at.x + 40 && same(p, BLACK, 20))) left++;
      }
    expect(hair).toBe(0);
    expect(left).toBe(0);
  });

  it('les lettres d’un autre texte de la page ne sont pas prises', () => {
    const s = artPage();
    const mine = drawLetters(s, 116, 60);
    const other = drawLetters(s, 116, 170);
    const an = analyzeOnArt(s, { ...mine, height: mine.height + 60 }, [other]);
    expect(an!.ink.y + an!.ink.height).toBeLessThanOrEqual(mine.y + mine.height + 2);
  });

  it('rien qui ressemble à une lettre cernée : pas de fausse détection', () => {
    const s = artPage();
    const box = { x: 150, y: 60, width: 160, height: 90 };
    expect(findOutlinedText(s.getPixels({ x: 0, y: 0, width: W, height: H }), box)).toBeUndefined();
  });
});

describe('texte plein', () => {
  it('petits caractères à creux (ㅇ, O) : le texte entier est pris, pas seulement les creux', () => {
    const s = new MemorySurface(W, H);
    for (let y = 0; y < H; y++) s.fillRect({ x: 0, y, width: W, height: 1 }, { r: 20, g: 34 + Math.round(y / 12), b: 60 + Math.round(y / 8) });
    const ink = { x: 100, y: 100, width: 212, height: 24 };
    for (let k = 0; k < 8; k++) {
      const x = ink.x + k * 27;
      if (k % 2 === 0) paint(s, around(x + 12, 112, 12), WHITE, (px, py) => disc(x + 12, 112, 12)(px, py) && !disc(x + 12, 112, 8)(px, py));
      else for (const dx of [0, 9, 18]) s.fillRect({ x: x + dx, y: 100, width: 4, height: 24 }, WHITE);
    }
    const an = analyzeOnArt(s, ink);
    expect(an!.ink.width).toBeGreaterThan(0.95 * ink.width);
    apply(s, drawnPatch(s, an!));
    let bright = 0;
    for (let y = 90; y < 135; y++) for (let x = 90; x < 325; x++) if (s.pixel(x, y).r > 60) bright++;
    expect(bright).toBe(0);
  });

  it('liseré qui touche un trait noir du dessin : il est effacé avec les lettres', () => {
    const s = new MemorySurface(W, H, { r: 210, g: 210, b: 214 });
    const ink = drawLetters(s, 120, 120, WHITE, BLACK, 5);
    // Trait du dessin de la couleur du liseré, qui passe sous les lettres, et case ouverte : rien n'est plus enfermé par le seul liseré.
    s.fillRect({ x: 0, y: 124, width: 121, height: 5 }, BLACK);
    const found = findSolidText(s.getPixels({ x: 0, y: 0, width: W, height: H }), ink);
    expect(found?.outlineColor?.r).toBeLessThan(30);
    expect(found?.outlineWidth).toBeGreaterThanOrEqual(4);
  });
});

describe('reconstruction du dessin', () => {
  it('lettres à cheval sur le bord d’une case : la gouttière et le bord droit sont rendus exactement', () => {
    const EDGE = 250;
    const s = artPage();
    s.fillRect({ x: EDGE, y: 0, width: W - EDGE, height: H }, BLACK);
    const ink = drawLetters(s, 170, 60, { r: 200, g: 40, b: 60 });
    const an = analyzeOnArt(s, ink);
    apply(s, drawnPatch(s, an!));
    let bad = 0;
    for (let y = 40; y < 160; y++) for (let x = EDGE + 1; x < W; x++) if (!same(s.pixel(x, y), BLACK, 14)) bad++;
    for (let y = 40; y < 160; y++) if (same(s.pixel(EDGE - 2, y), BLACK, 20)) bad++;
    expect(bad).toBe(0);
  });

  it('dessin à rayures : même pas et même phase de part et d’autre du trou, même collé au bord de l’image', () => {
    const w = 300;
    const h = 180;
    const stripe = (x: number, y: number): number => [40, 130, 220][Math.floor((x + y) / 14) % 3]!;
    const data = new Uint8ClampedArray(w * h * 4);
    const hole = new Uint8Array(w * h);
    for (let y = 0; y < h; y++)
      for (let x = 0; x < w; x++) {
        const v = stripe(x, y);
        data.set([v, v, v, 255], (y * w + x) * 4);
        if (x >= 80 && x < 220 && y >= 80) hole[y * w + x] = 1;
      }
    const rgb = inpaintPatches(data, w, h, hole, Uint8Array.from(hole, (v) => 1 - v), 3);
    let wrong = 0;
    for (let y = 80; y < h; y++) for (let x = 80; x < 220; x++) if (Math.abs(rgb[(y * w + x) * 3]! - stripe(x, y)) > 45) wrong++;
    expect(wrong / (140 * 100)).toBeLessThan(0.03);
  });

  it('rupture de ton : nulle sur des rayures bien prolongées, forte sur une pièce du mauvais endroit', () => {
    const s = artPage();
    const ink = drawLetters(s, 200, 60);
    const an = analyzeOnArt(s, ink)!;
    const good = drawnPatch(s, an);
    expect(toneSeam(an, good)).toBeLessThan(12);
    const rgba = Uint8ClampedArray.from(good.rgba);
    for (let i = 0; i < rgba.length; i += 4) if (rgba[i + 3]! > 0) rgba.set([245, 225, 205], i);
    expect(toneSeam(an, { rect: good.rect, rgba })).toBeGreaterThan(45);
  });
});

describe('dessin tramé (points noirs et blancs)', () => {
  it('onomatopée blanche à contour noir : effacée et redessinée en place', () => {
    const s = new MemorySurface(W, H);
    for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) if ((x >> 1) % 2 === (y >> 1) % 2) s.fillRect({ x, y, width: 1, height: 1 }, BLACK);
    const ink = drawLetters(s, 120, 110, WHITE, BLACK, 6);
    const [r] = renderShapedPage(s, [{ bbox: rel(ink), textBox: rel(ink), text: 'Boum', sourceText: 'ドン', kind: 'sfx' }]);
    expect(r?.mode).toBe('erase');
    expect(s.texts.map((t) => t.text).join('')).toBe('BOUM');
  });
});
