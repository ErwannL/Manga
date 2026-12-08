import { describe, expect, it } from 'vitest';
import { CREDIT_PACKS, PLANS, PLAN_IDS } from '@manga/shared';
import { PRICE_PLACEHOLDER, buildPackViews, buildPlanViews } from '../src/lib/pricing';

describe('tarifs', () => {
  it('affiche un plan par PLAN_IDS avec le quota issu de PLANS', () => {
    const views = buildPlanViews();
    expect(views.map((v) => v.id)).toEqual([...PLAN_IDS]);
    for (const v of views) {
      expect(v.label).toBe(PLANS[v.id].label);
      expect(v.quota).toContain(PLANS[v.id].pagesPerPeriod.toLocaleString('fr-FR'));
    }
  });

  it('reflète une modification de la configuration', () => {
    const views = buildPlanViews({ ...PLANS, free: { ...PLANS.free, pagesPerPeriod: 42 } });
    expect(views.find((v) => v.id === 'free')?.quota).toContain('42');
  });

  it('affiche les packs de crédits', () => {
    const views = buildPackViews();
    expect(views).toHaveLength(CREDIT_PACKS.length);
    expect(views.map((v) => v.pages)).toEqual(CREDIT_PACKS.map((p) => p.pages));
  });

  it('n’invente aucun prix', () => {
    const all = [...buildPlanViews(), ...buildPackViews()];
    for (const v of all) {
      expect(v.price).toBe(PRICE_PLACEHOLDER);
      expect(JSON.stringify(v)).not.toMatch(/[€$£]|\d\s?(eur|euros)\b/i);
    }
  });
});
