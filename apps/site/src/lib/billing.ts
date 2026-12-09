import { CREDIT_PACKS } from '@manga/shared';
import type { BillingStatus, CreditPack } from '@manga/shared';
import { fr, siteTranslator } from '../i18n';
import type { Lang } from '../i18n';

export const PAYMENTS_UNAVAILABLE_MESSAGE = fr['account.billing.unavailable'];

export interface BillingView {
  message: string;
  subscribe: { monthly: boolean; annual: boolean };
  /** packId -> bouton actif. */
  packs: Record<string, boolean>;
  canManage: boolean;
}

/**
 * Ce qu'affiche la page compte pour le paiement. `status === null` : l'API a répondu 503 PAYMENTS_DISABLED
 * (tout désactivé, avec message). Aucun prix n'est jamais affiché : seulement « à venir ».
 */
export function buildBillingView(status: BillingStatus | null, packs: readonly CreditPack[] = CREDIT_PACKS, lang: Lang = 'fr'): BillingView {
  const t = siteTranslator(lang);
  if (!status) {
    return {
      message: t.t('account.billing.unavailable'),
      subscribe: { monthly: false, annual: false },
      packs: Object.fromEntries(packs.map((p) => [p.id, false])),
      canManage: false,
    };
  }
  const subscribed = status.subscription !== null;
  const parts = [`${t.t('pricing.placeholder')}.`];
  if (subscribed) parts.push(t.t('account.billing.active'));
  return {
    message: parts.join(' '),
    subscribe: { monthly: !subscribed && status.available.monthly, annual: !subscribed && status.available.annual },
    packs: Object.fromEntries(packs.map((p) => [p.id, status.available.credits.includes(p.id)])),
    canManage: status.canManage,
  };
}

export type ReturnState = 'succes' | 'annule' | 'inconnu';

export function parseReturnState(search: string): ReturnState {
  const v = new URLSearchParams(search).get('statut');
  return v === 'succes' || v === 'annule' ? v : 'inconnu';
}
