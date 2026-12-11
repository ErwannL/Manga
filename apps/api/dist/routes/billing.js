import { checkoutInputSchema } from '@manga/shared';
import { AppError } from '../errors.js';
import { InvalidSignatureError } from '../services/payments/provider.js';
export function registerBillingRoutes(app) {
    const rateLimit = { max: app.appConfig.billingRateLimitMax, timeWindow: 60_000 };
    const guard = { preHandler: app.requireAuth, config: { rateLimit } };
    const billing = app.services.billing;
    const user = (request) => {
        if (!request.user)
            throw new AppError(401, 'UNAUTHENTICATED', 'Authentification requise');
        return request.user;
    };
    // Ordre des contrôles : 401 sans session, puis 400 (entrée invalide), puis 503 PAYMENTS_DISABLED sans configuration.
    app.post('/billing/checkout', guard, async (request) => {
        const input = checkoutInputSchema.parse(request.body);
        return billing.createCheckout(user(request), input);
    });
    app.post('/billing/portal', guard, async (request) => billing.createPortal(user(request)));
    app.get('/billing/status', guard, async (request) => billing.status(user(request)));
    // Webhook : corps BRUT (la signature porte sur les octets exacts), non authentifié par session, sans rate limiting
    // (Stripe peut rafaler) ; la signature est la seule porte d'entrée. Portée encapsulée : le parseur JSON des autres
    // routes n'est pas modifié.
    void app.register((scope, _opts, done) => {
        scope.addContentTypeParser('application/json', { parseAs: 'buffer' }, (_req, body, next) => next(null, body));
        scope.post('/billing/webhook', async (request, reply) => {
            if (!billing.enabled)
                throw new AppError(503, 'PAYMENTS_DISABLED', 'Le paiement n’est pas disponible pour le moment');
            const raw = request.body;
            if (!Buffer.isBuffer(raw))
                throw new AppError(400, 'INVALID_SIGNATURE', 'Signature invalide');
            const header = request.headers['stripe-signature'];
            let event;
            try {
                event = billing.parseWebhook(raw, typeof header === 'string' ? header : undefined);
            }
            catch (err) {
                if (err instanceof InvalidSignatureError)
                    throw new AppError(400, 'INVALID_SIGNATURE', 'Signature invalide');
                throw err;
            }
            const result = await billing.handleEvent(event);
            return reply.status(200).send({ received: true, result });
        });
        done();
    });
}
//# sourceMappingURL=billing.js.map