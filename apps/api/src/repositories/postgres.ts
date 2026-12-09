import pg from 'pg';
import type { AiCostLog, BubbleReviewStatus, MemberRole, PageStatus, PlanId, SeriesRole, TargetLanguageCode, WorkBubble } from '@manga/shared';
import { PostgresSeriesMemoryStore, type Queryable } from '@manga/series-memory';
import { poolOptions } from '../db/connection.js';
import { EmailTakenError } from '../errors.js';
import type {
  ApiKeyRecord,
  BillingAccountRecord,
  BubbleReviewRecord,
  ChapterEntry,
  ChapterPageRecord,
  ConsumeSource,
  HistoryRecord,
  HistoryType,
  NewHistoryEvent,
  SeriesMemberRecord,
  Store,
  UserRecord,
  WorkPageRecord,
} from './types.js';

interface UserRow {
  id: string;
  email: string;
  password_hash: string;
  plan: PlanId;
  credits: number;
  terms_accepted_at: Date;
  terms_version: string;
  target_language: TargetLanguageCode;
  created_at: Date;
}

interface CostRow {
  id: string;
  user_id: string;
  provider: string;
  model: string;
  input_units: number;
  output_units: number;
  cost_micro_eur: string;
  created_at: Date;
}

const toUser = (r: UserRow): UserRecord => ({
  id: r.id,
  email: r.email,
  passwordHash: r.password_hash,
  plan: r.plan,
  credits: r.credits,
  termsAcceptedAt: r.terms_accepted_at,
  termsVersion: r.terms_version,
  targetLanguage: r.target_language,
  createdAt: r.created_at,
});

interface ApiKeyRow {
  id: string;
  user_id: string;
  name: string;
  key_prefix: string;
  key_hash: string;
  created_at: Date;
  last_used_at: Date | null;
  revoked_at: Date | null;
}

const toApiKey = (r: ApiKeyRow): ApiKeyRecord => ({
  id: r.id,
  userId: r.user_id,
  name: r.name,
  prefix: r.key_prefix,
  keyHash: r.key_hash,
  createdAt: r.created_at,
  lastUsedAt: r.last_used_at,
  revokedAt: r.revoked_at,
});

interface BillingRow {
  user_id: string;
  stripe_customer_id: string | null;
  stripe_subscription_id: string | null;
  subscription_status: string | null;
  subscription_price_id: string | null;
  current_period_end: Date | null;
  cancel_at_period_end: boolean;
  subscription_event_at: Date | null;
}

const toBilling = (r: BillingRow): BillingAccountRecord => ({
  userId: r.user_id,
  customerId: r.stripe_customer_id,
  subscriptionId: r.stripe_subscription_id,
  subscriptionStatus: r.subscription_status,
  subscriptionPriceId: r.subscription_price_id,
  currentPeriodEnd: r.current_period_end,
  cancelAtPeriodEnd: r.cancel_at_period_end,
  subscriptionEventAt: r.subscription_event_at,
});

const toCost = (r: CostRow): AiCostLog => ({
  id: r.id,
  userId: r.user_id,
  provider: r.provider,
  model: r.model,
  inputUnits: r.input_units,
  outputUnits: r.output_units,
  costMicroEur: Number(r.cost_micro_eur),
  createdAt: r.created_at.toISOString(),
});

interface ChapterRow {
  series_id: string | null;
  chapter_id: string;
  page_index: number;
  entries: ChapterEntry[];
  created_at: Date;
}

const toChapter = (r: ChapterRow): ChapterPageRecord => ({
  seriesId: r.series_id,
  chapterId: r.chapter_id,
  pageIndex: r.page_index,
  entries: r.entries,
  createdAt: r.created_at,
});

interface MemberRow {
  series_id: string;
  user_id: string;
  role: MemberRole;
  invited_by: string | null;
  created_at: Date;
}

const toMember = (r: MemberRow): SeriesMemberRecord => ({
  seriesId: r.series_id,
  userId: r.user_id,
  role: r.role,
  invitedBy: r.invited_by,
  createdAt: r.created_at,
});

