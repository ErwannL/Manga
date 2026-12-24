// Lot 313 : défauts d'affichage vus sur un chapitre réel en couleur (contour des petites bulles, fenêtres de statut, tailles et couleurs du
// texte d'origine, petits signes oubliés). Uniquement des images synthétiques.
import { describe, expect, it } from 'vitest';
import { cleanShapedBubbles, fitInShape, measureGlow, planShapedBubble, renderShapedPage, tokenize } from '../src/index.js';
import type { PxRect, RelBox, Rgb, ShapedBubbleSpec, ShapedReport } from '../src/index.js';
import { MemorySurface, mono } from './helpers.js';

const WHITE: Rgb = { r: 255, g: 255, b: 255 };
const BLACK: Rgb = { r: 12, g: 12, b: 14 };
const SKY: Rgb = { r: 160, g: 208, b: 255 };
const rel = (r: PxRect, s: MemorySurface): RelBox => ({ x: r.x / s.width, y: r.y / s.height, w: r.width / s.width, h: r.height / s.height });
const same = (a: Rgb, b: Rgb, tol = 24): boolean => Math.max(Math.abs(a.r - b.r), Math.abs(a.g - b.g), Math.abs(a.b - b.b)) <= tol;
const grow = (r: PxRect, m: number): PxRect => ({ x: r.x - m, y: r.y - m, width: r.width + 2 * m, height: r.height + 2 * m });

function each(r: PxRect, f: (x: number, y: number) => void): void {
  for (let y = r.y; y < r.y + r.height; y++) for (let x = r.x; x < r.x + r.width; x++) f(x, y);
}
const dot = (s: MemorySurface, x: number, y: number, c: Rgb): void => s.fillRect({ x, y, width: 1, height: 1 }, c);
const count = (s: MemorySurface, r: PxRect, c: Rgb, tol = 40): number => {
  let n = 0;
  each(r, (x, y) => (n += same(s.pixel(x, y), c, tol) ? 1 : 0));
  return n;
};
const inOval = (b: PxRect, x: number, y: number): boolean => ((x + 0.5 - b.x - b.width / 2) / (b.width / 2)) ** 2 + ((y + 0.5 - b.y - b.height / 2) / (b.height / 2)) ** 2 <= 1;

/** Bulle ovale blanche, trait noir de 3 px. */
function oval(s: MemorySurface, box: PxRect): void {
  each(box, (x, y) => {
    if (inOval(box, x, y)) dot(s, x, y, inOval(grow(box, -3), x, y) ? WHITE : BLACK);
  });
}

/** Ligne de « lettres » (un jambage et deux barres, reliés) ; renvoie son étendue. `rim` : épaisseur du liseré. */
function letters(s: MemorySurface, x: number, y: number, n: number, size: number, fill: Rgb, rim = 0, rimColor: Rgb = BLACK): PxRect {
  const t = Math.max(2, Math.round(size / 6));
  const w = Math.round(size * 0.55);
  const step = Math.round(size * 0.75) + 2 * rim;
  const strokes: PxRect[] = [];
  for (let i = 0; i < n; i++) {
    const left = x + rim + i * step;
    strokes.push({ x: left, y: y + rim, width: t, height: size }, { x: left, y: y + rim, width: w, height: t });
    if (i % 2 === 0) strokes.push({ x: left, y: y + rim + Math.round(size / 2), width: w - 2, height: t });
  }
  if (rim > 0) for (const r of strokes) s.fillRect(grow(r, rim), rimColor);
  for (const r of strokes) s.fillRect(r, fill);
  return { x, y, width: (n - 1) * step + w + 2 * rim, height: size + 2 * rim };
}

/** Dessin en couleur clair : larges bandes obliques. */
function art(w: number, h: number): MemorySurface {
  const s = new MemorySurface(w, h);
  each({ x: 0, y: 0, width: w, height: h }, (x, y) => dot(s, x, y, Math.floor((x + 2 * y) / 26) % 2 === 0 ? { r: 236, g: 170, b: 190 } : { r: 214, g: 140, b: 168 }));
  return s;
}

/** Trame de points blancs sur noir. */
function tone(w: number, h: number): MemorySurface {
  const s = new MemorySurface(w, h, BLACK);
  each({ x: 0, y: 0, width: w, height: h }, (x, y) => {
    if (x % 4 < 2 && y % 4 < 2) dot(s, x, y, WHITE);
  });
  return s;
}

