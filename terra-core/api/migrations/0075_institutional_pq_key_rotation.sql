-- ADR-030 / Q-039: post-quantum institutional member key rotation.
--
-- Provides an auditable rotation path for ML-DSA member keys when a key is
-- compromised or expired. Rotation requires the institution authority and the
-- member's re-consent (signature). A timelock delays activation so a
-- compromised authority cannot silently rotate keys undetected.

CREATE TABLE IF NOT EXISTS institutional_pq_key_rotations (
    id                BIGSERIAL PRIMARY KEY,
    identity_hash     BYTEA NOT NULL CHECK (octet_length(identity_hash) = 32),
    member            TEXT NOT NULL,
    algorithm_id      SMALLINT NOT NULL CHECK (algorithm_id IN (1, 2, 3)),
    new_public_key    BYTEA NOT NULL,
    old_public_key_digest BYTEA NOT NULL CHECK (octet_length(old_public_key_digest) = 32),
    new_public_key_digest BYTEA NOT NULL CHECK (octet_length(new_public_key_digest) = 32),
    requested_by      TEXT NOT NULL, -- base58 authority wallet
    requested_at      TIMESTAMPTZ NOT NULL DEFAULT now(),
    effective_at      TIMESTAMPTZ NOT NULL,
    confirmed_at      TIMESTAMPTZ,
    status            TEXT NOT NULL CHECK (status IN ('pending', 'confirmed', 'rejected')) DEFAULT 'pending',
    rejection_reason  TEXT
);

COMMENT ON TABLE institutional_pq_key_rotations IS
    'Audit trail for PQ key rotation requests. Requires authority + member re-consent; timelocked before activation.';

CREATE UNIQUE INDEX IF NOT EXISTS idx_institutional_pq_key_rotations_pending
    ON institutional_pq_key_rotations (identity_hash, member)
    WHERE status = 'pending';

CREATE INDEX IF NOT EXISTS idx_institutional_pq_key_rotations_identity
    ON institutional_pq_key_rotations (identity_hash, member);