interface WorkPageRow {
  id: string;
  series_id: string;
  chapter_id: string;
  page_index: number;
  status: PageStatus;
  version: number;
  bubbles: WorkBubble[];
  created_by: string | null;
  created_at: Date;
  updated_at: Date;
}

const toWorkPage = (r: WorkPageRow): WorkPageRecord => ({
  id: r.id,
  seriesId: r.series_id,
  chapterId: r.chapter_id,
  pageIndex: r.page_index,
  status: r.status,
  version: r.version,
  bubbles: r.bubbles,
  createdBy: r.created_by,
  createdAt: r.created_at,
  updatedAt: r.updated_at,
});

interface BubbleReviewRow {
  work_page_id: string;
  bubble_index: number;
  status: BubbleReviewStatus;
  text_hash: string;
  reviewer_id: string | null;
  updated_at: Date;
}

const toBubbleReview = (r: BubbleReviewRow): BubbleReviewRecord => ({
  workPageId: r.work_page_id,
  bubbleIndex: r.bubble_index,
  status: r.status,
  textHash: r.text_hash,
  reviewerId: r.reviewer_id,
  updatedAt: r.updated_at,
});

interface HistoryRow {
  id: string;
  page_id: string;
  series_id: string;
  chapter_id: string;
  page_index: number;
  type: HistoryType;
  author_id: string | null;
  author_role: SeriesRole;
  created_at: Date;
  bubble_index: number | null;
  before_text: string | null;
  after_text: string | null;
  from_status: PageStatus | null;
  to_status: PageStatus | null;
  comment: string | null;
}

const toHistory = (r: HistoryRow): HistoryRecord => ({
  id: String(r.id),
  pageId: r.page_id,
  seriesId: r.series_id,
  chapterId: r.chapter_id,
  pageIndex: r.page_index,
  type: r.type,
  authorId: r.author_id,
  authorRole: r.author_role,
  createdAt: r.created_at,
  bubbleIndex: r.bubble_index,
  before: r.before_text,
  after: r.after_text,
  fromStatus: r.from_status,
  toStatus: r.to_status,
  comment: r.comment,
});

async function insertEvent(db: pg.Pool | pg.PoolClient, page: WorkPageRecord, e: NewHistoryEvent, now: Date): Promise<HistoryRecord> {
  const { rows } = await db.query<HistoryRow>(
    `INSERT INTO work_page_history
       (page_id, series_id, chapter_id, page_index, type, author_id, author_role, created_at,
        bubble_index, before_text, after_text, from_status, to_status, comment)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14) RETURNING *`,
    [
      page.id, page.seriesId, page.chapterId, page.pageIndex, e.type, e.authorId, e.authorRole, now,
      e.bubbleIndex, e.before, e.after, e.fromStatus, e.toStatus, e.comment,
    ],
  );
  const row = rows[0];
  if (!row) throw new Error('insert history returned no row');
  return toHistory(row);
}

const UNIQUE_VIOLATION = '23505';