const left = (l: { centerX: number; text: string }, fontPx: number): number => l.centerX - mono(l.text, fontPx) / 2;
const colorOf = (s: MemorySurface): Rgb => s.texts[0]!.color;

describe('petite bulle sur un fond en couleur', () => {
  it.each([
    ['boîte juste', 0, 0],
    ['boîte un peu décalée', 14, -16],
  ])('%s : le contour et le dessin autour ne sont pas touchés, le texte est effacé', (_name, dx, dy) => {
    const s = new MemorySurface(420, 300, SKY);
    const box: PxRect = { x: 140, y: 90, width: 132, height: 82 };
    oval(s, box);
    const text = letters(s, 178, 119, 4, 24, BLACK);
    const before = Uint8ClampedArray.from(s.data);
    const at = (r: PxRect): PxRect => ({ ...r, x: r.x + dx, y: r.y + dy });
    const [plan] = cleanShapedBubbles(s, [{ bbox: rel(at(box), s), textBox: rel(at(grow(text, 3)), s), text: 'Hein ?', sourceText: 'だれ？', kind: 'bubble', shape: 'oval', fill: '#ffffff' }]);
    expect(plan?.mode).toBe('fill');
    let changed = 0;
    each({ x: 0, y: 0, width: s.width, height: s.height }, (x, y) => {
      if (inOval(grow(box, -4), x, y)) return;
      const o = (y * s.width + x) * 4;
      if (before[o] !== s.data[o] || before[o + 2] !== s.data[o + 2]) changed++;
    });
    expect(changed).toBe(0);
    expect(count(s, grow(text, 2), BLACK)).toBe(0);
  });

  it('sur une trame, avec une boîte décalée : reste une bulle, la trame n’est pas prise pour le texte', () => {
    const s = tone(520, 340);
    const box: PxRect = { x: 110, y: 150, width: 270, height: 84 };
    oval(s, box);
    const texts = [letters(s, 160, 170, 12, 14, BLACK), letters(s, 160, 194, 14, 14, BLACK)];
    const text: PxRect = { x: 160, y: 170, width: texts[1]!.width, height: 38 };
    const at = (r: PxRect): PxRect => ({ ...r, x: r.x + Math.round(0.1 * r.width), y: r.y - Math.round(0.2 * r.height) });
    const [plan] = cleanShapedBubbles(s, [{ bbox: rel(at(box), s), textBox: rel(at(grow(text, 6)), s), text: 'Il attend.', sourceText: 'Il ne bouge plus... Il attend quelque chose.', kind: 'bubble', shape: 'oval' }]);
    expect(plan?.mode).toBe('fill');
    expect(count(s, text, BLACK)).toBe(0);
  });
});

