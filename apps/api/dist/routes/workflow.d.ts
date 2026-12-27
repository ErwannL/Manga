import type { FastifyInstance } from 'fastify';
import type { BubbleReview, HistoryEvent, WorkPage } from '@manga/shared';
import type { BubbleReviewRecord, HistoryRecord, WorkPageRecord } from '../repositories/types.js';
/** Plafonds (anti-abus). */
export declare const MAX_MEMBERS_PER_SERIES = 50;
export declare const toWorkPageDto: (p: WorkPageRecord) => WorkPage;
/** Un auteur supprimé (authorId null) est anonymisé ; l'événement reste dans l'historique. */
export declare const toHistoryDto: (e: HistoryRecord) => HistoryEvent;
/** Empreinte d'un texte de bulle : SHA-256 (UTF-8) hexadécimal ; le client calcule la même (client-core). */
export declare const hashBubbleText: (text: string) => string;
/** Revue d'une bulle de la page ; `stale` : le texte courant n'a plus l'empreinte relue. */
export declare const toBubbleReviewDto: (r: BubbleReviewRecord, page: WorkPageRecord) => BubbleReview;
export declare function registerWorkflowRoutes(app: FastifyInstance): void;
