import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
/** Plafonds (anti-abus) : séries par utilisateur, entrées par type et par série. */
export declare const MAX_SERIES_PER_USER = 100;
export declare const MAX_ENTRIES_PER_SERIES = 2000;
export interface SeriesRouteOptions {
    /** Authentification (session pour l'extension, clé d'API pour /v1). */
    auth: (request: FastifyRequest, reply: FastifyReply) => Promise<void>;
    /** Limite par IP ; absente pour /v1 (limite par clé d'API appliquée par `auth`). */
    rateLimit?: {
        max: number;
        timeWindow: number;
    };
}
export declare function registerSeriesRoutes(app: FastifyInstance, routeOpts: SeriesRouteOptions): void;
