import { describe, expect, it } from 'vitest';
import type { Bubble } from '@manga/shared';
import { MAX_STRIP_TILES } from '@manga/shared';
import {
  bubbleToStrip,
  isDuplicateBubble,
  isTallStrip,
  mergeTileBubbles,
  overlapRatios,
  planTiles,
  prepareImage,
  prepareStrip,
  textSimilarity,
  translateStrip,
} from '../src/tiling.js';
import type { PreparedStrip, Tile } from '../src/tiling.js';
import type { Candidate, EncodedImage, Rasterizer, Size } from '../src/downscale.js';

const IMG: EncodedImage = { mimeType: 'image/png', data: btoa('strip-bytes') };

const bubble = (x: number, y: number, w: number, h: number, source: string, translated = `T:${source}`): Bubble => ({
  bbox: { x, y, w, h },
  sourceText: source,
  translatedText: translated,
});

describe('isTallStrip : seuil 2,5', () => {
  it('bande au-delà de 2,5, page ordinaire en deçà', () => {
    expect(isTallStrip({ width: 800, height: 6000 })).toBe(true);
    expect(isTallStrip({ width: 800, height: 2001 })).toBe(true);
    expect(isTallStrip({ width: 800, height: 2000 })).toBe(false);
    expect(isTallStrip({ width: 800, height: 1200 })).toBe(false);
    expect(isTallStrip({ width: 0, height: 100 })).toBe(false);
  });
});

describe('planTiles : découpe en tranches qui se recouvrent', () => {
  it('800×6000 : 7 tranches de 1120 px (largeur × 1,4), recouvrement ≥ 25 % (≥ 0,35 × largeur), dernière alignée sur le bas', () => {
    const plan = planTiles({ width: 800, height: 6000 });
    expect(plan.tiles).toHaveLength(7);
    expect(plan.truncated).toBe(false);
    expect(plan.coveredHeight).toBe(6000);
    expect(plan.tiles.every((t) => t.height === 1120)).toBe(true);
    expect(plan.tiles[0]).toMatchObject({ index: 0, y: 0 });
    const last = plan.tiles[6] as Tile;
    expect(last.y + last.height).toBe(6000);
    for (let i = 1; i < plan.tiles.length; i++) {
      const prev = plan.tiles[i - 1] as Tile;
      const cur = plan.tiles[i] as Tile;
      const overlap = prev.y + prev.height - cur.y;
      expect(overlap / prev.height).toBeGreaterThanOrEqual(0.25 - 1e-9);
      expect(overlap).toBeGreaterThanOrEqual(0.35 * 800 - 1);
      expect(cur.y).toBeGreaterThan(prev.y);
    }
  });

  it('couvre toutes les lignes sans trou', () => {
    for (const h of [2100, 3333, 5000, 9999, 13_000]) {
      const plan = planTiles({ width: 800, height: h });
      const covered = new Array<boolean>(h).fill(false);
      for (const t of plan.tiles) for (let y = t.y; y < t.y + t.height; y++) covered[y] = true;
      expect(covered.every(Boolean), `hauteur ${h}`).toBe(true);
    }
  });

  it('une image qui tient dans une tranche n’en donne qu’une', () => {
    expect(planTiles({ width: 800, height: 1000 }).tiles).toEqual([{ index: 0, y: 0, height: 1000 }]);
    expect(planTiles({ width: 800, height: 1120 }).tiles).toHaveLength(1);
  });

  it('une bande à peine plus haute que la tranche donne 2 tranches', () => {
    const plan = planTiles({ width: 800, height: 1200 });
    expect(plan.tiles).toHaveLength(2);
    expect(plan.tiles[1]).toMatchObject({ y: 80, height: 1120 });
  });

  it('plafond de tranches : les tranches grandissent puis la fin est ignorée', () => {
    const grown = planTiles({ width: 800, height: 12_500 });
    expect(grown.tiles.length).toBeLessThanOrEqual(MAX_STRIP_TILES);
    expect(grown.truncated).toBe(false);
    expect((grown.tiles[0] as Tile).height).toBeGreaterThan(1120);

    const huge = planTiles({ width: 800, height: 60_000 });
    expect(huge.tiles).toHaveLength(MAX_STRIP_TILES);
    expect(huge.truncated).toBe(true);
    expect(huge.coveredHeight).toBeLessThan(60_000);
    expect(huge.tiles.every((t) => t.height <= 2240)).toBe(true);
  });

  it('maxTiles personnalisé', () => {
    expect(planTiles({ width: 800, height: 6000 }, { maxTiles: 3 }).tiles.length).toBeLessThanOrEqual(3);
  });
});

