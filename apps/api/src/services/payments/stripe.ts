import Stripe from 'stripe';
import { InvalidSignatureError } from './provider.js';
import type { BillingEvent, CheckoutSession, CheckoutSessionInput, PaymentProvider } from './provider.js';

const idOf = (v: string | { id: string } | null | undefined): string | null => (typeof v === 'string' ? v : (v?.id ?? null));

const cleanMetadata = (m: Stripe.Metadata | null | undefined): Record<string, string> => ({ ...(m ?? {}) });

/** Vérifie la signature (corps brut) puis normalise. Aucun appel réseau : utilisable tel quel en test. */
export function parseStripeWebhook(rawBody: Buffer, signatureHeader: string | undefined, webhookSecret: string): BillingEvent {
  if (!signatureHeader) throw new InvalidSignatureError();
  let event: Stripe.Event;
  try {
    event = Stripe.webhooks.constructEvent(rawBody, signatureHeader, webhookSecret);
  } catch {
    throw new InvalidSignatureError();
  }
  return normalizeStripeEvent(event);
}

export function normalizeStripeEvent(event: Stripe.Event): BillingEvent {
  const base = { eventId: event.id, created: event.created };
  switch (event.type) {
    case 'checkout.session.completed':
    case 'checkout.session.async_payment_succeeded': {
      const s = event.data.object;
      return {
        kind: 'checkout.completed',
        ...base,
        sessionId: s.id,
        mode: s.mode === 'payment' ? 'payment' : s.mode === 'subscription' ? 'subscription' : 'setup',
        paid: s.payment_status === 'paid' || s.payment_status === 'no_payment_required',
        customerId: idOf(s.customer),
        subscriptionId: idOf(s.subscription),
        metadata: cleanMetadata(s.metadata),
      };
    }
    case 'customer.subscription.created':
    case 'customer.subscription.updated':
    case 'customer.subscription.deleted': {
      const sub = event.data.object;
      const item = sub.items.data[0];
      return {
        kind: 'subscription.changed',
        ...base,
        subscriptionId: sub.id,
        customerId: idOf(sub.customer),
        status: sub.status,
        priceId: item?.price.id ?? null,
        currentPeriodEnd: item ? new Date(item.current_period_end * 1000) : null,
        cancelAtPeriodEnd: sub.cancel_at_period_end,
        deleted: event.type === 'customer.subscription.deleted',
        metadata: cleanMetadata(sub.metadata),
      };
    }
    case 'invoice.payment_failed': {
      const inv = event.data.object;
      const sub = inv.parent?.subscription_details?.subscription;
      return { kind: 'invoice.payment_failed', ...base, customerId: idOf(inv.customer), subscriptionId: idOf(sub) };
    }
    default:
      return { kind: 'ignored', eventId: event.id, type: event.type };
  }
}

/** Implémentation Stripe (SDK officiel). Les erreurs réseau remontent telles quelles (500 générique côté route). */
export class StripePaymentProvider implements PaymentProvider {
  private readonly stripe: Stripe;

  constructor(
    secretKey: string,
    private readonly webhookSecret: string,
  ) {
    this.stripe = new Stripe(secretKey, { maxNetworkRetries: 1, timeout: 15_000 });
  }

  async createCustomer(input: { userId: string; email: string }): Promise<{ id: string }> {
    const c = await this.stripe.customers.create({ email: input.email, metadata: { userId: input.userId } });
    return { id: c.id };
  }

  async createCheckoutSession(input: CheckoutSessionInput): Promise<CheckoutSession> {
    const s = await this.stripe.checkout.sessions.create({
      mode: input.mode,
      customer: input.customerId,
      line_items: [{ price: input.priceId, quantity: 1 }],
      success_url: input.successUrl,
      cancel_url: input.cancelUrl,
      client_reference_id: input.metadata['userId'],
      metadata: input.metadata,
      // Les événements d'abonnement portent aussi l'identifiant utilisateur.
      ...(input.mode === 'subscription' ? { subscription_data: { metadata: input.metadata } } : {}),
    });
    if (!s.url) throw new Error('Stripe checkout session without url');
    return { id: s.id, url: s.url };
  }

  async createPortalSession(input: { customerId: string; returnUrl: string }): Promise<{ url: string }> {
    const s = await this.stripe.billingPortal.sessions.create({ customer: input.customerId, return_url: input.returnUrl });
    return { url: s.url };
  }

  async cancelSubscription(subscriptionId: string): Promise<void> {
    try {
      await this.stripe.subscriptions.cancel(subscriptionId);
    } catch (err) {
      // Déjà supprimé côté Stripe : l'objectif (plus d'abonnement actif) est atteint.
      if (err instanceof Stripe.errors.StripeError && err.code === 'resource_missing') return;
      throw err;
    }
  }

  parseWebhook(rawBody: Buffer, signatureHeader: string | undefined): BillingEvent {
    return parseStripeWebhook(rawBody, signatureHeader, this.webhookSecret);
  }
}
