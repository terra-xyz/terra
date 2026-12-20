-- ADR-030 / Q-037: post-quantum decapsulation-key custody.
--
-- Tracks ML-KEM (Kyber) decapsulation private keys held in custody for
-- hybrid-encrypted evidence at rest. The public encapsulation key is published
-- so anyone can encrypt evidence; only the custody service holding the
-- decapsulation private key can unlock it. Keys are versioned and rotated on a
-- schedule; revoked keys can no longer decrypt new ciphertexts but remain
-- auditable for historical decryptions.

CREATE TABLE IF NOT EXISTS pq_decapsulation_keys (
    id                BIGSERIAL PRIMARY KEY,
    key_id            TEXT NOT NULL UNIQUE,        -- human-readable key version
    algorithm_id      SMALLINT NOT NULL CHECK (algorithm_id IN (1, 2)), -- 1 = ML-KEM-512, 2 = ML-KEM-768
    public_key        BYTEA NOT NULL CHECK (octet_length(public_key) IN (800, 1184)), -- ML-KEM-512 / ML-KEM-768 pk
    owner_wallet      TEXT NOT NULL,               -- base58 custody operator wallet
    status            TEXT NOT NULL CHECK (status IN ('active', 'rotating', 'revoked')) DEFAULT 'active',
    created_at        TIMESTAMPTZ NOT NULL DEFAULT now(),
    rotated_at        TIMESTAMPTZ,
    revoked_at        TIMESTAMPTZ,
    revocation_reason TEXT,
    last_decrypt_at   TIMESTAMPTZ,
    decrypt_count     BIGINT NOT NULL DEFAULT 0
);

COMMENT ON TABLE pq_decapsulation_keys IS
    'Custody registry for ML-KEM decapsulation private keys. Public keys are published for encapsulation; private keys never leave the custody service.';

CREATE INDEX IF NOT EXISTS idx_pq_decapsulation_keys_owner
    ON pq_decapsulation_keys (owner_wallet);

CREATE INDEX IF NOT EXISTS idx_pq_decapsulation_keys_status
    ON pq_decapsulation_keys (status);

CREATE UNIQUE INDEX IF NOT EXISTS idx_pq_decapsulation_keys_active_owner
    ON pq_decapsulation_keys (owner_wallet)
    WHERE status = 'active';

-- Decryption audit trail: every successful decapsulation is logged so key
-- compromise can be detected and blast radius assessed.
CREATE TABLE IF NOT EXISTS pq_decapsulation_audit (
    id              BIGSERIAL PRIMARY KEY,
    key_id          TEXT NOT NULL,
    algorithm_id    SMALLINT NOT NULL,
    ciphertext_hash BYTEA NOT NULL CHECK (octet_length(ciphertext_hash) = 32),
    decrypted_at    TIMESTAMPTZ NOT NULL DEFAULT now(),
    operator_wallet TEXT NOT NULL,
    purpose         TEXT NOT NULL, -- e.g. "evidence_retrieval", "audit_replay"
    notes           TEXT
);

COMMENT ON TABLE pq_decapsulation_audit IS
    'Immutable audit trail of every ML-KEM decapsulation performed by the custody service.';

CREATE INDEX IF NOT EXISTS idx_pq_decapsulation_audit_key_id
    ON pq_decapsulation_audit (key_id);

CREATE INDEX IF NOT EXISTS idx_pq_decapsulation_audit_decrypted_at
    ON pq_decapsulation_audit (decrypted_at);
