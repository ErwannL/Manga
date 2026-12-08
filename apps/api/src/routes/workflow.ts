import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import {
  DELETED_USER_LABEL,
  MAX_PAGE_INDEX,
  actionAllowedForRole,
  canEditBubbles,
  commentInputSchema,
  inviteMemberInputSchema,
  nextStatus,
  requestChangesInputSchema,
  savePageInputSchema,
  submitInputSchema,
} from '@manga/shared';
import type { HistoryEvent, PageAction, SeriesMember, SeriesRole, WorkBubble, WorkPage } from '@manga/shared';
import { AppError } from '../errors.js';
import type { HistoryRecord, NewHistoryEvent, WorkPageRecord } from '../repositories/types.js';

/** Plafonds (anti-abus). */
export const MAX_MEMBERS_PER_SERIES = 50;
const DEFAULT_HISTORY_LIMIT = 200;
const MAX_HISTORY_LIMIT = 1000;

const ROLE_LABELS: Record<SeriesRole, string> = { owner: 'Propriétaire', translator: 'Traducteur', proofreader: 'Correcteur' };

const chapterSchema = z.string().trim().min(1).max(128);
const pageParams = z.object({
  id: z.string(),
  chapterId: chapterSchema,
  pageIndex: z.coerce.number().int().min(0).max(MAX_PAGE_INDEX),
});
const chapterParams = z.object({ id: z.string(), chapterId: chapterSchema });
const memberParams = z.object({ id: z.string(), userId: z.string().uuid() });
const historyQuery = z.object({
  limit: z.coerce.number().int().min(1).max(MAX_HISTORY_LIMIT).default(DEFAULT_HISTORY_LIMIT),
  chapterId: chapterSchema.optional(),
  pageIndex: z.coerce.number().int().min(0).max(MAX_PAGE_INDEX).optional(),
});

export const toWorkPageDto = (p: WorkPageRecord): WorkPage => ({
  id: p.id,
  seriesId: p.seriesId,
  chapterId: p.chapterId,
  pageIndex: p.pageIndex,
  status: p.status,
  version: p.version,
  bubbles: p.bubbles,
  createdAt: p.createdAt.toISOString(),
  updatedAt: p.updatedAt.toISOString(),
});

/** Un auteur supprimé (authorId null) est anonymisé ; l'événement reste dans l'historique. */
export const toHistoryDto = (e: HistoryRecord): HistoryEvent => ({
  id: e.id,
  seriesId: e.seriesId,
  chapterId: e.chapterId,
  pageIndex: e.pageIndex,
  type: e.type,
  authorId: e.authorId,
  authorLabel: e.authorId === null ? DELETED_USER_LABEL : ROLE_LABELS[e.authorRole],
  authorRole: e.authorRole,
  createdAt: e.createdAt.toISOString(),
  bubbleIndex: e.bubbleIndex,
  before: e.before,
  after: e.after,
  fromStatus: e.fromStatus,
  toStatus: e.toStatus,
  comment: e.comment,
});

const stale = (): AppError =>
  new AppError(409, 'STALE_PAGE', 'La page a été modifiée entre-temps : rechargez-la avant de réessayer');
const conflict =(message: string): AppError => new AppError(409, 'CONFLICT', message);

/** Événements « avant/après » entre deux listes de bulles (texte traduit uniquement). */
function diffBubbles(before: WorkBubble[], after: WorkBubble[], author: { id: string; role: SeriesRole }): NewHistoryEvent[] {
  const events: NewHistoryEvent[] = [];
  const n = Math.max(before.length, after.length);
  for (let i = 0; i < n; i++) {
    const b = before[i]?.translatedText ?? null;
    const a = after[i]?.translatedText ?? null;
    if (b === a) continue;
    events.push({
      type: 'bubble_edit',
      authorId: author.id,
      authorRole: author.role,
      bubbleIndex: i,
      before: b,
      after: a,
      fromStatus: null,
      toStatus: null,
      comment: null,
    });
  }
  return events;
}

