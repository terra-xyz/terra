-- RFC-016 Q-018 — Storage provider capability tokens + privacy revocation honor.
--
-- Adds capability tokens to storage_providers so providers can prove they are
-- authorized to access specific data, and adds revocation tracking so privacy
-- revocation can be enforced at the data plane.

-- Capability token and expiry on storage providers.
ALTER TABLE storage_providers
    ADD COLUMN IF NOT EXISTS capability_token TEXT,
    ADD COLUMN IF NOT EXISTS capability_expires_at TIMESTAMPTZ;

-- Index for capability token lookup.
CREATE INDEX IF NOT EXISTS idx_storage_providers_capability_token
    ON storage_providers (capability_token)
    WHERE capability_token IS NOT NULL;

-- Provider privacy revocation log: tracks when a provider was notified of a
-- privacy revocation for a specific subject and whether they acknowledged it.
CREATE TABLE IF NOT EXISTS provider_privacy_revocation (
    id             UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    provider_id    UUID NOT NULL REFERENCES storage_providers(id) ON DELETE CASCADE,
    subject_hash   TEXT NOT NULL,
    subject        TEXT NOT NULL,
    revoked_at     TIMESTAMPTZ NOT NULL DEFAULT now(),
    acknowledged_at TIMESTAMPTZ,
    action         TEXT NOT NULL, -- redact, restrict, tombstone
    detail         JSONB NOT NULL DEFAULT '{}',
    created_at     TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_provider_privacy_revocation_provider
    ON provider_privacy_revocation (provider_id);
CREATE INDEX IF NOT EXISTS idx_provider_privacy_revocation_subject
    ON provider_privacy_revocation (subject_hash);
CREATE INDEX IF NOT EXISTS idx_provider_privacy_revocation_unacked
    ON provider_privacy_revocation (provider_id, acknowledged_at)
    WHERE acknowledged_at IS NULL;
