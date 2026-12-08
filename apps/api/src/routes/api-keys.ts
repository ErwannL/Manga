import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { AppError } from '../errors.js';
import type { ApiKeyRecord } from '../repositories/types.js';

/** Représentation publique d'une clé : jamais le secret ni son empreinte. */
export const toApiKeyDto = (k: ApiKeyRecord) => ({
  id: k.id,
  name: k.name,
  prefix: k.prefix,
  createdAt: k.createdAt.toISOString(),
  lastUsedAt: k.lastUsedAt?.toISOString() ?? null,
  revokedAt: k.revokedAt?.toISOString() ?? null,
});

const createBody = z.object({ name: z.string().trim().min(1).max(80) }).strict();
const idParams = z.object({ id: z.string().uuid() });

/**
 * Gestion des clés d'API par leur propriétaire. Authentification par session (cookie ou jeton Bearer de session) :
 * une clé d'API ne peut pas gérer les clés (ni en créer d'autres).
 */
export function registerApiKeyRoutes(app: FastifyInstance): void {
  const opts = {
    preHandler: app.requireAuth,
    config: { rateLimit: { max: app.appConfig.authRateLimitMax, timeWindow: app.appConfig.authRateLimitWindowSeconds * 1000 } },
  };
  const userIdOf = (request: { user: { id: string } | null }): string => {
    if (!request.user) throw new AppError(401, 'UNAUTHENTICATED', 'Authentification requise');
    return request.user.id;
  };

  // La clé complète n'apparaît que dans cette réponse : elle n'est pas conservée, donc jamais relisible.
  app.post('/me/api-keys', opts, async (request, reply) => {
    const { name } = createBody.parse(request.body);
    const { record, key } = await app.services.apiKeys.create(userIdOf(request), name);
    void reply.header('Cache-Control', 'no-store');
    return reply.status(201).send({ apiKey: toApiKeyDto(record), key });
  });

  app.get('/me/api-keys', opts, async (request) => ({
    apiKeys: (await app.services.apiKeys.list(userIdOf(request))).map(toApiKeyDto),
  }));

  app.delete('/me/api-keys/:id', opts, async (request, reply) => {
    const parsed = idParams.safeParse(request.params);
    if (!parsed.success) throw new AppError(404, 'NOT_FOUND', 'Clé introuvable');
    await app.services.apiKeys.revoke(userIdOf(request), parsed.data.id);
    return reply.status(204).send();
  });
}