/** Implémentation Postgres : toutes les requêtes sont paramétrées ($1, $2…). */
export function createPostgresStore(connectionString: string): Store {
  const pool = new pg.Pool(poolOptions(connectionString));
  // Neon (et tout Postgres managé) peut couper une connexion inactive : sans écouteur, l'erreur
  // d'un client idle ferait tomber le processus.
  pool.on('error', (err) => console.error('pg: erreur sur une connexion inactive :', err.message));

  return {
    apiKeys: {
      async create(input, maxActive) {
        const client = await pool.connect();
        try {
          await client.query('BEGIN');
          // Verrou du compte : sérialise les créations concurrentes (plafond de clés actives).
          await client.query('SELECT 1 FROM users WHERE id = $1 FOR UPDATE', [input.userId]);
          const { rows: counted } = await client.query<{ n: string }>(
            'SELECT count(*) AS n FROM api_keys WHERE user_id = $1 AND revoked_at IS NULL',
            [input.userId],
          );
          if (Number(counted[0]?.n ?? 0) >= maxActive) {
            await client.query('ROLLBACK');
            return null;
          }
          const { rows } = await client.query<ApiKeyRow>(
            `INSERT INTO api_keys (user_id, name, key_prefix, key_hash, created_at) VALUES ($1, $2, $3, $4, $5) RETURNING *`,
            [input.userId, input.name, input.prefix, input.keyHash, input.now],
          );
          await client.query('COMMIT');
          const row = rows[0];
          if (!row) throw new Error('insert api key returned no row');
          return toApiKey(row);
        } catch (err) {
          await client.query('ROLLBACK').catch(() => undefined);
          throw err;
        } finally {
          client.release();
        }
      },
      async findByPrefix(prefix) {
        const { rows } = await pool.query<ApiKeyRow>('SELECT * FROM api_keys WHERE key_prefix = $1', [prefix]);
        return rows[0] ? toApiKey(rows[0]) : undefined;
      },
      async listForUser(userId) {
        const { rows } = await pool.query<ApiKeyRow>('SELECT * FROM api_keys WHERE user_id = $1 ORDER BY created_at, id', [userId]);
        return rows.map(toApiKey);
      },
      async revoke(userId, id, now) {
        const res = await pool.query('UPDATE api_keys SET revoked_at = $3 WHERE id = $2 AND user_id = $1 AND revoked_at IS NULL', [
          userId,
          id,
          now,
        ]);
        return (res.rowCount ?? 0) > 0;
      },
      async touch(id, now) {
        await pool.query('UPDATE api_keys SET last_used_at = $2 WHERE id = $1', [id, now]);
      },
    },
    users: {
      async create(input) {
        try {
          const { rows } = await pool.query<UserRow>(
            `INSERT INTO users (email, password_hash, terms_accepted_at, terms_version)
             VALUES ($1, $2, $3, $4) RETURNING *`,
            [input.email, input.passwordHash, input.termsAcceptedAt, input.termsVersion],
          );
          const row = rows[0];
          if (!row) throw new Error('insert user returned no row');
          return toUser(row);
        } catch (err) {
          if (typeof err === 'object' && err !== null && (err as { code?: string }).code === UNIQUE_VIOLATION) {
            throw new EmailTakenError();
          }
          throw err;
        }
      },
      async findByEmail(email) {
        const { rows } = await pool.query<UserRow>('SELECT * FROM users WHERE email = $1', [email]);
        return rows[0] ? toUser(rows[0]) : undefined;
      },
      async findById(id) {
        const { rows } = await pool.query<UserRow>('SELECT * FROM users WHERE id = $1', [id]);
        return rows[0] ? toUser(rows[0]) : undefined;
      },
      async delete(id) {
        // Une seule transaction : séries possédées (sm_*, cascade vers membres, pages, historique, contexte de chapitre),
        // puis le compte (cascade : sessions, quotas, coûts, adhésions ; auteurs d'historique mis à NULL).
        const client = await pool.connect();
        try {
          await client.query('BEGIN');
          await client.query('DELETE FROM sm_series WHERE id IN (SELECT series_id FROM series_owners WHERE user_id = $1)', [id]);
          await client.query('DELETE FROM users WHERE id = $1', [id]);
          await client.query('COMMIT');
        } catch (err) {
          await client.query('ROLLBACK').catch(() => undefined);
          throw err;
        } finally {
          client.release();
        }
      },
      async addCredits(id, pages) {
        await pool.query('UPDATE users SET credits = credits + $2 WHERE id = $1', [id, pages]);
      },
      async setPlan(id, plan) {
        await pool.query('UPDATE users SET plan = $2 WHERE id = $1', [id, plan]);
      },
      async setTargetLanguage(id, language) {
        await pool.query('UPDATE users SET target_language = $2 WHERE id = $1', [id, language]);
      },
    },
    billing: {
      async get(userId) {
        const { rows } = await pool.query<BillingRow>('SELECT * FROM billing_accounts WHERE user_id = $1', [userId]);
        return rows[0] ? toBilling(rows[0]) : undefined;
      },
      async findByCustomerId(customerId) {
        const { rows } = await pool.query<BillingRow>('SELECT * FROM billing_accounts WHERE stripe_customer_id = $1', [customerId]);
        return rows[0] ? toBilling(rows[0]) : undefined;
      },
      async findBySubscriptionId(subscriptionId) {
        const { rows } = await pool.query<BillingRow>(
          'SELECT * FROM billing_accounts WHERE stripe_subscription_id = $1 ORDER BY updated_at DESC LIMIT 1',
          [subscriptionId],
        );
        return rows[0] ? toBilling(rows[0]) : undefined;
      },
      async setCustomerIfAbsent(userId, customerId) {
        const { rows } = await pool.query<{ stripe_customer_id: string }>(
          `INSERT INTO billing_accounts (user_id, stripe_customer_id) VALUES ($1, $2)
           ON CONFLICT (user_id) DO UPDATE
             SET stripe_customer_id = COALESCE(billing_accounts.stripe_customer_id, EXCLUDED.stripe_customer_id),
                 updated_at = now()
           RETURNING stripe_customer_id`,
          [userId, customerId],
        );
        const id = rows[0]?.stripe_customer_id;
        if (!id) throw new Error('setCustomerIfAbsent returned no row');
        return id;
      },
      async saveSubscription(userId, s) {
        await pool.query(
          `INSERT INTO billing_accounts
             (user_id, stripe_subscription_id, subscription_status, subscription_price_id, current_period_end,
              cancel_at_period_end, subscription_event_at)
           VALUES ($1, $2, $3, $4, $5, $6, $7)
           ON CONFLICT (user_id) DO UPDATE SET
             stripe_subscription_id = EXCLUDED.stripe_subscription_id,
             subscription_status = EXCLUDED.subscription_status,
             subscription_price_id = EXCLUDED.subscription_price_id,
             current_period_end = EXCLUDED.current_period_end,
             cancel_at_period_end = EXCLUDED.cancel_at_period_end,
             subscription_event_at = EXCLUDED.subscription_event_at,
             updated_at = now()`,
          [
            userId, s.subscriptionId, s.subscriptionStatus, s.subscriptionPriceId, s.currentPeriodEnd,
            s.cancelAtPeriodEnd, s.subscriptionEventAt,
          ],
        );
      },
      async claimEvent(eventId, type) {
        const { rowCount } = await pool.query(
          'INSERT INTO billing_events (event_id, type) VALUES ($1, $2) ON CONFLICT (event_id) DO NOTHING',
          [eventId, type],
        );
        return rowCount === 1;
      },
      async releaseEvent(eventId) {
        await pool.query('DELETE FROM billing_events WHERE event_id = $1', [eventId]);
      },
    },
    sessions: {
      async create(tokenHash, userId, expiresAt) {
        await pool.query('INSERT INTO sessions (token_hash, user_id, expires_at) VALUES ($1, $2, $3)', [
          tokenHash,
          userId,
          expiresAt,
        ]);
      },
      async findUserId(tokenHash, now) {
        const { rows } = await pool.query<{ user_id: string }>(
          'SELECT user_id FROM sessions WHERE token_hash = $1 AND expires_at > $2',
          [tokenHash, now],
        );
        return rows[0]?.user_id;
      },
      async delete(tokenHash) {
        await pool.query('DELETE FROM sessions WHERE token_hash = $1', [tokenHash]);
      },
    },
    quotas: {
      async consumePage(userId, periodStart, planLimit): Promise<ConsumeSource | null> {
        const client = await pool.connect();
        try {
          await client.query('BEGIN');
          await client.query(
            `INSERT INTO quota_usage (user_id, period_start, pages_used) VALUES ($1, $2, 0)
             ON CONFLICT (user_id, period_start) DO NOTHING`,
            [userId, periodStart],
          );
          // Verrou de ligne : sérialise les consommations concurrentes du même utilisateur.
          const { rows } = await client.query<{ pages_used: number }>(
            'SELECT pages_used FROM quota_usage WHERE user_id = $1 AND period_start = $2 FOR UPDATE',
            [userId, periodStart],
          );
          const used = rows[0]?.pages_used ?? 0;
          let result: ConsumeSource | null = null;
          if (used < planLimit) {
            await client.query(
              'UPDATE quota_usage SET pages_used = pages_used + 1 WHERE user_id = $1 AND period_start = $2',
              [userId, periodStart],
            );
            result = 'plan';
          } else {
            const credit = await client.query(
              'UPDATE users SET credits = credits - 1 WHERE id = $1 AND credits > 0 RETURNING id',
              [userId],
            );
            if (credit.rowCount === 1) result = 'credit';
          }
          await client.query('COMMIT');
          return result;
        } catch (err) {
          await client.query('ROLLBACK');
          throw err;
        } finally {
          client.release();
        }
      },
      async refundPage(userId, periodStart, source) {
        if (source === 'plan') {
          await pool.query(
            `UPDATE quota_usage SET pages_used = GREATEST(pages_used - 1, 0)
             WHERE user_id = $1 AND period_start = $2`,
            [userId, periodStart],
          );
        } else {
          await pool.query('UPDATE users SET credits = credits + 1 WHERE id = $1', [userId]);
        }
      },
      async pagesUsed(userId, periodStart) {
        const { rows } = await pool.query<{ pages_used: number }>(
          'SELECT pages_used FROM quota_usage WHERE user_id = $1 AND period_start = $2',
          [userId, periodStart],
        );
        return rows[0]?.pages_used ?? 0;
      },
    },
    costs: {
      async add(entry) {
        const { rows } = await pool.query<CostRow>(
          `INSERT INTO ai_cost_logs (user_id, provider, model, input_units, output_units, cost_micro_eur, created_at)
           VALUES ($1, $2, $3, $4, $5, $6, $7) RETURNING *`,
          [entry.userId, entry.provider, entry.model, entry.inputUnits, entry.outputUnits, entry.costMicroEur, entry.createdAt],
        );
        const row = rows[0];
        if (!row) throw new Error('insert cost log returned no row');
        return toCost(row);
      },
      async listForUser(userId, limit) {
        const { rows } = await pool.query<CostRow>(
          'SELECT * FROM ai_cost_logs WHERE user_id = $1 ORDER BY created_at DESC LIMIT $2',
          [userId, limit],
        );
        return rows.map(toCost);
      },
      async totalMicroEur(userId) {
        const { rows } = await pool.query<{ total: string }>(
          'SELECT COALESCE(SUM(cost_micro_eur), 0) AS total FROM ai_cost_logs WHERE user_id = $1',
          [userId],
        );
        return Number(rows[0]?.total ?? 0);
      },
    },
    seriesOwners: {
      async add(userId, seriesId) {
        await pool.query('INSERT INTO series_owners (series_id, user_id) VALUES ($1, $2)', [seriesId, userId]);
      },
      async owns(userId, seriesId) {
        const { rowCount } = await pool.query('SELECT 1 FROM series_owners WHERE series_id = $1 AND user_id = $2', [
          seriesId,
          userId,
        ]);
        return rowCount === 1;
      },
      async listIds(userId) {
        const { rows } = await pool.query<{ series_id: string }>(
          'SELECT series_id FROM series_owners WHERE user_id = $1 ORDER BY created_at, series_id',
          [userId],
        );
        return rows.map((r) => r.series_id);
      },
    },
    chapterPages: {
      async list(userId, seriesId, chapterId, limit) {
        const { rows } = await pool.query<ChapterRow>(
          `SELECT series_id, chapter_id, page_index, entries, created_at FROM chapter_pages
           WHERE user_id = $1 AND series_id IS NOT DISTINCT FROM $2 AND chapter_id = $3
           ORDER BY page_index DESC LIMIT $4`,
          [userId, seriesId, chapterId, limit],
        );
        return rows.map(toChapter).reverse();
      },
      async append(userId, seriesId, chapterId, entries, now) {
        const client = await pool.connect();
        try {
          await client.query('BEGIN');
          // Sérialise les ajouts concurrents au même chapitre : sans verrou, deux transactions lisent le
          // même COUNT(*) et écrivent le même page_index (aucune contrainte d'unicité en base).
          await client.query('SELECT pg_advisory_xact_lock(hashtextextended($1, 0))', [
            JSON.stringify([userId, seriesId, chapterId]),
          ]);
          await client.query(
            `INSERT INTO chapter_pages (user_id, series_id, chapter_id, page_index, entries, created_at)
             VALUES ($1, $2, $3, (SELECT COUNT(*) FROM chapter_pages
                                  WHERE user_id = $1 AND series_id IS NOT DISTINCT FROM $2 AND chapter_id = $3),
                     $4::jsonb, $5)`,
            [userId, seriesId, chapterId, JSON.stringify(entries), now],
          );
          await client.query('COMMIT');
        } catch (err) {
          await client.query('ROLLBACK');
          throw err;
        } finally {
          client.release();
        }
      },
      async listForUser(userId) {
        const { rows } = await pool.query<ChapterRow>(
          `SELECT series_id, chapter_id, page_index, entries, created_at FROM chapter_pages
           WHERE user_id = $1 ORDER BY series_id NULLS FIRST, chapter_id, page_index`,
          [userId],
        );
        return rows.map(toChapter);
      },
      async deleteForSeries(seriesId) {
        await pool.query('DELETE FROM chapter_pages WHERE series_id = $1', [seriesId]);
      },
    },
    seriesMembers: {
      async upsert(seriesId, userId, role, invitedBy, now) {
        const { rows } = await pool.query<MemberRow>(
          `INSERT INTO series_members (series_id, user_id, role, invited_by, created_at)
           VALUES ($1, $2, $3, $4, $5)
           ON CONFLICT (series_id, user_id) DO UPDATE SET role = EXCLUDED.role
           RETURNING *`,
          [seriesId, userId, role, invitedBy, now],
        );
        const row = rows[0];
        if (!row) throw new Error('upsert member returned no row');
        return toMember(row);
      },
      async get(seriesId, userId) {
        const { rows } = await pool.query<MemberRow>('SELECT * FROM series_members WHERE series_id = $1 AND user_id = $2', [
          seriesId,
          userId,
        ]);
        return rows[0] ? toMember(rows[0]) : undefined;
      },
      async listForSeries(seriesId) {
        const { rows } = await pool.query<MemberRow>(
          'SELECT * FROM series_members WHERE series_id = $1 ORDER BY created_at, user_id',
          [seriesId],
        );
        return rows.map(toMember);
      },
      async listForUser(userId) {
        const { rows } = await pool.query<MemberRow>(
          'SELECT * FROM series_members WHERE user_id = $1 ORDER BY created_at, series_id',
          [userId],
        );
        return rows.map(toMember);
      },
      async remove(seriesId, userId) {
        const res = await pool.query('DELETE FROM series_members WHERE series_id = $1 AND user_id = $2', [seriesId, userId]);
        return res.rowCount === 1;
      },
    },
    workflow: {
      async getPage(seriesId, chapterId, pageIndex) {
        const { rows } = await pool.query<WorkPageRow>(
          'SELECT * FROM work_pages WHERE series_id = $1 AND chapter_id = $2 AND page_index = $3',
          [seriesId, chapterId, pageIndex],
        );
        return rows[0] ? toWorkPage(rows[0]) : undefined;
      },
      async getPageById(id) {
        const { rows } = await pool.query<WorkPageRow>('SELECT * FROM work_pages WHERE id = $1', [id]);
        return rows[0] ? toWorkPage(rows[0]) : undefined;
      },
      async listPages(seriesId, chapterId) {
        const { rows } = await pool.query<WorkPageRow>(
          'SELECT * FROM work_pages WHERE series_id = $1 AND chapter_id = $2 ORDER BY page_index',
          [seriesId, chapterId],
        );
        return rows.map(toWorkPage);
      },
      async listPagesForUser(userId) {
        const { rows } = await pool.query<WorkPageRow>(
          `SELECT * FROM work_pages
           WHERE created_by = $1 OR series_id IN (SELECT series_id FROM series_owners WHERE user_id = $1)
           ORDER BY series_id, chapter_id, page_index`,
          [userId],
        );
        return rows.map(toWorkPage);
      },
      async commit(change) {
        const client = await pool.connect();
        try {
          await client.query('BEGIN');
          let row: WorkPageRow | undefined;
          if (change.expectedStatus === null) {
            const res = await client.query<WorkPageRow>(
              `INSERT INTO work_pages (series_id, chapter_id, page_index, status, bubbles, created_by, created_at, updated_at)
               VALUES ($1, $2, $3, $4, $5::jsonb, $6, $7, $7)
               ON CONFLICT (series_id, chapter_id, page_index) DO NOTHING
               RETURNING *`,
              [change.seriesId, change.chapterId, change.pageIndex, change.status, JSON.stringify(change.bubbles), change.authorId, change.now],
            );
            row = res.rows[0];
          } else {
            // Verrou de ligne pris par l'UPDATE : sous READ COMMITTED, un second écrivain concurrent réévalue la clause
            // (statut, version) après le COMMIT du premier, ne trouve plus la ligne et reçoit un conflit.
            const res = await client.query<WorkPageRow>(
              `UPDATE work_pages SET status = $5, bubbles = $6::jsonb, updated_at = $7, version = version + 1
               WHERE series_id = $1 AND chapter_id = $2 AND page_index = $3 AND status = $4
                 AND ($8::integer IS NULL OR version = $8)
               RETURNING *`,
              [change.seriesId, change.chapterId, change.pageIndex, change.expectedStatus, change.status, JSON.stringify(change.bubbles), change.now, change.expectedVersion ?? null],
            );
            row = res.rows[0];
          }
          if (!row) {
            await client.query('ROLLBACK');
            return null;
          }
          const page = toWorkPage(row);
          for (const event of change.events) await insertEvent(client, page, event, change.now);
          if (change.validateAll && change.validateAll.textHashes.length > 0) {
            await client.query(
              `INSERT INTO bubble_reviews (work_page_id, bubble_index, status, text_hash, reviewer_id, updated_at)
               SELECT $1, t.i - 1, 'validated', t.h, $3, $4 FROM unnest($2::text[]) WITH ORDINALITY AS t(h, i)
               ON CONFLICT (work_page_id, bubble_index) DO UPDATE
                 SET status = EXCLUDED.status, text_hash = EXCLUDED.text_hash,
                     reviewer_id = EXCLUDED.reviewer_id, updated_at = EXCLUDED.updated_at`,
              [page.id, change.validateAll.textHashes, change.validateAll.reviewerId, change.now],
            );
          }
          await client.query('COMMIT');
          return page;
        } catch (err) {
          await client.query('ROLLBACK').catch(() => undefined);
          throw err;
        } finally {
          client.release();
        }
      },
      addEvent: (page, event, now) => insertEvent(pool, page, event, now),
      async listHistory(filter, limit) {
        const { rows } = await pool.query<HistoryRow>(
          `SELECT * FROM work_page_history
           WHERE series_id = $1
             AND ($2::text IS NULL OR chapter_id = $2)
             AND ($3::int IS NULL OR page_index = $3)
           ORDER BY id LIMIT $4`,
          [filter.seriesId, filter.chapterId ?? null, filter.pageIndex ?? null, limit],
        );
        return rows.map(toHistory);
      },
      async listHistoryByAuthor(userId) {
        const { rows } = await pool.query<HistoryRow>('SELECT * FROM work_page_history WHERE author_id = $1 ORDER BY id', [userId]);
        return rows.map(toHistory);
      },
      async deleteForSeries(seriesId) {
        // Pages et historique : ON DELETE CASCADE depuis sm_series ; suppression explicite si la série subsiste.
        await pool.query('DELETE FROM work_pages WHERE series_id = $1', [seriesId]);
        await pool.query('DELETE FROM series_members WHERE series_id = $1', [seriesId]);
      },
    },
    bubbleReviews: {
      async list(workPageId) {
        const { rows } = await pool.query<BubbleReviewRow>(
          'SELECT * FROM bubble_reviews WHERE work_page_id = $1 ORDER BY bubble_index',
          [workPageId],
        );
        return rows.map(toBubbleReview);
      },
      async upsert(r) {
        const { rows } = await pool.query<BubbleReviewRow>(
          `INSERT INTO bubble_reviews (work_page_id, bubble_index, status, text_hash, reviewer_id, updated_at)
           VALUES ($1, $2, $3, $4, $5, $6)
           ON CONFLICT (work_page_id, bubble_index) DO UPDATE
             SET status = EXCLUDED.status, text_hash = EXCLUDED.text_hash,
                 reviewer_id = EXCLUDED.reviewer_id, updated_at = EXCLUDED.updated_at
           RETURNING *`,
          [r.workPageId, r.bubbleIndex, r.status, r.textHash, r.reviewerId, r.updatedAt],
        );
        const row = rows[0];
        if (!row) throw new Error('upsert bubble review returned no row');
        return toBubbleReview(row);
      },
      async upsertIfCurrent(r, hashOf) {
        const client = await pool.connect();
        try {
          await client.query('BEGIN');
          // Verrou de la page : commit() (UPDATE work_pages) attend la fin de cette transaction, et inversement,
          // donc le texte lu ici est celui qui sera en base au COMMIT de la revue.
          const page = await client.query<{ bubbles: WorkBubble[] }>('SELECT bubbles FROM work_pages WHERE id = $1 FOR UPDATE', [r.workPageId]);
          const bubble = page.rows[0]?.bubbles[r.bubbleIndex];
          if (!bubble) {
            await client.query('ROLLBACK');
            return 'no_bubble';
          }
          if (hashOf(bubble.translatedText) !== r.textHash) {
            await client.query('ROLLBACK');
            return 'stale';
          }
          const { rows } = await client.query<BubbleReviewRow>(
            `INSERT INTO bubble_reviews (work_page_id, bubble_index, status, text_hash, reviewer_id, updated_at)
             VALUES ($1, $2, $3, $4, $5, $6)
             ON CONFLICT (work_page_id, bubble_index) DO UPDATE
               SET status = EXCLUDED.status, text_hash = EXCLUDED.text_hash,
                   reviewer_id = EXCLUDED.reviewer_id, updated_at = EXCLUDED.updated_at
             RETURNING *`,
            [r.workPageId, r.bubbleIndex, r.status, r.textHash, r.reviewerId, r.updatedAt],
          );
          await client.query('COMMIT');
          const row = rows[0];
          if (!row) throw new Error('upsert bubble review returned no row');
          return toBubbleReview(row);
        } catch (err) {
          await client.query('ROLLBACK').catch(() => undefined);
          throw err;
        } finally {
          client.release();
        }
      },
      async remove(workPageId, bubbleIndex) {
        const res = await pool.query('DELETE FROM bubble_reviews WHERE work_page_id = $1 AND bubble_index = $2', [workPageId, bubbleIndex]);
        return res.rowCount === 1;
      },
      async listForUser(userId) {
        const { rows } = await pool.query<BubbleReviewRow>(
          `SELECT * FROM bubble_reviews
           WHERE reviewer_id = $1
              OR work_page_id IN (
                SELECT id FROM work_pages
                WHERE created_by = $1 OR series_id IN (SELECT series_id FROM series_owners WHERE user_id = $1))
           ORDER BY work_page_id, bubble_index`,
          [userId],
        );
        return rows.map(toBubbleReview);
      },
    },
    // Même pool : la mémoire de série partage la connexion (requêtes paramétrées côté package).
    seriesMemory: new PostgresSeriesMemoryStore(pool as unknown as Queryable),
    ping: async () => {
      await pool.query('SELECT 1');
    },
    close: () => pool.end(),
  };
}
