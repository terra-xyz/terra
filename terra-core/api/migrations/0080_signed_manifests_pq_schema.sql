-- 0080_signed_manifests_pq_schema.sql
--
-- Update the `signed_manifests_pq.envelope` schema CHECK constraint from
-- `terra.manifest.pq.v2` (from migration 0062) to `terra.manifest.pq` without
-- modifying already-applied migration 0062.

DO $$
DECLARE
    constraint_name TEXT;
BEGIN
    FOR constraint_name IN
        SELECT conname
        FROM pg_constraint
        WHERE conrelid = 'signed_manifests_pq'::regclass
          AND contype = 'c'
          AND pg_get_constraintdef(oid) LIKE '%envelope%'
    LOOP
        EXECUTE format('ALTER TABLE signed_manifests_pq DROP CONSTRAINT %I', constraint_name);
    END LOOP;
END $$;

ALTER TABLE signed_manifests_pq
    ADD CONSTRAINT signed_manifests_pq_envelope_check
    CHECK (envelope ->> 'schema' = 'terra.manifest.pq');
