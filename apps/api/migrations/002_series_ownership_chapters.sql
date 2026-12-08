-- Séries par utilisateur et pages déjà traduites des chapitres.
-- Dépend des tables sm_* de @manga/series-memory (appliquées avant par `npm run migrate`, via migrateSeriesMemory).

-- La mémoire de série ne connaît pas les utilisateurs : cette table porte le contrôle d'accès.
CREATE TABLE series_owners (
  series_id text PRIMARY KEY REFERENCES sm_series (id) ON DELETE CASCADE,
  user_id uuid NOT NULL REFERENCES users (id) ON DELETE CASCADE,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX series_owners_user_idx ON series_owners (user_id, created_at);

-- Pages déjà traduites d'un chapitre, réinjectées comme contexte (série facultative).
CREATE TABLE chapter_pages (
  id bigserial PRIMARY KEY,
  user_id uuid NOT NULL REFERENCES users (id) ON DELETE CASCADE,
  series_id text REFERENCES sm_series (id) ON DELETE CASCADE,
  chapter_id text NOT NULL,
  page_index integer NOT NULL CHECK (page_index >= 0),
  entries jsonb NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX chapter_pages_lookup_idx ON chapter_pages (user_id, chapter_id, page_index);
