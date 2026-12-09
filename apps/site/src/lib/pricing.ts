import { CREDIT_PACKS, PLANS, PLAN_IDS } from '@manga/shared';
import type { CreditPack, PlanConfig, PlanId } from '@manga/shared';
import { fr, formatNumber, siteTranslator } from '../i18n';
import type { Lang } from '../i18n';

/** Aucun prix n'est fixé à ce stade : tout est affiché comme « à venir » (version française ; voir `pricing.placeholder`). */
export const PRICE_PLACEHOLDER = fr['pricing.placeholder'];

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

/** « 1 000 pages » / « 1,000 pages » : nombre et pluriel selon la langue. */
const formatPages = (n: number, lang: Lang): string => siteTranslator(lang).tn('pages.count', n, { n: formatNumber(n, lang) });

export function buildPlanViews(plans: Readonly<Record<PlanId, PlanConfig>> = PLANS, lang: Lang = 'fr'): PlanView[] {
  const t = siteTranslator(lang);
  return PLAN_IDS.map((id) => {
    const plan = plans[id];
    return {
      id,
      // Français : libellé de @manga/shared (source unique des plans) ; anglais : traduction du site.
      label: lang === 'fr' ? plan.label : t.t(`plan.${id}`),
      quota: t.t('plan.perMonth', { pages: formatPages(plan.pagesPerPeriod, lang) }),
      price: t.t('pricing.placeholder'),
      note: t.t(`plan.note.${id}`),
    };
  });
}

export function buildPackViews(packs: readonly CreditPack[] = CREDIT_PACKS, lang: Lang = 'fr'): PackView[] {
  const t = siteTranslator(lang);
  return packs.map((pack) => ({
    id: pack.id,
    label: lang === 'fr' ? pack.label : t.t('pack.label', { n: formatNumber(pack.pages, lang) }),
    pages: pack.pages,
    quota: t.t('pack.quota', { pages: formatPages(pack.pages, lang) }),
    price: t.t('pricing.placeholder'),
  }));
}
