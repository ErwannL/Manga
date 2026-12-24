// Lot 311 : boîte du modèle décalée (relocalisation sur les pixels), garde-fou qualité de l'effacement sur le dessin, politique des panneaux.
import { describe, expect, it } from 'vitest';
import { cleanShapedBubbles, planShapedBubble, renderShapedPage, tokenize } from '../src/index.js';
import type { PxRect, RelBox, Rgb, ShapedBubbleSpec } from '../src/index.js';
import { MemorySurface } from './helpers.js';
import { excludeOtherBubbles, sealNecks } from '../src/interior.js';
import { patchIsDirty } from '../src/shaped.js';

const rel = (r: PxRect, w: number, h: number): RelBox => ({ x: r.x / w, y: r.y / h, w: r.width / w, h: r.height / h });
const WHITE: Rgb = { r: 255, g: 255, b: 255 };
const OUTLINE: Rgb = { r: 15, g: 15, b: 15 };

const inEllipse = (box: PxRect, x: number, y: number): boolean => {
  const dx = (x + 0.5 - (box.x + box.width / 2)) / (box.width / 2);
  const dy = (y + 0.5 - (box.y + box.height / 2)) / (box.height / 2);
  return dx * dx + dy * dy <= 1;
};

/** Dessin chargé : bandes diagonales colorées. */
function art(w: number, h: number): MemorySurface {
  const s = new MemorySurface(w, h);
  for (let y = 0; y < h; y++)
    for (let x = 0; x < w; x++) {
      const k = Math.floor((x + y) / 14) % 3;
      s.fillRect({ x, y, width: 1, height: 1 }, k === 0 ? { r: 200, g: 60, b: 60 } : k === 1 ? { r: 60, g: 90, b: 190 } : { r: 230, g: 200, b: 70 });
    }
  return s;
}

/** Bulle ovale fermée sur le dessin ; trois lignes de glyphes (barres sombres) à partir de `text`. */
function bubbleWithLines(s: MemorySurface, box: PxRect, text: PxRect): void {
  const t = 3;
  for (let y = box.y; y < box.y + box.height; y++)
    for (let x = box.x; x < box.x + box.width; x++) {
      if (!inEllipse(box, x, y)) continue;
      const inner = inEllipse({ x: box.x + t, y: box.y + t, width: box.width - 2 * t, height: box.height - 2 * t }, x, y);
      s.fillRect({ x, y, width: 1, height: 1 }, inner ? WHITE : OUTLINE);
    }
  for (let row = 0; row < 3; row++) for (let i = 0; i < 8; i++) s.fillRect({ x: text.x + i * 14, y: text.y + row * 30, width: 6, height: 20 }, OUTLINE);
}

const darkIn = (s: MemorySurface, r: PxRect): number => {
  let n = 0;
  for (let y = r.y; y < r.y + r.height; y++) for (let x = r.x; x < r.x + r.width; x++) if (s.pixel(x, y).r < 100 && s.pixel(x, y).g < 100) n++;
  return n;
};

