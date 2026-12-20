-- Fix Q-039 rotation digest columns: store hex strings (TEXT) not raw bytes.
ALTER TABLE institutional_pq_key_rotations
    ALTER COLUMN old_public_key_digest TYPE TEXT,
    ALTER COLUMN new_public_key_digest TYPE TEXT;

-- Update check constraints for TEXT length.
ALTER TABLE institutional_pq_key_rotations
    DROP CONSTRAINT IF EXISTS institutional_pq_key_rotations_old_public_key_digest_check,
    DROP CONSTRAINT IF EXISTS institutional_pq_key_rotations_new_public_key_digest_check;

ALTER TABLE institutional_pq_key_rotations
    ADD CONSTRAINT institutional_pq_key_rotations_old_public_key_digest_check
        CHECK (length(old_public_key_digest) = 64),
    ADD CONSTRAINT institutional_pq_key_rotations_new_public_key_digest_check
        CHECK (length(new_public_key_digest) = 64);