export function registerWorkflowRoutes(app: FastifyInstance): void {
  const opts = {
    preHandler: app.requireAuth,
    config: { rateLimit: { max: app.appConfig.seriesRateLimitMax, timeWindow: 60_000 } },
  };
  // Invitation par email : plus strict (énumération de comptes).
  const inviteOpts = { preHandler: app.requireAuth, config: { rateLimit: { max: 20, timeWindow: 60_000 } } };
  const store = app.store;

  const userIdOf = (request: { user: { id: string } | null }): string => {
    if (!request.user) throw new AppError(401, 'UNAUTHENTICATED', 'Authentification requise');
    return request.user.id;
  };
  const notFound = (): AppError => new AppError(404, 'NOT_FOUND', 'Ressource introuvable');
  const forbidden = (message: string): AppError => new AppError(403, 'FORBIDDEN', message);

  /** Valide les paramètres puis le droit de lecture : 404 pour un non-membre (paramètres invalides compris). */
  async function member(request: { user: { id: string } | null; params: unknown }, level: 'read' | 'owner' = 'read') {
    const userId = userIdOf(request);
    const rawId = (request.params as { id?: unknown }).id;
    const { seriesId, role } = await app.services.access.require(userId, rawId, level);
    return { userId, seriesId, role };
  }
  const parseOr404 = <T>(schema: z.ZodType<T>, value: unknown): T => {
    const parsed = schema.safeParse(value);
    if (!parsed.success) throw notFound();
    return parsed.data;
  };

  // --- Membres --------------------------------------------------------------------------------

  app.get('/series/:id/members', opts, async (request) => {
    const { seriesId, role, userId } = await member(request);
    const records = await store.seriesMembers.listForSeries(seriesId);
    const members: SeriesMember[] = [];
    for (const m of records) {
      const email = role === 'owner' ? (await store.users.findById(m.userId))?.email : undefined;
      members.push({ userId: m.userId, role: m.role, createdAt: m.createdAt.toISOString(), ...(email ? { email } : {}) });
    }
    return { role, you: userId, members };
  });

  app.post('/series/:id/members', inviteOpts, async (request, reply) => {
    const { seriesId, userId } = await member(request, 'owner');
    const input = inviteMemberInputSchema.parse(request.body);
    const invited = await store.users.findByEmail(input.email);
    // Réservé au propriétaire (authentifié, rate limité) : réponse explicite pour permettre de corriger la saisie.
    if (!invited) throw new AppError(404, 'USER_NOT_FOUND', "Aucun compte ne correspond à cet email : la personne doit d'abord s'inscrire");
    if (invited.id === userId) throw conflict('Vous êtes déjà propriétaire de cette série');
    const existing = await store.seriesMembers.listForSeries(seriesId);
    if (existing.length >= MAX_MEMBERS_PER_SERIES && !existing.some((m) => m.userId === invited.id)) {
      throw new AppError(403, 'MEMBER_LIMIT', `Nombre maximal de membres atteint (${MAX_MEMBERS_PER_SERIES})`);
    }
    const record = await store.seriesMembers.upsert(seriesId, invited.id, input.role, userId, new Date());
    const dto: SeriesMember = { userId: record.userId, role: record.role, email: invited.email, createdAt: record.createdAt.toISOString() };
    return reply.status(201).send({ member: dto });
  });

  // Le propriétaire retire n'importe quel membre ; un membre peut quitter la série.
  app.delete('/series/:id/members/:userId', opts, async (request, reply) => {
    const { seriesId, role, userId } = await member(request);
    const params = parseOr404(memberParams, request.params);
    if (role !== 'owner' && params.userId !== userId) throw forbidden('Réservé au propriétaire de la série');
    if (!(await store.seriesMembers.remove(seriesId, params.userId))) throw notFound();
    return reply.status(204).send();
  });

  // --- Pages de travail -----------------------------------------------------------------------

  app.get('/series/:id/chapters/:chapterId/pages', opts, async (request) => {
    const { seriesId, role } = await member(request);
    const { chapterId } = parseOr404(chapterParams, request.params);
    const pages = await store.workflow.listPages(seriesId, chapterId);
    return { role, pages: pages.map(toWorkPageDto) };
  });

  app.get('/series/:id/chapters/:chapterId/pages/:pageIndex', opts, async (request) => {
    const { seriesId, role } = await member(request);
    const { chapterId, pageIndex } = parseOr404(pageParams, request.params);
    const page = await store.workflow.getPage(seriesId, chapterId, pageIndex);
    if (!page) throw notFound();
    return { role, page: toWorkPageDto(page) };
  });

  // Création ou modification du texte des bulles (liste complète). Chaque changement est historisé.
  app.put('/series/:id/chapters/:chapterId/pages/:pageIndex', opts, async (request, reply) => {
    const { seriesId, role, userId } = await member(request);
    const { chapterId, pageIndex } = parseOr404(pageParams, request.params);
    const input = savePageInputSchema.parse(request.body);
    const author = { id: userId, role };
    const now = new Date();
    const page = await store.workflow.getPage(seriesId, chapterId, pageIndex);

    if (!page) {
      if (role === 'proofreader') throw forbidden('Seuls le propriétaire et le traducteur créent une traduction');
      const events: NewHistoryEvent[] = [
        {
          type: 'transition', authorId: userId, authorRole: role, bubbleIndex: null, before: null, after: null,
          fromStatus: null, toStatus: 'draft', comment: input.comment ?? null,
        },
        ...diffBubbles([], input.bubbles, author),
      ];
      const created = await store.workflow.commit({
        seriesId, chapterId, pageIndex, expectedStatus: null, status: 'draft', bubbles: input.bubbles, authorId: userId, events, now,
      });
      if (!created) throw conflict('La page vient d’être créée par un autre utilisateur');
      return reply.status(201).send({ role, page: toWorkPageDto(created) });
    }

    // Concurrence optimiste : le client renvoie la version lue ; une page modifiée entre-temps est refusée (STALE_PAGE).
    if (input.version === undefined) {
      throw new AppError(400, 'VERSION_REQUIRED', 'La version de la page lue est requise pour la modifier');
    }
    if (input.version !== page.version) throw stale();
    if (!canEditBubbles(role, page.status)) {
      throw conflict(`Le texte ne peut pas être modifié par votre rôle quand la page est « ${page.status} »`);
    }
    // Le texte d'origine (OCR) n'est pas modifiable : seules les traductions le sont, et chaque modification est historisée.
    const kept = Math.min(page.bubbles.length, input.bubbles.length);
    for (let i = 0; i < kept; i++) {
      if (page.bubbles[i]?.sourceText !== input.bubbles[i]?.sourceText) {
        throw new AppError(400, 'SOURCE_IMMUTABLE', "Le texte d'origine d'une bulle existante ne peut pas être modifié");
      }
    }
    const events = diffBubbles(page.bubbles, input.bubbles, author);
    if (events.length === 0 && input.comment === undefined) return { role, page: toWorkPageDto(page) };
    if (input.comment !== undefined) {
      events.push({
        type: 'comment', authorId: userId, authorRole: role, bubbleIndex: null, before: null, after: null,
        fromStatus: null, toStatus: null, comment: input.comment,
      });
    }
    const updated = await store.workflow.commit({
      seriesId, chapterId, pageIndex, expectedStatus: page.status, expectedVersion: input.version, status: page.status,
      bubbles: input.bubbles, authorId: userId, events, now,
    });
    if (!updated) throw stale();
    return { role, page: toWorkPageDto(updated) };
  });

  /** Transition de statut : 403 si le rôle n'a pas le droit, 409 si le statut courant ne le permet pas. */
  const transition = (action: PageAction, path: string, schema: z.ZodType<{ comment?: string | undefined }>): void => {
    app.post(`/series/:id/chapters/:chapterId/pages/:pageIndex/${path}`, opts, async (request) => {
      const { seriesId, role, userId } = await member(request);
      const { chapterId, pageIndex } = parseOr404(pageParams, request.params);
      const input = schema.parse(request.body ?? {});
      const page = await store.workflow.getPage(seriesId, chapterId, pageIndex);
      if (!page) throw notFound();
      if (!actionAllowedForRole(action, role)) throw forbidden('Votre rôle ne permet pas cette action');
      const to = nextStatus(action, page.status);
      if (!to) throw conflict(`Transition impossible depuis le statut « ${page.status} »`);
      const updated = await store.workflow.commit({
        seriesId, chapterId, pageIndex, expectedStatus: page.status, expectedVersion: page.version, status: to, bubbles: page.bubbles, authorId: userId,
        events: [
          {
            type: 'transition', authorId: userId, authorRole: role, bubbleIndex: null, before: null, after: null,
            fromStatus: page.status, toStatus: to, comment: input.comment ?? null,
          },
        ],
        now: new Date(),
      });
      if (!updated) throw stale();
      return { role, page: toWorkPageDto(updated) };
    });
  };
  transition('submit', 'submit', submitInputSchema);
  transition('request_changes', 'request-changes', requestChangesInputSchema);
  transition('approve', 'approve', submitInputSchema);

  // Commentaire (ouvert à tous les membres, y compris le correcteur) : n'altère pas la page.
  app.post('/series/:id/chapters/:chapterId/pages/:pageIndex/comments', opts, async (request, reply) => {
    const { seriesId, role, userId } = await member(request);
    const { chapterId, pageIndex } = parseOr404(pageParams, request.params);
    const input = commentInputSchema.parse(request.body);
    const page = await store.workflow.getPage(seriesId, chapterId, pageIndex);
    if (!page) throw notFound();
    if (input.bubbleIndex !== undefined && input.bubbleIndex >= page.bubbles.length) {
      throw new AppError(400, 'INVALID_BUBBLE', 'Bulle inexistante');
    }
    const event = await store.workflow.addEvent(
      page,
      {
        type: 'comment', authorId: userId, authorRole: role, bubbleIndex: input.bubbleIndex ?? null, before: null, after: null,
        fromStatus: null, toStatus: null, comment: input.text,
      },
      new Date(),
    );
    return reply.status(201).send({ event: toHistoryDto(event) });
  });

  // --- Historique (lecture seule : aucune route de modification ou de suppression) -------------

  app.get('/series/:id/chapters/:chapterId/pages/:pageIndex/history', opts, async (request) => {
    const { seriesId } = await member(request);
    const { chapterId, pageIndex } = parseOr404(pageParams, request.params);
    const { limit } = historyQuery.parse(request.query);
    const events = await store.workflow.listHistory({ seriesId, chapterId, pageIndex }, limit);
    return { history: events.map(toHistoryDto) };
  });

  app.get('/series/:id/history', opts, async (request) => {
    const { seriesId } = await member(request);
    const query = historyQuery.parse(request.query);
    const filter = {
      seriesId,
      ...(query.chapterId !== undefined ? { chapterId: query.chapterId } : {}),
      ...(query.pageIndex !== undefined ? { pageIndex: query.pageIndex } : {}),
    };
    const events = await store.workflow.listHistory(filter, query.limit);
    return { history: events.map(toHistoryDto) };
  });
}