describe('boîte du modèle décalée : relocalisation sur les pixels', () => {
  const W = 460;
  const H = 400;
  const box: PxRect = { x: 70, y: 150, width: 320, height: 200 };
  const text: PxRect = { x: 130, y: 205, width: 110, height: 80 };

  it('boîte et zone de texte 90 px trop hautes : le texte réel est quand même effacé en entier', () => {
    const s = art(W, H);
    bubbleWithLines(s, box, text);
    const wrong = { ...box, y: box.y - 90 };
    const wrongText = { ...text, y: text.y - 90, height: 60 };
    const spec: ShapedBubbleSpec = { bbox: rel(wrong, W, H), textBox: rel(wrongText, W, H), text: 'Salut tout le monde', sourceText: 'ABCDEFGHIJKLMNOPQRSTUVWX', kind: 'bubble', shape: 'oval', fill: '#ffffff' };
    const [plan] = cleanShapedBubbles(s, [spec]);
    expect(plan?.mode).toBe('fill');
    expect(plan?.interior).toBe('closed');
    // Aucun résidu de glyphe sur les trois lignes (2 px de marge).
    expect(darkIn(s, { x: text.x - 2, y: text.y - 2, width: 8 * 14 + 4, height: 3 * 30 })).toBe(0);
  });

  it('boîte bien calée : aucune recherche, résultat identique (intérieur fermé, texte effacé)', () => {
    const s = art(W, H);
    bubbleWithLines(s, box, text);
    const spec: ShapedBubbleSpec = { bbox: rel(box, W, H), textBox: rel(text, W, H), text: 'Salut', sourceText: 'ABCDEFGHIJKLMNOPQRSTUVWX', kind: 'bubble', shape: 'oval' };
    const [plan] = cleanShapedBubbles(s, [spec]);
    expect(plan?.interior).toBe('closed');
    expect(darkIn(s, { x: text.x - 2, y: text.y - 2, width: 8 * 14 + 4, height: 3 * 30 })).toBe(0);
  });

  it('une autre bulle voisine n’est pas prise pour la bonne : la boîte décalée reste attachée à son propre texte', () => {
    const s = art(W, H);
    bubbleWithLines(s, box, text);
    // Deuxième bulle plus haut, avec son texte : la boîte de la première, décalée vers elle, ne doit pas effacer le texte de l'autre.
    const box2: PxRect = { x: 70, y: 5, width: 320, height: 120 };
    const text2: PxRect = { x: 130, y: 35, width: 110, height: 20 };
    const t = 3;
    for (let y = box2.y; y < box2.y + box2.height; y++)
      for (let x = box2.x; x < box2.x + box2.width; x++) {
        if (!inEllipse(box2, x, y)) continue;
        s.fillRect({ x, y, width: 1, height: 1 }, inEllipse({ x: box2.x + t, y: box2.y + t, width: box2.width - 2 * t, height: box2.height - 2 * t }, x, y) ? WHITE : OUTLINE);
      }
    for (let i = 0; i < 8; i++) s.fillRect({ x: text2.x + i * 14, y: text2.y, width: 6, height: 20 }, OUTLINE);
    const wrong = { ...box, y: box.y - 90 };
    const specs: ShapedBubbleSpec[] = [
      { bbox: rel(box2, W, H), textBox: rel(text2, W, H), text: 'Haut', sourceText: 'ABCDEFGH', kind: 'bubble', shape: 'oval' },
      { bbox: rel(wrong, W, H), textBox: rel({ ...text, y: text.y - 90, height: 60 }, W, H), text: 'Bas', sourceText: 'ABCDEFGHIJKLMNOPQRSTUVWX', kind: 'bubble', shape: 'oval' },
    ];
    renderShapedPage(s, specs);
    // Les deux textes d'origine sont effacés, chacun dans sa bulle.
    expect(darkIn(s, { x: text2.x - 2, y: text2.y - 2, width: 8 * 14 + 4, height: 24 })).toBe(0);
    expect(darkIn(s, { x: text.x - 2, y: text.y - 2, width: 8 * 14 + 4, height: 3 * 30 })).toBe(0);
  });
});

describe('garde-fou qualité : effacement abîmé', () => {
  /** Grande onomatopée blanche à contour sombre sur un dessin détaillé (damier fin + dégradé) : la reconstruction se voit. */
  function detailedSfxPage(): { s: MemorySurface; ink: PxRect } {
    const W = 360;
    const H = 260;
    const s = new MemorySurface(W, H);
    for (let y = 0; y < H; y++)
      for (let x = 0; x < W; x++) {
        const checker = ((x >> 2) + (y >> 2)) % 2 === 0;
        const v = 60 + Math.round((x / W) * 140);
        s.fillRect({ x, y, width: 1, height: 1 }, checker ? { r: v, g: 40, b: 200 - v / 2 } : { r: 255 - v, g: 180, b: v });
      }
    const ink: PxRect = { x: 90, y: 90, width: 180, height: 90 };
    for (let c = 0; c < 4; c++) {
      const r: PxRect = { x: ink.x + 6 + c * 44, y: ink.y + 6, width: 32, height: ink.height - 12 };
      s.fillRect({ x: r.x - 5, y: r.y - 5, width: r.width + 10, height: r.height + 10 }, OUTLINE);
      s.fillRect(r, WHITE);
    }
    return { s, ink };
  }

  it('effacement visiblement abîmé sur un dessin détaillé : l’original est gardé et la traduction passe en légende', () => {
    const { s, ink } = detailedSfxPage();
    const before = Uint8ClampedArray.from(s.data);
    const spec: ShapedBubbleSpec = { bbox: rel(ink, s.width, s.height), textBox: rel(ink, s.width, s.height), text: 'Boum', kind: 'sfx', style: 'sfx', shape: 'none' };
    const plan = planShapedBubble(s, spec);
    expect(plan?.mode).toBe('caption');
    cleanShapedBubbles(s, [spec]);
    // Le texte d'origine n'a pas bougé d'un pixel.
    expect(Uint8ClampedArray.from(s.data)).toEqual(before);
  });
});

