import Fastify from 'fastify';
import cookie from '@fastify/cookie';
import cors from '@fastify/cors';
import rateLimit from '@fastify/rate-limit';
import { ZodError } from 'zod';
import { createPipeline } from '@manga/pipeline';
import { AppError } from './errors.js';
import { AiCostService } from './services/costs.js';
import { AuthService } from './services/auth.js';
import { QuotaService } from './services/quota.js';
import { ApiKeyService, KeyRateLimiter } from './services/api-keys.js';
import { SeriesAccess } from './services/access.js';
import { registerHealthRoutes } from './routes/health.js';
import { BillingService } from './services/billing.js';
import { StripePaymentProvider } from './services/payments/stripe.js';
import { registerBillingRoutes } from './routes/billing.js';
import { registerAuthRoutes } from './routes/auth.js';
import { registerMeRoutes } from './routes/me.js';
import { registerPageRoutes } from './routes/pages.js';
import { registerApiKeyRoutes } from './routes/api-keys.js';
import { registerV1Routes } from './routes/v1.js';
import { registerSeriesRoutes } from './routes/series.js';
import { registerWorkflowRoutes } from './routes/workflow.js';
import { NoopSharedTranslationStore, NoRightsAgreementProvider, SharedCachePolicy } from './services/shared-cache.js';
export const SESSION_COOKIE = 'sid';
/** Jamais de secret dans les journaux : clés d'API, jetons Bearer et cookies sont masqués. */
export const LOG_REDACTION = {
    paths: [
        'req.headers.authorization',
        'req.headers["x-api-key"]',
        'req.headers["x-anthropic-key"]',
        'req.headers.cookie',
        'headers.authorization',
        'headers["x-api-key"]',
        'headers["x-anthropic-key"]',
        'headers.cookie',
        'res.headers["set-cookie"]',
        // Corps jamais journalisés ; filet de sécurité si un code futur en loggue un.
        '*.password',
        '*.secret',
        '*.token',
        '*.body.password',
    ],
    censor: '[Redacted]',
};
/**
 * Sérialiseurs minimaux : jamais d'en-têtes, de corps, d'IP ni de query string (elle peut porter des jetons
 * ou des e-mails). Les erreurs gardent type, code et message, sans propriétés additionnelles (ex. `detail` pg).
 */
