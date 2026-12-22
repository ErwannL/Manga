import { z } from 'zod';
import { isSslEnforced } from './db/connection.js';
import { CREDIT_PACKS } from '@manga/shared';
import { modelRoutingEnvSchema, parseModelRouting, type ModelRouting } from '@manga/pipeline';

const PRICE_ID = /^price_[A-Za-z0-9_]+$/;
const PRICE_ID_MSG = 'identifiant de prix attendu : price_…';

/** Nom de la variable portant l'identifiant de prix d'un pack (`pack_50` -> `STRIPE_PRICE_CREDITS_PACK_50`). */
export const creditPriceEnvName = (packId: string): string => `STRIPE_PRICE_CREDITS_${packId.toUpperCase()}`;

const boolFromString = z
  .enum(['true', 'false'])
  .transform((v) => v === 'true');

const envSchema = z
  .object({
    NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
    HOST: z.string().default('127.0.0.1'),
    PORT: z.coerce.number().int().min(0).max(65535).default(3000),
    SESSION_SECRET: z.string().min(32, 'SESSION_SECRET doit faire au moins 32 caractères'),
    DATABASE_URL: z.string().min(1).optional(),
    /** URL directe (migrations) : mêmes exigences SSL que DATABASE_URL en production. */
    DATABASE_URL_DIRECT: z.string().min(1).optional(),
    /** Niveau des journaux JSON (pino) en production ; ignoré en test sans flux de capture. */
    LOG_LEVEL: z.enum(['fatal', 'error', 'warn', 'info', 'debug', 'trace', 'silent']).default('info'),
    SESSION_TTL_HOURS: z.coerce.number().int().positive().default(336),
    TRUST_PROXY: boolFromString.default(false),
    COOKIE_SECURE: boolFromString.optional(),
    AUTH_RATE_LIMIT_MAX: z.coerce.number().int().positive().default(10),
    AUTH_RATE_LIMIT_WINDOW_SECONDS: z.coerce.number().int().positive().default(60),
    SITE_ORIGINS: z
      .string()
      .default('')
      .transform((v) => v.split(',').map((o) => o.trim()).filter((o) => o !== ''))
      .pipe(
        z.array(
          z
            .string()
            .regex(
              /^(https:\/\/[a-z0-9.-]+(:\d{1,5})?|http:\/\/localhost(:\d{1,5})?)$/,
              "origine attendue : https://<hôte> (ou http://localhost:<port> en développement), sans chemin ni '/' final",
            ),
        ),
      ),
    ANTHROPIC_API_KEY: z.string().min(1).optional(),
    /** Routage par palier de langue (carte 266) ; le modèle doit figurer dans la table de tarifs (vérifié par parseModelRouting). */
    ...modelRoutingEnvSchema.shape,
    PIPELINE_TIMEOUT_MS: z.coerce.number().int().min(1000).max(600_000).default(90_000),
    /** Garde-fou de coût : côté long maximal (px) d'une image acceptée ; au-delà, 413 IMAGE_TOO_LARGE. */
    MAX_IMAGE_LONG_SIDE_PX: z.coerce.number().int().min(256).max(65_535).default(4096),
    PAGES_RATE_LIMIT_MAX: z.coerce.number().int().positive().default(240),
    SERIES_RATE_LIMIT_MAX: z.coerce.number().int().positive().default(60),
    /** Écritures de revue par bulle (PUT/DELETE review) : requêtes par minute et par utilisateur. */
    REVIEW_RATE_LIMIT_MAX: z.coerce.number().int().positive().default(60),
    TERMS_VERSION: z.string().min(1).default('2026-12'),
    STRIPE_SECRET_KEY: z
      .string()
      .regex(/^(sk|rk)_(test|live)_[A-Za-z0-9_]+$/, 'STRIPE_SECRET_KEY attendue : sk_test_… (sk_live_… exige STRIPE_ALLOW_LIVE=true)')
      .optional(),
    STRIPE_WEBHOOK_SECRET: z.string().regex(/^whsec_\S+$/, 'STRIPE_WEBHOOK_SECRET attendu : whsec_…').optional(),
    STRIPE_ALLOW_LIVE: boolFromString.default(false),
    STRIPE_PRICE_MONTHLY: z.string().regex(PRICE_ID, PRICE_ID_MSG).optional(),
    STRIPE_PRICE_ANNUAL: z.string().regex(PRICE_ID, PRICE_ID_MSG).optional(),
    /** URL publique du site vitrine (retours Checkout / portail), sans chemin. */
    SITE_URL: z
      .string()
      .regex(
        /^(https:\/\/[a-z0-9.-]+(:\d{1,5})?|http:\/\/localhost(:\d{1,5})?)$/,
        'SITE_URL attendue : https://<hôte> (ou http://localhost:<port>), sans chemin',
      )
      .optional(),
    BILLING_RATE_LIMIT_MAX: z.coerce.number().int().positive().default(20),
    /** Rate limiting de l'API publique /v1 : par clé d'API (et non par IP). */
    API_KEY_RATE_LIMIT_MAX: z.coerce.number().int().positive().default(60),
    API_KEY_RATE_LIMIT_WINDOW_SECONDS: z.coerce.number().int().positive().default(60),
    /** Origines navigateur autorisées sur /v1 (serveur à serveur : aucune par défaut). */
    V1_CORS_ORIGINS: z
      .string()
      .default('')
      .transform((v) => v.split(',').map((o) => o.trim()).filter((o) => o !== ''))
      .pipe(z.array(z.string().regex(/^(https:\/\/[a-z0-9.-]+(:\d{1,5})?|http:\/\/localhost(:\d{1,5})?)$/, 'origine attendue : https://<hôte>'))),
    /** Cache de traductions partagé côté serveur : désactivé par défaut, exige en plus un accord de droits (docs/cache-partage.md). */
    SHARED_CACHE_ENABLED: boolFromString.default(false),
    EXTENSION_ORIGINS: z
      .string()
      .default('')
      .transform((v) => v.split(',').map((o) => o.trim()).filter((o) => o !== ''))
      .pipe(
        z.array(
          z.string().regex(/^chrome-extension:\/\/[a-p]{32}$/, 'origine attendue : chrome-extension://<id de 32 lettres a-p>'),
        ),
      ),
  })
  .refine((e) => e.STRIPE_SECRET_KEY === undefined || e.STRIPE_WEBHOOK_SECRET !== undefined, {
    message: 'STRIPE_WEBHOOK_SECRET est obligatoire quand STRIPE_SECRET_KEY est définie',
    path: ['STRIPE_WEBHOOK_SECRET'],
  })
  .refine((e) => e.STRIPE_SECRET_KEY === undefined || e.SITE_URL !== undefined, {
    message: 'SITE_URL est obligatoire quand STRIPE_SECRET_KEY est définie (URL de retour de Checkout)',
    path: ['SITE_URL'],
  })
  .refine((e) => e.STRIPE_SECRET_KEY === undefined || !e.STRIPE_SECRET_KEY.includes('_live_') || e.STRIPE_ALLOW_LIVE, {
    message: 'clé Stripe de production (live) refusée : mode test uniquement tant que STRIPE_ALLOW_LIVE n’est pas « true »',
    path: ['STRIPE_SECRET_KEY'],
  })
  .refine((e) => e.NODE_ENV !== 'production' || e.DATABASE_URL !== undefined, {
    message: 'DATABASE_URL est obligatoire en production (le stockage mémoire est réservé au développement)',
    path: ['DATABASE_URL'],
  })
  .refine((e) => e.NODE_ENV !== 'production' || e.DATABASE_URL === undefined || isSslEnforced(e.DATABASE_URL), {
    message: 'DATABASE_URL doit contenir sslmode=require (ou verify-full) en production',
    path: ['DATABASE_URL'],
  })
  .refine((e) => e.NODE_ENV !== 'production' || e.DATABASE_URL_DIRECT === undefined || isSslEnforced(e.DATABASE_URL_DIRECT), {
    message: 'DATABASE_URL_DIRECT doit contenir sslmode=require (ou verify-full) en production',
    path: ['DATABASE_URL_DIRECT'],
  });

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
export function loadConfig(env: Record<string, string | undefined> = process.env): AppConfig {
  // Les chaînes vides (ex. `.env.example` recopié) valent « absent ».
  const cleaned = Object.fromEntries(Object.entries(env).filter(([, v]) => v !== undefined && v !== ''));
  const parsed = envSchema.safeParse(cleaned);
  if (!parsed.success) {
    const details = parsed.error.issues.map((i) => `${i.path.join('.')}: ${i.message}`).join('; ');
    throw new Error(`Configuration invalide : ${details}`);
  }
  const e = parsed.data;
  // Modèle sans tarif : erreur au démarrage (le journal des coûts ne saurait pas le facturer).
  const models = parseModelRouting(cleaned);
  const creditPrices: Record<string, string> = {};
  for (const pack of CREDIT_PACKS) {
    const name = creditPriceEnvName(pack.id);
    const value = cleaned[name];
    if (value === undefined) continue;
    if (!PRICE_ID.test(value)) throw new Error(`Configuration invalide : ${name}: ${PRICE_ID_MSG}`);
    creditPrices[pack.id] = value;
  }
  return {
    nodeEnv: e.NODE_ENV,
    host: e.HOST,
    port: e.PORT,
    sessionSecret: e.SESSION_SECRET,
    databaseUrl: e.DATABASE_URL,
    logLevel: e.LOG_LEVEL,
    sessionTtlMs: e.SESSION_TTL_HOURS * 3_600_000,
    trustProxy: e.TRUST_PROXY,
    cookieSecure: e.COOKIE_SECURE ?? e.NODE_ENV === 'production',
    authRateLimitMax: e.AUTH_RATE_LIMIT_MAX,
    authRateLimitWindowSeconds: e.AUTH_RATE_LIMIT_WINDOW_SECONDS,
    termsVersion: e.TERMS_VERSION,
    anthropicApiKey: e.ANTHROPIC_API_KEY,
    pipelineTimeoutMs: e.PIPELINE_TIMEOUT_MS,
    maxImageLongSidePx: e.MAX_IMAGE_LONG_SIDE_PX,
    models,
    pagesRateLimitMax: e.PAGES_RATE_LIMIT_MAX,
    seriesRateLimitMax: e.SERIES_RATE_LIMIT_MAX,
    reviewRateLimitMax: e.REVIEW_RATE_LIMIT_MAX,
    extensionOrigins: e.EXTENSION_ORIGINS,
    siteOrigins: e.SITE_ORIGINS,
    stripe:
      e.STRIPE_SECRET_KEY && e.STRIPE_WEBHOOK_SECRET && e.SITE_URL
        ? {
            secretKey: e.STRIPE_SECRET_KEY,
            webhookSecret: e.STRIPE_WEBHOOK_SECRET,
            priceMonthly: e.STRIPE_PRICE_MONTHLY,
            priceAnnual: e.STRIPE_PRICE_ANNUAL,
            creditPrices,
            siteUrl: e.SITE_URL,
          }
        : undefined,
    billingRateLimitMax: e.BILLING_RATE_LIMIT_MAX,
    apiKeyRateLimitMax: e.API_KEY_RATE_LIMIT_MAX,
    apiKeyRateLimitWindowSeconds: e.API_KEY_RATE_LIMIT_WINDOW_SECONDS,
    v1CorsOrigins: e.V1_CORS_ORIGINS,
    sharedCacheEnabled: e.SHARED_CACHE_ENABLED,
  };
}
