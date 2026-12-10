import { describe, expect, it } from 'vitest';
import {
  applyCase,
  chordAt,
  containsPoint,
  fitInShape,
  insetShape,
  renderShapedPage,
  shapeFromBubble,
  textStyleFor,
  tokenize,
} from '../src/index.js';
import type { PlacedLine, Shape, TextStyle } from '../src/index.js';
import { MemorySurface } from './helpers.js';

/** 0,5 em par caractère, comme `MemorySurface`. */
const mono = (text: string, px: number): number => [...text].length * px * 0.5;

/** Contour hérissé : ellipse dont le rayon alterne entre 100 % et 88 % (36 picots), comme une bulle de pensée coréenne. */
function spiky(cx: number, cy: number, rx: number, ry: number, n = 36): Shape {
  const points = Array.from({ length: n * 2 }, (_, i) => {
    const a = (i / (n * 2)) * Math.PI * 2;
    const k = i % 2 === 0 ? 1 : 0.88;
    return { x: cx + Math.cos(a) * rx * k, y: cy + Math.sin(a) * ry * k };
  });
  return { kind: 'polygon', points };
}

/** Aucun coin du rectangle [centerX ± width/2] x [top, top + fontSize] ne sort de la forme. */
function glyphsInside(shape: Shape, lines: readonly PlacedLine[], fontSize: number): boolean {
  return lines.every((l) =>
    [l.centerX - l.width / 2, l.centerX + l.width / 2].every((x) =>
      [l.top, l.top + fontSize].every((y) => containsPoint(shape, x, y)),
    ),
  );
}

describe('tokenize', () => {
  it('coupe aux espaces et après les traits d’union, jamais à l’espace insécable', () => {
    expect(tokenize('peut-être  bon !\nOui').map((t) => [t.text, t.glue])).toEqual([
      ['peut-', false],
      ['être', true],
      ['bon !', false],
      ['Oui', false],
    ]);
    expect(tokenize('   ')).toEqual([]);
  });
});

describe('formes', () => {
  it('ellipse inscrite quand il n’y a que la bbox, rectangle pour la narration, polygone si le contour est fourni', () => {
    const bbox = { x: 0.1, y: 0.2, w: 0.5, h: 0.25 };
    expect(shapeFromBubble(bbox, undefined, 'speech', 1000, 2000)).toEqual({ kind: 'ellipse', cx: 350, cy: 650, rx: 250, ry: 250 });
    expect(shapeFromBubble(bbox, undefined, 'narration', 1000, 2000)).toEqual({ kind: 'rect', x: 100, y: 400, width: 500, height: 500 });
    const poly = shapeFromBubble(bbox, [{ x: 0.1, y: 0.2 }, { x: 0.6, y: 0.2 }, { x: 0.35, y: 0.45 }], 'thought', 1000, 2000);
    expect(poly?.kind).toBe('polygon');
    expect(shapeFromBubble({ x: 0, y: 0, w: 0, h: 0 }, undefined, undefined, 100, 100)).toBeUndefined();
  });

  it('corde d’une ellipse : plus étroite aux extrémités de la bande', () => {
    const e: Shape = { kind: 'ellipse', cx: 100, cy: 50, rx: 100, ry: 50 };
    const mid = chordAt(e, 45, 55)!;
    const high = chordAt(e, 5, 15)!;
    expect(mid.right - mid.left).toBeGreaterThan(high.right - high.left);
    expect(chordAt(e, -10, 5)).toBeUndefined();
  });

  it('réduit une forme de sa marge', () => {
    expect(insetShape({ kind: 'ellipse', cx: 0, cy: 0, rx: 50, ry: 30 }, 10)).toEqual({ kind: 'ellipse', cx: 0, cy: 0, rx: 40, ry: 20 });
    const small = insetShape(spiky(100, 50, 100, 50), 10);
    expect(containsPoint(small, 100, 50)).toBe(true);
    expect(containsPoint(small, 195, 50)).toBe(false);
  });
});

