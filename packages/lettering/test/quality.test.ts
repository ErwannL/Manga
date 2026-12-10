import { describe, expect, it } from 'vitest';
import { cleanShapedBubbles, dilatedMask, letterShapedBubbles, renderShapedPage, textLookFor } from '../src/index.js';
import type { PxRect, RelBox, Rgb, ShapedBubbleSpec } from '../src/index.js';
import { MemorySurface } from './helpers.js';

const rel = (r: PxRect, w: number, h: number): RelBox => ({ x: r.x / w, y: r.y / h, w: r.width / w, h: r.height / h });

/** « Glyphes » synthétiques : traits épais pseudo-aléatoires (déterministes) dans un rectangle. */
function glyphs(s: MemorySurface, r: PxRect, ink: Rgb): void {
  let seed = 7;
  const rnd = (): number => ((seed = (seed * 1103515245 + 12345) & 0x7fffffff) / 0x7fffffff);
  const rows = Math.max(1, Math.floor(r.height / 14));
  for (let row = 0; row < rows; row++) {
    for (let x = r.x; x < r.x + r.width - 8; x += 10) {
      if (rnd() < 0.15) continue;
      const h = 6 + Math.floor(rnd() * (r.height / rows - 6));
      s.fillRect({ x, y: r.y + row * (r.height / rows) | 0, width: 3 + Math.floor(rnd() * 5), height: Math.max(4, h) }, ink);
    }
  }
}

/** Pixels de `rect` qui s'écartent de plus de `tol` de `expected(x, y)`. */
function residue(s: MemorySurface, rect: PxRect, expected: (x: number, y: number) => Rgb, tol = 24): number {
  let n = 0;
  for (let y = rect.y; y < rect.y + rect.height; y++)
    for (let x = rect.x; x < rect.x + rect.width; x++) {
      const p = s.pixel(x, y);
      const e = expected(x, y);
      if (Math.max(Math.abs(p.r - e.r), Math.abs(p.g - e.g), Math.abs(p.b - e.b)) > tol) n++;
    }
  return n;
}

const WHITE: Rgb = { r: 255, g: 255, b: 255 };
const ellipseFill = (s: MemorySurface, box: PxRect, c: Rgb): void => {
  for (let y = box.y; y < box.y + box.height; y++)
    for (let x = box.x; x < box.x + box.width; x++) {
      const dx = (x + 0.5 - (box.x + box.width / 2)) / (box.width / 2);
      const dy = (y + 0.5 - (box.y + box.height / 2)) / (box.height / 2);
      if (dx * dx + dy * dy <= 1) s.fillRect({ x, y, width: 1, height: 1 }, c);
    }
};

/** Bulle ovale à contour sombre de 3 px, remplie de blanc, avec des glyphes dans `textRect`. */
const outlined = (s: MemorySurface, box: PxRect, textRect: PxRect): void => {
  ellipseFill(s, box, { r: 15, g: 15, b: 15 });
  ellipseFill(s, { x: box.x + 3, y: box.y + 3, width: box.width - 6, height: box.height - 6 }, WHITE);
  glyphs(s, textRect, { r: 10, g: 10, b: 10 });
};

