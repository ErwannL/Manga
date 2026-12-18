import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import type { PipelineResult } from '@manga/pipeline';
import type { Bubble } from '@manga/shared';
import type { ImageSize } from '../services/image-size.js';
import type { ChapterEntry } from '../repositories/types.js';
/** Résultat du pipeline (pixels) vers le format API (bbox relatives 0..1) + entrées de contexte du chapitre. */
export declare function toResponseBubbles(result: PipelineResult, size: ImageSize): {
    bubbles: Bubble[];
    bubbleIds: string[];
    entries: ChapterEntry[];
};
export interface PageRouteOptions {
    /** Authentification (session pour l'extension, clé d'API pour /v1). */
    auth: (request: FastifyRequest, reply: FastifyReply) => Promise<void>;
    /** Limite par IP ; absente pour /v1 (limite par clé d'API appliquée par `auth`). */
    rateLimit?: {
        max: number;
        timeWindow: number;
    };
}
export declare function registerPageRoutes(app: FastifyInstance, opts: PageRouteOptions): void;
