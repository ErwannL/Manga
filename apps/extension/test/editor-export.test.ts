import { readFileSync } from 'node:fs';
import { inflateSync } from 'node:zlib';
import { describe, expect, it } from 'vitest';
import { containsPoint } from '@manga/lettering';
import type { Pixels, PxRect, Shape, Surface } from '@manga/lettering';
import { overflowingIds, renderEditedPage } from '../src/editor/page-render.js';
import { docFromApi, updateBubble } from '../src/editor/state.js';

const FIXTURES = new URL('../../../packages/pipeline/fixtures/', import.meta.url);
interface Truth {
  width: number;
  height: number;
  expectedFr: string;
  text: string;
  bbox: { x: number; y: number; width: number; height: number };
  polygon: Array<{ x: number; y: number }>;
}
const truth = JSON.parse(readFileSync(new URL('overlay-ko-thought.json', FIXTURES), 'utf8')) as Truth;

/** Décodeur PNG minimal (8 bits, RGB ou RGBA, sans entrelacement) : suffit aux fixtures du projet. */
function decodePng(buf: Buffer): { width: number; height: number; rgba: Uint8ClampedArray } {
  const width = buf.readUInt32BE(16);
  const height = buf.readUInt32BE(20);
  const colorType = buf[25];
  const bpp = colorType === 6 ? 4 : 3;
  if (buf[24] !== 8 || (colorType !== 2 && colorType !== 6) || buf[28] !== 0) throw new Error('PNG non supporté par le test');
  const idat: Buffer[] = [];
  for (let o = 8; o < buf.length; ) {
    const len = buf.readUInt32BE(o);
    if (buf.toString('latin1', o + 4, o + 8) === 'IDAT') idat.push(buf.subarray(o + 8, o + 8 + len));
    o += len + 12;
  }
  const raw = inflateSync(Buffer.concat(idat));
  const stride = width * bpp;
  const px = Buffer.alloc(stride * height);
  for (let y = 0; y < height; y++) {
    const filter = raw[y * (stride + 1)];
    for (let i = 0; i < stride; i++) {
      const x = raw[y * (stride + 1) + 1 + i]!;
      const a = i >= bpp ? px[y * stride + i - bpp]! : 0;
      const b = y > 0 ? px[(y - 1) * stride + i]! : 0;
      const c = y > 0 && i >= bpp ? px[(y - 1) * stride + i - bpp]! : 0;
      let v: number;
      if (filter === 0) v = x;
      else if (filter === 1) v = x + a;
      else if (filter === 2) v = x + b;
      else if (filter === 3) v = x + ((a + b) >> 1);
      else {
        const p = a + b - c;
        const pa = Math.abs(p - a);
        const pb = Math.abs(p - b);
        const pc = Math.abs(p - c);
        v = x + (pa <= pb && pa <= pc ? a : pb <= pc ? b : c);
      }
      px[y * stride + i] = v & 255;
    }
  }
  const rgba = new Uint8ClampedArray(width * height * 4);
  for (let i = 0; i < width * height; i++) {
    rgba[i * 4] = px[i * bpp]!;
    rgba[i * 4 + 1] = px[i * bpp + 1]!;
    rgba[i * 4 + 2] = px[i * bpp + 2]!;
    rgba[i * 4 + 3] = bpp === 4 ? px[i * 4 + 3]! : 255;
  }
  return { width, height, rgba };
}

/**
 * Surface raster en mémoire, comme la couche de l'overlay : lit les pixels de la page d'origine, dessine
 * (remplissages et lignes de texte, en boîtes pleines d'une largeur de 0,5 em par caractère) sur un masque
 * « peint » séparé : tout ce qui est peint est ce qui serait exporté par-dessus la page.
 */
class MaskSurface implements Surface {
  readonly painted: Uint8Array;
  constructor(
    private readonly source: Uint8ClampedArray,
    readonly width: number,
    readonly height: number,
  ) {
    this.painted = new Uint8Array(width * height);
  }
  getPixels(r: PxRect): Pixels {
    const data = new Uint8ClampedArray(r.width * r.height * 4);
    for (let y = 0; y < r.height; y++) {
      const o = ((r.y + y) * this.width + r.x) * 4;
      data.set(this.source.subarray(o, o + r.width * 4), y * r.width * 4);
    }
    return { width: r.width, height: r.height, data };
  }
  fillRect(r: PxRect): void {
    for (let y = r.y; y < r.y + r.height; y++) for (let x = r.x; x < r.x + r.width; x++) this.painted[y * this.width + x] = 1;
  }
  fillShape(shape: Shape): void {
    for (let y = 0; y < this.height; y++) for (let x = 0; x < this.width; x++) if (containsPoint(shape, x + 0.5, y + 0.5)) this.painted[y * this.width + x] = 1;
  }
  useTextStyle(): void {}
  measureText(text: string, fontPx: number): number {
    return [...text].length * fontPx * 0.5;
  }
  drawText(text: string, centerX: number, top: number, fontPx: number): void {
    const w = this.measureText(text, fontPx);
    this.fillRect({ x: Math.round(centerX - w / 2), y: Math.round(top), width: Math.round(w), height: Math.round(fontPx) });
  }
}

