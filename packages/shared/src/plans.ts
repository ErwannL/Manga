import { z } from 'zod';

export const PLAN_IDS = ['free', 'monthly', 'annual'] as const;
export const planIdSchema = z.enum(PLAN_IDS);
export type PlanId = z.infer<typeof planIdSchema>;

export interface PlanConfig {
  id: PlanId;
  label: string;
  /** Pages traduisibles par période de quota (mois calendaire UTC). */
  pagesPerPeriod: number;
}

/**
 * Table de configuration des plans. Les volumes sont des valeurs provisoires
 * à arbitrer côté produit (prix et quotas définitifs : décision Fable/Erwann).
 * Pas de plan « à vie » avec traductions illimitées (cf. CLAUDE.md).
 */
export const PLANS: Readonly<Record<PlanId, PlanConfig>> = {
  free: { id: 'free', label: 'Gratuit', pagesPerPeriod: 10 },
  monthly: { id: 'monthly', label: 'Mensuel', pagesPerPeriod: 300 },
  annual: { id: 'annual', label: 'Annuel', pagesPerPeriod: 300 },
};

export interface CreditPack {
  id: string;
  label: string;
  pages: number;
}

/** Packs de crédits achetables (pages supplémentaires, sans expiration par période). */
export const CREDIT_PACKS: readonly CreditPack[] = [
  { id: 'pack_50', label: 'Pack 50 pages', pages: 50 },
  { id: 'pack_200', label: 'Pack 200 pages', pages: 200 },
  { id: 'pack_1000', label: 'Pack 1000 pages', pages: 1000 },
];
