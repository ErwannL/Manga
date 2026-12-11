import { randomUUID } from 'node:crypto';
import { parseStripeWebhook } from './stripe.js';
/**
 * Prestataire factice pour les tests : aucun réseau, les appels sont enregistrés.
 * `parseWebhook` utilise la VRAIE vérification de signature Stripe (secret local de test),
 * de sorte que les webhooks des tests sont signés avec `stripe.webhooks.generateTestHeaderString`.
 */
export class FakePaymentProvider {
    webhookSecret;
    customers = [];
    checkouts = [];
    portals = [];
    cancelled = [];
    /** Test : fait échouer `cancelSubscription` (erreur Stripe simulée). */
    failCancel = false;
    constructor(webhookSecret) {
        this.webhookSecret = webhookSecret;
    }
    createCustomer(input) {
        const id = `cus_fake_${randomUUID().slice(0, 8)}`;
        this.customers.push({ id, ...input });
        return Promise.resolve({ id });
    }
    createCheckoutSession(input) {
        const id = `cs_test_${randomUUID().slice(0, 8)}`;
        this.checkouts.push({ ...input, id });
        return Promise.resolve({ id, url: `https://checkout.stripe.test/c/pay/${id}` });
    }
    createPortalSession(input) {
        this.portals.push(input);
        return Promise.resolve({ url: `https://billing.stripe.test/p/session/${input.customerId}` });
    }
    cancelSubscription(subscriptionId) {
        if (this.failCancel)
            return Promise.reject(new Error('stripe unavailable'));
        this.cancelled.push(subscriptionId);
        return Promise.resolve();
    }
    parseWebhook(rawBody, signatureHeader) {
        return parseStripeWebhook(rawBody, signatureHeader, this.webhookSecret);
    }
}
//# sourceMappingURL=fake.js.map