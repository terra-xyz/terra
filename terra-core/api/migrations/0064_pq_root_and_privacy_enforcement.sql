-- 0064_pq_root_and_privacy_enforcement.sql
--
-- RFC-016 Phase 3 — off-chain privacy enforcement +
-- SLH-DSA (FIPS 205) post-quantum root-of-trust checkpoints.
--
-- Trust boundary:
--   * On-chain `PrivacyState` PDAs are authoritative decisions. The chain
--     indexer mirrors them into `privacy_states` with ADR-026 provenance.
--   * The API may add a temporary, recorded, expiring local safety measure
--     (`privacy_local_measures`) but can never make a protocol decision.
--   * The API never signs. Root-of-trust checkpoints are produced by an
--     offline SLH-DSA-SHA2-256S key (`pq_root_checkpoints`) and verified here.
--     Only the 32-byte root + digest are needed by consumers; the 29 KiB
--     signature stays off-chain and off the hot path.
--
-- Audit rows deliberately store hashes/codes, never raw subject documents,
-- raw request text, or wallet addresses.

-- ---------------------------------------------------------------------------
-- Protocol privacy state mirror (typed projection of chain_accounts)
-- ---------------------------------------------------------------------------

CREATE TABLE IF NOT EXISTS privacy_states (
    subject             TEXT        NOT NULL,
    version             BIGINT      NOT NULL CHECK (version >= 0),
    state               SMALLINT    NOT NULL CHECK (state BETWEEN 0 AND 8),
    remedy              SMALLINT,
    restriction_request TEXT,
    expires_at          TIMESTAMPTZ,
    protocol_updated_at TIMESTAMPTZ,
    chain_verified      BOOLEAN     NOT NULL DEFAULT FALSE,
    chain_slot          BIGINT,
    chain_signature     TEXT,
    source_pubkey       TEXT,
    observed_at         TIMESTAMPTZ NOT NULL DEFAULT now(),
    PRIMARY KEY (subject, version)
);

CREATE INDEX IF NOT EXISTS idx_privacy_states_subject_version
    ON privacy_states (subject, version DESC);
CREATE INDEX IF NOT EXISTS idx_privacy_states_non_public
    ON privacy_states (subject)
    WHERE state NOT IN (0, 8);

-- ---------------------------------------------------------------------------
-- Temporary local safety measures (explicitly time-boxed, recorded)
-- ---------------------------------------------------------------------------

CREATE TABLE IF NOT EXISTS privacy_local_measures (
    id           BIGSERIAL PRIMARY KEY,
    subject      TEXT        NOT NULL,
    state        SMALLINT    NOT NULL DEFAULT 1 CHECK (state BETWEEN 1 AND 7),
    reason_code  TEXT        NOT NULL,
    reason_hash  TEXT        NOT NULL,
    actor_kind   TEXT        NOT NULL DEFAULT 'authority',
    actor_hash   TEXT,
    expires_at   TIMESTAMPTZ NOT NULL,
    lifted_at    TIMESTAMPTZ,
    created_at   TIMESTAMPTZ NOT NULL DEFAULT now(),
    CHECK (expires_at > created_at)
);

CREATE INDEX IF NOT EXISTS idx_privacy_local_measures_active
    ON privacy_local_measures (subject, expires_at DESC)
    WHERE lifted_at IS NULL;

-- ---------------------------------------------------------------------------
-- Audit log without sensitive data
-- ---------------------------------------------------------------------------

CREATE TABLE IF NOT EXISTS privacy_audit_log (
    id           BIGSERIAL PRIMARY KEY,
    subject_hash TEXT        NOT NULL,
    action       TEXT        NOT NULL,
    actor_kind   TEXT        NOT NULL,
    actor_hash   TEXT,
    reason_code  TEXT,
    reason_hash  TEXT,
    detail       JSONB       NOT NULL DEFAULT '{}'::jsonb,
    created_at   TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_privacy_audit_subject
    ON privacy_audit_log (subject_hash, created_at DESC);

-- ---------------------------------------------------------------------------
-- PQ root-of-trust checkpoints (SLH-DSA-SHA2-256S, off-chain)
-- ---------------------------------------------------------------------------

CREATE TABLE IF NOT EXISTS pq_root_checkpoints (
    id              BIGSERIAL PRIMARY KEY,
    keyset_root     TEXT        NOT NULL CHECK (length(keyset_root) = 64),
    keyset_epoch    BIGINT      NOT NULL CHECK (keyset_epoch >= 0),
    authorizes      TEXT        NOT NULL,
    payload         JSONB       NOT NULL,
    message_digest  TEXT        NOT NULL UNIQUE CHECK (length(message_digest) = 64),
    signature       TEXT        NOT NULL,
    public_key      TEXT        NOT NULL,
    algorithm       TEXT        NOT NULL DEFAULT 'SLH-DSA-SHA2-256s',
    issued_at       TIMESTAMPTZ NOT NULL,
    created_at      TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_pq_root_checkpoints_latest
    ON pq_root_checkpoints (keyset_epoch DESC, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_pq_root_checkpoints_authorizes
    ON pq_root_checkpoints (authorizes, created_at DESC);
