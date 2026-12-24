import Stripe from 'stripe';
import type { BillingEvent, CheckoutSession, CheckoutSessionInput, PaymentProvider } from './provider.js';
/** Vérifie la signature (corps brut) puis normalise. Aucun appel réseau : utilisable tel quel en test. */
export declare function parseStripeWebhook(rawBody: Buffer, signatureHeader: string | undefined, webhookSecret: string): BillingEvent;
export declare function normalizeStripeEvent(event: Stripe.Event): BillingEvent;
/** Implémentation Stripe (SDK officiel). Les erreurs réseau remontent telles quelles (500 générique côté route). */
export declare class StripePaymentProvider implements PaymentProvider {
    private readonly webhookSecret;
    private readonly stripe;
    constructor(secretKey: string, webhookSecret: string);
    createCustomer(input: {
        userId: string;
        email: string;
    }): Promise<{
        id: string;
    }>;
    createCheckoutSession(input: CheckoutSessionInput): Promise<CheckoutSession>;
    createPortalSession(input: {
        customerId: string;
        returnUrl: string;
    }): Promise<{
        url: string;
    }>;
    cancelSubscription(subscriptionId: string): Promise<void>;
    parseWebhook(rawBody: Buffer, signatureHeader: string | undefined): BillingEvent;
}
