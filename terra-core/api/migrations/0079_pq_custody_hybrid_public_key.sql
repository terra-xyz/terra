-- Q-037: allow the client-held X25519MLKEM768 recipient public key (1216 B =
-- ML-KEM-768 encapsulation key || X25519 public key) in the custody registry.
-- Only public keys are accepted; the API never stores or receives the 96-byte
-- secret (ML-KEM seed || X25519 secret).

ALTER TABLE pq_decapsulation_keys
    DROP CONSTRAINT IF EXISTS pq_decapsulation_keys_algorithm_id_check,
    DROP CONSTRAINT IF EXISTS pq_decapsulation_keys_public_key_check;

ALTER TABLE pq_decapsulation_keys
    ADD CONSTRAINT pq_decapsulation_keys_algorithm_id_check
        CHECK (algorithm_id IN (1, 2, 8)),
    ADD CONSTRAINT pq_decapsulation_keys_public_key_check
        CHECK (octet_length(public_key) IN (800, 1184, 1216));

COMMENT ON COLUMN pq_decapsulation_keys.algorithm_id IS
    '1 = ML-KEM-512, 2 = ML-KEM-768, 8 = X25519MLKEM768 (hybrid public key).';
COMMENT ON COLUMN pq_decapsulation_keys.public_key IS
    'Public encapsulation key only. Q-037 hybrid custody is client-held; the 96-byte secret never transits the API.';
