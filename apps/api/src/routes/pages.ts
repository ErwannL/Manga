import { randomUUID } from 'node:crypto';
import type { FastifyInstance } from 'fastify';
import { translateInputSchema } from '@manga/shared';
import { AppError } from '../errors.js';

export function registerPageRoutes(app: FastifyInstance): void {
  app.post(
    '/pages/translate',
    {
      preHandler: app.requireAuth,
      config: { rateLimit: { max: 60, timeWindow: 60_000 } },
    },
    async (request, reply) => {
      const user = request.user;
      if (!user) throw new AppError(401, 'UNAUTHENTICATED', 'Authentification requise');
      translateInputSchema.parse(request.body);

      const reservation = await app.services.quota.reserve(user);
      if (!reservation) {
        throw new AppError(402, 'QUOTA_EXCEEDED', 'Quota de pages épuisé : passez à un plan supérieur ou achetez des crédits');
      }

      // STUB : le pipeline TranslationPipeline sera branché ici. En cas d'échec du pipeline,
      // appeler app.services.quota.refund(reservation).
      const quota = await app.services.quota.status(user.id);
      return reply.status(202).send({ jobId: randomUUID(), status: 'queued', source: reservation.source, quota });
    },
  );
}
