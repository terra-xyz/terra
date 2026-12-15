-- ADR-030 §8 / Sprint 072: Option B dual-signed root-of-trust checkpoints.
--
-- The Phase 3 root keys sign the same epoch-checkpoint message with both
-- ML-DSA-87 (NIST category 5) and SLH-DSA-SHA2-256s. Existing rows (single
-- SLH-DSA signature) keep `dual_signed = false` and stay readable; new rows
-- are dual-signed once API_ROOT_ML_DSA_AUTHORITY_PUBKEY is configured.
-- Forward-only (ADR-011).

ALTER TABLE pq_root_checkpoints
    ADD COLUMN IF NOT EXISTS ml_dsa_signature TEXT,
    ADD COLUMN IF NOT EXISTS ml_dsa_public_key TEXT,
    ADD COLUMN IF NOT EXISTS dual_signed BOOLEAN NOT NULL DEFAULT FALSE;

COMMENT ON COLUMN pq_root_checkpoints.dual_signed IS
    'True when the checkpoint message verified under both SLH-DSA-SHA2-256s and ML-DSA-87 (ADR-030 Option B).';
COMMENT ON COLUMN pq_root_checkpoints.ml_dsa_signature IS
    'Hex ML-DSA-87 signature over the same canonical checkpoint message; NULL for legacy single-signature rows.';