describe('fenêtre de statut, message, lettre', () => {
  const NAVY: Rgb = { r: 18, g: 38, b: 96 };
  const PALE: Rgb = { r: 207, g: 232, b: 255 };
  const frame: PxRect = { x: 60, y: 60, width: 360, height: 170 };

  it('les retours à la ligne voulus sont gardés ; sinon ce sont des espaces', () => {
    const text = 'Nom : Nao\nForce : 12';
    expect(tokenize(text, 'fr').some((t) => t.hard)).toBe(false);
    expect(tokenize(text, 'fr', true).filter((t) => t.hard).map((t) => t.text)).toEqual(['Force\u00A0:']);
    const fit = (keepBreaks: boolean): string[] => fitInShape({ shape: { kind: 'rect', x: 0, y: 0, width: 600, height: 80 }, text, measureText: mono, maxFont: 20, lang: 'fr', keepBreaks }).lines.map((l) => l.text);
    expect(fit(true)).toHaveLength(2);
    expect(fit(false)).toHaveLength(1);
  });

  function status(spec: Partial<ShapedBubbleSpec>): { s: MemorySurface; report: ShapedReport; ink: PxRect } {
    const s = new MemorySurface(480, 300, { r: 21, g: 42, b: 113 });
    s.fillRect(frame, PALE);
    s.fillRect(grow(frame, -2), NAVY);
    const rows = [6, 14, 9].map((n, i) => letters(s, 84, 84 + i * 40, n, 20, PALE));
    const ink: PxRect = { x: 84, y: 84, width: rows[1]!.width, height: 100 };
    const [report] = renderShapedPage(s, [{ bbox: rel(frame, s), textBox: rel(ink, s), text: 'Nom : Nao\nClasse : graveur\nForce : 12', sourceText: 'NAME: NAO\nCLASS: ENGRAVER\nSTR: 12', fill: '#122660', ink: '#cfe8ff', ...spec }], { lang: 'fr' });
    return { s, report: report!, ink };
  }

  it('une ligne par élément, alignées à gauche sur le bord d’origine', () => {
    const { s, ink } = status({ kind: 'narration', shape: 'rect' });
    expect(s.texts.map((t) => t.text.replace(/\u00A0/g, ' '))).toEqual(['Nom : Nao', 'Classe : graveur', 'Force : 12']);
    for (const t of s.texts) expect(Math.abs(left(t, t.fontPx) - ink.x)).toBeLessThanOrEqual(3);
  });

  it('cadre annoncé sans forme, comme un texte libre : traduit dans le cadre, dont le trait reste entier', () => {
    const { s, report, ink } = status({ kind: 'free_text' });
    expect(report.mode).toBe('fill');
    expect(count(s, ink, PALE)).toBe(0);
    each(frame, (x, y) => {
      const edge = x < frame.x + 2 || y < frame.y + 2 || x >= frame.x + frame.width - 2 || y >= frame.y + frame.height - 2;
      if (edge) expect(same(s.pixel(x, y), PALE, 4)).toBe(true);
    });
  });

  it('message blanc sur bleu vif : reste blanc, à la taille du texte d’origine', () => {
    const s = new MemorySurface(480, 200, { r: 243, g: 244, b: 250 });
    const box: PxRect = { x: 180, y: 60, width: 260, height: 56 };
    s.fillRect(box, { r: 59, g: 130, b: 246 });
    const text = letters(s, 200, 78, 8, 20, WHITE);
    renderShapedPage(s, [{ bbox: rel(box, s), textBox: rel(text, s), text: 'bouge pas', sourceText: "don't move", kind: 'bubble', shape: 'rect', fill: '#3b82f6', ink: '#ffffff' }]);
    expect(same(colorOf(s), WHITE, 2)).toBe(true);
    expect(s.texts[0]!.fontPx).toBeLessThanOrEqual(1.4 * text.height);
    expect(Math.abs(left(s.texts[0]!, s.texts[0]!.fontPx) - text.x)).toBeLessThanOrEqual(3);
  });

  it('le fond uni d’une étiquette n’est pas un halo ; un halo faiblit en s’éloignant', () => {
    const size = 120;
    const glyph = new Uint8Array(size * size);
    each({ x: 45, y: 50, width: 30, height: 20 }, (x, y) => (glyph[y * size + x] = 1));
    const page = (level: (d: number) => number): MemorySurface => {
      const s = new MemorySurface(size, size);
      each({ x: 0, y: 0, width: size, height: size }, (x, y) => {
        const d = Math.hypot(Math.max(45 - x, 0, x - 74), Math.max(50 - y, 0, y - 69));
        const v = d === 0 ? 255 : level(d);
        dot(s, x, y, { r: v, g: v, b: v });
      });
      return s;
    };
    const radius = (s: MemorySurface): number => measureGlow(s.getPixels({ x: 0, y: 0, width: size, height: size }), glyph, 20).radius;
    expect(radius(page((d) => (d <= 14 ? 120 : 40)))).toBe(0);
    expect(radius(page((d) => 40 + Math.max(0, 120 - 9 * d)))).toBeGreaterThan(6);
  });
});