describe('planTiles : aucune bulle n’est coupée à toutes les tranches (bords des tranches)', () => {
  it('toute bulle haute de ≤ 0,35 × largeur tient entière dans au moins une tranche (bande non tronquée)', () => {
    for (const [w, h] of [[800, 3000], [800, 6000], [720, 9000], [1000, 12_345]] as const) {
      const plan = planTiles({ width: w, height: h });
      expect(plan.truncated).toBe(false);
      const tall = Math.floor(0.35 * w);
      for (let y = 0; y + tall <= h; y += 7) {
        const whole = plan.tiles.some((t) => t.y <= y && y + tall <= t.y + t.height);
        expect(whole, `bulle y=${y} h=${tall} (${w}×${h})`).toBe(true);
      }
    }
  });

  it('le recouvrement demandé trop faible est relevé à 0,35 × largeur', () => {
    const plan = planTiles({ width: 800, height: 6000 }, { overlap: 0.01 });
    const [a, b] = plan.tiles as [Tile, Tile];
    expect(a.y + a.height - b.y).toBeGreaterThanOrEqual(0.35 * 800 - 1);
  });

  it('bande tronquée : la dernière tranche couverte reste pleine hauteur et le recouvrement est conservé', () => {
    const plan = planTiles({ width: 800, height: 40_000 });
    expect(plan.truncated).toBe(true);
    for (let i = 1; i < plan.tiles.length; i++) {
      const prev = plan.tiles[i - 1] as Tile;
      const cur = plan.tiles[i] as Tile;
      expect(prev.y + prev.height - cur.y).toBeGreaterThanOrEqual(0.35 * 800 - 1);
    }
  });
});

describe('bubbleToStrip : tranche → repère de la bande', () => {
  it('remet à l’échelle y et h, garde x et w', () => {
    const tile: Tile = { index: 2, y: 2000, height: 1000 };
    const b = bubbleToStrip({ ...bubble(0.1, 0.5, 0.3, 0.1, 'a'), polygon: [{ x: 0.1, y: 0.5 }, { x: 0.4, y: 0.5 }, { x: 0.25, y: 0.6 }] }, tile, 4000);
    expect(b.bbox.x).toBeCloseTo(0.1);
    expect(b.bbox.w).toBeCloseTo(0.3);
    expect(b.bbox.y).toBeCloseTo((2000 + 500) / 4000);
    expect(b.bbox.h).toBeCloseTo(100 / 4000);
    expect(b.polygon?.[2]?.y).toBeCloseTo((2000 + 600) / 4000);
  });
});

describe('textSimilarity', () => {
  it('ignore casse, espaces et ponctuation', () => {
    expect(textSimilarity('Bonjour, le monde !', 'bonjour le monde')).toBe(1);
  });
  it('un texte coupé reste proche de l’entier, un autre texte non', () => {
    expect(textSimilarity('안녕! 오늘 날씨가 좋네.', '오늘 날씨가 좋네.')).toBeGreaterThan(0.7);
    expect(textSimilarity('안녕! 오늘 날씨가 좋네.', '도시락도 챙겼어.')).toBeLessThan(0.2);
    expect(textSimilarity('', 'abc')).toBe(0);
  });
});

