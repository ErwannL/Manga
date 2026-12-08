import { z } from 'zod';
import { isSslEnforced } from './db/connection.js';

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
    PIPELINE_TIMEOUT_MS: z.coerce.number().int().min(1000).max(600_000).default(90_000),
    SERIES_RATE_LIMIT_MAX: z.coerce.number().int().positive().default(60),
    TERMS_VERSION: z.string().min(1).default('2026-12'),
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
  .refine((e) => e.NODE_ENV !== 'production' || e.DATABASE_URL !== undefined, {
    message: 'DATABASE_URL est obligatoire en production (le stockage mémoire est réservé au développement)',
    path: ['DATABASE_URL'],
  })
  .refine((e) => e.NODE_ENV !== 'production' || e.DATABASE_URL === undefined || isSslEnforced(e.DATABASE_URL), {
    message: 'DATABASE_URL doit contenir sslmode=require (ou verify-full) en production',
    path: ['DATABASE_URL'],
  });

export interface AppConfig {
  nodeEnv: 'development' | 'test' | 'production';
  host: string;
  port: number;
  sessionSecret: string;
  databaseUrl: string | undefined;
  sessionTtlMs: number;
  trustProxy: boolean;
  cookieSecure: boolean;
  authRateLimitMax: number;
  authRateLimitWindowSeconds: number;
  termsVersion: string;
  /** Clé du pipeline réel ; absente = pipeline factice. Serveur uniquement. */
  anthropicApiKey: string | undefined;
  pipelineTimeoutMs: number;
  /** Requêtes par minute et par IP sur les routes /series. */
  seriesRateLimitMax: number;
  extensionOrigins: string[];
  /** Origines du site vitrine (fetch avec cookies) : CORS avec credentials. */
  siteOrigins: string[];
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
  return {
    nodeEnv: e.NODE_ENV,
    host: e.HOST,
    port: e.PORT,
    sessionSecret: e.SESSION_SECRET,
    databaseUrl: e.DATABASE_URL,
    sessionTtlMs: e.SESSION_TTL_HOURS * 3_600_000,
    trustProxy: e.TRUST_PROXY,
    cookieSecure: e.COOKIE_SECURE ?? e.NODE_ENV === 'production',
    authRateLimitMax: e.AUTH_RATE_LIMIT_MAX,
    authRateLimitWindowSeconds: e.AUTH_RATE_LIMIT_WINDOW_SECONDS,
    termsVersion: e.TERMS_VERSION,
    anthropicApiKey: e.ANTHROPIC_API_KEY,
    pipelineTimeoutMs: e.PIPELINE_TIMEOUT_MS,
    seriesRateLimitMax: e.SERIES_RATE_LIMIT_MAX,
    extensionOrigins: e.EXTENSION_ORIGINS,
    siteOrigins: e.SITE_ORIGINS,
  };
}
