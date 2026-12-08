import type { FastifyInstance } from 'fastify';
import { deleteAccountInputSchema } from '@manga/shared';
import { SESSION_COOKIE, toUserPublic } from '../app.js';
import { AppError } from '../errors.js';

const RECENT_LOGS = 50;
const EXPORT_LOGS = 10_000;

export function registerMeRoutes(app: FastifyInstance): void {
  const rateLimit = {
    max: app.appConfig.authRateLimitMax,
    timeWindow: app.appConfig.authRateLimitWindowSeconds * 1000,
  };
  const guard = { preHandler: app.requireAuth };

  app.get('/me', guard, (request) => {
    const user = request.user;
    if (!user) throw new AppError(401, 'UNAUTHENTICATED', 'Authentification requise');
    return { user: toUserPublic(user) };
  });

  app.get('/me/usage', guard, async (request) => {
    const user = request.user;
    if (!user) throw new AppError(401, 'UNAUTHENTICATED', 'Authentification requise');
    const [quota, logs, totalCostMicroEur] = await Promise.all([
      app.services.quota.status(user.id),
      app.store.costs.listForUser(user.id, RECENT_LOGS),
      app.store.costs.totalMicroEur(user.id),
    ]);
    return { quota, totalCostMicroEur, costLogs: logs };
  });

  // RGPD : export portable de toutes les données du compte.
  app.get('/me/export', { ...guard, config: { rateLimit } }, async (request) => {
    const user = request.user;
    if (!user) throw new AppError(401, 'UNAUTHENTICATED', 'Authentification requise');
    const [quota, costLogs] = await Promise.all([
      app.services.quota.status(user.id),
      app.store.costs.listForUser(user.id, EXPORT_LOGS),
    ]);
    return {
      exportedAt: new Date().toISOString(),
      user: {
        ...toUserPublic(user),
        termsAcceptedAt: user.termsAcceptedAt.toISOString(),
        termsVersion: user.termsVersion,
      },
      quota,
      costLogs,
    };
  });

  // RGPD : suppression du compte et de toutes les données associées (confirmation par mot de passe).
  app.delete('/me', { ...guard, config: { rateLimit } }, async (request, reply) => {
    const user = request.user;
    if (!user) throw new AppError(401, 'UNAUTHENTICATED', 'Authentification requise');
    const input = deleteAccountInputSchema.parse(request.body);
    const confirmed = await app.services.auth.authenticate(user.email, input.password);
    if (!confirmed) throw new AppError(401, 'INVALID_CREDENTIALS', 'Mot de passe incorrect');
    await app.store.users.delete(user.id);
    void reply.clearCookie(SESSION_COOKIE, { path: '/' });
    return reply.status(204).send();
  });
}
