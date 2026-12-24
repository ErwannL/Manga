import { z } from 'zod';
import { createHash } from 'node:crypto';
import { DELETED_USER_LABEL, MAX_BUBBLES_PER_PAGE, MAX_PAGE_INDEX, actionAllowedForRole, canEditBubbles, canReviewBubbles, commentInputSchema, inviteMemberInputSchema, nextStatus, putBubbleReviewInputSchema, requestChangesInputSchema, savePageInputSchema, submitInputSchema, } from '@manga/shared';
import { AppError } from '../errors.js';
/** Plafonds (anti-abus). */
export const MAX_MEMBERS_PER_SERIES = 50;
const DEFAULT_HISTORY_LIMIT = 200;
const MAX_HISTORY_LIMIT = 1000;
const ROLE_LABELS = { owner: 'Propriétaire', translator: 'Traducteur', proofreader: 'Correcteur' };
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
export const toWorkPageDto = (p) => ({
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
export const toHistoryDto = (e) => ({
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
/** Empreinte d'un texte de bulle : SHA-256 (UTF-8) hexadécimal ; le client calcule la même (client-core). */
export const hashBubbleText = (text) => createHash('sha256').update(text, 'utf8').digest('hex');
/** Revue d'une bulle de la page ; `stale` : le texte courant n'a plus l'empreinte relue. */
export const toBubbleReviewDto = (r, page) => ({
    bubbleIndex: r.bubbleIndex,
    status: r.status,
    textHash: r.textHash,
    reviewerId: r.reviewerId,
    updatedAt: r.updatedAt.toISOString(),
    stale: page.bubbles[r.bubbleIndex] === undefined || hashBubbleText(page.bubbles[r.bubbleIndex]?.translatedText ?? '') !== r.textHash,
});
const stale = () => new AppError(409, 'STALE_PAGE', 'La page a été modifiée entre-temps : rechargez-la avant de réessayer');
const conflict = (message) => new AppError(409, 'CONFLICT', message);
/** Événements « avant/après » entre deux listes de bulles (texte traduit uniquement). */
function diffBubbles(before, after, author) {
    const events = [];
    const n = Math.max(before.length, after.length);
    for (let i = 0; i < n; i++) {
        const b = before[i]?.translatedText ?? null;
        const a = after[i]?.translatedText ?? null;
        if (b === a)
            continue;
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
export function registerWorkflowRoutes(app) {
    const opts = {
        preHandler: app.requireAuth,
        config: { rateLimit: { max: app.appConfig.seriesRateLimitMax, timeWindow: 60_000 } },
    };
    // Invitation par email : plus strict (énumération de comptes).
    const inviteOpts = { preHandler: app.requireAuth, config: { rateLimit: { max: 20, timeWindow: 60_000 } } };
    // Écritures de revue : plus strict, par utilisateur (clé = session ou jeton ; IP à défaut, car l'utilisateur n'est résolu qu'au preHandler).
    const reviewOpts = {
        preHandler: app.requireAuth,
        config: {
            rateLimit: {
                max: app.appConfig.reviewRateLimitMax,
                timeWindow: 60_000,
                keyGenerator: (request) => `review:${request.cookies?.sid ?? request.headers.authorization ?? request.ip}`,
            },
        },
    };
    const store = app.store;
    const userIdOf = (request) => {
        if (!request.user)
            throw new AppError(401, 'UNAUTHENTICATED', 'Authentification requise');
        return request.user.id;
    };
    const notFound = () => new AppError(404, 'NOT_FOUND', 'Ressource introuvable');
    const forbidden = (message) => new AppError(403, 'FORBIDDEN', message);
    /** Valide les paramètres puis le droit de lecture : 404 pour un non-membre (paramètres invalides compris). */
    async function member(request, level = 'read') {
        const userId = userIdOf(request);
        const rawId = request.params.id;
        const { seriesId, role } = await app.services.access.require(userId, rawId, level);
        return { userId, seriesId, role };
    }
    const reviewParams = z.object({ id: z.string().uuid(), index: z.coerce.number().int().min(0).max(MAX_BUBBLES_PER_PAGE - 1) });
    const parseOr404 = (schema, value) => {
        const parsed = schema.safeParse(value);
        if (!parsed.success)
            throw notFound();
        return parsed.data;
    };
    // --- Membres --------------------------------------------------------------------------------
    app.get('/series/:id/members', opts, async (request) => {
        const { seriesId, role, userId } = await member(request);
        const records = await store.seriesMembers.listForSeries(seriesId);
        const members = [];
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
        if (!invited)
            throw new AppError(404, 'USER_NOT_FOUND', "Aucun compte ne correspond à cet email : la personne doit d'abord s'inscrire");
        if (invited.id === userId)
            throw conflict('Vous êtes déjà propriétaire de cette série');
        const existing = await store.seriesMembers.listForSeries(seriesId);
        if (existing.length >= MAX_MEMBERS_PER_SERIES && !existing.some((m) => m.userId === invited.id)) {
            throw new AppError(403, 'MEMBER_LIMIT', `Nombre maximal de membres atteint (${MAX_MEMBERS_PER_SERIES})`);
        }
        const record = await store.seriesMembers.upsert(seriesId, invited.id, input.role, userId, new Date());
        const dto = { userId: record.userId, role: record.role, email: invited.email, createdAt: record.createdAt.toISOString() };
        return reply.status(201).send({ member: dto });
    });
    // Le propriétaire retire n'importe quel membre ; un membre peut quitter la série.
    app.delete('/series/:id/members/:userId', opts, async (request, reply) => {
        const { seriesId, role, userId } = await member(request);
        const params = parseOr404(memberParams, request.params);
        if (role !== 'owner' && params.userId !== userId)
            throw forbidden('Réservé au propriétaire de la série');
        if (!(await store.seriesMembers.remove(seriesId, params.userId)))
            throw notFound();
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
        if (!page)
            throw notFound();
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
            if (role === 'proofreader')
                throw forbidden('Seuls le propriétaire et le traducteur créent une traduction');
            const events = [
                {
                    type: 'transition', authorId: userId, authorRole: role, bubbleIndex: null, before: null, after: null,
                    fromStatus: null, toStatus: 'draft', comment: input.comment ?? null,
                },
                ...diffBubbles([], input.bubbles, author),
            ];
            const created = await store.workflow.commit({
                seriesId, chapterId, pageIndex, expectedStatus: null, status: 'draft', bubbles: input.bubbles, authorId: userId, events, now,
            });
            if (!created)
                throw conflict('La page vient d’être créée par un autre utilisateur');
            return reply.status(201).send({ role, page: toWorkPageDto(created) });
        }
        // Concurrence optimiste : le client renvoie la version lue ; une page modifiée entre-temps est refusée (STALE_PAGE).
        if (input.version === undefined) {
            throw new AppError(400, 'VERSION_REQUIRED', 'La version de la page lue est requise pour la modifier');
        }
        if (input.version !== page.version)
            throw stale();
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
        if (events.length === 0 && input.comment === undefined)
            return { role, page: toWorkPageDto(page) };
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
        if (!updated)
            throw stale();
        return { role, page: toWorkPageDto(updated) };
    });
    /** Transition de statut : 403 si le rôle n'a pas le droit, 409 si le statut courant ne le permet pas. */
    const transition = (action, path, schema) => {
        app.post(`/series/:id/chapters/:chapterId/pages/:pageIndex/${path}`, opts, async (request) => {
            const { seriesId, role, userId } = await member(request);
            const { chapterId, pageIndex } = parseOr404(pageParams, request.params);
            const input = schema.parse(request.body ?? {});
            const page = await store.workflow.getPage(seriesId, chapterId, pageIndex);
            if (!page)
                throw notFound();
            if (!actionAllowedForRole(action, role))
                throw forbidden('Votre rôle ne permet pas cette action');
            const to = nextStatus(action, page.status);
            if (!to)
                throw conflict(`Transition impossible depuis le statut « ${page.status} »`);
            const updated = await store.workflow.commit({
                seriesId, chapterId, pageIndex, expectedStatus: page.status, expectedVersion: page.version, status: to, bubbles: page.bubbles, authorId: userId,
                events: [
                    {
                        type: 'transition', authorId: userId, authorRole: role, bubbleIndex: null, before: null, after: null,
                        fromStatus: page.status, toStatus: to, comment: input.comment ?? null,
                    },
                ],
                // Approuver la page valide toutes ses bulles (même transaction que la transition).
                ...(action === 'approve'
                    ? { validateAll: { reviewerId: userId, textHashes: page.bubbles.map((b) => hashBubbleText(b.translatedText)) } }
                    : {}),
                now: new Date(),
            });
            if (!updated)
                throw stale();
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
        if (!page)
            throw notFound();
        if (input.bubbleIndex !== undefined && input.bubbleIndex >= page.bubbles.length) {
            throw new AppError(400, 'INVALID_BUBBLE', 'Bulle inexistante');
        }
        const event = await store.workflow.addEvent(page, {
            type: 'comment', authorId: userId, authorRole: role, bubbleIndex: input.bubbleIndex ?? null, before: null, after: null,
            fromStatus: null, toStatus: null, comment: input.text,
        }, new Date());
        return reply.status(201).send({ event: toHistoryDto(event) });
    });
    // --- Validation par bulle -------------------------------------------------------------------
    /** Page de travail par identifiant, puis rôle de l'utilisateur sur sa série : 404 pour un non-membre ou une page inconnue. */
    async function pageAccess(request) {
        const userId = userIdOf(request);
        const { id, index } = parseOr404(reviewParams.partial({ index: true }), request.params);
        const page = await store.workflow.getPageById(id);
        if (!page)
            throw notFound();
        const role = await app.services.access.roleOf(userId, page.seriesId);
        if (!role)
            throw notFound();
        return { userId, role, page, index };
    }
    app.get('/work-pages/:id/bubble-reviews', opts, async (request) => {
        const { role, page } = await pageAccess(request);
        const reviews = await store.bubbleReviews.list(page.id);
        return { role, reviews: reviews.filter((r) => r.bubbleIndex < page.bubbles.length).map((r) => toBubbleReviewDto(r, page)) };
    });
    app.put('/work-pages/:id/bubbles/:index/review', reviewOpts, async (request) => {
        const { userId, role, page } = await pageAccess(request);
        if (!canReviewBubbles(role))
            throw forbidden('Seuls le propriétaire et le correcteur peuvent relire une bulle');
        const { index } = parseOr404(reviewParams, request.params);
        const input = putBubbleReviewInputSchema.parse(request.body);
        const bubble = page.bubbles[index];
        if (!bubble)
            throw new AppError(400, 'INVALID_BUBBLE', 'Bulle inexistante');
        // Contrôle rapide hors transaction (page lue plus haut) ; le contrôle faisant foi est refait atomiquement dans le dépôt.
        const stale = () => new AppError(409, 'STALE_BUBBLE', 'Le texte de la bulle a changé : rechargez la page avant de la relire');
        if (hashBubbleText(bubble.translatedText) !== input.textHash)
            throw stale();
        const result = await store.bubbleReviews.upsertIfCurrent({ workPageId: page.id, bubbleIndex: index, status: input.status, textHash: input.textHash, reviewerId: userId, updatedAt: new Date() }, hashBubbleText);
        if (result === 'stale')
            throw stale();
        if (result === 'no_bubble')
            throw new AppError(400, 'INVALID_BUBBLE', 'Bulle inexistante');
        const record = result;
        return { role, review: toBubbleReviewDto(record, page) };
    });
    // Retire la revue d'une bulle (annuler une validation) ; idempotent.
    app.delete('/work-pages/:id/bubbles/:index/review', reviewOpts, async (request, reply) => {
        const { role, page } = await pageAccess(request);
        if (!canReviewBubbles(role))
            throw forbidden('Seuls le propriétaire et le correcteur peuvent relire une bulle');
        const { index } = parseOr404(reviewParams, request.params);
        await store.bubbleReviews.remove(page.id, index);
        return reply.status(204).send();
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
//# sourceMappingURL=workflow.js.map