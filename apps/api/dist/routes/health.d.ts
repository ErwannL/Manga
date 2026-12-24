import type { FastifyInstance } from 'fastify';
/**
 * `GET /health` : sonde de disponibilité (Render, répartiteurs). 200 si le processus répond et que la
 * base (si configurée) répond à `SELECT 1` ; 503 sinon. Corps minimal : aucune version, aucun détail
 * d'erreur ni information sur l'infrastructure.
 */
export declare function registerHealthRoutes(app: FastifyInstance): void;
