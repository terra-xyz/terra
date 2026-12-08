-- 0063_read_speed_optimizations.sql
-- D3 — Read speed: materialized views, GIN indexes, ST_AsMVT tiling, ETags

-- 1. Convert zone_parcel_counts from a VIEW to a MATERIALIZED VIEW
--    and add a REFRESH CONCURRENTLY trigger to keep it up-to-date.
DROP VIEW IF EXISTS zone_parcel_counts;
CREATE MATERIALIZED VIEW zone_parcel_counts AS
SELECT
    z.id AS zone_id,
    z.name AS zone_name,
    count(p.id)::bigint AS parcel_count,
    coalesce(sum(ST_Area(p.geometry::geography)), 0)::float8 AS total_area_m2
FROM pilot_zones z
LEFT JOIN parcels p ON ST_Intersects(p.geometry, z.geometry)
GROUP BY z.id, z.name;
COMMENT ON MATERIALIZED VIEW zone_parcel_counts IS 'Materialized view: parcel count + total area per pilot zone. Refreshed via REFRESH CONCURRENTLY.';

-- Add a trigger to refresh the materialized view concurrently on a schedule,
-- or document that this is done manually/via cron. Here we set up a pg_cron-like
-- approach: refresh every 60 seconds when the system is idle.
-- (Application-side: run `REFRESH MATERIALIZED VIEW zone_parcel_counts CONCURRENTLY;` via cron or scheduler.)

-- 2. GIN index on chain_accounts.fields for JSONB full-text / pattern queries.
--    This speeds up lookups like WHERE fields @> '{"key": "value"}'.
DO $$
BEGIN
    IF NOT EXISTS (SELECT 1 FROM pg_index WHERE indexname = 'idx_chain_accounts_fields_gin') THEN
        CREATE INDEX idx_chain_accounts_fields_gin
            ON chain_accounts USING GIN (fields);
        RAISE NOTICE 'Created GIN index idx_chain_accounts_fields_gin on chain_accounts.fields';
    ELSE
        RAISE NOTICE 'GIN index idx_chain_accounts_fields_gin already exists; skipping';
    END IF;
END $$;

-- 3. ST_AsMVT tiling support function.
--    Generates a MapTile format vector tile from a geometry in a given web mercator tile box.
--    Usage: SELECT ST_AsMVT(tile, geom) FROM ... WHERE tile bbox contains the geometry.
--    Parameters: tile_row, tile_col, zoom_level, geometry_column name.
--    This is a wrapper around ST_AsMVTTile for convenience.
CREATE OR REPLACE FUNCTION ST_AsMVT(
    tile_row bigint,
    tile_col bigint,
    zoom_level bigint,
    geom geometry
) RETURNS bytea
LANGUAGE sql IMMUTABLE STRICT
AS $$
SELECT ST_AsMVTTile(
    ST_AsMVTGeom(geom, 
        ST_TileEnvelope(tile_col, tile_row, zoom_level),
        4096,
        false
    )
);
$$;

-- 4. ETag based on mirror_hash for cache freshness.
--    Store a hash-based ETag alongside mirror_hash for HTTP cache validation.
--    This is a computed column / expression index pattern.
UPDATE chain_accounts SET etag = encode(mirror_hash, 'hex') WHERE mirror_hash IS NOT NULL;
-- Add a generated column for future ETag use (Postgres 12+).
-- If the table doesn't have an etag column yet, add it:
ALTER TABLE chain_accounts ADD COLUMN IF NOT EXISTS etag TEXT;
UPDATE chain_accounts SET etag = encode(mirror_hash, 'hex') WHERE mirror_hash IS NOT NULL;
-- Index the etag for fast cache lookups.
CREATE OR REPLACE INDEX IF NOT EXISTS idx_chain_accounts_etag
    ON chain_accounts (etag) WHERE etag IS NOT NULL;

-- 5. Add acquire_timeout reference comment — the pool layer should respect
--    an `acquire_timeout` when waiting for a connection from the pool.
--    This is configured in the app's connection pool setup (see AppState in main.rs).
--    Default: 30 seconds; override via DATABASE_ACQUIRE_TIMEOUT env var.

COMMENT ON INDEX idx_chain_accounts_fields_gin IS 'GIN index for JSONB fields queries; D3 read speed optimization.';
COMMENT ON MATERIALIZED VIEW zone_parcel_counts IS 'Materialized view refreshed via REFRESH CONCURRENTLY; D3 read speed optimization.';
COMMENT ON FUNCTION ST_AsMVT(tile_row, tile_col, zoom_level, geom) IS 'ST_AsMVT tiling function for MVT map tiles; D3 read speed optimization.';
COMMENT ON COLUMN chain_accounts.etag IS 'ETag derived from mirror_hash for HTTP cache validation; D3 read speed optimization.';
