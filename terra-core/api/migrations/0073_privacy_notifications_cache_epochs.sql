-- 0073_privacy_notifications_cache_epochs.sql
--
-- RFC-016 Phase 3 hardening (A35/A36):
--   * monotonic per-subject privacy cache epochs bumped whenever a protocol
--     state mirror change or local measure changes effective visibility;
--   * append-only provider notification queue for redact/restrict/tombstone/
--     restore events, per active storage provider, with acknowledged_at audit.
--
-- Notifications store the opaque subject identifier and a hash (never raw
-- personal documents). Providers poll with their registered wallet signature
-- or the API authority.

CREATE TABLE IF NOT EXISTS privacy_cache_epochs (
    subject    TEXT PRIMARY KEY,
    epoch      BIGINT NOT NULL DEFAULT 0 CHECK (epoch >= 0),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS privacy_provider_notifications (
    id                   BIGSERIAL PRIMARY KEY,
    provider_id          UUID REFERENCES storage_providers(id) ON DELETE CASCADE,
    subject              TEXT NOT NULL,
    subject_hash         TEXT NOT NULL,
    event_kind           TEXT NOT NULL,
    action               TEXT NOT NULL CHECK (action IN ('redact', 'restrict', 'tombstone', 'restore')),
    state                SMALLINT NOT NULL CHECK (state BETWEEN 0 AND 8),
    previous_state       SMALLINT,
    cache_epoch          BIGINT NOT NULL DEFAULT 0,
    detail               JSONB NOT NULL DEFAULT '{}'::jsonb,
    created_at           TIMESTAMPTZ NOT NULL DEFAULT now(),
    acknowledged_at      TIMESTAMPTZ,
    acknowledged_by_hash TEXT
);

CREATE INDEX IF NOT EXISTS idx_privacy_provider_notifications_pending
    ON privacy_provider_notifications (provider_id, created_at ASC)
    WHERE acknowledged_at IS NULL;
CREATE INDEX IF NOT EXISTS idx_privacy_provider_notifications_subject
    ON privacy_provider_notifications (subject_hash, created_at DESC);
