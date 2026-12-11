import { z } from 'zod';
/** Rôles sur une série : le propriétaire a tous les droits, les deux autres sont attribués par invitation. */
export declare const SERIES_ROLES: readonly ["owner", "translator", "proofreader"];
export declare const seriesRoleSchema: z.ZodEnum<{
    owner: "owner";
    translator: "translator";
    proofreader: "proofreader";
}>;
export type SeriesRole = z.infer<typeof seriesRoleSchema>;
export declare const MEMBER_ROLES: readonly ["translator", "proofreader"];
export declare const memberRoleSchema: z.ZodEnum<{
    translator: "translator";
    proofreader: "proofreader";
}>;
export type MemberRole = z.infer<typeof memberRoleSchema>;
export declare const inviteMemberInputSchema: z.ZodObject<{
    email: z.ZodString;
    role: z.ZodEnum<{
        translator: "translator";
        proofreader: "proofreader";
    }>;
}, z.core.$strict>;
export type InviteMemberInput = z.infer<typeof inviteMemberInputSchema>;
export declare const seriesMemberSchema: z.ZodObject<{
    userId: z.ZodString;
    email: z.ZodOptional<z.ZodString>;
    role: z.ZodEnum<{
        translator: "translator";
        proofreader: "proofreader";
    }>;
    createdAt: z.ZodString;
}, z.core.$strip>;
export type SeriesMember = z.infer<typeof seriesMemberSchema>;
export declare const PAGE_STATUSES: readonly ["draft", "in_review", "changes_requested", "approved"];
export declare const pageStatusSchema: z.ZodEnum<{
    draft: "draft";
    in_review: "in_review";
    changes_requested: "changes_requested";
    approved: "approved";
}>;
export type PageStatus = z.infer<typeof pageStatusSchema>;
export declare const PAGE_ACTIONS: readonly ["submit", "request_changes", "approve"];
export declare const pageActionSchema: z.ZodEnum<{
    submit: "submit";
    request_changes: "request_changes";
    approve: "approve";
}>;
export type PageAction = z.infer<typeof pageActionSchema>;
export declare const MAX_BUBBLES_PER_PAGE = 200;
export declare const MAX_BUBBLE_TEXT = 2000;
export declare const MAX_COMMENT = 2000;
export declare const MAX_PAGE_INDEX = 9999;
export declare const workBubbleSchema: z.ZodObject<{
    sourceText: z.ZodString;
    translatedText: z.ZodString;
}, z.core.$strict>;
export type WorkBubble = z.infer<typeof workBubbleSchema>;
/** Création ou modification d'une page : la liste complète des bulles, dans l'ordre de lecture. */
export declare const savePageInputSchema: z.ZodObject<{
    bubbles: z.ZodArray<z.ZodObject<{
        sourceText: z.ZodString;
        translatedText: z.ZodString;
    }, z.core.$strict>>;
    comment: z.ZodOptional<z.ZodString>;
    version: z.ZodOptional<z.ZodNumber>;
}, z.core.$strict>;
export type SavePageInput = z.infer<typeof savePageInputSchema>;
export declare const submitInputSchema: z.ZodObject<{
    comment: z.ZodOptional<z.ZodString>;
}, z.core.$strict>;
/** Le commentaire est obligatoire quand on demande des changements. */
export declare const requestChangesInputSchema: z.ZodObject<{
    comment: z.ZodString;
}, z.core.$strict>;
export declare const commentInputSchema: z.ZodObject<{
    text: z.ZodString;
    bubbleIndex: z.ZodOptional<z.ZodNumber>;
}, z.core.$strict>;
export type CommentInput = z.infer<typeof commentInputSchema>;
export declare const workPageSchema: z.ZodObject<{
    id: z.ZodString;
    seriesId: z.ZodString;
    chapterId: z.ZodString;
    pageIndex: z.ZodNumber;
    status: z.ZodEnum<{
        draft: "draft";
        in_review: "in_review";
        changes_requested: "changes_requested";
        approved: "approved";
    }>;
    version: z.ZodNumber;
    bubbles: z.ZodArray<z.ZodObject<{
        sourceText: z.ZodString;
        translatedText: z.ZodString;
    }, z.core.$strict>>;
    createdAt: z.ZodString;
    updatedAt: z.ZodString;
}, z.core.$strip>;
export type WorkPage = z.infer<typeof workPageSchema>;
export declare const HISTORY_EVENT_TYPES: readonly ["bubble_edit", "transition", "comment"];
export declare const historyEventTypeSchema: z.ZodEnum<{
    comment: "comment";
    bubble_edit: "bubble_edit";
    transition: "transition";
}>;
export declare const DELETED_USER_LABEL = "utilisateur supprim\u00E9";
export declare const historyEventSchema: z.ZodObject<{
    id: z.ZodString;
    seriesId: z.ZodString;
    chapterId: z.ZodString;
    pageIndex: z.ZodNumber;
    type: z.ZodEnum<{
        comment: "comment";
        bubble_edit: "bubble_edit";
        transition: "transition";
    }>;
    authorId: z.ZodNullable<z.ZodString>;
    authorLabel: z.ZodString;
    authorRole: z.ZodEnum<{
        owner: "owner";
        translator: "translator";
        proofreader: "proofreader";
    }>;
    createdAt: z.ZodString;
    bubbleIndex: z.ZodNullable<z.ZodNumber>;
    before: z.ZodNullable<z.ZodString>;
    after: z.ZodNullable<z.ZodString>;
    fromStatus: z.ZodNullable<z.ZodEnum<{
        draft: "draft";
        in_review: "in_review";
        changes_requested: "changes_requested";
        approved: "approved";
    }>>;
    toStatus: z.ZodNullable<z.ZodEnum<{
        draft: "draft";
        in_review: "in_review";
        changes_requested: "changes_requested";
        approved: "approved";
    }>>;
    comment: z.ZodNullable<z.ZodString>;
}, z.core.$strip>;
export type HistoryEvent = z.infer<typeof historyEventSchema>;
/** Mémoire de série (glossaire, personnages, expressions) : propriétaire et traducteur. */
export declare const canWriteMemory: (role: SeriesRole) => boolean;
export declare const actionAllowedForRole: (action: PageAction, role: SeriesRole) => boolean;
export declare const nextStatus: (action: PageAction, from: PageStatus) => PageStatus | undefined;
/** Actions que `role` peut effectuer maintenant sur une page au statut `status`. */
export declare const availableActions: (role: SeriesRole, status: PageStatus) => PageAction[];
/**
 * Modification du texte des bulles : le traducteur tant que la page est en brouillon ou à corriger,
 * le correcteur pendant la relecture, le propriétaire tant que la page n'est pas approuvée.
 */
