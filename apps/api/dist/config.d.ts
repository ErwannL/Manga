import { type ModelRouting } from '@manga/pipeline';
/** Nom de la variable portant l'identifiant de prix d'un pack (`pack_50` -> `STRIPE_PRICE_CREDITS_PACK_50`). */
export declare const creditPriceEnvName: (packId: string) => string;
/** Configuration du paiement ; absente (`undefined`) = routes de paiement en 503 PAYMENTS_DISABLED. */
export interface StripeConfig {
    secretKey: string;
    webhookSecret: string;
    /** Identifiants de prix Stripe ; un type sans prix configuré n'est pas proposé. */
    priceMonthly: string | undefined;
    priceAnnual: string | undefined;
    /** packId (CREDIT_PACKS) -> identifiant de prix. */
    creditPrices: Record<string, string>;
    siteUrl: string;
}
export interface AppConfig {
    nodeEnv: 'development' | 'test' | 'production';
    host: string;
    port: number;
    sessionSecret: string;
    databaseUrl: string | undefined;
    /** Niveau de journalisation (pino). */
    logLevel: 'fatal' | 'error' | 'warn' | 'info' | 'debug' | 'trace' | 'silent';
    sessionTtlMs: number;
    trustProxy: boolean;
    cookieSecure: boolean;
    authRateLimitMax: number;
    authRateLimitWindowSeconds: number;
    termsVersion: string;
    /** Clé du pipeline réel ; absente = pipeline factice. Serveur uniquement. */
    anthropicApiKey: string | undefined;
    pipelineTimeoutMs: number;
    /** Côté long maximal (px) d'une image à traduire ; au-delà : 413. */
    maxImageLongSidePx: number;
    /** Modèles IA par palier de langue (recommandées / bêta) et effort du palier bêta. */
    models: ModelRouting;
    /** Requêtes par minute et par IP sur les routes /series. */
    /** Traductions de page par minute et par IP : un chapitre part par paquets de tranches en parallèle. */
    pagesRateLimitMax: number;
    seriesRateLimitMax: number;
    reviewRateLimitMax: number;
    extensionOrigins: string[];
    /** Origines du site vitrine (fetch avec cookies) : CORS avec credentials. */
    siteOrigins: string[];
    stripe: StripeConfig | undefined;
    billingRateLimitMax: number;
    /** Requêtes autorisées par clé d'API et par fenêtre sur /v1. */
    apiKeyRateLimitMax: number;
    apiKeyRateLimitWindowSeconds: number;
    /** Origines CORS de /v1 ; vide = aucune origine navigateur (usage serveur à serveur). */
    v1CorsOrigins: string[];
    /** Drapeau du cache partagé serveur (nécessaire mais pas suffisant : un accord de droits est aussi requis). */
    sharedCacheEnabled: boolean;
}
/** Valide l'environnement ; lève une erreur lisible si invalide. Pas de secret par défaut. */
export declare function loadConfig(env?: Record<string, string | undefined>): AppConfig;
