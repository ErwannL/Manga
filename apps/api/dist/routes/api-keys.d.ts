import type { FastifyInstance } from 'fastify';
import type { ApiKeyRecord } from '../repositories/types.js';
/** Représentation publique d'une clé : jamais le secret ni son empreinte. */
export declare const toApiKeyDto: (k: ApiKeyRecord) => {
    id: string;
    name: string;
    prefix: string;
    createdAt: string;
    lastUsedAt: string | null;
    revokedAt: string | null;
};
/**
 * Gestion des clés d'API par leur propriétaire. Authentification par session (cookie ou jeton Bearer de session) :
 * une clé d'API ne peut pas gérer les clés (ni en créer d'autres).
 */
export declare function registerApiKeyRoutes(app: FastifyInstance): void;
