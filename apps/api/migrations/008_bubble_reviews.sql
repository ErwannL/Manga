-- Validation par bulle côté serveur (jusqu'ici stockée localement dans l'extension).
-- text_hash : SHA-256 hexadécimal du texte traduit relu ; une revue est « périmée » (calculée à la lecture)
-- quand le texte courant de la bulle a une autre empreinte.
-- reviewer_id passe à NULL quand le compte du relecteur est supprimé (RGPD) ; la revue disparaît avec sa page.
CREATE TABLE bubble_reviews (
  work_page_id uuid NOT NULL REFERENCES work_pages (id) ON DELETE CASCADE,
  bubble_index integer NOT NULL CHECK (bubble_index >= 0),
  status text NOT NULL CHECK (status IN ('validated', 'changes_requested')),
  text_hash text NOT NULL CHECK (text_hash ~ '^[0-9a-f]{64}$'),
  reviewer_id uuid REFERENCES users (id) ON DELETE SET NULL,
  updated_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (work_page_id, bubble_index)
);
CREATE INDEX bubble_reviews_reviewer_idx ON bubble_reviews (reviewer_id) WHERE reviewer_id IS NOT NULL;
