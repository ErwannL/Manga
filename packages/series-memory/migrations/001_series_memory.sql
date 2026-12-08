-- Mémoire de série : personnages, glossaire, expressions récurrentes.
-- Idempotent (IF NOT EXISTS) : peut être rejoué.

CREATE TABLE IF NOT EXISTS sm_series (
  id          text PRIMARY KEY,
  name        text NOT NULL,
  source_lang text,
  description text,
  created_at  timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS sm_characters (
  id         text PRIMARY KEY,
  series_id  text NOT NULL REFERENCES sm_series (id) ON DELETE CASCADE,
  data       jsonb NOT NULL,
  updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS sm_characters_series_idx ON sm_characters (series_id);

CREATE TABLE IF NOT EXISTS sm_glossary (
  id         text PRIMARY KEY,
  series_id  text NOT NULL REFERENCES sm_series (id) ON DELETE CASCADE,
  term_key   text NOT NULL,
  data       jsonb NOT NULL,
  updated_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (series_id, term_key)
);

CREATE TABLE IF NOT EXISTS sm_expressions (
  id         text PRIMARY KEY,
  series_id  text NOT NULL REFERENCES sm_series (id) ON DELETE CASCADE,
  data       jsonb NOT NULL,
  updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS sm_expressions_series_idx ON sm_expressions (series_id);
