import { randomUUID } from 'node:crypto';
import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import { z } from 'zod';
import { CharacterSchema, GlossaryEntrySchema, RecurringExpressionSchema, SeriesSchema, termKey } from '@manga/series-memory';
import { AppError } from '../errors.js';
import type { AccessLevel } from '../services/access.js';
import { memoryVersion } from '../services/shared-cache.js';

/** Plafonds (anti-abus) : séries par utilisateur, entrées par type et par série. */
export const MAX_SERIES_PER_USER = 100;
export const MAX_ENTRIES_PER_SERIES = 2000;

// Schémas du package de mémoire de série, sans identifiants : ils sont attribués ou imposés côté serveur
// (jamais pris du client, pour qu'un id d'une autre série ne puisse pas écraser ses données).
const seriesBody = SeriesSchema.omit({ id: true }).strict();
const characterBody = CharacterSchema.omit({ id: true, seriesId: true }).strict();
const glossaryBody = GlossaryEntrySchema.omit({ id: true, seriesId: true }).strict();
const expressionBody = RecurringExpressionSchema.omit({ id: true, seriesId: true }).strict();

const idParam = z.string().uuid();
const itemParams = z.object({ id: idParam, itemId: idParam });

export interface SeriesRouteOptions {
  /** Authentification (session pour l'extension, clé d'API pour /v1). */
  auth: (request: FastifyRequest, reply: FastifyReply) => Promise<void>;
  /** Limite par IP ; absente pour /v1 (limite par clé d'API appliquée par `auth`). */
  rateLimit?: { max: number; timeWindow: number };
}

