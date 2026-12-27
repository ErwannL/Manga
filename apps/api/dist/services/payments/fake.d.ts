import type { BillingEvent, CheckoutSession, CheckoutSessionInput, PaymentProvider } from './provider.js';
/**
 * Prestataire factice pour les tests : aucun réseau, les appels sont enregistrés.
 * `parseWebhook` utilise la VRAIE vérification de signature Stripe (secret local de test),
 * de sorte que les webhooks des tests sont signés avec `stripe.webhooks.generateTestHeaderString`.
 */
export declare class FakePaymentProvider implements PaymentProvider {
    private readonly webhookSecret;
    readonly customers: Array<{
        id: string;
        userId: string;
        email: string;
    }>;
    readonly checkouts: Array<CheckoutSessionInput & {
        id: string;
    }>;
    readonly portals: Array<{
        customerId: string;
        returnUrl: string;
    }>;
    readonly cancelled: string[];
    /** Test : fait échouer `cancelSubscription` (erreur Stripe simulée). */
    failCancel: boolean;
    constructor(webhookSecret: string);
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
