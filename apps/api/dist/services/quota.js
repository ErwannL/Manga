import { PLANS } from '@manga/shared';
/** Début (UTC, `YYYY-MM-01`) de la période de quota contenant `date`. */
export function periodStartFor(date) {
    return `${date.getUTCFullYear()}-${String(date.getUTCMonth() + 1).padStart(2, '0')}-01`;
}
function periodEndFor(date) {
    return new Date(Date.UTC(date.getUTCFullYear(), date.getUTCMonth() + 1, 1)).toISOString().slice(0, 10);
}
export class QuotaService {
    store;
    clock;
    constructor(store, clock = () => new Date()) {
        this.store = store;
        this.clock = clock;
    }
    /**
     * Réserve (consomme atomiquement) une page : quota du plan d'abord, puis crédits.
     * Renvoie null si le quota ET les crédits sont épuisés.
     */
    async reserve(user) {
        const periodStart = periodStartFor(this.clock());
        const source = await this.store.quotas.consumePage(user.id, periodStart, PLANS[user.plan].pagesPerPeriod);
        return source ? { userId: user.id, periodStart, source } : null;
    }
    /** Restitue la page réservée (ex. échec du pipeline avant résultat). */
    async refund(reservation) {
        await this.store.quotas.refundPage(reservation.userId, reservation.periodStart, reservation.source);
    }
    async status(userId) {
        const user = await this.store.users.findById(userId);
        if (!user)
            throw new Error('user not found');
        const now = this.clock();
        const periodStart = periodStartFor(now);
        const pagesUsed = await this.store.quotas.pagesUsed(userId, periodStart);
        const pagesPerPeriod = PLANS[user.plan].pagesPerPeriod;
        return {
            plan: user.plan,
            pagesPerPeriod,
            pagesUsed,
            pagesRemaining: Math.max(0, pagesPerPeriod - pagesUsed),
            credits: user.credits,
            periodStart,
            periodEnd: periodEndFor(now),
        };
    }
}
//# sourceMappingURL=quota.js.map