describe('texte posé sur le dessin', () => {
  const free = (s: MemorySurface, box: PxRect, more: Partial<ShapedBubbleSpec> & { text: string }): ShapedBubbleSpec => ({ bbox: rel(box, s), textBox: rel(box, s), kind: 'free_text', shape: 'none', ...more });

  it('« bulle » sans contour, serrée autour du texte : effacée lettre par lettre, sans tache blanche', () => {
    const s = art(480, 300);
    const text = letters(s, 120, 120, 9, 26, WHITE, 3);
    const spec: ShapedBubbleSpec = { ...free(s, grow(text, 2), { text: 'Mes jambes', sourceText: 'My legs..', ink: '#ffffff' }), kind: 'bubble', shape: 'oval' };
    const [report] = renderShapedPage(s, [spec]);
    expect(report?.mode).toBe('erase');
    expect(count(s, grow(text, 8), WHITE, 12)).toBe(0);
  });

  it('contour noir net : redessiné net, sans ombre floue', () => {
    const s = art(480, 300);
    const text = letters(s, 120, 120, 9, 26, WHITE, 3);
    const [report] = renderShapedPage(s, [free(s, grow(text, 2), { text: 'Ce gamin', sourceText: 'This kid', ink: '#ffffff' })]);
    expect(report?.mode).toBe('erase');
    expect(same(colorOf(s), WHITE, 16)).toBe(true);
    expect(report?.textStyle.shadowEm).toBeUndefined();
    expect(report?.textStyle.strokeEm).toBeGreaterThan(0);
    expect(same(report!.textStyle.strokeColor!, BLACK, 24)).toBe(true);
  });

  it('sur une trame : blanc cerné de noir, pas gris', () => {
    const s = tone(480, 300);
    const text = letters(s, 120, 110, 7, 20, WHITE, 3);
    const [report] = renderShapedPage(s, [free(s, grow(text, 2), { text: 'Trop lent', sourceText: 'So slow', ink: '#ffffff' })]);
    expect(report?.mode).toBe('erase');
    expect(same(colorOf(s), WHITE, 10)).toBe(true);
  });

  it('points de suspension trop petits pour être des lettres : effacés avec elles', () => {
    const s = art(480, 300);
    const text = letters(s, 120, 120, 6, 26, WHITE, 3);
    const dots = [0, 1, 2].map((i): PxRect => ({ x: text.x + text.width + 6 + i * 9, y: 144, width: 3, height: 3 }));
    for (const d of dots) s.fillRect(d, WHITE);
    const box: PxRect = { x: text.x, y: text.y, width: dots[2]!.x + 6 - text.x, height: text.height };
    renderShapedPage(s, [free(s, box, { text: 'Je crois', sourceText: 'I guess...', ink: '#ffffff' })]);
    for (const d of dots) expect(count(s, d, WHITE, 12)).toBe(0);
  });

  it('deux lignes droites décalées l’une de l’autre ne sont pas prises pour un texte penché ; une ligne vraiment penchée le reste', () => {
    const plain = (): MemorySurface => new MemorySurface(640, 240, { r: 214, g: 140, b: 168 });
    const spec = (s: MemorySurface, box: PxRect): ShapedBubbleSpec => free(s, box, { text: 'Mes jambes', sourceText: 'My legs..', ink: '#ffffff' });
    const s = plain();
    const a = letters(s, 110, 80, 4, 20, WHITE, 2);
    const b = letters(s, 190, a.y + a.height + 6, 5, 20, WHITE, 2);
    const straight = planShapedBubble(s, spec(s, { x: a.x, y: a.y, width: b.x + b.width - a.x, height: b.y + b.height - a.y }));
    expect(straight?.mode).toBe('erase');
    expect(straight?.redraw?.angle).toBe(0);
    const t = plain();
    const row = Array.from({ length: 9 }, (_v, i) => letters(t, 110 + i * 20, 80 + i * 3, 1, 20, WHITE, 2));
    const last = row[8]!;
    const tilted = planShapedBubble(t, spec(t, { x: 110, y: 80, width: last.x + last.width - 110, height: last.y + last.height - 80 }));
    expect(tilted?.redraw?.angle).toBeGreaterThan(0.1);
  });

  it('traduction plus longue : garde à peu près sa taille, sans sortir de la case ni couvrir le texte voisin', () => {
    const s = art(640, 320);
    const text = letters(s, 200, 120, 6, 24, WHITE, 3);
    const other = letters(s, 200, 190, 12, 24, WHITE, 3);
    // Cadre de la case : traits noirs à gauche et à droite.
    s.fillRect({ x: 150, y: 0, width: 4, height: 320 }, BLACK);
    s.fillRect({ x: 500, y: 0, width: 4, height: 320 }, BLACK);
    const long = 'Je ne sens plus du tout mes jambes';
    const reports = renderShapedPage(s, [free(s, text, { text: long, sourceText: 'No way', ink: '#ffffff' }), free(s, other, { text: 'Tiens bon Nao', sourceText: 'Hang in ther', ink: '#ffffff' })]);
    const first = reports.find((r) => r.index === 0)!;
    // Taille du texte d'origine dans cette police (0,5 em par caractère).
    const source = text.width / (0.5 * 'No way'.length);
    expect(first.fit.fontSize).toBeGreaterThanOrEqual(0.55 * source);
    for (const l of first.fit.lines) {
      expect(l.centerX - l.width / 2).toBeGreaterThan(154);
      expect(l.centerX + l.width / 2).toBeLessThan(500);
      expect(l.top + first.fit.fontSize).toBeLessThanOrEqual(other.y + 4);
    }
  });
});