describe('fitInShape : zéro débordement', () => {
  const shapes: Array<[string, Shape]> = [
    ['ellipse large', { kind: 'ellipse', cx: 200, cy: 100, rx: 165, ry: 85 }],
    ['ellipse haute', { kind: 'ellipse', cx: 80, cy: 150, rx: 60, ry: 130 }],
    ['cercle', { kind: 'ellipse', cx: 100, cy: 100, rx: 90, ry: 90 }],
    ['rectangle', { kind: 'rect', x: 10, y: 10, width: 300, height: 60 }],
    ['contour hérissé', spiky(200, 100, 165, 85)],
  ];
  const texts = [
    'Ça sent pas bon, ça…',
    'Quoi ?!',
    'Oui.',
    "Attends… tu veux dire qu'il savait tout depuis le début, et qu'il ne m'a rien dit ?",
    'Peut-être qu’on devrait y retourner demain matin, quand il fera jour — non ?',
    'Extraordinairement incompréhensible',
  ];

  for (const [name, shape] of shapes) {
    it(`aucun glyphe hors de la forme : ${name}`, () => {
      for (const text of texts) {
        const fit = fitInShape({ shape, text, measureText: mono });
        expect(fit.fits, text).toBe(true);
        expect(fit.lines.length).toBeGreaterThan(0);
        expect(glyphsInside(shape, fit.lines, fit.fontSize), text).toBe(true);
        // Aucun mot coupé : les lignes recomposées redonnent le texte.
        expect(fit.lines.map((l) => l.text).join(' ').replace(/- /g, '-')).toBe(text.replace(/\s+/g, ' '));
      }
    });
  }

  it('choisit la plus grande taille qui tient (recherche dichotomique) : un texte plus long donne une police plus petite', () => {
    const shape: Shape = { kind: 'ellipse', cx: 200, cy: 100, rx: 165, ry: 85 };
    const short = fitInShape({ shape, text: 'Oui', measureText: mono });
    const medium = fitInShape({ shape, text: 'Ça sent pas bon, ça…', measureText: mono });
    const long = fitInShape({ shape, text: texts[3]!, measureText: mono });
    expect(short.fontSize).toBeGreaterThanOrEqual(medium.fontSize);
    expect(medium.fontSize).toBeGreaterThan(long.fontSize);
    // Maximal : un pixel de plus ne tient plus.
    const bigger = fitInShape({ shape, text: texts[3]!, measureText: mono, fontSize: long.fontSize + 1 });
    expect(bigger.fits).toBe(false);
  });

  it('centre le bloc verticalement et chaque ligne horizontalement dans la forme', () => {
    const shape: Shape = { kind: 'ellipse', cx: 200, cy: 100, rx: 165, ry: 85 };
    const fit = fitInShape({ shape, text: 'Ça sent pas bon, ça… vraiment pas', measureText: mono });
    expect(fit.lines.length).toBeGreaterThan(1);
    const first = fit.lines[0]!;
    const last = fit.lines[fit.lines.length - 1]!;
    const topGap = first.top - 15;
    const bottomGap = 185 - (last.top + fit.fontSize);
    expect(Math.abs(topGap - bottomGap)).toBeLessThanOrEqual(fit.lineHeightPx);
    for (const l of fit.lines) expect(l.centerX).toBeCloseTo(200, 5);
  });

  it('coupe aux traits d’union et reste équilibré (pas de dernière ligne réduite à « … »)', () => {
    const shape: Shape = { kind: 'rect', x: 0, y: 0, width: 130, height: 120 };
    const fit = fitInShape({ shape, text: 'Peut-être que tu as raison, ça…', measureText: mono, fontSize: 20 });
    expect(fit.fits).toBe(true);
    expect(fit.lines.map((l) => l.text)).not.toContain('…');
    for (const l of fit.lines) expect(l.width).toBeLessThanOrEqual(130);
    const withHyphen = fitInShape({ shape: { kind: 'rect', x: 0, y: 0, width: 40, height: 100 }, text: 'peut-être', measureText: mono, fontSize: 12 });
    expect(withHyphen.lines.map((l) => l.text)).toEqual(['peut-', 'être']);
  });

  it('signale fits=false (sans lever) si même la plus petite taille ne tient pas', () => {
    const shape: Shape = { kind: 'ellipse', cx: 20, cy: 20, rx: 20, ry: 10 };
    const fit = fitInShape({ shape, text: texts[3]!, measureText: mono });
    expect(fit.fits).toBe(false);
    expect(fit.lines.length).toBeGreaterThan(0);
  });
});

