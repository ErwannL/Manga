-- Clés d'API par client (API publique /v1). Le secret n'est JAMAIS stocké : uniquement son empreinte SHA-256
-- (le secret est un aléa de 32 octets, un hachage rapide suffit). `key_prefix` (mk_live_<id public>) identifie la clé.
CREATE TABLE api_keys (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL REFERENCES users (id) ON DELETE CASCADE,
  name text NOT NULL,
  key_prefix text NOT NULL UNIQUE,
  key_hash text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  last_used_at timestamptz,
  revoked_at timestamptz
);
CREATE INDEX api_keys_user_idx ON api_keys (user_id, created_at);
