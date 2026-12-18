import { InMemorySeriesMemoryStore } from '@manga/series-memory';
import type { ApiKeyRepository, BillingRepository, BubbleReviewRepository, ChapterPageRepository, CostLogRepository, QuotaRepository, SeriesMemberRepository, SeriesOwnerRepository, SessionRepository, Store, UserRepository, WorkflowRepository } from './types.js';
/**
 * Stockage en mémoire (tests et développement). Mono-thread : chaque méthode
 * s'exécute sans interruption entre lecture et écriture, donc consumePage est atomique.
 */
export declare class MemoryStore implements Store {
    private readonly usersById;
    private readonly sessionsByHash;
    private readonly usage;
    private readonly costLogs;
    private readonly owners;
    private chapters;
    private members;
    private workPages;
    private events;
    private reviews;
    private readonly billingAccounts;
    private readonly billingEvents;
    private eventSeq;
    private keys;
    readonly seriesMemory: InMemorySeriesMemoryStore;
    readonly apiKeys: ApiKeyRepository;
    readonly users: UserRepository;
    private billingRow;
    readonly billing: BillingRepository;
    readonly sessions: SessionRepository;
    readonly quotas: QuotaRepository;
    readonly costs: CostLogRepository;
    readonly seriesOwners: SeriesOwnerRepository;
    readonly chapterPages: ChapterPageRepository;
    readonly seriesMembers: SeriesMemberRepository;
    readonly workflow: WorkflowRepository;
    readonly bubbleReviews: BubbleReviewRepository;
    private putReview;
    private dropReviewsOfSeries;
    private findWorkPage;
    private pushEvent;
    private chapterOf;
    ping(): Promise<void>;
    close(): Promise<void>;
}
