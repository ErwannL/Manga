import { deleteAccountInputSchema, updatePreferencesInputSchema } from '@manga/shared';
import { SESSION_COOKIE, toUserPublic } from '../app.js';
import { AppError } from '../errors.js';
import { toHistoryDto } from './workflow.js';
import { toApiKeyDto } from './api-keys.js';
import { toWorkPageDto } from './workflow.js';
/** Séries de l'utilisateur avec personnages, glossaire et expressions. */
async function exportSeries(app, userId) {
    const memory = app.store.seriesMemory;
    const ids = await app.store.seriesOwners.listIds(userId);
    const out = [];
    for (const id of ids) {
        const series = await memory.getSeries(id);
        if (!series)
            continue;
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
/** Quota, coût total et derniers appels journalisés d'un utilisateur (partagé avec GET /v1/usage). */
export async function usageOf(app, userId) {
    const [quota, logs, totalCostMicroEur] = await Promise.all([
        app.services.quota.status(userId),
        app.store.costs.listForUser(userId, RECENT_LOGS),
        app.store.costs.totalMicroEur(userId),
    ]);
    return { quota, totalCostMicroEur, costLogs: logs };
}
const EXPORT_LOGS = 10_000;
export function registerMeRoutes(app) {
    const rateLimit = {
        max: app.appConfig.authRateLimitMax,
        timeWindow: app.appConfig.authRateLimitWindowSeconds * 1000,
    };
    const guard = { preHandler: app.requireAuth };
    app.get('/me', guard, (request) => {
        const user = request.user;
        if (!user)
            throw new AppError(401, 'UNAUTHENTICATED', 'Authentification requise');
        return { user: toUserPublic(user) };
    });
    // Préférences du compte : langue cible (liste fermée, défaut 'fr'). Même limite que les routes sensibles du compte.
    app.get('/me/preferences', guard, (request) => {
        const user = request.user;
        if (!user)
            throw new AppError(401, 'UNAUTHENTICATED', 'Authentification requise');
        return { targetLanguage: user.targetLanguage };
    });
    app.patch('/me/preferences', { ...guard, config: { rateLimit } }, async (request) => {
        const user = request.user;
        if (!user)
            throw new AppError(401, 'UNAUTHENTICATED', 'Authentification requise');
        const input = updatePreferencesInputSchema.parse(request.body);
        await app.store.users.setTargetLanguage(user.id, input.targetLanguage);
        return { targetLanguage: input.targetLanguage };
    });
    app.get('/me/usage', guard, async (request) => {
        const user = request.user;
        if (!user)
            throw new AppError(401, 'UNAUTHENTICATED', 'Authentification requise');
        return await usageOf(app, user.id);
    });
    // RGPD : export portable de toutes les données du compte.
    app.get('/me/export', { ...guard, config: { rateLimit } }, async (request) => {
        const user = request.user;
        if (!user)
            throw new AppError(401, 'UNAUTHENTICATED', 'Authentification requise');
        const [quota, costLogs, series, chapterPages, memberships, authoredHistory, apiKeys, workPages, bubbleReviews, billing] = await Promise.all([
            app.services.quota.status(user.id),
            app.store.costs.listForUser(user.id, EXPORT_LOGS),
            exportSeries(app, user.id),
            app.store.chapterPages.listForUser(user.id),
            app.store.seriesMembers.listForUser(user.id),
            app.store.workflow.listHistoryByAuthor(user.id),
            app.services.apiKeys.list(user.id),
            app.store.workflow.listPagesForUser(user.id),
            app.store.bubbleReviews.listForUser(user.id),
            app.store.billing.get(user.id),
        ]);
        return {
            exportedAt: new Date().toISOString(),
            user: {
                ...toUserPublic(user),
                termsAcceptedAt: user.termsAcceptedAt.toISOString(),
                termsVersion: user.termsVersion,
            },
            // Préférences du compte (langue cible).
            preferences: { targetLanguage: user.targetLanguage },
            quota,
            costLogs,
            series,
            chapterPages: chapterPages.map((p) => ({ ...p, createdAt: p.createdAt.toISOString() })),
            // Workflow : adhésions aux séries des autres et historique dont l'utilisateur est l'auteur.
            memberships: memberships.map((m) => ({ seriesId: m.seriesId, role: m.role, createdAt: m.createdAt.toISOString() })),
            history: authoredHistory.map(toHistoryDto),
            // Métadonnées des clés d'API (jamais le secret, qui n'est pas conservé).
            apiKeys: apiKeys.map(toApiKeyDto),
            // Pages de travail (traductions du workflow) des séries possédées ou créées par l'utilisateur.
            workPages: workPages.map(toWorkPageDto),
            // Validations par bulle : celles faites par l'utilisateur et celles de ses pages de travail.
            bubbleReviews: bubbleReviews.map((r) => ({
                workPageId: r.workPageId,
                bubbleIndex: r.bubbleIndex,
                status: r.status,
                textHash: r.textHash,
                reviewerId: r.reviewerId,
                updatedAt: r.updatedAt.toISOString(),
            })),
            // Paiement : identifiants du prestataire et état de l'abonnement (aucune donnée de carte n'est conservée).
            billing: billing
                ? {
                    customerId: billing.customerId,
                    subscriptionId: billing.subscriptionId,
                    subscriptionStatus: billing.subscriptionStatus,
                    currentPeriodEnd: billing.currentPeriodEnd?.toISOString() ?? null,
                    cancelAtPeriodEnd: billing.cancelAtPeriodEnd,
                }
                : null,
        };
    });
    // RGPD : suppression du compte et de toutes les données associées (confirmation par mot de passe).
    app.delete('/me', { ...guard, config: { rateLimit } }, async (request, reply) => {
        const user = request.user;
        if (!user)
            throw new AppError(401, 'UNAUTHENTICATED', 'Authentification requise');
        const input = deleteAccountInputSchema.parse(request.body);
        const confirmed = await app.services.auth.authenticate(user.email, input.password);
        if (!confirmed)
            throw new AppError(401, 'INVALID_CREDENTIALS', 'Mot de passe incorrect');
        // L'abonnement payant est annulé chez le prestataire d'abord : en cas d'échec (502), rien n'est supprimé.
        await app.services.billing.cancelForAccountDeletion(user.id);
        // Suppression atomique côté store : séries possédées (mémoire, membres, pages, historique) puis compte.
        // Les adhésions sont retirées avec le compte ; l'historique des séries des autres reste, auteur anonymisé.
        await app.store.users.delete(user.id);
        void reply.clearCookie(SESSION_COOKIE, { path: '/' });
        return reply.status(204).send();
    });
}
//# sourceMappingURL=me.js.map