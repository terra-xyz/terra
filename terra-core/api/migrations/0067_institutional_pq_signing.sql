-- ADR-030 / Sprint 072: post-quantum institutional member signatures.
--
-- ML-DSA signatures do not fit a Solana transaction (1,232-byte packet limit;
-- ML-DSA-65 is 3,309 bytes), so institutional PQ signatures are verified
-- off-chain and the digest is recorded while the on-chain action stays a
-- classical member transaction. Keys are bound to (institution, member) and
-- never travel on chain. Forward-only (ADR-011).

CREATE TABLE IF NOT EXISTS institutional_pq_keys (
    identity_hash   BYTEA NOT NULL CHECK (octet_length(identity_hash) = 32),
    member          TEXT NOT NULL,
    -- AlgorithmId: 1 = ML-DSA-44, 2 = ML-DSA-65, 3 = ML-DSA-87.
    algorithm_id    SMALLINT NOT NULL CHECK (algorithm_id IN (1, 2, 3)),
    public_key      BYTEA NOT NULL,
    keyset_epoch    BIGINT NOT NULL DEFAULT 0 CHECK (keyset_epoch >= 0),
    created_at      TIMESTAMPTZ NOT NULL DEFAULT now(),
    PRIMARY KEY (identity_hash, member)
);

COMMENT ON TABLE institutional_pq_keys IS
    'Off-chain ML-DSA public keys bound to an institutional identity member. Immutable per (institution, member); rotation needs the Q-039 decision.';

CREATE TABLE IF NOT EXISTS institutional_pq_signatures (
    id              BIGSERIAL PRIMARY KEY,
    identity_hash   BYTEA NOT NULL CHECK (octet_length(identity_hash) = 32),
    action_hash     BYTEA NOT NULL CHECK (octet_length(action_hash) = 32),
    member          TEXT NOT NULL,
    algorithm_id    SMALLINT NOT NULL,
    signature       BYTEA NOT NULL,
    message_digest  BYTEA NOT NULL CHECK (octet_length(message_digest) = 32),
    verified_at     TIMESTAMPTZ NOT NULL DEFAULT now(),
    UNIQUE (identity_hash, action_hash, member)
);

COMMENT ON TABLE institutional_pq_signatures IS
    'Verified ML-DSA signatures over terra.institutional.action.pq.v1 (identity_hash ‖ member ‖ action_hash ‖ keyset_epoch). One row per member per action; the signature bytes are kept for audit.';

CREATE INDEX IF NOT EXISTS idx_institutional_pq_signatures_action
    ON institutional_pq_signatures (identity_hash, action_hash);
