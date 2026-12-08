import { CREDIT_PACKS } from '@manga/shared';
import type { BillingStatus, CheckoutInput, PlanId } from '@manga/shared';
import type { StripeConfig } from '../config.js';
import { AppError } from '../errors.js';
import type { BillingAccountRecord, Store, SubscriptionState, UserRecord } from '../repositories/types.js';
import type { BillingEvent, PaymentProvider } from './payments/provider.js';

/** Statuts d'abonnement donnant droit au plan payant (`past_due` : délai de grâce, Stripe relance puis résilie). */
const PAID_STATUSES = new Set(['active', 'trialing', 'past_due']);
/** Statuts terminaux ou suspendus : retour au plan gratuit. */
const ENDED_STATUSES = new Set(['canceled', 'unpaid', 'incomplete_expired', 'paused']);

export type HandleResult = 'processed' | 'duplicate' | 'ignored';

const paymentsDisabled = (detail?: string): AppError =>
  new AppError(503, 'PAYMENTS_DISABLED', detail ?? 'Le paiement n’est pas disponible pour le moment');

/**
 * Paiement : création des sessions Checkout / portail et application des événements du prestataire.
 * Les plans, quantités de crédits et prix viennent de la configuration (`PLANS`, `CREDIT_PACKS`, identifiants
 * de prix) : le client ne fournit jamais un montant. Les effets ne viennent que d'événements dont la signature
 * a été vérifiée.
 */
export class BillingService {
  constructor(
    private readonly store: Store,
    private readonly config: StripeConfig | undefined,
    private readonly provider: PaymentProvider | undefined,
  ) {}

  get enabled(): boolean {
    return this.config !== undefined && this.provider !== undefined;
  }

  private ready(): { config: StripeConfig; provider: PaymentProvider } {
    if (!this.config || !this.provider) throw paymentsDisabled();
    return { config: this.config, provider: this.provider };
  }

  /** Vérifie la signature du corps brut ; lève `InvalidSignatureError`. */
  parseWebhook(rawBody: Buffer, signatureHeader: string | undefined): BillingEvent {
    return this.ready().provider.parseWebhook(rawBody, signatureHeader);
  }

  private priceFor(config: StripeConfig, input: CheckoutInput): { priceId: string; mode: 'subscription' | 'payment' } {
    if (input.kind === 'credits') {
      if (!CREDIT_PACKS.some((p) => p.id === input.pack)) throw new AppError(400, 'UNKNOWN_PACK', 'Pack de crédits inconnu');
      const priceId = config.creditPrices[input.pack];
      if (!priceId) throw paymentsDisabled('Ce pack n’est pas disponible pour le moment');
      return { priceId, mode: 'payment' };
    }
    const priceId = input.kind === 'monthly' ? config.priceMonthly : config.priceAnnual;
    if (!priceId) throw paymentsDisabled('Cet abonnement n’est pas disponible pour le moment');
    return { priceId, mode: 'subscription' };
  }

  private async customerFor(user: UserRecord, provider: PaymentProvider): Promise<string> {
    const existing = (await this.store.billing.get(user.id))?.customerId;
    if (existing) return existing;
    const created = await provider.createCustomer({ userId: user.id, email: user.email });
    // Deux demandes concurrentes : la première associée gagne (l'autre client Stripe reste orphelin, sans effet).
    return this.store.billing.setCustomerIfAbsent(user.id, created.id);
  }

  async createCheckout(user: UserRecord, input: CheckoutInput): Promise<{ url: string }> {
    const { config, provider } = this.ready();
    const { priceId, mode } = this.priceFor(config, input);
    if (mode === 'subscription') {
      const account = await this.store.billing.get(user.id);
      if (account?.subscriptionId && account.subscriptionStatus && PAID_STATUSES.has(account.subscriptionStatus)) {
        throw new AppError(409, 'ALREADY_SUBSCRIBED', 'Un abonnement est déjà actif : utilisez la gestion de l’abonnement');
      }
    }
    const customerId = await this.customerFor(user, provider);
    const session = await provider.createCheckoutSession({
      customerId,
      mode,
      priceId,
      successUrl: `${config.siteUrl}/paiement/?statut=succes`,
      cancelUrl: `${config.siteUrl}/paiement/?statut=annule`,
      metadata: { userId: user.id, kind: input.kind, ...(input.kind === 'credits' ? { pack: input.pack } : {}) },
    });
    return { url: session.url };
  }

