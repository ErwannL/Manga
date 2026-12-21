// Rendu par étapes : les bulles qui arrivent au fil des tranches ne font pas réanalyser les précédentes, et le résultat est le même.
import { describe, expect, it } from 'vitest';
import { PlanCache, renderShapedPage, renderShapedPageSteps } from '../src/index.js';
import type { PxRect, ShapedBubbleSpec, ShapedReport } from '../src/index.js';
import { MemorySurface } from './helpers.js';

const W = 400;
const H = 2200;
const WHITE = { r: 255, g: 255, b: 255 };
const INK = { r: 15, g: 15, b: 15 };

/** Page grise ; une bulle blanche cernée de noir et ses lettres tous les 430 px. */
class CountingSurface extends MemorySurface {
  reads = 0;
  override getPixels(rect: PxRect): ReturnType<MemorySurface['getPixels']> {
    this.reads++;
    return super.getPixels(rect);
  }
}
const boxOf = (k: number): PxRect => ({ x: 80, y: 60 + k * 430, width: 220, height: 130 });
function page(): CountingSurface {
  const s = new CountingSurface(W, H, { r: 150, g: 160, b: 175 });
  for (let k = 0; k < 5; k++) {
    const b = boxOf(k);
    s.fillRect(b, INK);
    s.fillRect({ x: b.x + 3, y: b.y + 3, width: b.width - 6, height: b.height - 6 }, WHITE);
    for (let i = 0; i < 6; i++) s.fillRect({ x: b.x + 50 + i * 20, y: b.y + 50, width: 9, height: 24 }, INK);
  }
  return s;
}
const spec = (k: number, text = `Réplique ${k}`): ShapedBubbleSpec => {
  const b = boxOf(k);
  const rel = (r: PxRect): ShapedBubbleSpec['bbox'] => ({ x: r.x / W, y: r.y / H, w: r.width / W, h: r.height / H });
  return { bbox: rel(b), textBox: rel({ x: b.x + 48, y: b.y + 48, width: 112, height: 28 }), text, kind: 'bubble', shape: 'rect', sourceText: '진짜로 그래' };
};
function run(steps: Generator<void, ShapedReport[]>): { reports: ShapedReport[]; pauses: number } {
  for (let pauses = 0; ; pauses++) {
    const r = steps.next();
    if (r.done) return { reports: r.value, pauses };
  }
}

describe('rendu par étapes et mémoire des bulles analysées', () => {
  it('une pause par bulle analysée ; rien n’est dessiné avant la fin', () => {
    const s = page();
    const steps = renderShapedPageSteps(s, [spec(0), spec(1), spec(2)]);
    const before = s.data.slice();
    for (let i = 0; i < 3; i++) expect(steps.next().done).toBe(false);
    expect(s.data).toEqual(before);
    expect(steps.next().done).toBe(true);
    expect(s.texts.map((t) => t.text).join(' ')).toContain('Réplique 2');
  });

  it('nouvelle tranche : seule la bulle ajoutée est analysée, et la page est identique à un rendu complet', () => {
    const cache = new PlanCache();
    const first = page();
    expect(run(renderShapedPageSteps(first, [spec(0), spec(1), spec(2)], {}, cache)).pauses).toBe(3);
    const again = page();
    const { pauses, reports } = run(renderShapedPageSteps(again, [spec(0), spec(1), spec(2), spec(3)], {}, cache));
    expect(pauses).toBe(1);
    expect(again.reads).toBeLessThan(first.reads);
    const whole = page();
    const full = renderShapedPage(whole, [spec(0), spec(1), spec(2), spec(3)]);
    expect(again.data).toEqual(whole.data);
    expect(again.texts).toEqual(whole.texts);
    expect(reports.map((r) => r.maskRect)).toEqual(full.map((r) => r.maskRect));
  });

  it('traduction corrigée : même analyse, nouveau texte ; bulle disparue : oubliée', () => {
    const cache = new PlanCache();
    run(renderShapedPageSteps(page(), [spec(0), spec(1)], {}, cache));
    const s = page();
    expect(run(renderShapedPageSteps(s, [spec(0, 'Autre chose')], {}, cache)).pauses).toBe(0);
    expect(s.texts.map((t) => t.text).join(' ')).toContain('Autre');
    expect(cache.size).toBe(1);
  });

  it('nouvelle voisine toute proche : la bulle est réanalysée', () => {
    const cache = new PlanCache();
    run(renderShapedPageSteps(page(), [spec(0)], {}, cache));
    const near: ShapedBubbleSpec = { ...spec(0, 'Voisine'), bbox: { x: 0.05, y: 0.1, w: 0.3, h: 0.03 } };
    delete near.textBox;
    expect(run(renderShapedPageSteps(page(), [spec(0), near], {}, cache)).pauses).toBe(2);
  });
});
