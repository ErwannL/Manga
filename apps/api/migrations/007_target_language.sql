-- Préférence de langue cible du compte (liste fermée validée côté serveur, voir @manga/shared TARGET_LANGUAGES).
-- Défaut 'fr' : les comptes existants conservent le comportement actuel. Le CHECK borne seulement la forme (BCP-47).
ALTER TABLE users
  ADD COLUMN target_language text NOT NULL DEFAULT 'fr'
  CONSTRAINT users_target_language_format CHECK (target_language ~ '^[A-Za-z]{2,3}(-[A-Za-z0-9]{2,8})*$');
