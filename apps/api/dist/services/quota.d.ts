import type { QuotaStatus } from '@manga/shared';
import type { ConsumeSource, Store, UserRecord } from '../repositories/types.js';
export interface Reservation {
    userId: string;
    periodStart: string;
    source: ConsumeSource;
}
/** Début (UTC, `YYYY-MM-01`) de la période de quota contenant `date`. */
export declare function periodStartFor(date: Date): string;
export declare class QuotaService {
    private readonly store;
    private readonly clock;
    constructor(store: Store, clock?: () => Date);
    /**
     * Réserve (consomme atomiquement) une page : quota du plan d'abord, puis crédits.
     * Renvoie null si le quota ET les crédits sont épuisés.
     */
    reserve(user: UserRecord): Promise<Reservation | null>;
    /** Restitue la page réservée (ex. échec du pipeline avant résultat). */
    refund(reservation: Reservation): Promise<void>;
    status(userId: string): Promise<QuotaStatus>;
}
