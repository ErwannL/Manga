import { randomUUID } from 'node:crypto';
import type { AiCostLog } from '@manga/shared';
import { InMemorySeriesMemoryStore } from '@manga/series-memory';
import { EmailTakenError } from '../errors.js';
import type {
  ChapterEntry,
  ChapterPageRecord,
  ChapterPageRepository,
  ConsumeSource,
  CostLogRepository,
  NewCostLog,
  NewUser,
  QuotaRepository,
  SeriesOwnerRepository,
  SessionRepository,
  Store,
  UserRecord,
  UserRepository,
} from './types.js';

const stripUser = (c: ChapterPageRecord & { userId: string }): ChapterPageRecord => ({
  seriesId: c.seriesId,
  chapterId: c.chapterId,
  pageIndex: c.pageIndex,
  entries: c.entries,
  createdAt: c.createdAt,
});

/**
 * Stockage en mémoire (tests et développement). Mono-thread : chaque méthode
 * s'exécute sans interruption entre lecture et écriture, donc consumePage est atomique.
 */
export class MemoryStore implements Store {
  private readonly usersById = new Map<string, UserRecord>();
  private readonly sessionsByHash = new Map<string, { userId: string; expiresAt: Date }>();
  private readonly usage = new Map<string, number>();
  private readonly costLogs: AiCostLog[] = [];
  private readonly owners = new Map<string, string>();
  private chapters: Array<ChapterPageRecord & { userId: string }> = [];
  readonly seriesMemory = new InMemorySeriesMemoryStore();

  readonly users: UserRepository = {
    create: (input: NewUser) => {
      for (const u of this.usersById.values()) {
        if (u.email === input.email) return Promise.reject(new EmailTakenError());
      }
      const user: UserRecord = {
        id: randomUUID(),
        email: input.email,
        passwordHash: input.passwordHash,
        plan: 'free',
        credits: 0,
        termsAcceptedAt: input.termsAcceptedAt,
        termsVersion: input.termsVersion,
        createdAt: new Date(),
      };
      this.usersById.set(user.id, user);
      return Promise.resolve({ ...user });
    },
    findByEmail: (email) => {
      for (const u of this.usersById.values()) {
        if (u.email === email) return Promise.resolve({ ...u });
      }
      return Promise.resolve(undefined);
    },
    findById: (id) => {
      const u = this.usersById.get(id);
      return Promise.resolve(u ? { ...u } : undefined);
    },
    delete: (id) => {
      this.usersById.delete(id);
      for (const [hash, s] of this.sessionsByHash) if (s.userId === id) this.sessionsByHash.delete(hash);
      for (const key of this.usage.keys()) if (key.startsWith(`${id}|`)) this.usage.delete(key);
      for (let i = this.costLogs.length - 1; i >= 0; i--) {
        if (this.costLogs[i]?.userId === id) this.costLogs.splice(i, 1);
      }
      for (const [seriesId, owner] of this.owners) if (owner === id) this.owners.delete(seriesId);
      this.chapters = this.chapters.filter((c) => c.userId !== id);
      return Promise.resolve();
    },
    addCredits: (id, pages) => {
      const u = this.usersById.get(id);
      if (u) u.credits += pages;
      return Promise.resolve();
    },
  };

  readonly sessions: SessionRepository = {
    create: (tokenHash, userId, expiresAt) => {
      this.sessionsByHash.set(tokenHash, { userId, expiresAt });
      return Promise.resolve();
    },
    findUserId: (tokenHash, now) => {
      const s = this.sessionsByHash.get(tokenHash);
      if (!s) return Promise.resolve(undefined);
      if (s.expiresAt <= now) {
        this.sessionsByHash.delete(tokenHash);
        return Promise.resolve(undefined);
      }
      return Promise.resolve(s.userId);
    },
    delete: (tokenHash) => {
      this.sessionsByHash.delete(tokenHash);
      return Promise.resolve();
    },
  };

  readonly quotas: QuotaRepository = {
    consumePage: (userId, periodStart, planLimit): Promise<ConsumeSource | null> => {
      const key = `${userId}|${periodStart}`;
      const used = this.usage.get(key) ?? 0;
      if (used < planLimit) {
        this.usage.set(key, used + 1);
        return Promise.resolve('plan');
      }
      const user = this.usersById.get(userId);
      if (user && user.credits > 0) {
        user.credits -= 1;
        return Promise.resolve('credit');
      }
      return Promise.resolve(null);
    },
    refundPage: (userId, periodStart, source) => {
      if (source === 'plan') {
        const key = `${userId}|${periodStart}`;
        this.usage.set(key, Math.max(0, (this.usage.get(key) ?? 0) - 1));
      } else {
        const user = this.usersById.get(userId);
        if (user) user.credits += 1;
      }
      return Promise.resolve();
    },
    pagesUsed: (userId, periodStart) => Promise.resolve(this.usage.get(`${userId}|${periodStart}`) ?? 0),
  };

  readonly costs: CostLogRepository = {
    add: (entry: NewCostLog) => {
      const log: AiCostLog = { id: randomUUID(), ...entry, createdAt: entry.createdAt.toISOString() };
      this.costLogs.push(log);
      return Promise.resolve({ ...log });
    },
    listForUser: (userId, limit) =>
      Promise.resolve(
        this.costLogs
          .filter((l) => l.userId === userId)
          .sort((a, b) => b.createdAt.localeCompare(a.createdAt))
          .slice(0, limit),
      ),
    totalMicroEur: (userId) =>
      Promise.resolve(this.costLogs.filter((l) => l.userId === userId).reduce((s, l) => s + l.costMicroEur, 0)),
  };

  readonly seriesOwners: SeriesOwnerRepository = {
    add: (userId, seriesId) => {
      this.owners.set(seriesId, userId);
      return Promise.resolve();
    },
    owns: (userId, seriesId) => Promise.resolve(this.owners.get(seriesId) === userId),
    listIds: (userId) => Promise.resolve([...this.owners].filter(([, o]) => o === userId).map(([id]) => id)),
  };

  readonly chapterPages: ChapterPageRepository = {
    list: (userId, seriesId, chapterId, limit) =>
      Promise.resolve(this.chapterOf(userId, seriesId, chapterId).slice(-limit).map(stripUser)),
    append: (userId, seriesId, chapterId, entries: ChapterEntry[], now) => {
      const pageIndex = this.chapterOf(userId, seriesId, chapterId).length;
      this.chapters.push({ userId, seriesId, chapterId, pageIndex, entries, createdAt: now });
      return Promise.resolve();
    },
    listForUser: (userId) => Promise.resolve(this.chapters.filter((c) => c.userId === userId).map(stripUser)),
    deleteForSeries: (seriesId) => {
      this.chapters = this.chapters.filter((c) => c.seriesId !== seriesId);
      return Promise.resolve();
    },
  };

  private chapterOf(userId: string, seriesId: string | null, chapterId: string): Array<ChapterPageRecord & { userId: string }> {
    return this.chapters.filter((c) => c.userId === userId && c.seriesId === seriesId && c.chapterId === chapterId);
  }

  close(): Promise<void> {
    return Promise.resolve();
  }
}
