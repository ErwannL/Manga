import type { FastifyInstance, FastifyRequest } from 'fastify';
import type { PipelineConfig, TranslationPipeline } from '@manga/pipeline';
import type { UserPublic } from '@manga/shared';
import type { AppConfig } from './config.js';
import type { Store, UserRecord } from './repositories/types.js';
import { AiCostService } from './services/costs.js';
import { AuthService } from './services/auth.js';
import { QuotaService } from './services/quota.js';
import { ApiKeyService } from './services/api-keys.js';
import { SeriesAccess } from './services/access.js';
import { BillingService } from './services/billing.js';
import type { PaymentProvider } from './services/payments/provider.js';
import type { RightsAgreementProvider, SharedCache, SharedTranslationStore } from './services/shared-cache.js';
export type PipelineFactory = (config: PipelineConfig) => TranslationPipeline;
export declare const SESSION_COOKIE = "sid";
export interface Services {
    auth: AuthService;
    quota: QuotaService;
    costs: AiCostService;
    access: SeriesAccess;
    billing: BillingService;
    apiKeys: ApiKeyService;
}
declare module 'fastify' {
    interface FastifyRequest {
        user: UserRecord | null;
        sessionToken: string | null;
    }
    interface FastifyInstance {
        services: Services;
        store: Store;
        appConfig: AppConfig;
        /** Cache de traductions partagé côté serveur (inactif par défaut : store Noop + politique d'accord de droits). */
        sharedCache: SharedCache;
        /** Fabrique du pipeline de traduction (injectable en test). */
        createPipeline: PipelineFactory;
        requireAuth: (request: FastifyRequest, reply: FastifyReply) => Promise<void>;
        /** Authentification par clé d'API (API publique /v1) ; la requête agit comme le propriétaire de la clé. */
        requireApiKey: (request: FastifyRequest, reply: FastifyReply) => Promise<void>;
    }
}
export interface BuildAppOptions {
    config: AppConfig;
    store: Store;
    clock?: () => Date;
    /** Remplace `createPipeline` de @manga/pipeline (tests, e2e). */
    pipelineFactory?: PipelineFactory;
    /** Remplace le prestataire de paiement (tests : `FakePaymentProvider`). Ignoré sans `config.stripe`. */
    paymentProvider?: PaymentProvider;
    /** Remplace le store de traductions partagées (défaut : `NoopSharedTranslationStore`, qui ne stocke rien). */
    sharedTranslationStore?: SharedTranslationStore;
    /** Source des accords de droits (défaut : aucun accord, donc aucune œuvre autorisée). */
    rightsAgreements?: RightsAgreementProvider;
    /** Flux de destination des journaux (tests : capture). Active le logger avec redaction des secrets. */
    logStream?: {
        write(chunk: string): void;
    };
    /** Observe chaque route enregistrée, `/v1` comprise (test de couverture de la documentation OpenAPI). */
    onRoute?: (route: {
        method: string;
        url: string;
    }) => void;
}
/** Jamais de secret dans les journaux : clés d'API, jetons Bearer et cookies sont masqués. */
export declare const LOG_REDACTION: {
    paths: string[];
    censor: string;
};
/**
 * Sérialiseurs minimaux : jamais d'en-têtes, de corps, d'IP ni de query string (elle peut porter des jetons
 * ou des e-mails). Les erreurs gardent type, code et message, sans propriétés additionnelles (ex. `detail` pg).
 */
export declare const LOG_SERIALIZERS: {
    req: (req: FastifyRequest) => {
        method: string;
        url: string;
    };
    res: (res: {
        statusCode?: number | string;
    }) => {
        statusCode: string | number | undefined;
    };
    err: (err: Error) => {
        stack: string;
        code?: string | undefined;
        type: string;
        message: string;
    };
};
export declare const toUserPublic: (u: UserRecord) => UserPublic;
export declare function buildApp(opts: BuildAppOptions): Promise<FastifyInstance>;
