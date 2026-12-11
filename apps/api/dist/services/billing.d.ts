import type { BillingStatus, CheckoutInput } from '@manga/shared';
import type { StripeConfig } from '../config.js';
import type { Store, UserRecord } from '../repositories/types.js';
import type { BillingEvent, PaymentProvider } from './payments/provider.js';
export type HandleResult = 'processed' | 'duplicate' | 'ignored';
/**
 * Paiement : création des sessions Checkout / portail et application des événements du prestataire.
 * Les plans, quantités de crédits et prix viennent de la configuration (`PLANS`, `CREDIT_PACKS`, identifiants
 * de prix) : le client ne fournit jamais un montant. Les effets ne viennent que d'événements dont la signature
 * a été vérifiée.
 */
export declare class BillingService {
    private readonly store;
    private readonly config;
    private readonly provider;
    constructor(store: Store, config: StripeConfig | undefined, provider: PaymentProvider | undefined);
    get enabled(): boolean;
    private ready;
    /** Vérifie la signature du corps brut ; lève `InvalidSignatureError`. */
    parseWebhook(rawBody: Buffer, signatureHeader: string | undefined): BillingEvent;
    private priceFor;
    private customerFor;
    createCheckout(user: UserRecord, input: CheckoutInput): Promise<{
        url: string;
    }>;
    /**
     * Suppression de compte : annule l'abonnement actif chez le prestataire AVANT toute suppression locale.
     * Sans paiement configuré ou sans abonnement actif : ne fait rien. Échec du prestataire : 502, rien n'est supprimé.
     */
    cancelForAccountDeletion(userId: string): Promise<void>;
    createPortal(user: UserRecord): Promise<{
        url: string;
    }>;
    status(user: UserRecord): Promise<BillingStatus>;
    /**
     * Applique un événement vérifié, une seule fois (table des événements traités). En cas d'échec, la marque est
     * retirée pour que le prestataire réessaie (la route répond alors 500).
     */
    handleEvent(event: BillingEvent): Promise<HandleResult>;
    private resolveAccount;
    private planForPrice;
    private apply;
    private applyCheckout;
    private applySubscription;
    private applyPaymentFailed;
}