describe('nettoyage : masque de texte dilaté (aucun résidu)', () => {
  it('bulle : la boîte du modèle est trop courte (jambages dehors), aucun pixel d’encre ne reste dans le masque dilaté', () => {
    const W = 400;
    const H = 300;
    const s = new MemorySurface(W, H, { r: 90, g: 120, b: 200 });
    const bubble: PxRect = { x: 40, y: 40, width: 320, height: 220 };
    ellipseFill(s, bubble, WHITE);
    const real: PxRect = { x: 110, y: 105, width: 180, height: 90 };
    glyphs(s, real, { r: 10, g: 10, b: 10 });
    // Boîte serrée du modèle : rognée de ~8 % de chaque côté (jambages et fin des lignes dépassent).
    const model: PxRect = { x: real.x + 12, y: real.y + 7, width: real.width - 24, height: real.height - 14 };
    const spec: ShapedBubbleSpec = { bbox: rel(bubble, W, H), textBox: rel(model, W, H), text: 'Salut', kind: 'bubble', shape: 'oval' };
    const [plan] = cleanShapedBubbles(s, [spec]);
    expect(plan?.mode).toBe('fill');
    // Le nettoyage part des pixels : le texte réel est effacé malgré la boîte rognée.
    expect(plan?.interior).toBe('closed');
    expect(residue(s, real, () => WHITE)).toBe(0);
    // Le fond de la page et le contour de la bulle ne sont pas touchés.
    expect(s.pixel(5, 5)).toEqual({ r: 90, g: 120, b: 200 });
  });

  it('bulle sans boîte serrée (anciens résultats) : l’étendue du texte est déduite des pixels, aucun résidu', () => {
    const W = 400;
    const H = 300;
    const s = new MemorySurface(W, H, { r: 200, g: 200, b: 200 });
    const bubble: PxRect = { x: 30, y: 30, width: 340, height: 240 };
    ellipseFill(s, bubble, { r: 255, g: 245, b: 200 });
    const real: PxRect = { x: 100, y: 90, width: 200, height: 110 };
    glyphs(s, real, { r: 20, g: 20, b: 20 });
    const cleaned = cleanShapedBubbles(s, [{ bbox: rel(bubble, W, H), text: 'x' }]);
    expect(residue(s, real, () => ({ r: 255, g: 245, b: 200 }))).toBe(0);
    expect(cleaned[0]?.background).toEqual({ r: 255, g: 245, b: 200 });
  });

  it('narration sans bulle sur ciel dégradé : le fond se prolonge (pas de rectangle sombre), aucun résidu, bords adoucis', () => {
    const W = 500;
    const H = 400;
    const sky = (_x: number, y: number): Rgb => ({ r: 90 + Math.round((y / H) * 90), g: 8, b: 14 });
    const s = new MemorySurface(W, H);
    for (let y = 0; y < H; y++) s.fillRect({ x: 0, y, width: W, height: 1 }, sky(0, y));
    const real: PxRect = { x: 60, y: 150, width: 380, height: 46 };
    glyphs(s, real, { r: 250, g: 250, b: 250 });
    const model: PxRect = { x: real.x + 6, y: real.y + 3, width: real.width - 12, height: real.height - 6 };
    const [plan] = cleanShapedBubbles(s, [{ bbox: rel(model, W, H), textBox: rel(model, W, H), text: 'x', style: 'narration', kind: 'narration', shape: 'none' }]);
    expect(plan?.mode).toBe('erase');
    // Plus d'encre, et le dégradé est restitué à quelques niveaux près (pas d'aplat sombre).
    expect(residue(s, real, sky, 24)).toBe(0);
    // Hors masque, loin du bord : intact.
    expect(s.pixel(10, 10)).toEqual(sky(10, 10));
  });

  it('texte libre sur fond quasi uni : effacé en aplat, avec un bord adouci hors du masque', () => {
    const W = 300;
    const H = 200;
    const bg: Rgb = { r: 150, g: 40, b: 40 };
    const s = new MemorySurface(W, H, bg);
    const real: PxRect = { x: 80, y: 80, width: 120, height: 36 };
    glyphs(s, real, { r: 250, g: 250, b: 250 });
    const [plan] = cleanShapedBubbles(s, [{ bbox: rel(real, W, H), textBox: rel(real, W, H), text: 'x', kind: 'free_text', shape: 'none' }]);
    expect(plan?.mode).toBe('erase');
    expect(residue(s, real, () => bg, 4)).toBe(0);
  });
});