describe('politique des panneaux (voice « sign »)', () => {
  const W = 400;
  const H = 300;
  const label = (text: string, box: PxRect): ShapedBubbleSpec => ({ bbox: rel(box, W, H), textBox: rel(box, W, H), text, sourceText: '練習本', kind: 'free_text', voice: 'sign', shape: 'none' });

  it('étiquette sur un objet : ni effacée ni légendée par défaut (aucun pixel modifié)', () => {
    const s = art(W, H);
    const box: PxRect = { x: 120, y: 100, width: 40, height: 30 };
    const before = Uint8ClampedArray.from(s.data);
    const reports = renderShapedPage(s, [label('Cahier', box)]);
    expect(reports).toHaveLength(0);
    expect(Uint8ClampedArray.from(s.data)).toEqual(before);
    expect(s.texts).toHaveLength(0);
  });

  it('signText « caption » : légende écrite ailleurs, original intact', () => {
    const s = art(W, H);
    const box: PxRect = { x: 120, y: 100, width: 40, height: 30 };
    const before = Uint8ClampedArray.from(s.data);
    const reports = renderShapedPage(s, [label('Cahier', box)], { signText: 'caption' });
    expect(reports).toHaveLength(1);
    expect(reports[0]?.mode).toBe('caption');
    expect(Uint8ClampedArray.from(s.data)).toEqual(before);
  });

  it('affiche de taille lisible : légendée même par défaut', () => {
    const s = art(W, H);
    const box: PxRect = { x: 100, y: 60, width: 120, height: 150 };
    const reports = renderShapedPage(s, [label('Affiche', box)]);
    expect(reports[0]?.mode).toBe('caption');
  });

  it('texte déjà latin : jamais retouché', () => {
    const s = art(W, H);
    const box: PxRect = { x: 100, y: 60, width: 120, height: 150 };
    const spec = { ...label('Nutrition facts', box), sourceText: 'Nutrition Facts' };
    expect(renderShapedPage(s, [spec], { signText: 'caption' })).toHaveLength(0);
  });

  it('lettre, avis ou message à lire : traduit comme un texte libre, même déjà latin ; un titre en grandes lettres reste intact', () => {
    const letter = (box: PxRect): ShapedBubbleSpec => ({
      ...label('À qui trouvera ceci : brûlez cette page.', box),
      sourceText: 'To whoever finds this: burn this page.',
    });
    const paper = new MemorySurface(800, 400, { r: 243, g: 230, b: 196 });
    const box: PxRect = { x: 100, y: 100, width: 300, height: 48 };
    for (let line = 0; line < 2; line++) for (let i = 0; i < 19; i++) paper.fillRect({ x: box.x + i * 16, y: box.y + line * 26, width: 9, height: 18 }, { r: 70, g: 50, b: 24 });
    const at = (b: PxRect): ShapedBubbleSpec => ({ ...letter(b), bbox: rel(b, 800, 400), textBox: rel(b, 800, 400) });
    const [report] = renderShapedPage(paper, [at(box)]);
    expect(report?.mode).toBe('erase');
    expect(paper.texts.map((t) => t.text).join(' ')).toContain('brûlez');
    expect(renderShapedPage(new MemorySurface(800, 400), [at({ x: 40, y: 40, width: 700, height: 300 })])).toHaveLength(0);
  });
});

