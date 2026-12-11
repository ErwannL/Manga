import type { ApiKeyRecord, Store, UserRecord } from '../repositories/types.js';
export declare const MAX_ACTIVE_API_KEYS = 10;
export interface CreatedApiKey {
    record: ApiKeyRecord;
    /** Clé complète : renvoyée UNE seule fois, jamais stockée en clair. */
    key: string;
}
/** Clés d'API des clients : une clé agit comme son propriétaire (voir `authenticate`). */
export declare class ApiKeyService {
    private readonly store;
    /** `live` en production, `test` sinon : le préfixe de la clé indique l'environnement émetteur. */
    private readonly environment;
    private readonly clock;
    constructor(store: Store, 
    /** `live` en production, `test` sinon : le préfixe de la clé indique l'environnement émetteur. */
    environment: 'live' | 'test', clock?: () => Date);
    create(userId: string, name: string): Promise<CreatedApiKey>;
    list(userId: string): Promise<ApiKeyRecord[]>;
    revoke(userId: string, id: string): Promise<void>;
    /** Propriétaire de la clé présentée, ou undefined (format invalide, inconnue, révoquée, secret erroné). */
    authenticate(presented: string): Promise<{
        user: UserRecord;
        apiKey: ApiKeyRecord;
    } | undefined>;
}
export interface RateLimitResult {
    allowed: boolean;
    limit: number;
    remaining: number;
    /** Secondes avant la fin de la fenêtre. */
    resetSeconds: number;
}
/** Limiteur à fenêtre fixe, par clé d'API (en mémoire du processus : une instance d'API). */
export declare class KeyRateLimiter {
    private readonly max;
    private readonly windowMs;
    private readonly clock;
    private readonly windows;
    constructor(max: number, windowMs: number, clock?: () => Date);
    hit(keyId: string): RateLimitResult;
    private sweep;
}
