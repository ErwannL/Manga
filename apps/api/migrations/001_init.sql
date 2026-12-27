-- Schéma initial : comptes, sessions, quotas, journal des coûts IA.
-- Aucune dépendance à un hébergeur (SQL Postgres standard, gen_random_uuid() natif depuis PG 13).

CREATE TABLE IF NOT EXISTS schema_migrations (
  name text PRIMARY KEY,
  applied_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE users (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  email text NOT NULL UNIQUE,
  password_hash text NOT NULL,
  plan text NOT NULL DEFAULT 'free' CHECK (plan IN ('free', 'monthly', 'annual')),
  credits integer NOT NULL DEFAULT 0 CHECK (credits >= 0),
  terms_accepted_at timestamptz NOT NULL,
  terms_version text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE sessions (
  token_hash text PRIMARY KEY,
  user_id uuid NOT NULL REFERENCES users (id) ON DELETE CASCADE,
  expires_at timestamptz NOT NULL
);
CREATE INDEX sessions_user_id_idx ON sessions (user_id);
CREATE INDEX sessions_expires_at_idx ON sessions (expires_at);

CREATE TABLE quota_usage (
  user_id uuid NOT NULL REFERENCES users (id) ON DELETE CASCADE,
  period_start date NOT NULL,
  pages_used integer NOT NULL DEFAULT 0 CHECK (pages_used >= 0),
  PRIMARY KEY (user_id, period_start)
);

CREATE TABLE ai_cost_logs (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL REFERENCES users (id) ON DELETE CASCADE,
  provider text NOT NULL,
  model text NOT NULL,
  input_units integer NOT NULL DEFAULT 0 CHECK (input_units >= 0),
  output_units integer NOT NULL DEFAULT 0 CHECK (output_units >= 0),
  cost_micro_eur bigint NOT NULL CHECK (cost_micro_eur >= 0),
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX ai_cost_logs_user_created_idx ON ai_cost_logs (user_id, created_at DESC);
