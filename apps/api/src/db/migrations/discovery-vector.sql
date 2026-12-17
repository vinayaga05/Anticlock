-- Exact search after eligibility filtering. No approximate global top-K.
CREATE TABLE IF NOT EXISTS discovery_embeddings (
  offering_id uuid PRIMARY KEY REFERENCES provider_service_offerings(id) ON DELETE CASCADE,
  model text NOT NULL,
  document_hash text NOT NULL,
  embedding vector NOT NULL,
  updated_at timestamptz NOT NULL DEFAULT now()
);