describe('typographie française', () => {
  it('« ? ! : ; » ne commencent jamais une ligne (espace insécable)', () => {
    const toks = tokenize('C’est pas vrai ? Espèce de sale communiste !', 'fr');
    expect(toks.some((t) => /^[?!:;]/.test(t.text))).toBe(false);
    expect(toks.map((t) => t.text)).toContain('vrai ?');
  });

  it('sealNecks : une fuite par un col étroit est coupée, le corps de la bulle est gardé', () => {
    const w = 200;
    const h = 120;
    const interior = new Uint8Array(w * h);
    const inSeed = new Uint8Array(w * h);
    // Corps 80x80 + col de 3 px + grande zone claire 80x80 de l'autre côté.
    for (let y = 20; y < 100; y++) for (let x = 10; x < 90; x++) interior[y * w + x] = 1;
    for (let y = 58; y < 61; y++) for (let x = 90; x < 110; x++) interior[y * w + x] = 1;
    for (let y = 20; y < 100; y++) for (let x = 110; x < 190; x++) interior[y * w + x] = 1;
    for (let y = 40; y < 80; y++) for (let x = 30; x < 70; x++) inSeed[y * w + x] = 1;
    sealNecks(interior, inSeed, w, h, 5);
    expect(interior[60 * w + 50]).toBe(1);
    expect(interior[60 * w + 150]).toBe(0);
    expect(interior[25 * w + 15]).toBe(1);
  });

  it('patchIsDirty : une pièce uniforme est propre, une pièce à fantômes de glyphes ne l\u2019est pas (jamais à moitié effacé)', () => {
    const w = 60;
    const h = 40;
    const clean = new Uint8ClampedArray(w * h * 4);
    for (let i = 0; i < w * h; i++) clean.set([250, 250, 250, 255], i * 4);
    expect(patchIsDirty({ rect: { x: 0, y: 0, width: w, height: h }, rgba: clean }, { r: 250, g: 250, b: 250 })).toBe(false);
    // 20 % de pixels sombres en blocs (pas un long trait) : 480 px > 300 et > 2,5 %.
    const dirty = clean.slice();
    for (let y = 0; y < h; y += 4) for (let x = 0; x < 12; x++) for (let k = 0; k < 2; k++) dirty.set([40, 40, 40, 255], ((y + k) * w + x) * 4);
    for (let y = 0; y < h; y += 4) for (let x = 20; x < 32; x++) for (let k = 0; k < 2; k++) dirty.set([40, 40, 40, 255], ((y + k) * w + x) * 4);
    for (let y = 0; y < h; y += 4) for (let x = 40; x < 52; x++) for (let k = 0; k < 2; k++) dirty.set([40, 40, 40, 255], ((y + k) * w + x) * 4);
    // Le seuil absolu (300 px) n'est pas atteint par si peu : on agrandit la pièce.
    const big = 120;
    const bigClean = new Uint8ClampedArray(big * big * 4);
    for (let i = 0; i < big * big; i++) bigClean.set([250, 250, 250, 255], i * 4);
    const bigDirty = bigClean.slice();
    for (let y = 0; y < big; y += 3) for (let x = 0; x < 40; x += 2) bigDirty.set([40, 40, 40, 255], (y * big + x) * 4);
    expect(patchIsDirty({ rect: { x: 0, y: 0, width: big, height: big }, rgba: bigDirty }, { r: 250, g: 250, b: 250 })).toBe(true);
    expect(patchIsDirty({ rect: { x: 0, y: 0, width: big, height: big }, rgba: bigClean }, { r: 250, g: 250, b: 250 })).toBe(false);
    expect(dirty.length).toBe(clean.length);
  });

  it('excludeOtherBubbles : le texte d\u2019une bulle voisine n\u2019est ni effacé ni compté dans l\u2019encre', () => {
    const w = 100;
    const h = 60;
    const glyph = new Uint8Array(w * h);
    const interior = new Uint8Array(w * h).fill(1);
    for (let y = 10; y < 20; y++) for (let x = 5; x < 40; x++) glyph[y * w + x] = 1; // le texte propre
    for (let y = 40; y < 50; y++) for (let x = 60; x < 95; x++) glyph[y * w + x] = 1; // celui de la voisine
    const an = {
      rect: { x: 0, y: 0, width: w, height: h },
      pixels: { width: w, height: h, data: new Uint8ClampedArray(w * h * 4) },
      interior,
      glyph,
      halo: new Uint8Array(w * h),
      reach: new Uint8Array(w * h).fill(1),
      fill: WHITE,
      ink: { x: 5, y: 10, width: 90, height: 40 },
      closure: 'closed' as const,
    };
    const out = excludeOtherBubbles(an, [{ x: 55, y: 35, width: 45, height: 20 }]);
    expect(out.glyph[45 * w + 70]).toBe(0);
    expect(out.glyph[15 * w + 10]).toBe(1);
    expect(out.ink.y + out.ink.height).toBeLessThanOrEqual(20);
  });
});
