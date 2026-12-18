-- Paiement (Stripe) : lien utilisateur / client / abonnement et journal des événements déjà traités.
-- Aucune donnée de carte n'est stockée : uniquement des identifiants Stripe et des statuts.

CREATE TABLE billing_accounts (
  user_id uuid PRIMARY KEY REFERENCES users (id) ON DELETE CASCADE,
  stripe_customer_id text UNIQUE,
  stripe_subscription_id text,
  subscription_status text,
  subscription_price_id text,
  current_period_end timestamptz,
  cancel_at_period_end boolean NOT NULL DEFAULT false,
  -- Horodatage (created) du dernier événement Stripe appliqué à l'abonnement : ignore les événements en retard.
  subscription_event_at timestamptz,
  updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX billing_accounts_subscription_idx ON billing_accounts (stripe_subscription_id);

-- Idempotence : un événement (ou une session de paiement) n'est appliqué qu'une fois.
CREATE TABLE billing_events (
  event_id text PRIMARY KEY,
  type text NOT NULL,
  processed_at timestamptz NOT NULL DEFAULT now()
);
