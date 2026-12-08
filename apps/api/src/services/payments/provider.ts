/**
 * Abstraction du prestataire de paiement : le reste de l'API ne connaît ni le SDK Stripe ni ses types.
 * Les événements du prestataire sont normalisés en `BillingEvent` (aucune donnée de carte n'y figure).
 */

export interface CheckoutSessionInput {
  customerId: string;
  mode: 'subscription' | 'payment';
  priceId: string;
  successUrl: string;
  cancelUrl: string;
  /** Posées par le serveur (jamais par le client) ; relues dans le webhook signé. */
  metadata: Record<string, string>;
}

export interface CheckoutSession {
  id: string;
  url: string;
}

/** Événement normalisé. `created` : secondes epoch du prestataire. */
export type BillingEvent =
  | {
      kind: 'checkout.completed';
      eventId: string;
      created: number;
      sessionId: string;
      mode: 'subscription' | 'payment' | 'setup';
      /** `paid` quand l'argent est encaissé (les moyens asynchrones passent d'abord par `unpaid`). */
      paid: boolean;
      customerId: string | null;
      subscriptionId: string | null;
      metadata: Record<string, string>;
    }
  | {
      kind: 'subscription.changed';
      eventId: string;
      created: number;
      subscriptionId: string;
      customerId: string | null;
      status: string;
      priceId: string | null;
      currentPeriodEnd: Date | null;
      cancelAtPeriodEnd: boolean;
      /** `customer.subscription.deleted` : l'abonnement est terminé. */
      deleted: boolean;
      metadata: Record<string, string>;
    }
  | {
      kind: 'invoice.payment_failed';
      eventId: string;
      created: number;
      customerId: string | null;
      subscriptionId: string | null;
    }
  | { kind: 'ignored'; eventId: string; type: string };

export class InvalidSignatureError extends Error {
  constructor() {
    super('invalid webhook signature');
    this.name = 'InvalidSignatureError';
  }
}

export interface PaymentProvider {
  createCustomer(input: { userId: string; email: string }): Promise<{ id: string }>;
  createCheckoutSession(input: CheckoutSessionInput): Promise<CheckoutSession>;
  createPortalSession(input: { customerId: string; returnUrl: string }): Promise<{ url: string }>;
  /** Annule immédiatement un abonnement (suppression de compte). Un abonnement déjà inexistant n'est pas une erreur. */
  cancelSubscription(subscriptionId: string): Promise<void>;
  /**
   * Vérifie la signature du corps BRUT et normalise l'événement.
   * Lève `InvalidSignatureError` si la signature est absente, invalide ou expirée.
   */
  parseWebhook(rawBody: Buffer, signatureHeader: string | undefined): BillingEvent;
}
