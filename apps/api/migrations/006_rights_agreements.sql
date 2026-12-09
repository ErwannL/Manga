-- Accords de droits avec des partenaires (éditeurs ayant les droits sur une œuvre). Tables volontairement
-- VIDES : aucune donnée n'est insérée par la migration. Tant qu'aucun accord n'y est enregistré (et que
-- SHARED_CACHE_ENABLED reste à false), le serveur ne stocke ni ne réutilise aucune traduction (docs/cache-partage.md).
CREATE TABLE partners (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  name text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE rights_agreements (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  partner_id uuid NOT NULL REFERENCES partners (id) ON DELETE RESTRICT,
  -- Identifiant d'œuvre/série couvert (même valeur que le `seriesId` des requêtes de traduction).
  work_id text NOT NULL,
  -- Périmètre de l'accord ; pour l'instant un seul : stockage et réutilisation côté serveur des traductions.
  scope text NOT NULL CHECK (scope IN ('translation_cache')),
  starts_at timestamptz NOT NULL,
  -- NULL = sans date de fin ; l'accord reste révocable via revoked_at.
  ends_at timestamptz,
  -- Langues cibles couvertes (codes de l'API : fr, en…). Liste vide = aucune.
  languages text[] NOT NULL,
  revoked_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  CHECK (ends_at IS NULL OR ends_at > starts_at)
);
CREATE INDEX rights_agreements_work_idx ON rights_agreements (work_id, starts_at);
