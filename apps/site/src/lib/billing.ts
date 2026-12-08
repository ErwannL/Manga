import { CREDIT_PACKS } from '@manga/shared';
import type { BillingStatus, CreditPack } from '@manga/shared';
import { PRICE_PLACEHOLDER } from './pricing';

export const PAYMENTS_UNAVAILABLE_MESSAGE = 'Le paiement n’est pas encore ouvert. Revenez bientôt : les tarifs sont à venir.';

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
export function buildBillingView(status: BillingStatus | null, packs: readonly CreditPack[] = CREDIT_PACKS): BillingView {
  if (!status) {
    return {
      message: PAYMENTS_UNAVAILABLE_MESSAGE,
      subscribe: { monthly: false, annual: false },
      packs: Object.fromEntries(packs.map((p) => [p.id, false])),
      canManage: false,
    };
  }
  const subscribed = status.subscription !== null;
  const parts = [`${PRICE_PLACEHOLDER}.`];
  if (subscribed) parts.push('Votre abonnement est actif : gérez-le depuis le portail de facturation.');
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