describe('onomatopée et texte libre sur dessin : politique par défaut = légende', () => {
  const W = 400;
  const H = 296;
  /** Fond chargé : damier à fort contraste (ni uni, ni dégradé). */
  function busy(): MemorySurface {
    const s = new MemorySurface(W, H);
    for (let y = 0; y < H; y += 8)
      for (let x = 0; x < W; x += 8) s.fillRect({ x, y, width: 8, height: 8 }, (x + y) % 16 === 0 ? { r: 200, g: 30, b: 30 } : { r: 40, g: 20, b: 90 });
    return s;
  }
  const real: PxRect = { x: 100, y: 100, width: 200, height: 70 };

  it('garde l’original intact et écrit la traduction en petite légende à côté', () => {
    const s = busy();
    glyphs(s, real, { r: 255, g: 255, b: 255 });
    const before = Uint8ClampedArray.from(s.data);
    const reports = renderShapedPage(s, [{ bbox: rel(real, W, H), textBox: rel(real, W, H), text: 'Haa…', kind: 'sfx' }]);
    expect(reports[0]?.mode).toBe('caption');
    expect(s.texts.map((t) => t.text).join(' ')).toBe('HAA…');
    // Aucun pixel de la page n'a été repeint (le test n'écrit pas de texte dans les pixels).
    expect(Array.from(s.data)).toEqual(Array.from(before));
    // La légende est hors du texte d'origine, dans l'image, avec contour.
    const cap = reports[0]!.captionRect!;
    expect(cap.y >= real.y + real.height || cap.y + cap.height <= real.y || cap.x >= real.x + real.width || cap.x + cap.width <= real.x).toBe(true);
    expect(cap.x).toBeGreaterThanOrEqual(0);
    expect(cap.y + cap.height).toBeLessThanOrEqual(H);
    expect(reports[0]?.textStyle.strokeEm).toBeGreaterThan(0);
    // Légende de taille raisonnable par rapport au texte d'origine.
    expect(s.texts[0]!.fontPx).toBeLessThanOrEqual(real.height);
  });

  it('politique « erase » : efface par prolongement du fond et lettre sur place', () => {
    const s = busy();
    glyphs(s, real, { r: 255, g: 255, b: 255 });
    const reports = renderShapedPage(s, [{ bbox: rel(real, W, H), textBox: rel(real, W, H), text: 'Haa…', kind: 'sfx' }], { sfxPolicy: 'erase' });
    expect(reports[0]?.mode).toBe('erase');
  });
});