describe('déduplication : IoU + similarité du texte', () => {
  it('mêmes boîtes et mêmes textes : doublon', () => {
    expect(isDuplicateBubble(bubble(0.1, 0.2, 0.3, 0.05, '응, 공원에 가자!'), bubble(0.1, 0.205, 0.3, 0.05, '응 공원에 가자'))).toBe(true);
  });
  it('mêmes boîtes mais textes différents : deux bulles (sauf boîtes quasi identiques)', () => {
    const a = bubble(0.1, 0.2, 0.3, 0.05, '응, 공원에 가자!');
    expect(isDuplicateBubble(a, bubble(0.1, 0.22, 0.3, 0.05, '도시락도 챙겼어.'))).toBe(false);
    expect(isDuplicateBubble(a, bubble(0.1, 0.2, 0.3, 0.05, '도시락도 챙겼어.'))).toBe(true);
  });
  it('bulle coupée : contenue dans l’entière, texte partiel proche', () => {
    expect(isDuplicateBubble(bubble(0.1, 0.2, 0.4, 0.04, '저기 봐, 벚꽃이 폈어.'), bubble(0.1, 0.2, 0.4, 0.015, '벚꽃이 폈어.'))).toBe(true);
  });
  it('boîtes disjointes : jamais un doublon', () => {
    expect(isDuplicateBubble(bubble(0.1, 0.1, 0.3, 0.05, 'ok'), bubble(0.1, 0.5, 0.3, 0.05, 'ok'))).toBe(false);
  });
  it('overlapRatios', () => {
    const r = overlapRatios({ x: 0, y: 0, w: 1, h: 1 }, { x: 0.5, y: 0, w: 1, h: 1 });
    expect(r.iou).toBeCloseTo(1 / 3);
    expect(r.overMin).toBeCloseTo(0.5);
  });
});

