import type { Store, UserRecord } from '../repositories/types.js';
export declare const sha256: (value: string) => string;
export declare class AuthService {
    private readonly store;
    private readonly sessionTtlMs;
    private readonly clock;
    private dummyHash;
    constructor(store: Store, sessionTtlMs: number, clock?: () => Date);
    hashPassword(password: string): Promise<string>;
    /** Vérifie le mot de passe ; temps constant même si l'email est inconnu (anti-énumération). */
    authenticate(email: string, password: string): Promise<UserRecord | undefined>;
    /** Crée une session ; renvoie le jeton opaque (seul son hachage SHA-256 est stocké). */
    createSession(userId: string): Promise<string>;
    userForToken(token: string): Promise<UserRecord | undefined>;
    destroySession(token: string): Promise<void>;
}
