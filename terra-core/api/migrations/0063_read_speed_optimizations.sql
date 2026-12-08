-- 0063_read_speed_optimizations.sql
-- D3 — read speed: materialized zone stats, JSONB GIN index, ETag cache key.

-- 1. Convert zone_parcel_counts from a VIEW to a MATERIALIZED VIEW.
--    `DROP VIEW IF EXISTS` on a materialized view (and vice versa) raises a
--    wrong-object-type error, so dispatch on pg_class.relkind and drop
--    whichever shape exists. This keeps the migration replayable.
DO $$
DECLARE
    existing_kind "char";
BEGIN
    SELECT c.relkind INTO existing_kind
    FROM pg_class c
    JOIN pg_namespace n ON n.oid = c.relnamespace
    WHERE c.relname = 'zone_parcel_counts'
      AND n.nspname = current_schema();

    IF existing_kind = 'v' THEN
        DROP VIEW zone_parcel_counts;
    ELSIF existing_kind = 'm' THEN
        DROP MATERIALIZED VIEW zone_parcel_counts;
    END IF;
END $$;

CREATE MATERIALIZED VIEW zone_parcel_counts AS
SELECT
    z.id AS zone_id,
    z.name AS zone_name,
    count(p.id)::bigint AS parcel_count,
    coalesce(sum(ST_Area(p.geometry::geography)), 0)::float8 AS total_area_m2
FROM pilot_zones z
LEFT JOIN parcels p ON ST_Intersects(p.geometry, z.geometry)
GROUP BY z.id, z.name;

-- A unique index is required before `REFRESH MATERIALIZED VIEW ... CONCURRENTLY`
-- can be used by an application-side scheduler.
CREATE UNIQUE INDEX IF NOT EXISTS zone_parcel_counts_zone_id_idx
    ON zone_parcel_counts (zone_id);
COMMENT ON MATERIALIZED VIEW zone_parcel_counts IS
    'Materialized view: parcel count + total area per pilot zone. Refreshed via REFRESH CONCURRENTLY.';

-- 2. GIN index on chain_accounts.fields for JSONB containment queries
--    (`WHERE fields @> '{"key": "value"}'`).
CREATE INDEX IF NOT EXISTS idx_chain_accounts_fields_gin
    ON chain_accounts USING GIN (fields);
COMMENT ON INDEX idx_chain_accounts_fields_gin IS
    'GIN index for JSONB fields queries; D3 read speed optimization.';

-- 3. ETag derived from the canonical mirror_hash. mirror_hash is already a
--    hex-encoded SHA-256 TEXT (see 0060), so it can be used directly.
ALTER TABLE chain_accounts ADD COLUMN IF NOT EXISTS etag TEXT;
UPDATE chain_accounts SET etag = mirror_hash WHERE mirror_hash IS NOT NULL;
CREATE INDEX IF NOT EXISTS idx_chain_accounts_etag
    ON chain_accounts (etag) WHERE etag IS NOT NULL;
COMMENT ON COLUMN chain_accounts.etag IS
    'ETag derived from mirror_hash for HTTP cache validation; D3 read speed optimization.';