describe('mergeTileBubbles : fusion et déduplication dans la zone de recouvrement', () => {
  // Bande 800×6000, tranches de 1120 aux y = 0, 813, … ; la bulle « P » est à y = 1000..1090 dans le repère de la bande.
  const plan = planTiles({ width: 800, height: 6000 });
  const t0 = plan.tiles[0] as Tile;
  const t1 = plan.tiles[1] as Tile;
  const rel = (tile: Tile, y: number, h: number): { y: number; h: number } => ({ y: (y - tile.y) / tile.height, h: h / tile.height });

  it('une bulle vue par deux tranches n’est gardée qu’une fois, dans le repère de la bande', () => {
    const a = rel(t0, 1000, 90);
    const b = rel(t1, 1000, 90);
    const merged = mergeTileBubbles(6000, [
      { tile: t0, bubbles: [bubble(0.2, a.y, 0.5, a.h, '응, 공원에 가자!')] },
      { tile: t1, bubbles: [bubble(0.2, b.y, 0.5, b.h, '응, 공원에 가자!')] },
    ]);
    expect(merged).toHaveLength(1);
    expect(merged[0]?.bbox.y).toBeCloseTo(1000 / 6000, 6);
    expect(merged[0]?.bbox.h).toBeCloseTo(90 / 6000, 6);
  });

  it('deux vues entières à même texte : celle qui est la plus éloignée du bord de sa tranche l’emporte', () => {
    // Bulle à y = 1000..1090 : à 1000 - 813 = 187 px du haut de la tranche 1 (donc 17 % de sa hauteur) mais à 1000 px du haut de la
    // tranche 0 et 30 px de son bord bas (1120) : la tranche 1 est mieux placée.
    const near = rel(t0, 1000, 90);
    const far = rel(t1, 1000, 90);
    const merged = mergeTileBubbles(6000, [
      { tile: t0, bubbles: [bubble(0.2, near.y, 0.5, near.h, '응, 공원에 가자!', 'Vue tranche 0')] },
      { tile: t1, bubbles: [bubble(0.2, far.y, 0.5, far.h, '응, 공원에 가자!', 'Vue tranche 1')] },
    ]);
    expect(merged).toHaveLength(1);
    expect(merged[0]?.translatedText).toBe('Vue tranche 1');
  });

  it('bulle coupée par le bord bas de la tranche i : on garde la version entière de la tranche i+1', () => {
    // Bulle réelle 1060..1200 ; la tranche 0 s'arrête à 1120 (coupée, texte partiel), la tranche 1 la voit entière.
    const cut = rel(t0, 1060, 60);
    const whole = rel(t1, 1060, 140);
    const merged = mergeTileBubbles(6000, [
      { tile: t0, bubbles: [bubble(0.2, cut.y, 0.5, cut.h, '저기 봐', 'Regarde')] },
      { tile: t1, bubbles: [bubble(0.2, whole.y, 0.5, whole.h, '저기 봐, 벚꽃이 폈어.', 'Regarde, les cerisiers sont en fleurs.')] },
    ]);
    expect(merged).toHaveLength(1);
    expect(merged[0]?.translatedText).toBe('Regarde, les cerisiers sont en fleurs.');
    expect(merged[0]?.bbox.h).toBeCloseTo(140 / 6000, 6);
  });

  it('bulle coupée par les DEUX tranches : texte le plus long, boîte = union des deux vues (≈ bulle entière)', () => {
    // Bulle réelle 800..1130 (très haute) : la tranche 0 (jusqu'à 1120) en voit 800..1120, la tranche 1 (dès 813) en voit 813..1130.
    const a = rel(t0, 800, 320);
    const b = rel(t1, 813, 317);
    const merged = mergeTileBubbles(6000, [
      { tile: t0, bubbles: [{ ...bubble(0.2, a.y, 0.5, a.h, '응, 공원에 가자', 'Oui, allons au parc'), polygon: [{ x: 0.2, y: a.y }, { x: 0.7, y: a.y }, { x: 0.4, y: a.y + a.h }] }] },
      { tile: t1, bubbles: [bubble(0.2, b.y, 0.5, b.h, '공원에 가자', 'au parc')] },
    ]);
    expect(merged).toHaveLength(1);
    expect(merged[0]?.translatedText).toBe('Oui, allons au parc');
    expect(merged[0]?.bbox.y).toBeCloseTo(800 / 6000, 6);
    expect(merged[0]?.bbox.h).toBeCloseTo(330 / 6000, 6);
    expect(merged[0]?.polygon).toBeUndefined();
  });

  it('fantôme : même bulle vue par deux tranches avec une faute d’OCR (사제 / 사세) : gardée une seule fois', () => {
    const a = rel(t0, 900, 100);
    const b = rel(t1, 905, 100);
    const merged = mergeTileBubbles(6000, [
      { tile: t0, bubbles: [{ ...bubble(0.2, a.y, 0.3, a.h, '사제...', 'Maître...') }] },
      { tile: t1, bubbles: [{ ...bubble(0.2, b.y, 0.3, b.h, '사세…', 'Maître…') }] },
    ]);
    expect(merged).toHaveLength(1);
  });

  it('fantôme : boîtes qui se recouvrent à > 50 % (IoU) = même bulle, même si les textes lus diffèrent beaucoup', () => {
    const a = rel(t0, 900, 100);
    const b = rel(t1, 920, 100);
    const merged = mergeTileBubbles(6000, [
      { tile: t0, bubbles: [bubble(0.2, a.y, 0.3, a.h, '안녕하세요')] },
      { tile: t1, bubbles: [bubble(0.2, b.y, 0.3, b.h, '반갑습니다')] },
    ]);
    expect(merged).toHaveLength(1);
  });

  it('centre dans la boîte de l’autre, textes courts à une faute près : doublon ; textes différents : deux bulles', () => {
    const big = bubble(0.2, 0.2, 0.3, 0.1, '사제');
    expect(isDuplicateBubble(big, bubble(0.22, 0.21, 0.2, 0.06, '사세'))).toBe(true);
    expect(isDuplicateBubble(big, bubble(0.22, 0.21, 0.2, 0.06, '제자'))).toBe(false);
  });

  it('une bulle clairement distincte dans la zone de recouvrement n’est pas supprimée', () => {
    const a = rel(t0, 850, 80);
    const b = rel(t1, 1010, 80);
    const merged = mergeTileBubbles(6000, [
      { tile: t0, bubbles: [bubble(0.2, a.y, 0.3, a.h, '사제')] },
      { tile: t1, bubbles: [bubble(0.2, b.y, 0.3, b.h, '사세')] },
    ]);
    expect(merged).toHaveLength(2);
  });

  it('deux bulles différentes qui se touchent à peine restent distinctes', () => {
    const a = rel(t0, 1000, 80);
    const b = rel(t1, 1085, 80);
    const merged = mergeTileBubbles(6000, [
      { tile: t0, bubbles: [bubble(0.2, a.y, 0.5, a.h, '안녕')] },
      { tile: t1, bubbles: [bubble(0.2, b.y, 0.5, b.h, '잘 가')] },
    ]);
    expect(merged.map((m) => m.sourceText)).toEqual(['안녕', '잘 가']);
  });

  it('ne fusionne jamais deux bulles d’une même tranche, même identiques', () => {
    const merged = mergeTileBubbles(6000, [{ tile: t0, bubbles: [bubble(0.1, 0.1, 0.3, 0.05, 'ok'), bubble(0.1, 0.1, 0.3, 0.05, 'ok')] }]);
    expect(merged).toHaveLength(2);
  });

  it('trie dans l’ordre de lecture de la bande (haut → bas) quel que soit l’ordre des tranches', () => {
    const merged = mergeTileBubbles(6000, [
      { tile: plan.tiles[3] as Tile, bubbles: [bubble(0.5, 0.3, 0.3, 0.05, 'quatre')] },
      { tile: t0, bubbles: [bubble(0.1, 0.5, 0.3, 0.05, 'un'), bubble(0.6, 0.1, 0.3, 0.05, 'zéro')] },
      { tile: t1, bubbles: [bubble(0.1, 0.6, 0.3, 0.05, 'deux')] },
    ]);
    expect(merged.map((m) => m.sourceText)).toEqual(['zéro', 'un', 'deux', 'quatre']);
  });

  it('ordre manga demandé : droite → gauche dans une rangée', () => {
    const merged = mergeTileBubbles(
      1200,
      [{ tile: { index: 0, y: 0, height: 1200 }, bubbles: [bubble(0.1, 0.1, 0.2, 0.1, 'gauche'), bubble(0.7, 0.1, 0.2, 0.1, 'droite')] }],
      { direction: 'rtl' },
    );
    expect(merged.map((m) => m.sourceText)).toEqual(['droite', 'gauche']);
  });
});

