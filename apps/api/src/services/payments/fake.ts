import { randomUUID } from 'node:crypto';
import { parseStripeWebhook } from './stripe.js';
import type { BillingEvent, CheckoutSession, CheckoutSessionInput, PaymentProvider } from './provider.js';

/**
 * Prestataire factice pour les tests : aucun réseau, les appels sont enregistrés.
 * `parseWebhook` utilise la VRAIE vérification de signature Stripe (secret local de test),
 * de sorte que les webhooks des tests sont signés avec `stripe.webhooks.generateTestHeaderString`.
 */
export class FakePaymentProvider implements PaymentProvider {
  readonly customers: Array<{ id: string; userId: string; email: string }> = [];
  readonly checkouts: Array<CheckoutSessionInput & { id: string }> = [];
  readonly portals: Array<{ customerId: string; returnUrl: string }> = [];

  readonly cancelled: string[] = [];
  /** Test : fait échouer `cancelSubscription` (erreur Stripe simulée). */
  failCancel = false;

  constructor(private readonly webhookSecret: string) {}

  createCustomer(input: { userId: string; email: string }): Promise<{ id: string }> {
    const id = `cus_fake_${randomUUID().slice(0, 8)}`;
    this.customers.push({ id, ...input });
    return Promise.resolve({ id });
  }

  createCheckoutSession(input: CheckoutSessionInput): Promise<CheckoutSession> {
    const id = `cs_test_${randomUUID().slice(0, 8)}`;
    this.checkouts.push({ ...input, id });
    return Promise.resolve({ id, url: `https://checkout.stripe.test/c/pay/${id}` });
  }

  createPortalSession(input: { customerId: string; returnUrl: string }): Promise<{ url: string }> {
    this.portals.push(input);
    return Promise.resolve({ url: `https://billing.stripe.test/p/session/${input.customerId}` });
  }

  cancelSubscription(subscriptionId: string): Promise<void> {
    if (this.failCancel) return Promise.reject(new Error('stripe unavailable'));
    this.cancelled.push(subscriptionId);
    return Promise.resolve();
  }

  parseWebhook(rawBody: Buffer, signatureHeader: string | undefined): BillingEvent {
    return parseStripeWebhook(rawBody, signatureHeader, this.webhookSecret);
  }
}
