import { z } from 'zod';
import { emailSchema } from './schemas.js';
/** Rôles sur une série : le propriétaire a tous les droits, les deux autres sont attribués par invitation. */
export const SERIES_ROLES = ['owner', 'translator', 'proofreader'];
export const seriesRoleSchema = z.enum(SERIES_ROLES);
export const MEMBER_ROLES = ['translator', 'proofreader'];
export const memberRoleSchema = z.enum(MEMBER_ROLES);
export const inviteMemberInputSchema = z.object({ email: emailSchema, role: memberRoleSchema }).strict();
export const seriesMemberSchema = z.object({
    userId: z.string().uuid(),
    /** Visible du seul propriétaire de la série. */
    email: z.string().optional(),
    role: memberRoleSchema,
    createdAt: z.string(),
});
// --- Pages de travail ----------------------------------------------------------------------
export const PAGE_STATUSES = ['draft', 'in_review', 'changes_requested', 'approved'];
export const pageStatusSchema = z.enum(PAGE_STATUSES);
export const PAGE_ACTIONS = ['submit', 'request_changes', 'approve'];
export const pageActionSchema = z.enum(PAGE_ACTIONS);
export const MAX_BUBBLES_PER_PAGE = 200;
export const MAX_BUBBLE_TEXT = 2000;
export const MAX_COMMENT = 2000;
export const MAX_PAGE_INDEX = 9999;
const textSchema = z.string().max(MAX_BUBBLE_TEXT);
const commentSchema = z.string().trim().min(1).max(MAX_COMMENT);
export const workBubbleSchema = z.object({ sourceText: textSchema, translatedText: textSchema }).strict();
/** Création ou modification d'une page : la liste complète des bulles, dans l'ordre de lecture. */
export const savePageInputSchema = z
    .object({
    bubbles: z.array(workBubbleSchema).max(MAX_BUBBLES_PER_PAGE),
    comment: commentSchema.optional(),
    /** Version lue (obligatoire pour modifier une page existante) : contrôle de concurrence optimiste, sinon 409 STALE_PAGE. */
    version: z.number().int().min(1).optional(),
})
    .strict();
export const submitInputSchema = z.object({ comment: commentSchema.optional() }).strict();
/** Le commentaire est obligatoire quand on demande des changements. */
export const requestChangesInputSchema = z.object({ comment: commentSchema }).strict();
export const commentInputSchema = z
    .object({ text: commentSchema, bubbleIndex: z.number().int().min(0).max(MAX_BUBBLES_PER_PAGE - 1).optional() })
    .strict();
export const workPageSchema = z.object({
    id: z.string().uuid(),
    seriesId: z.string(),
    chapterId: z.string(),
    pageIndex: z.number().int().nonnegative(),
    status: pageStatusSchema,
    version: z.number().int().min(1),
    bubbles: z.array(workBubbleSchema),
    createdAt: z.string(),
    updatedAt: z.string(),
});
export const HISTORY_EVENT_TYPES = ['bubble_edit', 'transition', 'comment'];
export const historyEventTypeSchema = z.enum(HISTORY_EVENT_TYPES);
export const DELETED_USER_LABEL = 'utilisateur supprimé';
export const historyEventSchema = z.object({
    id: z.string(),
    seriesId: z.string(),
    chapterId: z.string(),
    pageIndex: z.number().int().nonnegative(),
    type: historyEventTypeSchema,
    /** null : auteur supprimé (RGPD), l'événement est conservé mais anonymisé. */
    authorId: z.string().uuid().nullable(),
    authorLabel: z.string(),
    authorRole: seriesRoleSchema,
    createdAt: z.string(),
    bubbleIndex: z.number().int().nonnegative().nullable(),
    before: z.string().nullable(),
    after: z.string().nullable(),
    fromStatus: pageStatusSchema.nullable(),
    toStatus: pageStatusSchema.nullable(),
    comment: z.string().nullable(),
});
// --- Règles métier (partagées serveur / extension) ------------------------------------------
/** Mémoire de série (glossaire, personnages, expressions) : propriétaire et traducteur. */
export const canWriteMemory = (role) => role === 'owner' || role === 'translator';
/** Action → rôles autorisés. */
const ACTION_ROLES = {
    submit: ['owner', 'translator'],
    request_changes: ['owner', 'proofreader'],
    approve: ['owner', 'proofreader'],
};
/** Statuts de départ de chaque action, et statut obtenu. */
const ACTION_TRANSITIONS = {
    submit: { from: ['draft', 'changes_requested'], to: 'in_review' },
    request_changes: { from: ['in_review'], to: 'changes_requested' },
    approve: { from: ['in_review'], to: 'approved' },
};
export const actionAllowedForRole = (action, role) => ACTION_ROLES[action].includes(role);
export const nextStatus = (action, from) => ACTION_TRANSITIONS[action].from.includes(from) ? ACTION_TRANSITIONS[action].to : undefined;
/** Actions que `role` peut effectuer maintenant sur une page au statut `status`. */
export const availableActions = (role, status) => PAGE_ACTIONS.filter((a) => actionAllowedForRole(a, role) && nextStatus(a, status) !== undefined);
/**
 * Modification du texte des bulles : le traducteur tant que la page est en brouillon ou à corriger,
 * le correcteur pendant la relecture, le propriétaire tant que la page n'est pas approuvée.
 */
export function canEditBubbles(role, status) {
    if (role === 'owner')
        return status !== 'approved';
    if (role === 'translator')
        return status === 'draft' || status === 'changes_requested';
    return status === 'in_review';
}
// --- Validation par bulle -------------------------------------------------------------------
export const BUBBLE_REVIEW_STATUSES = ['validated', 'changes_requested'];
export const bubbleReviewStatusSchema = z.enum(BUBBLE_REVIEW_STATUSES);
/** Empreinte du texte traduit d'une bulle : SHA-256 (UTF-8) en hexadécimal minuscule. */
export const textHashSchema = z.string().regex(/^[0-9a-f]{64}$/);
export const putBubbleReviewInputSchema = z.object({ status: bubbleReviewStatusSchema, textHash: textHashSchema }).strict();
export const bubbleReviewSchema = z.object({
    bubbleIndex: z.number().int().min(0).max(MAX_BUBBLES_PER_PAGE - 1),
    status: bubbleReviewStatusSchema,
    textHash: textHashSchema,
    /** null : relecteur supprimé (RGPD). */
    reviewerId: z.string().uuid().nullable(),
    updatedAt: z.string(),
    /** Le texte de la bulle a changé depuis cette revue : elle ne vaut plus. */
    stale: z.boolean(),
});
/** Validation ou demande de modification par bulle : propriétaire et correcteur uniquement. */
export const canReviewBubbles = (role) => role === 'owner' || role === 'proofreader';
//# sourceMappingURL=workflow.js.map