// ---- Rasterizer factice --------------------------------------------------------------------------------------------

interface EncodeCall {
  size: Size;
  crop: { x: number; y: number; width: number; height: number } | undefined;
}

function fakeRaster(size: Size): Rasterizer & { calls: EncodeCall[] } {
  const calls: EncodeCall[] = [];
  const blob = (n: number, type: string): Candidate => ({ blob: new Blob([new Uint8Array(n)], { type }) });
  return {
    calls,
    decode: () => Promise.resolve(size),
    encode: (_image, target, types, crop) => {
      calls.push({ size: target, crop });
      return Promise.resolve(types.map((t) => (t.type === 'image/webp' ? blob(300, 'image/webp') : blob(900, 'image/png'))));
    },
    toBase64: (b) => Promise.resolve(btoa(`${b.type}:${b.size}`)),
  };
}

describe('prepareStrip / prepareImage', () => {
  it('chaque tranche est recadrée sur sa région, côté long ≤ 1568, la bande n’est jamais réduite d’un bloc', async () => {
    const raster = fakeRaster({ width: 800, height: 6000 });
    const strip = await prepareStrip(IMG, { width: 800, height: 6000 }, 1568, raster);
    expect(strip.tiles).toHaveLength(7);
    expect(raster.calls.every((c) => c.crop && c.crop.width === 800 && c.crop.height === 1120)).toBe(true);
    expect(raster.calls.some((c) => c.size.height === 6000)).toBe(false);
    for (const t of strip.tiles) {
      expect(Math.max(t.sentSize.width, t.sentSize.height)).toBeLessThanOrEqual(1568);
      expect(t.sentSize).toEqual({ width: 800, height: 1120 });
      expect(t.image.mimeType).toBe('image/webp');
    }
  });

  it('une bande large (1400 px) a ses tranches ramenées à 1568 de côté long', async () => {
    const raster = fakeRaster({ width: 1400, height: 9000 });
    const strip = await prepareStrip(IMG, { width: 1400, height: 9000 }, 1568, raster);
    for (const t of strip.tiles) {
      expect(Math.max(t.sentSize.width, t.sentSize.height)).toBeLessThanOrEqual(1568);
      expect(t.tile.height).toBe(1960);
    }
  });

  it('prepareImage : bande → tranches ; page ordinaire → un bloc réduit comme avant', async () => {
    const strip = await prepareImage(IMG, 1568, fakeRaster({ width: 800, height: 6000 }));
    expect(strip.kind).toBe('strip');
    const page = await prepareImage(IMG, 1568, fakeRaster({ width: 1600, height: 2400 }));
    expect(page.kind).toBe('page');
    if (page.kind === 'page') expect(page.prepared.sentSize).toEqual({ width: 1045, height: 1568 });
  });

  it('image illisible : repli page', async () => {
    const raster = fakeRaster({ width: 1, height: 1 });
    raster.decode = () => Promise.reject(new Error('décodage'));
    expect((await prepareImage(IMG, 1568, raster)).kind).toBe('page');
  });
});

