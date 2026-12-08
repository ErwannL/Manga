import Fastify from 'fastify';
import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import cookie from '@fastify/cookie';
import cors from '@fastify/cors';
import rateLimit from '@fastify/rate-limit';
import { ZodError } from 'zod';
import { createPipeline } from '@manga/pipeline';
import type { PipelineConfig, TranslationPipeline } from '@manga/pipeline';
import type { UserPublic } from '@manga/shared';
import type { AppConfig } from './config.js';
import { AppError } from './errors.js';
import type { Store, UserRecord } from './repositories/types.js';
import { AiCostService } from './services/costs.js';
import { AuthService } from './services/auth.js';
import { QuotaService } from './services/quota.js';
import { SeriesAccess } from './services/access.js';
import { registerHealthRoutes } from './routes/health.js';
import { BillingService } from './services/billing.js';
import type { PaymentProvider } from './services/payments/provider.js';
import { StripePaymentProvider } from './services/payments/stripe.js';
import { registerBillingRoutes } from './routes/billing.js';
import { registerAuthRoutes } from './routes/auth.js';
import { registerMeRoutes } from './routes/me.js';
import { registerPageRoutes } from './routes/pages.js';
import { registerSeriesRoutes } from './routes/series.js';
import { registerWorkflowRoutes } from './routes/workflow.js';

export type PipelineFactory = (config: PipelineConfig) => TranslationPipeline;

export const SESSION_COOKIE = 'sid';

export interface Services {
  auth: AuthService;
  quota: QuotaService;
  costs: AiCostService;
  access: SeriesAccess;
  billing: BillingService;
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
    /** Fabrique du pipeline de traduction (injectable en test). */
    createPipeline: PipelineFactory;
    requireAuth: (request: FastifyRequest, reply: FastifyReply) => Promise<void>;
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
}

export const toUserPublic = (u: UserRecord): UserPublic => ({
  id: u.id,
  email: u.email,
  plan: u.plan,
  credits: u.credits,
  createdAt: u.createdAt.toISOString(),
});

export async function buildApp(opts: BuildAppOptions): Promise<FastifyInstance> {
  const { config, store } = opts;
  const clock = opts.clock ?? (() => new Date());
  const app = Fastify({ logger: config.nodeEnv === 'development', trustProxy: config.trustProxy });

  await app.register(cookie, { secret: config.sessionSecret });
  await app.register(cors, {
    origin: [...config.extensionOrigins, ...config.siteOrigins],
    credentials: true,
    methods: ['GET', 'POST', 'PUT', 'DELETE', 'OPTIONS'],
    allowedHeaders: ['Authorization', 'Content-Type'],
    maxAge: 600,
  });
  await app.register(rateLimit, { global: false });

  app.decorate('store', store);
  app.decorate('appConfig', config);
  app.decorate('createPipeline', opts.pipelineFactory ?? createPipeline);
  app.decorate('services', {
    auth: new AuthService(store, config.sessionTtlMs, clock),
    quota: new QuotaService(store, clock),
    costs: new AiCostService(store, clock),
    access: new SeriesAccess(store),
    billing: new BillingService(
      store,
      config.stripe,
      config.stripe
        ? (opts.paymentProvider ?? new StripePaymentProvider(config.stripe.secretKey, config.stripe.webhookSecret))
        : undefined,
    ),
  });
  app.decorateRequest('user', null);
  app.decorateRequest('sessionToken', null);

  app.decorate('requireAuth', async (request: FastifyRequest) => {
    const header = request.headers.authorization;
    let token: string | undefined;
    if (header !== undefined) {
      const match = /^Bearer ([A-Za-z0-9_-]{20,128})$/.exec(header);
      if (!match?.[1]) throw new AppError(401, 'UNAUTHENTICATED', 'Jeton Bearer invalide');
      token = match[1];
    } else {
      const raw = request.cookies[SESSION_COOKIE];
      const unsigned = raw ? request.unsignCookie(raw) : undefined;
      if (unsigned?.valid && unsigned.value) token = unsigned.value;
    }
    if (!token) throw new AppError(401, 'UNAUTHENTICATED', 'Authentification requise');
    const user = await app.services.auth.userForToken(token);
    if (!user) throw new AppError(401, 'UNAUTHENTICATED', 'Session invalide ou expirée');
    request.user = user;
    request.sessionToken = token;
  });

  app.setErrorHandler((error, request, reply) => {
    if (error instanceof ZodError) {
      return reply.status(400).send({ error: 'VALIDATION_ERROR', message: 'Entrée invalide', issues: error.issues });
    }
    if (error instanceof AppError) {
      return reply.status(error.statusCode).send({ error: error.code, message: error.message });
    }
    const status = (error as { statusCode?: number }).statusCode;
    if (status === 429) {
      return reply.status(429).send({ error: 'RATE_LIMITED', message: 'Trop de requêtes, réessayez plus tard' });
    }
    if (typeof status === 'number' && status >= 400 && status < 500) {
      return reply.status(status).send({ error: 'BAD_REQUEST', message: 'Requête invalide' });
    }
    request.log.error(error);
    return reply.status(500).send({ error: 'INTERNAL', message: 'Erreur interne' });
  });

  registerHealthRoutes(app);
  registerAuthRoutes(app);
  registerMeRoutes(app);
  registerPageRoutes(app);
  registerSeriesRoutes(app);
  registerWorkflowRoutes(app);
  registerBillingRoutes(app);

  return app;
}