const fixture = decodePng(readFileSync(new URL('overlay-ko-thought.png', FIXTURES)));
const rel = (p: { x: number; y: number }) => ({ x: p.x / truth.width, y: p.y / truth.height });
const apiBubble = {
  bbox: { x: truth.bbox.x / truth.width, y: truth.bbox.y / truth.height, w: truth.bbox.width / truth.width, h: truth.bbox.height / truth.height },
  polygon: truth.polygon.map(rel),
  style: 'thought' as const,
  sourceText: truth.text,
  translatedText: truth.expectedFr,
};

function inside(poly: ReadonlyArray<{ x: number; y: number }>, x: number, y: number): boolean {
  let c = false;
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
    const a = poly[i]!;
    const b = poly[j]!;
    if (a.y > y !== b.y > y && x < ((b.x - a.x) * (y - a.y)) / (b.y - a.y) + a.x) c = !c;
  }
  return c;
}

describe('export de l’éditeur (fixture bulle de pensée coréenne)', () => {
  it('rend dans le contour : aucun pixel peint hors de la bulle, coréen entièrement recouvert', () => {
    expect(fixture.width).toBe(truth.width);
    const surface = new MaskSurface(fixture.rgba, fixture.width, fixture.height);
    const doc = docFromApi([apiBubble]);
    const reports = renderEditedPage(surface, doc);

    expect(reports).toHaveLength(1);
    expect(reports[0]!.fit.fits).toBe(true);
    expect(reports[0]!.textStyle.italic).toBe(true);
    expect(overflowingIds(doc, reports).size).toBe(0);

    let painted = 0;
    let outside = 0;
    for (let y = 0; y < surface.height; y++) {
      for (let x = 0; x < surface.width; x++) {
        if (!surface.painted[y * surface.width + x]) continue;
        painted++;
        if (!inside(truth.polygon, x + 0.5, y + 0.5)) outside++;
      }
    }
    expect(painted).toBeGreaterThan(5000);
    expect(outside).toBe(0);

    // Encre d'origine (pixels sombres au cœur de la bulle, hors trait du contour) : tout est recouvert.
    const cx = truth.polygon.reduce((s, p) => s + p.x, 0) / truth.polygon.length;
    const cy = truth.polygon.reduce((s, p) => s + p.y, 0) / truth.polygon.length;
    const core = truth.polygon.map((p) => ({ x: cx + (p.x - cx) * 0.8, y: cy + (p.y - cy) * 0.8 }));
    let ink = 0;
    let uncovered = 0;
    for (let y = 0; y < fixture.height; y++) {
      for (let x = 0; x < fixture.width; x++) {
        if ((fixture.rgba[(y * fixture.width + x) * 4] ?? 255) > 90 || !inside(core, x + 0.5, y + 0.5)) continue;
        ink++;
        if (!surface.painted[y * fixture.width + x]) uncovered++;
      }
    }
    expect(ink).toBeGreaterThan(300);
    expect(uncovered).toBe(0);
  });

  it('une correction manuelle est relettrée dans la forme ; un texte trop long est signalé', () => {
    const doc = docFromApi([apiBubble]);
    const short = updateBubble(doc, 'b0', { text: 'Hein ?' });
    const shortSurface = new MaskSurface(fixture.rgba, fixture.width, fixture.height);
    const shortReports = renderEditedPage(shortSurface, short);
    expect(shortReports[0]!.text).toBe('Hein ?');
    expect(overflowingIds(short, shortReports).size).toBe(0);

    const long = updateBubble(doc, 'b0', { text: 'Je ne comprends vraiment rien à cette situation absurde et interminable, '.repeat(40) });
    const longSurface = new MaskSurface(fixture.rgba, fixture.width, fixture.height);
    const longReports = renderEditedPage(longSurface, long);
    expect(longReports[0]!.fit.fits).toBe(false);
    expect([...overflowingIds(long, longReports)]).toEqual(['b0']);

    // Une taille de police imposée trop grande est aussi signalée.
    const big = updateBubble(doc, 'b0', { fontSize: 120 });
    expect(overflowingIds(big, renderEditedPage(new MaskSurface(fixture.rgba, fixture.width, fixture.height), big)).size).toBe(1);
  });

  it('une bulle vide n’a pas de rapport, les indices restent alignés sur les bulles', () => {
    const empty = { ...apiBubble, translatedText: '  ', bbox: { x: 0, y: 0, w: 0.1, h: 0.1 }, polygon: undefined };
    const doc = docFromApi([empty, apiBubble]);
    const reports = renderEditedPage(new MaskSurface(fixture.rgba, fixture.width, fixture.height), doc);
    expect(reports.map((r) => r.index)).toEqual([1]);
    expect(overflowingIds(updateBubble(doc, 'b1', { text: 'x '.repeat(500) }), reports).size).toBe(0);
  });
});
