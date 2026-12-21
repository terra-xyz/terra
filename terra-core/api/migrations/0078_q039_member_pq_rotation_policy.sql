-- Q-039: institutional member ML-DSA key rotation policy.
--
-- Ratified design: two-party timelocked rotation (institution authority
-- initiates old-hash -> new-hash with a reason code; member's new ML-DSA key
-- co-signs proof-of-possession; 72 h timelock) with non-terminal emergency
-- suspension, retained history, and an append-only on-chain rotation record
-- mirror. Old public keys are never deleted.

-- 1. Current key status (suspension is non-terminal) + history.
ALTER TABLE institutional_pq_keys
    ADD COLUMN IF NOT EXISTS status TEXT NOT NULL DEFAULT 'active'
        CHECK (status IN ('active', 'suspended', 'retired')),
    ADD COLUMN IF NOT EXISTS suspended_at TIMESTAMPTZ,
    ADD COLUMN IF NOT EXISTS suspended_by TEXT,
    ADD COLUMN IF NOT EXISTS suspension_reason SMALLINT,
    ADD COLUMN IF NOT EXISTS updated_at TIMESTAMPTZ NOT NULL DEFAULT now();

CREATE TABLE IF NOT EXISTS institutional_pq_key_history (
    id                  BIGSERIAL PRIMARY KEY,
    identity_hash       BYTEA NOT NULL CHECK (octet_length(identity_hash) = 32),
    member              TEXT NOT NULL,
    algorithm_id        SMALLINT NOT NULL CHECK (algorithm_id IN (1, 2, 3)),
    public_key          BYTEA NOT NULL,
    public_key_digest   TEXT NOT NULL CHECK (length(public_key_digest) = 64),
    key_version         BIGINT NOT NULL CHECK (key_version >= 0),
    status              TEXT NOT NULL CHECK (status IN ('active', 'suspended', 'retired')),
    reason_code         SMALLINT,
    rotation_id         BIGINT REFERENCES institutional_pq_key_rotations(id),
    created_at          TIMESTAMPTZ NOT NULL DEFAULT now(),
    retired_at          TIMESTAMPTZ,
    UNIQUE (identity_hash, member, key_version)
);

COMMENT ON TABLE institutional_pq_key_history IS
    'Append-only history of every institutional member ML-DSA public key. Old keys are never deleted so historical signatures remain verifiable.';

CREATE INDEX IF NOT EXISTS idx_institutional_pq_key_history_member
    ON institutional_pq_key_history (identity_hash, member, key_version DESC);

-- Backfill already-registered keys as version 0 active.
INSERT INTO institutional_pq_key_history
    (identity_hash, member, algorithm_id, public_key, public_key_digest,
     key_version, status, created_at)
SELECT identity_hash, member, algorithm_id, public_key,
       encode(digest(public_key, 'sha256'), 'hex'),
       keyset_epoch, 'active', created_at
FROM institutional_pq_keys
ON CONFLICT (identity_hash, member, key_version) DO NOTHING;

-- 2. Rotation audit fields: reason code + member proof-of-possession consent.
ALTER TABLE institutional_pq_key_rotations
    ADD COLUMN IF NOT EXISTS reason_code SMALLINT NOT NULL DEFAULT 0
        CHECK (reason_code >= 0 AND reason_code <= 4),
    ADD COLUMN IF NOT EXISTS consent_digest TEXT
        CHECK (consent_digest IS NULL OR length(consent_digest) = 64),
    ADD COLUMN IF NOT EXISTS consented_by TEXT,
    ADD COLUMN IF NOT EXISTS consented_at TIMESTAMPTZ,
    ADD COLUMN IF NOT EXISTS confirmed_by TEXT,
    ADD COLUMN IF NOT EXISTS onchain_rotation_pda TEXT;

COMMENT ON COLUMN institutional_pq_key_rotations.reason_code IS
    '0=compromised, 1=scheduled, 2=expired, 3=algorithm_migration, 4=other.';
COMMENT ON COLUMN institutional_pq_key_rotations.consent_digest IS
    'SHA-256 digest of the member new-key ML-DSA proof-of-possession signature over terra.institutional.pq-rotation.consent.v1.';

-- 3. Chain signatures store the key version they were verified under so
-- historical verification after suspension/rotation uses the archived key.
ALTER TABLE institutional_pq_signatures
    ADD COLUMN IF NOT EXISTS keyset_epoch BIGINT NOT NULL DEFAULT 0;

-- 4. Append-only on-chain MemberPqKeyRotation PDA mirror (Q-039).
CREATE TABLE IF NOT EXISTS member_pq_key_rotations (
    pda                     TEXT PRIMARY KEY,
    institutional_identity  TEXT NOT NULL,
    member_wallet           TEXT NOT NULL,
    previous_key_hash       TEXT NOT NULL CHECK (length(previous_key_hash) = 64),
    new_key_hash            TEXT NOT NULL CHECK (length(new_key_hash) = 64),
    previous_key_version    BIGINT NOT NULL,
    new_key_version         BIGINT NOT NULL,
    algorithm_id            SMALLINT NOT NULL CHECK (algorithm_id IN (1, 2, 3)),
    reason_code             SMALLINT NOT NULL CHECK (reason_code >= 0 AND reason_code <= 4),
    requested_by            TEXT NOT NULL,
    requested_at            BIGINT NOT NULL,
    effective_at            BIGINT NOT NULL,
    consent_digest          TEXT NOT NULL DEFAULT '',
    consented_by            TEXT NOT NULL DEFAULT '',
    consented_at            BIGINT NOT NULL DEFAULT 0,
    applied_at              BIGINT NOT NULL DEFAULT 0,
    cancelled_at            BIGINT NOT NULL DEFAULT 0,
    status                  SMALLINT NOT NULL CHECK (status IN (0, 1, 2)),
    mirror_hash             TEXT,
    chain_verified          BOOLEAN NOT NULL DEFAULT FALSE,
    chain_slot              BIGINT,
    chain_signature         TEXT,
    mirrored_at             TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_member_pq_key_rotations_member
    ON member_pq_key_rotations (institutional_identity, member_wallet);
CREATE INDEX IF NOT EXISTS idx_member_pq_key_rotations_unverified
    ON member_pq_key_rotations (chain_verified) WHERE chain_verified = FALSE;

CREATE OR REPLACE FUNCTION compute_member_pq_key_rotation_mirror_hash()
RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
    NEW.mirror_hash := encode(digest(
        NEW.pda || '|' ||
        NEW.institutional_identity || '|' ||
        NEW.member_wallet || '|' ||
        NEW.previous_key_hash || '|' ||
        NEW.new_key_hash || '|' ||
        NEW.previous_key_version::text || '|' ||
        NEW.new_key_version::text || '|' ||
        NEW.algorithm_id::text || '|' ||
        NEW.reason_code::text || '|' ||
        NEW.requested_by || '|' ||
        NEW.requested_at::text || '|' ||
        NEW.effective_at::text || '|' ||
        NEW.consent_digest || '|' ||
        NEW.consented_by || '|' ||
        NEW.consented_at::text || '|' ||
        NEW.applied_at::text || '|' ||
        NEW.cancelled_at::text || '|' ||
        NEW.status::text,
        'sha256'), 'hex');
    RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_member_pq_key_rotation_mirror_hash
    ON member_pq_key_rotations;
CREATE TRIGGER trg_member_pq_key_rotation_mirror_hash
    BEFORE INSERT OR UPDATE ON member_pq_key_rotations
    FOR EACH ROW EXECUTE FUNCTION compute_member_pq_key_rotation_mirror_hash();
