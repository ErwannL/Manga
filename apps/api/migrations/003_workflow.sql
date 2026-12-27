-- Workflow traducteur -> correcteur : membres d'une série, pages de travail et historique immuable.
-- Dépend de sm_series (@manga/series-memory) et de users.

-- Membres invités par le propriétaire (le propriétaire reste porté par series_owners).
CREATE TABLE series_members (
  series_id text NOT NULL REFERENCES sm_series (id) ON DELETE CASCADE,
  user_id uuid NOT NULL REFERENCES users (id) ON DELETE CASCADE,
  role text NOT NULL CHECK (role IN ('translator', 'proofreader')),
  invited_by uuid REFERENCES users (id) ON DELETE SET NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (series_id, user_id)
);
CREATE INDEX series_members_user_idx ON series_members (user_id);

-- Page traduite d'un chapitre d'une série, avec son statut de relecture (distincte de chapter_pages,
-- qui ne sert que de contexte au pipeline).
CREATE TABLE work_pages (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  series_id text NOT NULL REFERENCES sm_series (id) ON DELETE CASCADE,
  chapter_id text NOT NULL,
  page_index integer NOT NULL CHECK (page_index >= 0),
  status text NOT NULL CHECK (status IN ('draft', 'in_review', 'changes_requested', 'approved')),
  version integer NOT NULL DEFAULT 1,
  bubbles jsonb NOT NULL,
  created_by uuid REFERENCES users (id) ON DELETE SET NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (series_id, chapter_id, page_index)
);

-- Historique : une ligne par modification de texte de bulle, transition ou commentaire.
-- Pas de route de modification ; author_id passe à NULL quand le compte est supprimé (anonymisation).
CREATE TABLE work_page_history (
  id bigserial PRIMARY KEY,
  page_id uuid NOT NULL REFERENCES work_pages (id) ON DELETE CASCADE,
  series_id text NOT NULL REFERENCES sm_series (id) ON DELETE CASCADE,
  chapter_id text NOT NULL,
  page_index integer NOT NULL,
  type text NOT NULL CHECK (type IN ('bubble_edit', 'transition', 'comment')),
  author_id uuid REFERENCES users (id) ON DELETE SET NULL,
  author_role text NOT NULL CHECK (author_role IN ('owner', 'translator', 'proofreader')),
  created_at timestamptz NOT NULL DEFAULT now(),
  bubble_index integer,
  before_text text,
  after_text text,
  from_status text,
  to_status text,
  comment text
);
CREATE INDEX work_page_history_series_idx ON work_page_history (series_id, id);
CREATE INDEX work_page_history_page_idx ON work_page_history (page_id, id);
CREATE INDEX work_page_history_author_idx ON work_page_history (author_id) WHERE author_id IS NOT NULL;

-- Immuabilité : seul l'effacement de l'auteur (SET NULL) est permis comme mise à jour.
CREATE FUNCTION work_page_history_guard() RETURNS trigger AS $$
BEGIN
  IF NEW.author_id IS NOT NULL
     OR (to_jsonb(NEW) - 'author_id') IS DISTINCT FROM (to_jsonb(OLD) - 'author_id') THEN
    RAISE EXCEPTION 'work_page_history est immuable';
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;

CREATE TRIGGER work_page_history_immutable
  BEFORE UPDATE ON work_page_history
  FOR EACH ROW EXECUTE FUNCTION work_page_history_guard();