  /**
   * Suppression de compte : annule l'abonnement actif chez le prestataire AVANT toute suppression locale.
   * Sans paiement configuré ou sans abonnement actif : ne fait rien. Échec du prestataire : 502, rien n'est supprimé.
   */
  async cancelForAccountDeletion(userId: string): Promise<void> {
    if (!this.config || !this.provider) return;
    const account = await this.store.billing.get(userId);
    if (!account?.subscriptionId || !account.subscriptionStatus || ENDED_STATUSES.has(account.subscriptionStatus)) return;
    try {
      await this.provider.cancelSubscription(account.subscriptionId);
    } catch {
      throw new AppError(502, 'PAYMENT_PROVIDER_ERROR', 'Impossible d’annuler l’abonnement pour le moment, réessayez plus tard');
    }
  }

  async createPortal(user: UserRecord): Promise<{ url: string }> {
    const { config, provider } = this.ready();
    const customerId = (await this.store.billing.get(user.id))?.customerId;
    if (!customerId) throw new AppError(404, 'NO_CUSTOMER', 'Aucun paiement enregistré pour ce compte');
    const session = await provider.createPortalSession({ customerId, returnUrl: `${config.siteUrl}/compte/` });
    return { url: session.url };
  }

  async status(user: UserRecord): Promise<BillingStatus> {
    const { config } = this.ready();
    const account = await this.store.billing.get(user.id);
    const sub =
      account?.subscriptionId && account.subscriptionStatus && !ENDED_STATUSES.has(account.subscriptionStatus)
        ? {
            status: account.subscriptionStatus,
            currentPeriodEnd: account.currentPeriodEnd?.toISOString() ?? null,
            cancelAtPeriodEnd: account.cancelAtPeriodEnd,
          }
        : null;
    return {
      plan: user.plan,
      credits: user.credits,
      subscription: sub,
      canManage: Boolean(account?.customerId),
      available: {
        monthly: Boolean(config.priceMonthly),
        annual: Boolean(config.priceAnnual),
        credits: CREDIT_PACKS.filter((p) => config.creditPrices[p.id]).map((p) => p.id),
      },
    };
  }

  /**
   * Applique un événement vérifié, une seule fois (table des événements traités). En cas d'échec, la marque est
   * retirée pour que le prestataire réessaie (la route répond alors 500).
   */
  async handleEvent(event: BillingEvent): Promise<HandleResult> {
    const { config } = this.ready();
    if (event.kind === 'ignored') return 'ignored';
    if (!(await this.store.billing.claimEvent(event.eventId, event.kind))) return 'duplicate';
    const claimed = [event.eventId];
    try {
      const outcome = await this.apply(event, config, claimed);
      return outcome;
    } catch (err) {
      for (const id of claimed) await this.store.billing.releaseEvent(id).catch(() => undefined);
      throw err;
    }
  }

  private async resolveAccount(
    event: { customerId: string | null; subscriptionId: string | null; metadata?: Record<string, string> },
  ): Promise<{ userId: string; account: BillingAccountRecord | undefined } | undefined> {
    const billing = this.store.billing;
    const account =
      (event.subscriptionId ? await billing.findBySubscriptionId(event.subscriptionId) : undefined) ??
      (event.customerId ? await billing.findByCustomerId(event.customerId) : undefined);
    const userId = account?.userId ?? event.metadata?.['userId'];
    if (!userId) return undefined;
    // Compte supprimé entre-temps : rien à appliquer.
    if (!(await this.store.users.findById(userId))) return undefined;
    return { userId, account: account ?? (await billing.get(userId)) };
  }

  private planForPrice(config: StripeConfig, priceId: string | null, kind: string | undefined): PlanId | undefined {
    if (priceId && priceId === config.priceMonthly) return 'monthly';
    if (priceId && priceId === config.priceAnnual) return 'annual';
    if (!priceId && (kind === 'monthly' || kind === 'annual')) return kind;
    return undefined;
  }

  private async apply(event: Exclude<BillingEvent, { kind: 'ignored' }>, config: StripeConfig, claimed: string[]): Promise<HandleResult> {
    switch (event.kind) {
      case 'checkout.completed':
        return this.applyCheckout(event, config, claimed);
      case 'subscription.changed':
        return this.applySubscription(event, config);
      case 'invoice.payment_failed':
        return this.applyPaymentFailed(event);
    }
  }