describe('translateStrip : tranches envoyées dans l’ordre, contexte commun', () => {
  async function strip(): Promise<PreparedStrip> {
    return prepareStrip(IMG, { width: 800, height: 3000 }, 1568, fakeRaster({ width: 800, height: 3000 }));
  }

  it('envoie les tranches séquentiellement (i-1 terminée avant i) avec tileIndex/tileCount et un chapterId commun', async () => {
    const s = await strip();
    const log: string[] = [];
    let busy = false;
    const out = await translateStrip(s, {
      chapterId: 'strip-test',
      translateTile: async ({ tileIndex, tileCount, chapterId }) => {
        expect(busy).toBe(false);
        busy = true;
        log.push(`${chapterId}:${tileIndex}/${tileCount}`);
        await new Promise((r) => setTimeout(r, 1));
        busy = false;
        return { bubbles: [bubble(0.1, 0.4, 0.3, 0.1, `t${tileIndex}`)] };
      },
    });
    expect(log).toEqual(s.tiles.map((_, i) => `strip-test:${i}/${s.tiles.length}`));
    expect(out.tilesDone).toBe(s.tiles.length);
    expect(out.bubbles).toHaveLength(s.tiles.length);
    expect(out.error).toBeUndefined();
  });

  it('chapterId généré par défaut, identique pour toutes les tranches', async () => {
    const s = await strip();
    const ids = new Set<string>();
    await translateStrip(s, { translateTile: ({ chapterId }) => (ids.add(chapterId), Promise.resolve({ bubbles: [] })) });
    expect(ids.size).toBe(1);
    expect([...ids][0]).toMatch(/^strip-[0-9a-f-]{36}$/);
  });

  it('s’arrête à la première erreur : bulles déjà traduites conservées, tranches suivantes non envoyées', async () => {
    const s = await strip();
    let calls = 0;
    const out = await translateStrip(s, {
      translateTile: ({ tileIndex }) => {
        calls++;
        if (tileIndex === 1) return Promise.reject(new Error('quota'));
        return Promise.resolve({ bubbles: [bubble(0.1, 0.4, 0.3, 0.1, 'ok')] });
      },
    });
    expect(calls).toBe(2);
    expect(out.tilesDone).toBe(1);
    expect(out.bubbles).toHaveLength(1);
    expect((out.error as Error).message).toBe('quota');
  });

  it('concurrency : au plus N tranches à la fois, lancées dans l’ordre, même résultat qu’en séquentiel', async () => {
    const s = await strip();
    expect(s.tiles.length).toBeGreaterThanOrEqual(3);
    const reply = (i: number) => ({ bubbles: [bubble(0.1, 0.4, 0.3, 0.1, `t${i}`)] });
    const sequential = await translateStrip(s, { chapterId: 'c', translateTile: ({ tileIndex }) => Promise.resolve(reply(tileIndex)) });
    let inFlight = 0;
    let peak = 0;
    const started: number[] = [];
    const progress: number[] = [];
    const parallel = await translateStrip(s, {
      chapterId: 'c',
      concurrency: 2,
      translateTile: async ({ tileIndex }) => {
        started.push(tileIndex);
        inFlight++;
        peak = Math.max(peak, inFlight);
        // La tranche 0 finit en dernier : la fusion ne dépend pas de l'ordre d'arrivée.
        await new Promise((r) => setTimeout(r, tileIndex === 0 ? 15 : 2));
        inFlight--;
        return reply(tileIndex);
      },
      onProgress: ({ done }) => progress.push(done),
    });
    expect(peak).toBe(2);
    expect(started).toEqual(s.tiles.map((_, i) => i));
    expect(progress).toEqual(s.tiles.map((_, i) => i + 1));
    expect(parallel.bubbles).toEqual(sequential.bubbles);
    expect(parallel.tilesDone).toBe(s.tiles.length);
  });

  it('concurrency : après une erreur, plus aucune tranche n’est lancée ; celles en cours finissent', async () => {
    const s = await strip();
    const started: number[] = [];
    const out = await translateStrip(s, {
      concurrency: 2,
      translateTile: async ({ tileIndex }) => {
        started.push(tileIndex);
        if (tileIndex === 0) throw new Error('quota');
        await new Promise((r) => setTimeout(r, 5));
        return { bubbles: [bubble(0.1, 0.4, 0.3, 0.1, 'ok')] };
      },
    });
    expect(started).toEqual([0, 1]);
    expect(out.tilesDone).toBe(1);
    expect((out.error as Error).message).toBe('quota');
  });

  const failure = (code: string): Error => Object.assign(new Error(code), { code });

  it('échec propre à une tranche : le reste de la bande est traduit, l’erreur est signalée', async () => {
    const s = await strip();
    const out = await translateStrip(s, {
      translateTile: ({ tileIndex }) =>
        tileIndex === 0 ? Promise.reject(failure('PIPELINE_BAD_OUTPUT')) : Promise.resolve({ bubbles: [bubble(0.1, 0.4, 0.3, 0.1, 'ok')] }),
    });
    expect(out.tilesDone).toBe(s.tiles.length - 1);
    expect(out.error).toMatchObject({ code: 'PIPELINE_BAD_OUTPUT' });
  });

  it('trop de demandes à la fois : la tranche attend de plus en plus longtemps, puis passe', async () => {
    const s = await strip();
    const waits: number[] = [];
    let refusals = 2;
    const out = await translateStrip(s, {
      wait: (ms) => (waits.push(ms), Promise.resolve()),
      translateTile: () => (refusals-- > 0 ? Promise.reject(failure('ANTHROPIC_RATE_LIMITED')) : Promise.resolve({ bubbles: [] })),
    });
    expect(waits).toEqual([5_000, 15_000]);
    expect(out.tilesDone).toBe(s.tiles.length);
    expect(out.error).toBeUndefined();
  });

  it('panne passagère : un seul nouvel essai ; quota ou clé refusée : aucun, et la bande s’arrête', async () => {
    const s = await strip();
    for (const [code, calls, done] of [['PIPELINE_FAILED', s.tiles.length + 1, s.tiles.length - 1], ['NETWORK', 2, 0], ['QUOTA_EXCEEDED', 1, 0]] as const) {
      let count = 0;
      const out = await translateStrip(s, {
        wait: () => Promise.resolve(),
        translateTile: ({ tileIndex }) => (count++, tileIndex === 0 ? Promise.reject(failure(code)) : Promise.resolve({ bubbles: [] })),
      });
      expect([code, count, out.tilesDone]).toEqual([code, calls, done]);
    }
  });

  it('progression et comptage des tranches venues du cache', async () => {
    const s = await strip();
    const seen: number[] = [];
    const out = await translateStrip(s, {
      translateTile: ({ tileIndex }) => Promise.resolve({ bubbles: [], cached: tileIndex === 0 }),
      onProgress: ({ done }) => seen.push(done),
    });
    expect(seen).toEqual(s.tiles.map((_, i) => i + 1));
    expect(out.tilesCached).toBe(1);
  });
});

describe('layerScale : une bande garde sa résolution', () => {
  it('page ordinaire : côté long borné à 2400 ; bande 800×6000 : échelle 1', async () => {
    const { layerScale } = await import('../src/overlay-render.js');
    expect(layerScale({ width: 1600, height: 2400 })).toBe(1);
    expect(layerScale({ width: 3200, height: 4800 })).toBeCloseTo(0.5);
    expect(layerScale({ width: 800, height: 6000 })).toBe(1);
    expect(layerScale({ width: 800, height: 20_000 })).toBeLessThan(1);
    expect(layerScale({ width: 800, height: 20_000 }) * 20_000).toBeLessThanOrEqual(16_000);
  });
});
