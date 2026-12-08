import { CREDIT_PACKS, PLANS, PLAN_IDS } from '@manga/shared';
import type { CreditPack, PlanConfig, PlanId } from '@manga/shared';

/** Aucun prix n'est fixé à ce stade : tout est affiché comme « à venir ». */
export const PRICE_PLACEHOLDER = 'Prix à venir';

export interface PlanView {
  id: PlanId;
  label: string;
  quota: string;
  price: string;
  note: string;
}

export interface PackView {
  id: string;
  label: string;
  pages: number;
  quota: string;
  price: string;
}

const PLAN_NOTES: Record<PlanId, string> = {
  free: 'Pour essayer l’outil sur vos propres contenus.',
  monthly: 'Sans engagement, résiliable à tout moment.',
  annual: 'Engagement sur douze mois.',
};

const formatPages = (n: number): string => `${n.toLocaleString('fr-FR')} page${n > 1 ? 's' : ''}`;

export function buildPlanViews(plans: Readonly<Record<PlanId, PlanConfig>> = PLANS): PlanView[] {
  return PLAN_IDS.map((id) => {
    const plan = plans[id];
    return {
      id,
      label: plan.label,
      quota: `${formatPages(plan.pagesPerPeriod)} par mois`,
      price: PRICE_PLACEHOLDER,
      note: PLAN_NOTES[id],
    };
  });
}

export function buildPackViews(packs: readonly CreditPack[] = CREDIT_PACKS): PackView[] {
  return packs.map((pack) => ({
    id: pack.id,
    label: pack.label,
    pages: pack.pages,
    quota: `${formatPages(pack.pages)} supplémentaires, sans expiration mensuelle`,
    price: PRICE_PLACEHOLDER,
  }));
}
