import { randomUUID } from 'node:crypto';
import { DEFAULT_TARGET_LANGUAGE } from '@manga/shared';
import { InMemorySeriesMemoryStore } from '@manga/series-memory';
import { EmailTakenError } from '../errors.js';
const copyPage = (p) => ({ ...p, bubbles: p.bubbles.map((b) => ({ ...b })) });
const stripUser = (c) => ({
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
export class MemoryStore {
    usersById = new Map();
    sessionsByHash = new Map();
    usage = new Map();
    costLogs = [];
    owners = new Map();
    chapters = [];
    members = [];
    workPages = [];
    events = [];
    reviews = [];
    billingAccounts = new Map();
    billingEvents = new Set();
    eventSeq = 0;
    keys = [];
    seriesMemory = new InMemorySeriesMemoryStore();
    apiKeys = {
        create: (input, maxActive) => {
            if (this.keys.filter((k) => k.userId === input.userId && !k.revokedAt).length >= maxActive)
                return Promise.resolve(null);
            const rec = {
                id: randomUUID(),
                userId: input.userId,
                name: input.name,
                prefix: input.prefix,
                keyHash: input.keyHash,
                createdAt: input.now,
                lastUsedAt: null,
                revokedAt: null,
            };
            this.keys.push(rec);
            return Promise.resolve({ ...rec });
        },
        findByPrefix: (prefix) => {
            const k = this.keys.find((x) => x.prefix === prefix);
            return Promise.resolve(k ? { ...k } : undefined);
        },
        listForUser: (userId) => Promise.resolve(this.keys.filter((k) => k.userId === userId).map((k) => ({ ...k }))),
        revoke: (userId, id, now) => {
            const k = this.keys.find((x) => x.id === id && x.userId === userId && !x.revokedAt);
            if (k)
                k.revokedAt = now;
            return Promise.resolve(k !== undefined);
        },
        touch: (id, now) => {
            const k = this.keys.find((x) => x.id === id);
            if (k)
                k.lastUsedAt = now;
            return Promise.resolve();
        },
    };
    users = {
        create: (input) => {
            for (const u of this.usersById.values()) {
                if (u.email === input.email)
                    return Promise.reject(new EmailTakenError());
            }
            const user = {
                id: randomUUID(),
                email: input.email,
                passwordHash: input.passwordHash,
                plan: 'free',
                credits: 0,
                termsAcceptedAt: input.termsAcceptedAt,
                termsVersion: input.termsVersion,
                targetLanguage: DEFAULT_TARGET_LANGUAGE,
                createdAt: new Date(),
            };
            this.usersById.set(user.id, user);
            return Promise.resolve({ ...user });
        },
        findByEmail: (email) => {
            for (const u of this.usersById.values()) {
                if (u.email === email)
                    return Promise.resolve({ ...u });
            }
            return Promise.resolve(undefined);
        },
        findById: (id) => {
            const u = this.usersById.get(id);
            return Promise.resolve(u ? { ...u } : undefined);
        },
        delete: async (id) => {
            // Séries possédées : mémoire, membres, pages et historique partent avec le compte.
            for (const [seriesId, owner] of [...this.owners]) {
                if (owner !== id)
                    continue;
                await this.seriesMemory.deleteSeries(seriesId);
                this.dropReviewsOfSeries(seriesId);
                this.workPages = this.workPages.filter((p) => p.seriesId !== seriesId);
                this.events = this.events.filter((e) => e.seriesId !== seriesId);
                this.members = this.members.filter((m) => m.seriesId !== seriesId);
            }
            this.usersById.delete(id);
            this.keys = this.keys.filter((k) => k.userId !== id);
            this.billingAccounts.delete(id);
            for (const [hash, s] of this.sessionsByHash)
                if (s.userId === id)
                    this.sessionsByHash.delete(hash);
            for (const key of this.usage.keys())
                if (key.startsWith(`${id}|`))
                    this.usage.delete(key);
            for (let i = this.costLogs.length - 1; i >= 0; i--) {
                if (this.costLogs[i]?.userId === id)
                    this.costLogs.splice(i, 1);
            }
            for (const [seriesId, owner] of this.owners)
                if (owner === id)
                    this.owners.delete(seriesId);
            this.chapters = this.chapters.filter((c) => c.userId !== id);
            // Adhésions retirées ; l'historique des séries des autres est conservé mais anonymisé (auteur null).
            this.members = this.members.filter((m) => m.userId !== id);
            for (const m of this.members)
                if (m.invitedBy === id)
                    m.invitedBy = null;
            for (const e of this.events)
                if (e.authorId === id)
                    e.authorId = null;
            for (const r of this.reviews)
                if (r.reviewerId === id)
                    r.reviewerId = null;
            for (const p of this.workPages)
                if (p.createdBy === id)
                    p.createdBy = null;
        },
        addCredits: (id, pages) => {
            const u = this.usersById.get(id);
            if (u)
                u.credits += pages;
            return Promise.resolve();
        },
        setPlan: (id, plan) => {
            const u = this.usersById.get(id);
            if (u)
                u.plan = plan;
            return Promise.resolve();
        },
        setTargetLanguage: (id, language) => {
            const u = this.usersById.get(id);
            if (u)
                u.targetLanguage = language;
            return Promise.resolve();
        },
    };
    billingRow(userId) {
        let row = this.billingAccounts.get(userId);
        if (!row) {
            row = {
                userId,
                customerId: null,
                subscriptionId: null,
                subscriptionStatus: null,
                subscriptionPriceId: null,
                currentPeriodEnd: null,
                cancelAtPeriodEnd: false,
                subscriptionEventAt: null,
            };
            this.billingAccounts.set(userId, row);
        }
        return row;
    }
    billing = {
        get: (userId) => {
            const r = this.billingAccounts.get(userId);
            return Promise.resolve(r ? { ...r } : undefined);
        },
        findByCustomerId: (customerId) => {
            for (const r of this.billingAccounts.values())
                if (r.customerId === customerId)
                    return Promise.resolve({ ...r });
            return Promise.resolve(undefined);
        },
        findBySubscriptionId: (subscriptionId) => {
            for (const r of this.billingAccounts.values())
                if (r.subscriptionId === subscriptionId)
                    return Promise.resolve({ ...r });
            return Promise.resolve(undefined);
        },
        setCustomerIfAbsent: (userId, customerId) => {
            const row = this.billingRow(userId);
            row.customerId ??= customerId;
            return Promise.resolve(row.customerId);
        },
        saveSubscription: (userId, state) => {
            Object.assign(this.billingRow(userId), state);
            return Promise.resolve();
        },
        claimEvent: (eventId) => {
            if (this.billingEvents.has(eventId))
                return Promise.resolve(false);
            this.billingEvents.add(eventId);
            return Promise.resolve(true);
        },
        releaseEvent: (eventId) => {
            this.billingEvents.delete(eventId);
            return Promise.resolve();
        },
    };
    sessions = {
        create: (tokenHash, userId, expiresAt) => {
            this.sessionsByHash.set(tokenHash, { userId, expiresAt });
            return Promise.resolve();
        },
        findUserId: (tokenHash, now) => {
            const s = this.sessionsByHash.get(tokenHash);
            if (!s)
                return Promise.resolve(undefined);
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
    quotas = {
        consumePage: (userId, periodStart, planLimit) => {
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
            }
            else {
                const user = this.usersById.get(userId);
                if (user)
                    user.credits += 1;
            }
            return Promise.resolve();
        },
        pagesUsed: (userId, periodStart) => Promise.resolve(this.usage.get(`${userId}|${periodStart}`) ?? 0),
    };
    costs = {
        add: (entry) => {
            const log = { id: randomUUID(), ...entry, createdAt: entry.createdAt.toISOString() };
            this.costLogs.push(log);
            return Promise.resolve({ ...log });
        },
        listForUser: (userId, limit) => Promise.resolve(this.costLogs
            .filter((l) => l.userId === userId)
            .sort((a, b) => b.createdAt.localeCompare(a.createdAt))
            .slice(0, limit)),
        totalMicroEur: (userId) => Promise.resolve(this.costLogs.filter((l) => l.userId === userId).reduce((s, l) => s + l.costMicroEur, 0)),
    };
    seriesOwners = {
        add: (userId, seriesId) => {
            this.owners.set(seriesId, userId);
            return Promise.resolve();
        },
        owns: (userId, seriesId) => Promise.resolve(this.owners.get(seriesId) === userId),
        listIds: (userId) => Promise.resolve([...this.owners].filter(([, o]) => o === userId).map(([id]) => id)),
    };
    chapterPages = {
        list: (userId, seriesId, chapterId, limit) => Promise.resolve(this.chapterOf(userId, seriesId, chapterId).slice(-limit).map(stripUser)),
        append: (userId, seriesId, chapterId, entries, now) => {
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
    seriesMembers = {
        upsert: (seriesId, userId, role, invitedBy, now) => {
            const existing = this.members.find((m) => m.seriesId === seriesId && m.userId === userId);
            if (existing) {
                existing.role = role;
                return Promise.resolve({ ...existing });
            }
            const record = { seriesId, userId, role, invitedBy, createdAt: now };
            this.members.push(record);
            return Promise.resolve({ ...record });
        },
        get: (seriesId, userId) => {
            const m = this.members.find((x) => x.seriesId === seriesId && x.userId === userId);
            return Promise.resolve(m ? { ...m } : undefined);
        },
        listForSeries: (seriesId) => Promise.resolve(this.members.filter((m) => m.seriesId === seriesId).map((m) => ({ ...m }))),
        listForUser: (userId) => Promise.resolve(this.members.filter((m) => m.userId === userId).map((m) => ({ ...m }))),
        remove: (seriesId, userId) => {
            const before = this.members.length;
            this.members = this.members.filter((m) => !(m.seriesId === seriesId && m.userId === userId));
            return Promise.resolve(this.members.length < before);
        },
    };
    workflow = {
        getPage: (seriesId, chapterId, pageIndex) => Promise.resolve(this.findWorkPage(seriesId, chapterId, pageIndex)),
        getPageById: (id) => {
            const p = this.workPages.find((x) => x.id === id);
            return Promise.resolve(p ? copyPage(p) : undefined);
        },
        listPages: (seriesId, chapterId) => Promise.resolve(this.workPages
            .filter((p) => p.seriesId === seriesId && p.chapterId === chapterId)
            .sort((a, b) => a.pageIndex - b.pageIndex)
            .map(copyPage)),
        listPagesForUser: (userId) => Promise.resolve(this.workPages
            .filter((p) => p.createdBy === userId || this.owners.get(p.seriesId) === userId)
            .sort((a, b) => a.seriesId.localeCompare(b.seriesId) || a.chapterId.localeCompare(b.chapterId) || a.pageIndex - b.pageIndex)
            .map(copyPage)),
        commit: (change) => {
            const existing = this.workPages.find((p) => p.seriesId === change.seriesId && p.chapterId === change.chapterId && p.pageIndex === change.pageIndex);
            let page;
            if (change.expectedStatus === null) {
                if (existing)
                    return Promise.resolve(null);
                page = {
                    id: randomUUID(),
                    seriesId: change.seriesId,
                    chapterId: change.chapterId,
                    pageIndex: change.pageIndex,
                    version: 1,
                    status: change.status,
                    bubbles: change.bubbles.map((b) => ({ ...b })),
                    createdBy: change.authorId,
                    createdAt: change.now,
                    updatedAt: change.now,
                };
                this.workPages.push(page);
            }
            else {
                if (!existing || existing.status !== change.expectedStatus)
                    return Promise.resolve(null);
                if (change.expectedVersion !== undefined && existing.version !== change.expectedVersion)
                    return Promise.resolve(null);
                page = existing;
                page.status = change.status;
                page.version += 1;
                page.bubbles = change.bubbles.map((b) => ({ ...b }));
                page.updatedAt = change.now;
            }
            for (const event of change.events)
                this.pushEvent(page, event, change.now);
            if (change.validateAll) {
                change.validateAll.textHashes.forEach((textHash, bubbleIndex) => this.putReview({ workPageId: page.id, bubbleIndex, status: 'validated', textHash, reviewerId: change.validateAll?.reviewerId ?? null, updatedAt: change.now }));
            }
            return Promise.resolve(copyPage(page));
        },
        addEvent: (page, event, now) => Promise.resolve({ ...this.pushEvent(page, event, now) }),
        listHistory: (filter, limit) => Promise.resolve(this.events
            .filter((e) => e.seriesId === filter.seriesId &&
            (filter.chapterId === undefined || e.chapterId === filter.chapterId) &&
            (filter.pageIndex === undefined || e.pageIndex === filter.pageIndex))
            .slice(0, limit)
            .map((e) => ({ ...e }))),
        listHistoryByAuthor: (userId) => Promise.resolve(this.events.filter((e) => e.authorId === userId).map((e) => ({ ...e }))),
        deleteForSeries: (seriesId) => {
            this.dropReviewsOfSeries(seriesId);
            this.workPages = this.workPages.filter((p) => p.seriesId !== seriesId);
            this.events = this.events.filter((e) => e.seriesId !== seriesId);
            this.members = this.members.filter((m) => m.seriesId !== seriesId);
            return Promise.resolve();
        },
    };
    bubbleReviews = {
        list: (workPageId) => Promise.resolve(this.reviews
            .filter((r) => r.workPageId === workPageId)
            .sort((a, b) => a.bubbleIndex - b.bubbleIndex)
            .map((r) => ({ ...r }))),
        upsert: (review) => Promise.resolve({ ...this.putReview(review) }),
        // Mémoire : synchrone (pas d'entrelacement possible entre la vérification et l'écriture).
        upsertIfCurrent: (review, hashOf) => {
            const bubble = this.workPages.find((p) => p.id === review.workPageId)?.bubbles[review.bubbleIndex];
            if (!bubble)
                return Promise.resolve('no_bubble');
            if (hashOf(bubble.translatedText) !== review.textHash)
                return Promise.resolve('stale');
            return Promise.resolve({ ...this.putReview(review) });
        },
        remove: (workPageId, bubbleIndex) => {
            const before = this.reviews.length;
            this.reviews = this.reviews.filter((r) => !(r.workPageId === workPageId && r.bubbleIndex === bubbleIndex));
            return Promise.resolve(this.reviews.length < before);
        },
        listForUser: (userId) => {
            const pageIds = new Set(this.workPages.filter((p) => p.createdBy === userId || this.owners.get(p.seriesId) === userId).map((p) => p.id));
            return Promise.resolve(this.reviews
                .filter((r) => r.reviewerId === userId || pageIds.has(r.workPageId))
                .sort((a, b) => a.workPageId.localeCompare(b.workPageId) || a.bubbleIndex - b.bubbleIndex)
                .map((r) => ({ ...r })));
        },
    };
    putReview(review) {
        const existing = this.reviews.find((r) => r.workPageId === review.workPageId && r.bubbleIndex === review.bubbleIndex);
        if (existing)
            return Object.assign(existing, review);
        const created = { ...review };
        this.reviews.push(created);
        return created;
    }
    dropReviewsOfSeries(seriesId) {
        const ids = new Set(this.workPages.filter((p) => p.seriesId === seriesId).map((p) => p.id));
        this.reviews = this.reviews.filter((r) => !ids.has(r.workPageId));
    }
    findWorkPage(seriesId, chapterId, pageIndex) {
        const p = this.workPages.find((x) => x.seriesId === seriesId && x.chapterId === chapterId && x.pageIndex === pageIndex);
        return p ? copyPage(p) : undefined;
    }
    pushEvent(page, event, now) {
        const record = {
            ...event,
            id: String(++this.eventSeq),
            pageId: page.id,
            seriesId: page.seriesId,
            chapterId: page.chapterId,
            pageIndex: page.pageIndex,
            createdAt: now,
        };
        this.events.push(record);
        return record;
    }
    chapterOf(userId, seriesId, chapterId) {
        return this.chapters.filter((c) => c.userId === userId && c.seriesId === seriesId && c.chapterId === chapterId);
    }
    ping() {
        return Promise.resolve();
    }
    close() {
        return Promise.resolve();
    }
}
//# sourceMappingURL=memory.js.map