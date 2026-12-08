import { randomUUID } from 'node:crypto';
import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { CharacterSchema, GlossaryEntrySchema, RecurringExpressionSchema, SeriesSchema, termKey } from '@manga/series-memory';
import { AppError } from '../errors.js';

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
const seriesParams = z.object({ id: idParam });
const itemParams = z.object({ id: idParam, itemId: idParam });

export function registerSeriesRoutes(app: FastifyInstance): void {
  const opts = {
    preHandler: app.requireAuth,
    config: { rateLimit: { max: app.appConfig.seriesRateLimitMax, timeWindow: 60_000 } },
  };
  const memory = app.store.seriesMemory;
  const notFound = (): AppError => new AppError(404, 'NOT_FOUND', 'Ressource introuvable');

  /** Identifiant d'utilisateur de la requête authentifiée. */
  const userIdOf = (request: { user: { id: string } | null }): string => {
    if (!request.user) throw new AppError(401, 'UNAUTHENTICATED', 'Authentification requise');
    return request.user.id;
  };

  /** Contrôle d'accès : 404 (et non 403) si la série n'existe pas OU n'appartient pas à l'utilisateur. */
  const ownedSeriesId = async (request: { user: { id: string } | null; params: unknown }): Promise<string> => {
    const userId = userIdOf(request);
    const parsed = seriesParams.safeParse(request.params);
    if (!parsed.success || !(await app.store.seriesOwners.owns(userId, parsed.data.id))) throw notFound();
    return parsed.data.id;
  };

  // --- Séries ---------------------------------------------------------------------------------

  app.get('/series', opts, async (request) => {
    const ids = await app.store.seriesOwners.listIds(userIdOf(request));
    const series = await Promise.all(ids.map((id) => memory.getSeries(id)));
    return { series: series.filter((s) => s !== undefined) };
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
    const id = await ownedSeriesId(request);
    const series = await memory.getSeries(id);
    if (!series) throw notFound();
    return { series };
  });

  app.put('/series/:id', opts, async (request) => {
    const id = await ownedSeriesId(request);
    const body = seriesBody.parse(request.body);
    return { series: await memory.upsertSeries({ ...body, id }) };
  });

  app.delete('/series/:id', opts, async (request, reply) => {
    const id = await ownedSeriesId(request);
    await memory.deleteSeries(id);
    await app.store.chapterPages.deleteForSeries(id);
    return reply.status(204).send();
  });

  // --- Personnages, glossaire, expressions ----------------------------------------------------

  app.get('/series/:id/characters', opts, async (request) => ({
    characters: await memory.listCharacters(await ownedSeriesId(request)),
  }));

  app.post('/series/:id/characters', opts, async (request, reply) => {
    const seriesId = await ownedSeriesId(request);
    const body = characterBody.parse(request.body);
    if ((await memory.listCharacters(seriesId)).length >= MAX_ENTRIES_PER_SERIES) throw tooMany();
    const character = await memory.upsertCharacter({ ...body, id: randomUUID(), seriesId });
    return reply.status(201).send({ character });
  });

  app.put('/series/:id/characters/:itemId', opts, async (request) => {
    const seriesId = await ownedSeriesId(request);
    const { itemId } = itemParams.parse(request.params);
    const body = characterBody.parse(request.body);
    if (!(await memory.listCharacters(seriesId)).some((c) => c.id === itemId)) throw notFound();
    return { character: await memory.upsertCharacter({ ...body, id: itemId, seriesId }) };
  });

  app.delete('/series/:id/characters/:itemId', opts, async (request, reply) => {
    const seriesId = await ownedSeriesId(request);
    const { itemId } = itemParams.parse(request.params);
    if (!(await memory.deleteCharacter(seriesId, itemId))) throw notFound();
    return reply.status(204).send();
  });

  app.get('/series/:id/glossary', opts, async (request) => ({
    glossary: await memory.listGlossary(await ownedSeriesId(request)),
  }));

  // Un terme source est unique par série : le réenvoyer met l'entrée existante à jour.
  app.post('/series/:id/glossary', opts, async (request, reply) => {
    const seriesId = await ownedSeriesId(request);
    const body = glossaryBody.parse(request.body);
    const existing = await memory.listGlossary(seriesId);
    if (existing.length >= MAX_ENTRIES_PER_SERIES && !existing.some((g) => termKey(g.sourceTerm) === termKey(body.sourceTerm))) {
      throw tooMany();
    }
    const entry = await memory.upsertGlossaryEntry({ ...body, id: randomUUID(), seriesId });
    return reply.status(201).send({ entry });
  });

  app.put('/series/:id/glossary/:itemId', opts, async (request) => {
    const seriesId = await ownedSeriesId(request);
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
    const seriesId = await ownedSeriesId(request);
    const { itemId } = itemParams.parse(request.params);
    if (!(await memory.deleteGlossaryEntry(seriesId, itemId))) throw notFound();
    return reply.status(204).send();
  });

  app.get('/series/:id/expressions', opts, async (request) => ({
    expressions: await memory.listExpressions(await ownedSeriesId(request)),
  }));

  app.post('/series/:id/expressions', opts, async (request, reply) => {
    const seriesId = await ownedSeriesId(request);
    const body = expressionBody.parse(request.body);
    if ((await memory.listExpressions(seriesId)).length >= MAX_ENTRIES_PER_SERIES) throw tooMany();
    const expression = await memory.upsertExpression({ ...body, id: randomUUID(), seriesId });
    return reply.status(201).send({ expression });
  });

  app.put('/series/:id/expressions/:itemId', opts, async (request) => {
    const seriesId = await ownedSeriesId(request);
    const { itemId } = itemParams.parse(request.params);
    const body = expressionBody.parse(request.body);
    if (!(await memory.listExpressions(seriesId)).some((e) => e.id === itemId)) throw notFound();
    return { expression: await memory.upsertExpression({ ...body, id: itemId, seriesId }) };
  });

  app.delete('/series/:id/expressions/:itemId', opts, async (request, reply) => {
    const seriesId = await ownedSeriesId(request);
    const { itemId } = itemParams.parse(request.params);
    if (!(await memory.deleteExpression(seriesId, itemId))) throw notFound();
    return reply.status(204).send();
  });
}

const tooMany = (): AppError =>
  new AppError(403, 'SERIES_ENTRY_LIMIT', `Nombre maximal d'entrées atteint pour cette série (${MAX_ENTRIES_PER_SERIES})`);
