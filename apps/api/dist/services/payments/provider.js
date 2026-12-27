/**
 * Abstraction du prestataire de paiement : le reste de l'API ne connaît ni le SDK Stripe ni ses types.
 * Les événements du prestataire sont normalisés en `BillingEvent` (aucune donnée de carte n'y figure).
 */
export class InvalidSignatureError extends Error {
    constructor() {
        super('invalid webhook signature');
        this.name = 'InvalidSignatureError';
    }
}
//# sourceMappingURL=provider.js.map