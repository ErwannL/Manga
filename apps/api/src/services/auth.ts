import { createHash, randomBytes } from 'node:crypto';
import { hash, verify } from '@node-rs/argon2';
import type { Store, UserRecord } from '../repositories/types.js';

export const sha256 = (value: string): string => createHash('sha256').update(value).digest('hex');

export class AuthService {
  private dummyHash: Promise<string> | undefined;

  constructor(
    private readonly store: Store,
    private readonly sessionTtlMs: number,
    private readonly clock: () => Date = () => new Date(),
  ) {}

  hashPassword(password: string): Promise<string> {
    return hash(password); // argon2id, paramètres par défaut du package
  }

  /** Vérifie le mot de passe ; temps constant même si l'email est inconnu (anti-énumération). */
  async authenticate(email: string, password: string): Promise<UserRecord | undefined> {
    const user = await this.store.users.findByEmail(email);
    if (!user) {
      this.dummyHash ??= hash('dummy-password-for-timing');
      await verify(await this.dummyHash, password).catch(() => false);
      return undefined;
    }
    const ok = await verify(user.passwordHash, password).catch(() => false);
    return ok ? user : undefined;
  }

  /** Crée une session ; renvoie le jeton opaque (seul son hachage SHA-256 est stocké). */
  async createSession(userId: string): Promise<string> {
    const token = randomBytes(32).toString('base64url');
    await this.store.sessions.create(sha256(token), userId, new Date(this.clock().getTime() + this.sessionTtlMs));
    return token;
  }

  async userForToken(token: string): Promise<UserRecord | undefined> {
    const userId = await this.store.sessions.findUserId(sha256(token), this.clock());
    return userId ? this.store.users.findById(userId) : undefined;
  }

  destroySession(token: string): Promise<void> {
    return this.store.sessions.delete(sha256(token));
  }
}
