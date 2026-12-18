import { z } from 'zod';
export declare const PLAN_IDS: readonly ["free", "monthly", "annual"];
export declare const planIdSchema: z.ZodEnum<{
    free: "free";
    monthly: "monthly";
    annual: "annual";
}>;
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
export declare const PLANS: Readonly<Record<PlanId, PlanConfig>>;
export interface CreditPack {
    id: string;
    label: string;
    pages: number;
}
/** Packs de crédits achetables (pages supplémentaires, sans expiration par période). */
export declare const CREDIT_PACKS: readonly CreditPack[];