export const LOG_SERIALIZERS = {
    req: (req) => ({
        method: req.method,
        url: req.url.split('?')[0] ?? '',
    }),
    res: (res) => ({ statusCode: res.statusCode }),
    err: (err) => ({
        type: err.name,
        message: err.message,
        ...(typeof err.code === 'string' ? { code: err.code } : {}),
        stack: err.stack ?? '',
    }),
};
/** Production : JSON sur stdout (collecté par Render). Test : désactivé, sauf flux de capture explicite. */
function loggerOptions(config, stream) {
    const common = { level: config.logLevel, redact: LOG_REDACTION, serializers: LOG_SERIALIZERS };
    if (stream)
        return { ...common, stream };
    if (config.nodeEnv === 'production')
        return { ...common, base: null };
    if (config.nodeEnv === 'development')
        return { redact: LOG_REDACTION };
    return false;
}
export const toUserPublic = (u) => ({
    id: u.id,
    email: u.email,
    plan: u.plan,
    credits: u.credits,
    createdAt: u.createdAt.toISOString(),
});
export async function buildApp(opts) {
    const { config, store } = opts;
    const clock = opts.clock ?? (() => new Date());
    const app = Fastify({
        logger: loggerOptions(config, opts.logStream),
        trustProxy: config.trustProxy,
    });
    const observe = opts.onRoute;
    if (observe) {
        app.addHook('onRoute', (r) => {
            for (const method of [r.method].flat())
                observe({ method, url: r.url });
        });
    }
    await app.register(cookie, { secret: config.sessionSecret });
    const appCors = {
        origin: [...config.extensionOrigins, ...config.siteOrigins],
        credentials: true,
        methods: ['GET', 'POST', 'PUT', 'DELETE', 'OPTIONS'],
        allowedHeaders: ['Authorization', 'Content-Type', 'X-Anthropic-Key'],
        maxAge: 600,
    };
    // API publique /v1 : serveur à serveur, donc aucune origine navigateur par défaut (V1_CORS_ORIGINS, sans cookies).
    const v1Cors = {
        origin: config.v1CorsOrigins.length > 0 ? config.v1CorsOrigins : false,
        credentials: false,
        methods: ['GET', 'POST', 'PUT', 'DELETE', 'OPTIONS'],
        allowedHeaders: ['Authorization', 'Content-Type', 'X-Api-Key', 'X-Anthropic-Key'],
        exposedHeaders: ['X-RateLimit-Limit', 'X-RateLimit-Remaining', 'X-RateLimit-Reset', 'Retry-After'],
        maxAge: 600,
    };
    await app.register(cors, {
        delegator: (req, callback) => callback(null, /^\/v1(\/|\?|$)/.test(req.url) ? v1Cors : appCors),
    });
    await app.register(rateLimit, { global: false });
    app.decorate('store', store);
    app.decorate('appConfig', config);
    app.decorate('sharedCache', {
        store: opts.sharedTranslationStore ?? new NoopSharedTranslationStore(),
        policy: new SharedCachePolicy(config.sharedCacheEnabled, opts.rightsAgreements ?? new NoRightsAgreementProvider(), clock),
    });
    app.decorate('createPipeline', opts.pipelineFactory ?? createPipeline);
    app.decorate('services', {
        auth: new AuthService(store, config.sessionTtlMs, clock),
        quota: new QuotaService(store, clock),
        costs: new AiCostService(store, clock),
        access: new SeriesAccess(store),
        apiKeys: new ApiKeyService(store, config.nodeEnv === 'production' ? 'live' : 'test', clock),
        billing: new BillingService(store, config.stripe, config.stripe
            ? (opts.paymentProvider ?? new StripePaymentProvider(config.stripe.secretKey, config.stripe.webhookSecret))
            : undefined),
    });
    // Réponses d'API : jamais mises en cache (données personnelles) et jamais « devinées » par le navigateur.
    app.addHook('onSend', (_request, reply, payload, done) => {
        if (!reply.hasHeader('cache-control'))
            void reply.header('Cache-Control', 'no-store');
        void reply.header('X-Content-Type-Options', 'nosniff');
        done(null, payload);
    });
    app.decorateRequest('user', null);
    app.decorateRequest('sessionToken', null);
    app.decorate('requireAuth', async (request) => {
        const header = request.headers.authorization;
        let token;
        if (header !== undefined) {
            const match = /^Bearer ([A-Za-z0-9_-]{20,128})$/.exec(header);
            if (!match?.[1])
                throw new AppError(401, 'UNAUTHENTICATED', 'Jeton Bearer invalide');
            token = match[1];
        }
        else {
            const raw = request.cookies[SESSION_COOKIE];
            const unsigned = raw ? request.unsignCookie(raw) : undefined;
            if (unsigned?.valid && unsigned.value)
                token = unsigned.value;
        }
        if (!token)
            throw new AppError(401, 'UNAUTHENTICATED', 'Authentification requise');
        const user = await app.services.auth.userForToken(token);
        if (!user)
            throw new AppError(401, 'UNAUTHENTICATED', 'Session invalide ou expirée');
        request.user = user;
        request.sessionToken = token;
    });
    const keyLimiter = new KeyRateLimiter(config.apiKeyRateLimitMax, config.apiKeyRateLimitWindowSeconds * 1000, clock);
    app.decorate('requireApiKey', async (request, reply) => {
        const bearer = /^Bearer (\S+)$/.exec(request.headers.authorization ?? '')?.[1];
        const header = request.headers['x-api-key'];
        const presented = bearer ?? (typeof header === 'string' ? header : undefined);
        if (!presented)
            throw new AppError(401, 'INVALID_API_KEY', "Clé d'API requise (Authorization: Bearer mk_… ou X-Api-Key)");
        const found = await app.services.apiKeys.authenticate(presented);
        // Message générique : ne révèle pas si la clé existe, est révoquée ou mal formée, et ne la répète jamais.
        if (!found)
            throw new AppError(401, 'INVALID_API_KEY', "Clé d'API invalide ou révoquée");
        const limit = keyLimiter.hit(found.apiKey.id);
        void reply.header('X-RateLimit-Limit', limit.limit);
        void reply.header('X-RateLimit-Remaining', limit.remaining);
        void reply.header('X-RateLimit-Reset', limit.resetSeconds);
        if (!limit.allowed) {
            void reply.header('Retry-After', limit.resetSeconds);
            throw new AppError(429, 'RATE_LIMITED', "Trop de requêtes pour cette clé d'API, réessayez plus tard");
        }
        request.user = found.user;
    });
    app.setErrorHandler((error, request, reply) => {
        if (error instanceof ZodError) {
            return reply.status(400).send({ error: 'VALIDATION_ERROR', message: 'Entrée invalide', issues: error.issues });
        }
        if (error instanceof AppError) {
            return reply.status(error.statusCode).send({ error: error.code, message: error.message });
        }
        const status = error.statusCode;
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
    registerApiKeyRoutes(app);
    registerPageRoutes(app, { auth: app.requireAuth, rateLimit: { max: config.pagesRateLimitMax, timeWindow: 60_000 } });
    registerSeriesRoutes(app, { auth: app.requireAuth, rateLimit: { max: config.seriesRateLimitMax, timeWindow: 60_000 } });
    registerV1Routes(app);
    registerWorkflowRoutes(app);
    registerBillingRoutes(app);
    return app;
}
//# sourceMappingURL=app.js.map