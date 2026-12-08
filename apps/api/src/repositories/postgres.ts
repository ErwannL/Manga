import pg from 'pg';
import type { AiCostLog, PlanId } from '@manga/shared';
import { EmailTakenError } from '../errors.js';
import type { ConsumeSource, Store, UserRecord } from './types.js';

interface UserRow {
  id: string;
  email: string;
  password_hash: string;
  plan: PlanId;
  credits: number;
  terms_accepted_at: Date;
  terms_version: string;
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
  createdAt: r.created_at,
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

const UNIQUE_VIOLATION = '23505';

/** Implémentation Postgres : toutes les requêtes sont paramétrées ($1, $2…). */
export function createPostgresStore(connectionString: string): Store {
  const pool = new pg.Pool({ connectionString });

  return {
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
        // ON DELETE CASCADE supprime sessions, quotas et journal de coûts.
        await pool.query('DELETE FROM users WHERE id = $1', [id]);
      },
      async addCredits(id, pages) {
        await pool.query('UPDATE users SET credits = credits + $2 WHERE id = $1', [id, pages]);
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
    close: () => pool.end(),
  };
}