describe('lettrage : taille, forme, voix', () => {
  const W = 500;
  const H = 400;

  it('narration en bandeau : police grande par rapport à la boîte (une ligne qui occupe la hauteur utile)', () => {
    const s = new MemorySurface(W, H, { r: 240, g: 230, b: 200 });
    const box: PxRect = { x: 40, y: 60, width: 420, height: 60 };
    const reports = renderShapedPage(s, [{ bbox: rel(box, W, H), textBox: rel(box, W, H), text: 'Tout ce que je vois est rouge', kind: 'narration', shape: 'rect' }]);
    const fit = reports[0]!.fit;
    expect(fit.fits).toBe(true);
    expect(fit.fontSize).toBeGreaterThanOrEqual(box.height * 0.3);
    expect(fit.lines.length).toBeLessThanOrEqual(2);
  });

  it('bulle ovale : chaque ligne tient dans l’ellipse (pas de débordement)', () => {
    const s = new MemorySurface(W, H, { r: 90, g: 120, b: 200 });
    const box: PxRect = { x: 100, y: 80, width: 300, height: 200 };
    outlined(s, box, { x: 150, y: 140, width: 200, height: 80 });
    const r = renderShapedPage(s, [
      { bbox: rel(box, W, H), textBox: rel({ x: 150, y: 140, width: 200, height: 80 }, W, H), text: 'Je ne pensais pas que tu viendrais jusqu’ici, vraiment pas.', kind: 'bubble', shape: 'oval' },
    ])[0]!;
    const cx = box.x + box.width / 2;
    const cy = box.y + box.height / 2;
    for (const line of r.fit.lines) {
      for (const x of [line.centerX - line.width / 2, line.centerX + line.width / 2])
        for (const y of [line.top, line.top + r.fit.fontSize]) {
          const dx = (x - cx) / (box.width / 2);
          const dy = (y - cy) / (box.height / 2);
          expect(dx * dx + dy * dy).toBeLessThanOrEqual(1);
        }
    }
  });

  it('voix démoniaque : bulle noire conservée, texte blanc, police lourde en capitales avec contour', () => {
    const s = new MemorySurface(W, H, { r: 120, g: 160, b: 120 });
    const box: PxRect = { x: 80, y: 80, width: 340, height: 160 };
    ellipseFill(s, box, { r: 10, g: 10, b: 10 });
    glyphs(s, { x: 140, y: 130, width: 220, height: 60 }, { r: 240, g: 240, b: 240 });
    const r = renderShapedPage(s, [
      { bbox: rel(box, W, H), textBox: rel({ x: 140, y: 130, width: 220, height: 60 }, W, H), text: 'Tu es à moi', kind: 'bubble', shape: 'jagged', voice: 'demonic' },
    ])[0]!;
    expect(r.background).toEqual({ r: 10, g: 10, b: 10 });
    expect(s.texts[0]?.color).toEqual({ r: 255, g: 255, b: 255 });
    expect(s.texts.map((t) => t.text).join(' ')).toBe('TU ES À MOI');
    expect(r.textStyle.family).toBe('display');
    expect(r.textStyle.strokeEm).toBeGreaterThan(0);
  });

  it('voix robotique : chasse fixe ; murmure : italique et plus petit que le dialogue ; cri : plus grand', () => {
    expect(textLookFor({ voice: 'robotic' }).style.family).toBe('mono');
    expect(textLookFor({ voice: 'whisper' }).style).toMatchObject({ italic: true, bold: false });
    expect(textLookFor({ voice: 'whisper' }).sizeFactor).toBeLessThan(textLookFor({ voice: 'normal' }).sizeFactor);
    expect(textLookFor({ voice: 'shout' }).sizeFactor).toBeGreaterThan(textLookFor({ voice: 'normal' }).sizeFactor);
    expect(textLookFor({ voice: 'shout' }).style.bold || textLookFor({ voice: 'shout' }).style.family === 'display').toBe(true);
    expect(textLookFor({ voice: 'thought' }).style.italic).toBe(true);
    // Mêmes boîte et texte : le murmure est lettré plus petit que le dialogue, le cri plus gros.
    const sizeOf = (voice: 'normal' | 'whisper' | 'shout'): number => {
      const s = new MemorySurface(W, H, { r: 90, g: 120, b: 200 });
      const box: PxRect = { x: 100, y: 100, width: 300, height: 200 };
      outlined(s, box, { x: 160, y: 170, width: 180, height: 50 });
      return renderShapedPage(s, [{ bbox: rel(box, W, H), textBox: rel({ x: 160, y: 170, width: 180, height: 50 }, W, H), text: 'Oui', kind: 'bubble', shape: 'oval', voice }])[0]!.fit.fontSize;
    };
    expect(sizeOf('whisper')).toBeLessThan(sizeOf('normal'));
    expect(sizeOf('shout')).toBeGreaterThanOrEqual(sizeOf('normal'));
  });

  it('une bulle non traduite (texte vide) n’est ni lettrée ni nettoyée par le lettrage seul', () => {
    const s = new MemorySurface(W, H);
    expect(letterShapedBubbles(s, [{ bbox: { x: 0.1, y: 0.1, w: 0.5, h: 0.3 }, text: '  ' }])).toHaveLength(0);
  });

  it('le masque dilaté dépasse la boîte serrée de ~18 % + 3 px et reste dans l’image', () => {
    const r = dilatedMask({ x: 10, y: 10, width: 100, height: 50 }, 130, 80);
    expect(r.x).toBe(0);
    expect(r.y).toBe(0);
    expect(r.width).toBeLessThanOrEqual(130);
    const inner = dilatedMask({ x: 100, y: 100, width: 100, height: 50 }, 600, 600);
    expect(inner.width).toBe(100 + 2 * (Math.round(0.18 * 50) + 3));
  });
});
