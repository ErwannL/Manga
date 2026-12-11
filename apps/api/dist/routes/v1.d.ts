import type { FastifyInstance } from 'fastify';
/** Même profondeur depuis src/routes et dist/routes. */
export declare const OPENAPI_PATH: string;
/**
 * API publique versionnée `/v1` (éditeurs, studios) : authentifiée par clé d'API, la requête agit comme le
 * propriétaire de la clé. Les routes réutilisent celles de l'extension (mêmes contrôles d'accès, quota et journal des coûts).
 */
export declare function registerV1Routes(app: FastifyInstance): void;
