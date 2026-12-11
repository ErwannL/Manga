import { z } from 'zod';
export const PLAN_IDS = ['free', 'monthly', 'annual'];
export const planIdSchema = z.enum(PLAN_IDS);
/**
 * Table de configuration des plans. Les volumes sont des valeurs provisoires
 * à arbitrer côté produit (prix et quotas définitifs : décision Fable/Erwann).
 * Pas de plan « à vie » avec traductions illimitées (cf. CLAUDE.md).
 */
export const PLANS = {
    free: { id: 'free', label: 'Gratuit', pagesPerPeriod: 10 },
    monthly: { id: 'monthly', label: 'Mensuel', pagesPerPeriod: 300 },
    annual: { id: 'annual', label: 'Annuel', pagesPerPeriod: 300 },
};
/** Packs de crédits achetables (pages supplémentaires, sans expiration par période). */
export const CREDIT_PACKS = [
    { id: 'pack_50', label: 'Pack 50 pages', pages: 50 },
    { id: 'pack_200', label: 'Pack 200 pages', pages: 200 },
    { id: 'pack_1000', label: 'Pack 1000 pages', pages: 1000 },
];
//# sourceMappingURL=plans.js.map