describe('style de bulle', () => {
  it('casse naturelle par défaut, capitales seulement pour cri et onomatopée', () => {
    expect(applyCase('Ça sent pas bon, ça…', 'speech')).toBe('Ça sent pas bon, ça…');
    expect(applyCase('Ça sent pas bon, ça…', 'thought')).toBe('Ça sent pas bon, ça…');
    expect(applyCase('Ça sent pas bon, ça…', undefined)).toBe('Ça sent pas bon, ça…');
    expect(applyCase('Boum !', 'sfx')).toBe('BOUM !');
    expect(applyCase('Écoute', 'shout')).toBe('ÉCOUTE');
  });

  it('italique pour la pensée, police d’affichage pour cris et onomatopées', () => {
    expect(textStyleFor('thought')).toEqual({ family: 'comic', bold: true, italic: true });
    expect(textStyleFor('speech')).toEqual({ family: 'comic', bold: true, italic: false });
    expect(textStyleFor('shout').family).toBe('display');
    expect(textStyleFor('sfx').family).toBe('display');
  });
});

describe('renderShapedPage', () => {
  /** MemorySurface qui sait remplir une forme et mémorise le style de texte demandé. */
  class ShapeSurface extends MemorySurface {
    styles: TextStyle[] = [];
    override useTextStyle(style: TextStyle): void {
      this.styles.push(style);
    }
    fillShape(shape: Shape, c: { r: number; g: number; b: number }): void {
      for (let y = 0; y < this.height; y++) {
        for (let x = 0; x < this.width; x++) if (containsPoint(shape, x + 0.5, y + 0.5)) this.fillRect({ x, y, width: 1, height: 1 }, c);
      }
    }
  }

  it('efface dans la forme (pas de rectangle qui déborde) avec la couleur de fond de la bulle, puis lettre sans déborder', () => {
    const surface = new ShapeSurface(400, 200, { r: 200, g: 200, b: 200 });
    const bubble = spiky(200, 100, 165, 85);
    surface.fillShape(bubble, { r: 255, g: 255, b: 255 });
    // « texte d'origine » : encre noire au centre de la bulle.
    surface.fillRect({ x: 150, y: 90, width: 100, height: 20 }, { r: 0, g: 0, b: 0 });
    const pts = bubble.kind === 'polygon' ? bubble.points : [];
    const rel = pts.map((p) => ({ x: p.x / 400, y: p.y / 200 }));

    const reports = renderShapedPage(surface, [
      { bbox: { x: 35 / 400, y: 15 / 200, w: 330 / 400, h: 170 / 200 }, polygon: rel, text: 'Ça sent pas bon, ça…', style: 'thought' },
    ]);

    expect(reports).toHaveLength(1);
    const report = reports[0]!;
    expect(report.background).toEqual({ r: 255, g: 255, b: 255 });
    expect(report.fit.fits).toBe(true);
    expect(report.textStyle.italic).toBe(true);
    expect(surface.styles.at(-1)).toEqual({ family: 'comic', bold: true, italic: true });
    // Les coins de la bbox (hors bulle) gardent le fond de la case : pas de rectangle opaque.
    expect(surface.pixel(40, 20)).toEqual({ r: 200, g: 200, b: 200 });
    expect(surface.pixel(360, 180)).toEqual({ r: 200, g: 200, b: 200 });
    // L'encre d'origine est effacée.
    expect(surface.pixel(160, 100)).toEqual({ r: 255, g: 255, b: 255 });
    // Le texte dessiné est dans la forme, avec la casse naturelle.
    expect(surface.texts.map((t) => t.text).join(' ')).toBe('Ça sent pas bon, ça…');
    const lines: PlacedLine[] = report.fit.lines;
    expect(glyphsInside(bubble, lines, report.fit.fontSize)).toBe(true);
  });

  it('met cris et onomatopées en capitales et ignore les bulles vides', () => {
    const surface = new ShapeSurface(300, 200);
    const reports = renderShapedPage(surface, [
      { bbox: { x: 0.1, y: 0.1, w: 0.8, h: 0.4 }, text: 'boum !', style: 'sfx' },
      { bbox: { x: 0.1, y: 0.6, w: 0.8, h: 0.3 }, text: '   ' },
      { bbox: { x: 0, y: 0, w: 0, h: 0 }, text: 'x' },
    ]);
    expect(reports).toHaveLength(1);
    expect(surface.texts.map((t) => t.text).join(' ')).toBe('BOUM !');
  });
});
