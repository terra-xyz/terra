-- ADR-030 Phase 4: allow a shard rotation to upgrade the ciphertext
-- algorithm (classical AES-256-GCM -> hybrid X25519MLKEM768 +
-- AES-256-GCM-SIV). NULL means "keep the vault's current algorithm".
--
-- Forward-only (ADR-011): additive column, no rewrite of applied migrations.
ALTER TABLE vault_shard_rotations
    ADD COLUMN IF NOT EXISTS new_algorithm_id SMALLINT;

COMMENT ON COLUMN vault_shard_rotations.new_algorithm_id IS
    'Optional algorithm registered when the rotation executes: NULL = keep current, 8 = X25519MLKEM768, 9 = ML-KEM-768. 0 is not an upgrade target and mirrors the on-chain keep-current sentinel.';