export function registerSeriesRoutes(app: FastifyInstance, routeOpts: SeriesRouteOptions): void {
  const opts = {
    preHandler: routeOpts.auth,
    ...(routeOpts.rateLimit ? { config: { rateLimit: routeOpts.rateLimit } } : {}),
  };
  const memory = app.store.seriesMemory;
  const notFound = (): AppError => new AppError(404, 'NOT_FOUND', 'Ressource introuvable');

  /** Identifiant d'utilisateur de la requête authentifiée. */
  const userIdOf = (request: { user: { id: string } | null }): string => {
    if (!request.user) throw new AppError(401, 'UNAUTHENTICATED', 'Authentification requise');
    return request.user.id;
  };
  /** Contrôle d'accès serveur : 404 pour un non-membre, 403 si le rôle ne suffit pas (voir SeriesAccess). */
  const seriesAccess = async (request: { user: { id: string } | null; params: unknown }, level: AccessLevel): Promise<string> =>
    (await app.services.access.require(userIdOf(request), (request.params as { id?: unknown }).id, level)).seriesId;

  // --- Séries ---------------------------------------------------------------------------------

  app.get('/series', opts, async (request) => {
    // Séries possédées puis séries partagées ; `role` indique le rôle de l'utilisateur sur chacune.
    const accessible = await app.services.access.listAccessible(userIdOf(request));
    const series = await Promise.all(
      accessible.map(async ({ seriesId, role }) => {
        const s = await memory.getSeries(seriesId);
        return s ? { ...s, role } : undefined;
      }),
    );
    return { series: series.filter((s) => s !== undefined) };
  });

  // Empreinte légère de la mémoire (pour invalider les caches clients sans retraduire) : lecture seule,
  // même contrôle d'accès que la lecture de la série (404 pour un non-membre), même limite de débit.
  app.get('/series/:id/memory-version', opts, async (request, reply) => {
    const id = await seriesAccess(request, 'read');
    reply.header('Cache-Control', 'no-store');
    return { memoryVersion: await memoryVersion(memory, id) };
  });

  app.post('/series', opts, async (request, reply) => {
    const userId = userIdOf(request);
    const body = seriesBody.parse(request.body);
    if ((await app.store.seriesOwners.listIds(userId)).length >= MAX_SERIES_PER_USER) {
      throw new AppError(403, 'SERIES_LIMIT', `Nombre maximal de séries atteint (${MAX_SERIES_PER_USER})`);
    }
    const series = await memory.upsertSeries({ ...body, id: randomUUID() });
    await app.store.seriesOwners.add(userId, series.id);
    return reply.status(201).send({ series });
  });

  app.get('/series/:id', opts, async (request) => {
    const { seriesId: id, role } = await app.services.access.require(
      userIdOf(request),
      (request.params as { id?: unknown }).id,
      'read',
    );
    const series = await memory.getSeries(id);
    if (!series) throw notFound();
    return { series, role };
  });

  app.put('/series/:id', opts, async (request) => {
    const id = await seriesAccess(request, 'owner');
    const body = seriesBody.parse(request.body);
    return { series: await memory.upsertSeries({ ...body, id }) };
  });

  app.delete('/series/:id', opts, async (request, reply) => {
    const id = await seriesAccess(request, 'owner');
    await memory.deleteSeries(id);
    await app.store.chapterPages.deleteForSeries(id);
    await app.store.workflow.deleteForSeries(id);
    return reply.status(204).send();
  });

  // --- Personnages, glossaire, expressions ----------------------------------------------------

  app.get('/series/:id/characters', opts, async (request) => ({
    characters: await memory.listCharacters(await seriesAccess(request, 'read')),
  }));

  app.post('/series/:id/characters', opts, async (request, reply) => {
    const seriesId = await seriesAccess(request, 'memory');
    const body = characterBody.parse(request.body);
    if ((await memory.listCharacters(seriesId)).length >= MAX_ENTRIES_PER_SERIES) throw tooMany();
    const character = await memory.upsertCharacter({ ...body, id: randomUUID(), seriesId });
    return reply.status(201).send({ character });
  });

  app.put('/series/:id/characters/:itemId', opts, async (request) => {
    const seriesId = await seriesAccess(request, 'memory');
    const { itemId } = itemParams.parse(request.params);
    const body = characterBody.parse(request.body);
    if (!(await memory.listCharacters(seriesId)).some((c) => c.id === itemId)) throw notFound();
    return { character: await memory.upsertCharacter({ ...body, id: itemId, seriesId }) };
  });

  app.delete('/series/:id/characters/:itemId', opts, async (request, reply) => {
    const seriesId = await seriesAccess(request, 'memory');
    const { itemId } = itemParams.parse(request.params);
    if (!(await memory.deleteCharacter(seriesId, itemId))) throw notFound();
    return reply.status(204).send();
  });

  app.get('/series/:id/glossary', opts, async (request) => ({
    glossary: await memory.listGlossary(await seriesAccess(request, 'read')),
  }));

  // Un terme source est unique par série : le réenvoyer met l'entrée existante à jour.
  app.post('/series/:id/glossary', opts, async (request, reply) => {
    const seriesId = await seriesAccess(request, 'memory');
    const body = glossaryBody.parse(request.body);
    const existing = await memory.listGlossary(seriesId);
    if (existing.length >= MAX_ENTRIES_PER_SERIES && !existing.some((g) => termKey(g.sourceTerm) === termKey(body.sourceTerm))) {
      throw tooMany();
    }
    const entry = await memory.upsertGlossaryEntry({ ...body, id: randomUUID(), seriesId });
    return reply.status(201).send({ entry });
  });

  app.put('/series/:id/glossary/:itemId', opts, async (request) => {
    const seriesId = await seriesAccess(request, 'memory');
    const { itemId } = itemParams.parse(request.params);
    const body = glossaryBody.parse(request.body);
    const existing = await memory.listGlossary(seriesId);
    if (!existing.some((g) => g.id === itemId)) throw notFound();
    if (existing.some((g) => g.id !== itemId && termKey(g.sourceTerm) === termKey(body.sourceTerm))) {
      throw new AppError(409, 'TERM_EXISTS', 'Ce terme existe déjà dans le glossaire de la série');
    }
    return { entry: await memory.upsertGlossaryEntry({ ...body, id: itemId, seriesId }) };
  });

  app.delete('/series/:id/glossary/:itemId', opts, async (request, reply) => {
    const seriesId = await seriesAccess(request, 'memory');
    const { itemId } = itemParams.parse(request.params);
    if (!(await memory.deleteGlossaryEntry(seriesId, itemId))) throw notFound();
    return reply.status(204).send();
  });

  app.get('/series/:id/expressions', opts, async (request) => ({
    expressions: await memory.listExpressions(await seriesAccess(request, 'read')),
  }));

  app.post('/series/:id/expressions', opts, async (request, reply) => {
    const seriesId = await seriesAccess(request, 'memory');
    const body = expressionBody.parse(request.body);
    if ((await memory.listExpressions(seriesId)).length >= MAX_ENTRIES_PER_SERIES) throw tooMany();
    const expression = await memory.upsertExpression({ ...body, id: randomUUID(), seriesId });
    return reply.status(201).send({ expression });
  });

  app.put('/series/:id/expressions/:itemId', opts, async (request) => {
    const seriesId = await seriesAccess(request, 'memory');
    const { itemId } = itemParams.parse(request.params);
    const body = expressionBody.parse(request.body);
    if (!(await memory.listExpressions(seriesId)).some((e) => e.id === itemId)) throw notFound();
    return { expression: await memory.upsertExpression({ ...body, id: itemId, seriesId }) };
  });

  app.delete('/series/:id/expressions/:itemId', opts, async (request, reply) => {
    const seriesId = await seriesAccess(request, 'memory');
    const { itemId } = itemParams.parse(request.params);
    if (!(await memory.deleteExpression(seriesId, itemId))) throw notFound();
    return reply.status(204).send();
  });
}

const tooMany = (): AppError =>
  new AppError(403, 'SERIES_ENTRY_LIMIT', `Nombre maximal d'entrées atteint pour cette série (${MAX_ENTRIES_PER_SERIES})`);
