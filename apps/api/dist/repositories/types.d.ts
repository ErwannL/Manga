import type { AiCostLog, BubbleReviewStatus, MemberRole, PageStatus, PlanId, SeriesRole, TargetLanguageCode, WorkBubble } from '@manga/shared';
import type { SeriesMemoryStore } from '@manga/series-memory';
export interface UserRecord {
    id: string;
    email: string;
    passwordHash: string;
    plan: PlanId;
    /** Pages achetées en packs, consommées après épuisement du quota de période. */
    credits: number;
    termsAcceptedAt: Date;
    termsVersion: string;
    /** Langue cible préférée (liste fermée, défaut 'fr'). */
    targetLanguage: TargetLanguageCode;
    createdAt: Date;
}
export interface NewUser {
    email: string;
    passwordHash: string;
    termsAcceptedAt: Date;
    termsVersion: string;
}
export interface UserRepository {
    /** Lève EmailTakenError si l'email existe déjà. */
    create(input: NewUser): Promise<UserRecord>;
    findByEmail(email: string): Promise<UserRecord | undefined>;
    findById(id: string): Promise<UserRecord | undefined>;
    /**
     * Supprime l'utilisateur et toutes ses données (sessions, quotas, journal de coûts) ainsi que les séries
     * qu'il possède (mémoire, membres, pages, historique), de façon atomique.
     */
    delete(id: string): Promise<void>;
    addCredits(id: string, pages: number): Promise<void>;
    /** Plan courant (piloté par les événements de paiement vérifiés). */
    setPlan(id: string, plan: PlanId): Promise<void>;
    /** Langue cible préférée du compte (déjà validée contre la liste fermée). */
    setTargetLanguage(id: string, language: TargetLanguageCode): Promise<void>;
}
export interface SessionRepository {
    create(tokenHash: string, userId: string, expiresAt: Date): Promise<void>;
    findUserId(tokenHash: string, now: Date): Promise<string | undefined>;
    delete(tokenHash: string): Promise<void>;
}
export type ConsumeSource = 'plan' | 'credit';
export interface QuotaRepository {
    /**
     * Consomme une page de façon ATOMIQUE : d'abord le quota de période
     * (si pagesUsed < planLimit), sinon un crédit. Renvoie null si tout est épuisé.
     */
    consumePage(userId: string, periodStart: string, planLimit: number): Promise<ConsumeSource | null>;
    /** Restitue une page précédemment consommée (échec du pipeline). */
    refundPage(userId: string, periodStart: string, source: ConsumeSource): Promise<void>;
    pagesUsed(userId: string, periodStart: string): Promise<number>;
}
export interface NewCostLog {
    userId: string;
    provider: string;
    model: string;
    inputUnits: number;
    outputUnits: number;
    costMicroEur: number;
    createdAt: Date;
}
export interface CostLogRepository {
    add(entry: NewCostLog): Promise<AiCostLog>;
    /** Plus récents d'abord. */
    listForUser(userId: string, limit: number): Promise<AiCostLog[]>;
    totalMicroEur(userId: string): Promise<number>;
}
/** Propriétaire des séries : la mémoire de série (@manga/series-memory) ne connaît pas les utilisateurs. */
export interface SeriesOwnerRepository {
    add(userId: string, seriesId: string): Promise<void>;
    owns(userId: string, seriesId: string): Promise<boolean>;
    listIds(userId: string): Promise<string[]>;
}
export interface ChapterEntry {
    source: string;
    translation: string;
    sourceLang: string;
}
/** Page déjà traduite d'un chapitre (contexte des pages suivantes). */
export interface ChapterPageRecord {
    seriesId: string | null;
    chapterId: string;
    /** Position dans le chapitre (ordre de traduction, 0 = première). */
    pageIndex: number;
    /** Dans l'ordre de lecture. */
    entries: ChapterEntry[];
    createdAt: Date;
}
export interface ChapterPageRepository {
    /** Les `limit` dernières pages du chapitre de l'utilisateur, de la plus ancienne à la plus récente. */
    list(userId: string, seriesId: string | null, chapterId: string, limit: number): Promise<ChapterPageRecord[]>;
    /** Ajoute une page au chapitre (index = nombre de pages déjà enregistrées). */
    append(userId: string, seriesId: string | null, chapterId: string, entries: ChapterEntry[], now: Date): Promise<void>;
    /** Toutes les pages de l'utilisateur (export RGPD). */
    listForUser(userId: string): Promise<ChapterPageRecord[]>;
    deleteForSeries(seriesId: string): Promise<void>;
}
export interface SeriesMemberRecord {
    seriesId: string;
    userId: string;
    role: MemberRole;
    invitedBy: string | null;
    createdAt: Date;
}
/** Membres invités d'une série (le propriétaire est porté par `SeriesOwnerRepository`). */
export interface SeriesMemberRepository {
    /** Ajoute le membre ou change son rôle. */
    upsert(seriesId: string, userId: string, role: MemberRole, invitedBy: string, now: Date): Promise<SeriesMemberRecord>;
    get(seriesId: string, userId: string): Promise<SeriesMemberRecord | undefined>;
    /** Du plus ancien au plus récent. */
    listForSeries(seriesId: string): Promise<SeriesMemberRecord[]>;
    /** Adhésions de l'utilisateur (séries des autres), de la plus ancienne à la plus récente. */
    listForUser(userId: string): Promise<SeriesMemberRecord[]>;
    remove(seriesId: string, userId: string): Promise<boolean>;
}
export interface WorkPageRecord {
    id: string;
    seriesId: string;
    chapterId: string;
    pageIndex: number;
    status: PageStatus;
    /** Incrémentée à chaque écriture (contrôle de concurrence optimiste). */
    version: number;
    bubbles: WorkBubble[];
    createdBy: string | null;
    createdAt: Date;
    updatedAt: Date;
}
export type HistoryType = 'bubble_edit' | 'transition' | 'comment';
/** Événement d'historique (immuable). `authorId` devient null à la suppression du compte de l'auteur. */
export interface HistoryRecord {
    id: string;
    pageId: string;
    seriesId: string;
    chapterId: string;
    pageIndex: number;
    type: HistoryType;
    authorId: string | null;
    authorRole: SeriesRole;
    createdAt: Date;
    bubbleIndex: number | null;
    before: string | null;
    after: string | null;
    fromStatus: PageStatus | null;
    toStatus: PageStatus | null;
    comment: string | null;
}
export type NewHistoryEvent = Pick<HistoryRecord, 'type' | 'authorId' | 'authorRole' | 'bubbleIndex' | 'before' | 'after' | 'fromStatus' | 'toStatus' | 'comment'>;
export interface PageChange {
    seriesId: string;
    chapterId: string;
    pageIndex: number;
    /** Statut attendu avant l'écriture ; null = la page ne doit pas encore exister. */
    expectedStatus: PageStatus | null;
    /** Version attendue de la page existante (ignorée à la création) ; si elle diffère : conflit. */
    expectedVersion?: number;
    status: PageStatus;
    bubbles: WorkBubble[];
    /** Auteur de la création (ignoré pour une page existante). */
    authorId: string;
    events: NewHistoryEvent[];
    /** Validation de toutes les bulles (approbation) dans la même transaction : empreintes du texte de chaque bulle, dans l'ordre. */
    validateAll?: {
        reviewerId: string;
        textHashes: string[];
    };
    now: Date;
}
/** Revue d'une bulle (validation ou demande de modification) ; `textHash` est l'empreinte du texte relu. */
export interface BubbleReviewRecord {
    workPageId: string;
    bubbleIndex: number;
    status: BubbleReviewStatus;
    textHash: string;
    /** null : relecteur supprimé (RGPD). */
    reviewerId: string | null;
    updatedAt: Date;
}
export interface BubbleReviewRepository {
    /** Par indice de bulle croissant. */
    list(workPageId: string): Promise<BubbleReviewRecord[]>;
    /** Crée ou remplace la revue de la bulle (une seule par bulle). */
    upsert(review: BubbleReviewRecord): Promise<BubbleReviewRecord>;
    /**
     * Enregistre la revue seulement si son empreinte correspond au texte ACTUEL de la bulle, de façon atomique
     * (page verrouillée, SELECT … FOR UPDATE) : une mise à jour concurrente du texte ne peut pas laisser une revue de l'ancien texte.
     * `hashOf` calcule l'empreinte du texte traduit ; 'stale' si elle diffère de `review.textHash`, 'no_bubble' si la bulle ou la page n'existe plus.
     */
    upsertIfCurrent(review: BubbleReviewRecord, hashOf: (translatedText: string) => string): Promise<BubbleReviewRecord | 'stale' | 'no_bubble'>;
    /** Retire la revue de la bulle ; false s'il n'y en avait pas. */
    remove(workPageId: string, bubbleIndex: number): Promise<boolean>;
    /** Export RGPD : revues faites par l'utilisateur et revues des pages exportées (séries possédées, pages créées). */
    listForUser(userId: string): Promise<BubbleReviewRecord[]>;
}
export interface HistoryFilter {
    seriesId: string;
    chapterId?: string;
    pageIndex?: number;
}
/** Pages de travail et historique. */
export interface WorkflowRepository {
    getPage(seriesId: string, chapterId: string, pageIndex: number): Promise<WorkPageRecord | undefined>;
    getPageById(id: string): Promise<WorkPageRecord | undefined>;
    listPages(seriesId: string, chapterId: string): Promise<WorkPageRecord[]>;
    /** Export RGPD : pages des séries possédées par l'utilisateur et pages qu'il a créées (séries d'autrui comprises). */
    listPagesForUser(userId: string): Promise<WorkPageRecord[]>;
    /**
     * Écrit la page ET ses événements d'historique de façon atomique, uniquement si le statut courant
     * est `expectedStatus` et la version `expectedVersion` si fournie (contrôle optimiste de concurrence). Renvoie null sinon (conflit).
     */
    commit(change: PageChange): Promise<WorkPageRecord | null>;
    /** Ajoute un événement sans toucher à la page (commentaire). */
    addEvent(page: WorkPageRecord, event: NewHistoryEvent, now: Date): Promise<HistoryRecord>;
    /** Du plus ancien au plus récent (ordre d'insertion), borné par `limit`. */
    listHistory(filter: HistoryFilter, limit: number): Promise<HistoryRecord[]>;
    listHistoryByAuthor(userId: string): Promise<HistoryRecord[]>;
    deleteForSeries(seriesId: string): Promise<void>;
}
/** Lien utilisateur / paiement : identifiants du prestataire et état de l'abonnement (aucune donnée de carte). */
export interface BillingAccountRecord {
    userId: string;
    customerId: string | null;
    subscriptionId: string | null;
    subscriptionStatus: string | null;
    subscriptionPriceId: string | null;
    currentPeriodEnd: Date | null;
    cancelAtPeriodEnd: boolean;
    /** `created` du dernier événement appliqué à l'abonnement (écarte les événements en retard). */
    subscriptionEventAt: Date | null;
}
export type SubscriptionState = Pick<BillingAccountRecord, 'subscriptionId' | 'subscriptionStatus' | 'subscriptionPriceId' | 'currentPeriodEnd' | 'cancelAtPeriodEnd' | 'subscriptionEventAt'>;
export interface BillingRepository {
    get(userId: string): Promise<BillingAccountRecord | undefined>;
    findByCustomerId(customerId: string): Promise<BillingAccountRecord | undefined>;
    findBySubscriptionId(subscriptionId: string): Promise<BillingAccountRecord | undefined>;
    /** Associe le client au compte s'il n'en a pas encore ; renvoie l'identifiant retenu (le premier gagne). */
    setCustomerIfAbsent(userId: string, customerId: string): Promise<string>;
    /** Remplace l'état d'abonnement (crée la ligne si besoin). */
    saveSubscription(userId: string, state: SubscriptionState): Promise<void>;
    /** Marque l'événement comme traité ; faux s'il l'était déjà (idempotence atomique). */
    claimEvent(eventId: string, type: string): Promise<boolean>;
    /** Annule la marque (échec du traitement : le prestataire réessaiera). */
    releaseEvent(eventId: string): Promise<void>;
}
/** Clé d'API d'un client (le secret n'est jamais stocké : seulement son empreinte). */
export interface ApiKeyRecord {
    id: string;
    userId: string;
    name: string;
    /** `mk_live_<id public>` / `mk_test_<id public>` : identifie la clé (affichable, non secret). */
    prefix: string;
    /** SHA-256 hexadécimal de la clé complète. */
    keyHash: string;
    createdAt: Date;
    lastUsedAt: Date | null;
    revokedAt: Date | null;
}
export type NewApiKey = Pick<ApiKeyRecord, 'userId' | 'name' | 'prefix' | 'keyHash'> & {
    now: Date;
};
export interface ApiKeyRepository {
    /** Crée la clé ; renvoie null si le compte a déjà `maxActive` clés actives (contrôle atomique). */
    create(input: NewApiKey, maxActive: number): Promise<ApiKeyRecord | null>;
    findByPrefix(prefix: string): Promise<ApiKeyRecord | undefined>;
    /** Plus anciennes d'abord, révoquées comprises. */
    listForUser(userId: string): Promise<ApiKeyRecord[]>;
    /** Révoque la clé du compte ; faux si elle n'existe pas pour ce compte (ou déjà révoquée). */
    revoke(userId: string, id: string, now: Date): Promise<boolean>;
    touch(id: string, now: Date): Promise<void>;
}
export interface Store {
    apiKeys: ApiKeyRepository;
    users: UserRepository;
    sessions: SessionRepository;
    quotas: QuotaRepository;
    costs: CostLogRepository;
    seriesOwners: SeriesOwnerRepository;
    chapterPages: ChapterPageRepository;
    seriesMembers: SeriesMemberRepository;
    workflow: WorkflowRepository;
    bubbleReviews: BubbleReviewRepository;
    billing: BillingRepository;
    /** Mémoire de série (personnages, glossaire, expressions) ; l'accès par utilisateur passe par `seriesOwners`. */
    seriesMemory: SeriesMemoryStore;
    /** Vérifie la connexion à la base (health check) ; rejette si injoignable. */
    ping(): Promise<void>;
    close(): Promise<void>;
}