export declare function canEditBubbles(role: SeriesRole, status: PageStatus): boolean;
export declare const BUBBLE_REVIEW_STATUSES: readonly ["validated", "changes_requested"];
export declare const bubbleReviewStatusSchema: z.ZodEnum<{
    changes_requested: "changes_requested";
    validated: "validated";
}>;
export type BubbleReviewStatus = z.infer<typeof bubbleReviewStatusSchema>;
/** Empreinte du texte traduit d'une bulle : SHA-256 (UTF-8) en hexadécimal minuscule. */
export declare const textHashSchema: z.ZodString;
export declare const putBubbleReviewInputSchema: z.ZodObject<{
    status: z.ZodEnum<{
        changes_requested: "changes_requested";
        validated: "validated";
    }>;
    textHash: z.ZodString;
}, z.core.$strict>;
export type PutBubbleReviewInput = z.infer<typeof putBubbleReviewInputSchema>;
export declare const bubbleReviewSchema: z.ZodObject<{
    bubbleIndex: z.ZodNumber;
    status: z.ZodEnum<{
        changes_requested: "changes_requested";
        validated: "validated";
    }>;
    textHash: z.ZodString;
    reviewerId: z.ZodNullable<z.ZodString>;
    updatedAt: z.ZodString;
    stale: z.ZodBoolean;
}, z.core.$strip>;
export type BubbleReview = z.infer<typeof bubbleReviewSchema>;
/** Validation ou demande de modification par bulle : propriétaire et correcteur uniquement. */
export declare const canReviewBubbles: (role: SeriesRole) => boolean;