  private async applyCheckout(
    event: Extract<BillingEvent, { kind: 'checkout.completed' }>,
    config: StripeConfig,
    claimed: string[],
  ): Promise<HandleResult> {
    // Paiement différé (virement, SEPA…) : on attend `async_payment_succeeded`, qui revient ici avec paid = true.
    if (!event.paid || event.mode === 'setup') return 'ignored';
    const target = await this.resolveAccount(event);
    if (!target) return 'ignored';
    // Une session de paiement n'est créditée qu'une fois, même si `completed` et `async_payment_succeeded` arrivent tous deux.
    const sessionKey = `checkout:${event.sessionId}`;
    if (!(await this.store.billing.claimEvent(sessionKey, 'checkout.session'))) return 'duplicate';
    claimed.push(sessionKey);

    const kind = event.metadata['kind'];
    if (event.mode === 'payment' && kind === 'credits') {
      const pack = CREDIT_PACKS.find((p) => p.id === event.metadata['pack']);
      // Le pack n'est jamais déduit d'un montant ni d'une quantité envoyés par le client : seulement de la configuration.
      if (!pack || !config.creditPrices[pack.id]) return 'ignored';
      await this.store.users.addCredits(target.userId, pack.pages);
      if (event.customerId) await this.store.billing.setCustomerIfAbsent(target.userId, event.customerId);
      return 'processed';
    }
    if (event.mode === 'subscription' && event.subscriptionId) {
      const plan = this.planForPrice(config, null, kind);
      if (!plan) return 'ignored';
      const current = target.account;
      // Un événement d'abonnement plus récent a déjà été appliqué : ne pas le réécraser.
      const at = new Date(event.created * 1000);
      if (current?.subscriptionId === event.subscriptionId && current.subscriptionEventAt && current.subscriptionEventAt > at) {
        return 'ignored';
      }
      if (event.customerId) await this.store.billing.setCustomerIfAbsent(target.userId, event.customerId);
      await this.store.billing.saveSubscription(target.userId, {
        subscriptionId: event.subscriptionId,
        subscriptionStatus: 'active',
        subscriptionPriceId: plan === 'monthly' ? (config.priceMonthly ?? null) : (config.priceAnnual ?? null),
        currentPeriodEnd: current?.subscriptionId === event.subscriptionId ? current.currentPeriodEnd : null,
        cancelAtPeriodEnd: false,
        subscriptionEventAt: at,
      });
      await this.store.users.setPlan(target.userId, plan);
      return 'processed';
    }
    return 'ignored';
  }

  private async applySubscription(
    event: Extract<BillingEvent, { kind: 'subscription.changed' }>,
    config: StripeConfig,
  ): Promise<HandleResult> {
    const target = await this.resolveAccount(event);
    if (!target) return 'ignored';
    const current = target.account;
    const at = new Date(event.created * 1000);
    // Événement en retard (déjà dépassé par un plus récent sur le même abonnement).
    if (current?.subscriptionId === event.subscriptionId && current.subscriptionEventAt && current.subscriptionEventAt > at) {
      return 'ignored';
    }
    // Autre abonnement que celui en cours (ancien abonnement résilié après un nouveau, par exemple) : sans effet.
    if (
      current?.subscriptionId &&
      current.subscriptionId !== event.subscriptionId &&
      current.subscriptionStatus &&
      PAID_STATUSES.has(current.subscriptionStatus)
    ) {
      return 'ignored';
    }

    const ended = event.deleted || ENDED_STATUSES.has(event.status);
    let plan: PlanId | undefined;
    if (ended) plan = 'free';
    else if (PAID_STATUSES.has(event.status)) plan = this.planForPrice(config, event.priceId, event.metadata['kind']);
    // `incomplete` (premier paiement en attente) : aucun droit tant que le paiement n'est pas confirmé.

    const state: SubscriptionState = {
      subscriptionId: event.subscriptionId,
      subscriptionStatus: event.deleted ? 'canceled' : event.status,
      subscriptionPriceId: event.priceId,
      currentPeriodEnd: ended ? null : event.currentPeriodEnd,
      cancelAtPeriodEnd: ended ? false : event.cancelAtPeriodEnd,
      subscriptionEventAt: at,
    };
    await this.store.billing.saveSubscription(target.userId, state);
    if (event.customerId) await this.store.billing.setCustomerIfAbsent(target.userId, event.customerId);
    if (plan) await this.store.users.setPlan(target.userId, plan);
    return 'processed';
  }

  private async applyPaymentFailed(event: Extract<BillingEvent, { kind: 'invoice.payment_failed' }>): Promise<HandleResult> {
    const target = await this.resolveAccount({ ...event });
    const current = target?.account;
    if (!target || !current?.subscriptionId) return 'ignored';
    if (event.subscriptionId && event.subscriptionId !== current.subscriptionId) return 'ignored';
    if (current.subscriptionStatus && ENDED_STATUSES.has(current.subscriptionStatus)) return 'ignored';
    const at = new Date(event.created * 1000);
    if (current.subscriptionEventAt && current.subscriptionEventAt > at) return 'ignored';
    // Le plan reste acquis pendant la relance (Stripe résilie ensuite : `customer.subscription.deleted`).
    await this.store.billing.saveSubscription(target.userId, {
      subscriptionId: current.subscriptionId,
      subscriptionStatus: 'past_due',
      subscriptionPriceId: current.subscriptionPriceId,
      currentPeriodEnd: current.currentPeriodEnd,
      cancelAtPeriodEnd: current.cancelAtPeriodEnd,
      subscriptionEventAt: at,
    });
    return 'processed';
  }
}
