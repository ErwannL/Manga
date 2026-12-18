import { randomBytes, timingSafeEqual } from 'node:crypto';
import { AppError } from '../errors.js';
import { sha256 } from './auth.js';
export const MAX_ACTIVE_API_KEYS = 10;
/** `last_used_at` n'est réécrit qu'au plus une fois par intervalle (évite une écriture par requête). */
const TOUCH_INTERVAL_MS = 60_000;
/** `mk_<live|test>_<id public : 16 hex>_<secret : 32 octets en base64url>`. */
const KEY_FORMAT = /^(mk_(?:live|test)_[a-f0-9]{16})_([A-Za-z0-9_-]{43})$/;
/** Clés d'API des clients : une clé agit comme son propriétaire (voir `authenticate`). */
export class ApiKeyService {
    store;
    environment;
    clock;
    constructor(store, 
    /** `live` en production, `test` sinon : le préfixe de la clé indique l'environnement émetteur. */
    environment, clock = () => new Date()) {
        this.store = store;
        this.environment = environment;
        this.clock = clock;
    }
    async create(userId, name) {
        const prefix = `mk_${this.environment}_${randomBytes(8).toString('hex')}`;
        const key = `${prefix}_${randomBytes(32).toString('base64url')}`;
        const record = await this.store.apiKeys.create({ userId, name, prefix, keyHash: sha256(key), now: this.clock() }, MAX_ACTIVE_API_KEYS);
        if (!record) {
            throw new AppError(403, 'API_KEY_LIMIT', `Nombre maximal de clés actives atteint (${MAX_ACTIVE_API_KEYS}) : révoquez-en une`);
        }
        return { record, key };
    }
    list(userId) {
        return this.store.apiKeys.listForUser(userId);
    }
    async revoke(userId, id) {
        if (!(await this.store.apiKeys.revoke(userId, id, this.clock()))) {
            throw new AppError(404, 'NOT_FOUND', 'Clé introuvable');
        }
    }
    /** Propriétaire de la clé présentée, ou undefined (format invalide, inconnue, révoquée, secret erroné). */
    async authenticate(presented) {
        const match = KEY_FORMAT.exec(presented);
        if (!match?.[1])
            return undefined;
        const apiKey = await this.store.apiKeys.findByPrefix(match[1]);
        if (!apiKey || apiKey.revokedAt)
            return undefined;
        const expected = Buffer.from(apiKey.keyHash, 'hex');
        const actual = Buffer.from(sha256(presented), 'hex');
        if (expected.length !== actual.length || !timingSafeEqual(expected, actual))
            return undefined;
        const user = await this.store.users.findById(apiKey.userId);
        if (!user)
            return undefined;
        const now = this.clock();
        if (!apiKey.lastUsedAt || now.getTime() - apiKey.lastUsedAt.getTime() >= TOUCH_INTERVAL_MS) {
            await this.store.apiKeys.touch(apiKey.id, now).catch(() => undefined);
        }
        return { user, apiKey };
    }
}
/** Limiteur à fenêtre fixe, par clé d'API (en mémoire du processus : une instance d'API). */
export class KeyRateLimiter {
    max;
    windowMs;
    clock;
    windows = new Map();
    constructor(max, windowMs, clock = () => new Date()) {
        this.max = max;
        this.windowMs = windowMs;
        this.clock = clock;
    }
    hit(keyId) {
        const now = this.clock().getTime();
        let w = this.windows.get(keyId);
        if (!w || now - w.start >= this.windowMs) {
            w = { start: now, count: 0 };
            this.windows.set(keyId, w);
            if (this.windows.size > 10_000)
                this.sweep(now);
        }
        const allowed = w.count < this.max;
        if (allowed)
            w.count += 1;
        return {
            allowed,
            limit: this.max,
            remaining: Math.max(0, this.max - w.count),
            resetSeconds: Math.max(1, Math.ceil((w.start + this.windowMs - now) / 1000)),
        };
    }
    sweep(now) {
        for (const [id, w] of this.windows)
            if (now - w.start >= this.windowMs)
                this.windows.delete(id);
    }
}
//# sourceMappingURL=api-keys.js.map