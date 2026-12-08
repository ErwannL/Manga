import type { FastifyInstance } from 'fastify';
import { deleteAccountInputSchema } from '@manga/shared';
import { SESSION_COOKIE, toUserPublic } from '../app.js';
import { AppError } from '../errors.js';

/** Séries de l'utilisateur avec personnages, glossaire et expressions. */
async function exportSeries(app: FastifyInstance, userId: string): Promise<unknown[]> {
  const memory = app.store.seriesMemory;
  const ids = await app.store.seriesOwners.listIds(userId);
  const out: unknown[] = [];
  for (const id of ids) {
    const series = await memory.getSeries(id);
    if (!series) continue;
    const [characters, glossary, expressions] = await Promise.all([
      memory.listCharacters(id),
      memory.listGlossary(id),
      memory.listExpressions(id),
    ]);
    out.push({ ...series, characters, glossary, expressions });
  }
  return out;
}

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
    const [quota, costLogs, series, chapterPages] = await Promise.all([
      app.services.quota.status(user.id),
      app.store.costs.listForUser(user.id, EXPORT_LOGS),
      exportSeries(app, user.id),
      app.store.chapterPages.listForUser(user.id),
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
      series,
      chapterPages: chapterPages.map((p) => ({ ...p, createdAt: p.createdAt.toISOString() })),
    };
  });

  // RGPD : suppression du compte et de toutes les données associées (confirmation par mot de passe).
  app.delete('/me', { ...guard, config: { rateLimit } }, async (request, reply) => {
    const user = request.user;
    if (!user) throw new AppError(401, 'UNAUTHENTICATED', 'Authentification requise');
    const input = deleteAccountInputSchema.parse(request.body);
    const confirmed = await app.services.auth.authenticate(user.email, input.password);
    if (!confirmed) throw new AppError(401, 'INVALID_CREDENTIALS', 'Mot de passe incorrect');
    // La mémoire de série n'a pas de clé étrangère vers les utilisateurs : on la supprime explicitement.
    for (const seriesId of await app.store.seriesOwners.listIds(user.id)) {
      await app.store.seriesMemory.deleteSeries(seriesId);
    }
    await app.store.users.delete(user.id);
    void reply.clearCookie(SESSION_COOKIE, { path: '/' });
    return reply.status(204).send();
  });
}
