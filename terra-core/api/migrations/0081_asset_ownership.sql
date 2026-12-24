-- Asset ownership model (buildings, houses, structures).
--
-- Asset ownership is deliberately independent of land/parcel ownership:
--   * an asset may reference a parcel for spatial context, but it does not
--     inherit the parcel's holder and may belong to somebody else;
--   * an asset may have one or many owners through `asset_owners`, with
--     optional basis-point shares and roles.
--
-- Existing `parcel_ownership` remains the one-holder-per-parcel mirror of the
-- on-chain ownership Rights PDA. Nothing here changes parcel title.

CREATE TABLE IF NOT EXISTS assets (
    id           UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    name         TEXT NOT NULL,
    asset_type   TEXT NOT NULL DEFAULT 'building'
                 CHECK (asset_type IN ('building', 'house', 'structure', 'infrastructure', 'other')),
    description  TEXT NOT NULL DEFAULT '',
    -- OpenStreetMap element id when the asset was registered from a footprint.
    osm_id       BIGINT,
    -- Optional spatial context only. NOT the ownership source.
    parcel_id    UUID REFERENCES parcels(id) ON DELETE SET NULL,
    geometry     geometry(Geometry, 4326),
    metadata     JSONB NOT NULL DEFAULT '{}'::jsonb,
    status       TEXT NOT NULL DEFAULT 'active'
                 CHECK (status IN ('active', 'planned', 'demolished', 'archived')),
    created_by   TEXT NOT NULL,
    created_at   TIMESTAMPTZ NOT NULL DEFAULT now(),
    updated_at   TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_assets_geometry ON assets USING GIST (geometry);
CREATE INDEX IF NOT EXISTS idx_assets_parcel ON assets (parcel_id);
CREATE INDEX IF NOT EXISTS idx_assets_osm_id ON assets (osm_id);
-- One registered asset per OSM footprint; manual assets leave osm_id NULL.
CREATE UNIQUE INDEX IF NOT EXISTS idx_assets_osm_id_unique
    ON assets (osm_id) WHERE osm_id IS NOT NULL;

CREATE TABLE IF NOT EXISTS asset_owners (
    asset_id   UUID NOT NULL REFERENCES assets(id) ON DELETE CASCADE,
    owner      TEXT NOT NULL,
    share_bps  INTEGER NOT NULL DEFAULT 10000
               CHECK (share_bps >= 0 AND share_bps <= 10000),
    role       TEXT NOT NULL DEFAULT 'owner'
               CHECK (role IN ('owner', 'co-owner', 'manager', 'beneficiary')),
    added_by   TEXT NOT NULL,
    added_at   TIMESTAMPTZ NOT NULL DEFAULT now(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    PRIMARY KEY (asset_id, owner)
);

CREATE INDEX IF NOT EXISTS idx_asset_owners_owner ON asset_owners (owner);

COMMENT ON TABLE assets IS
    'Buildings, houses and structures. Ownership lives in asset_owners and is independent of parcel_ownership.';
COMMENT ON TABLE asset_owners IS
    'Many-to-many ownership of an asset. share_bps values for one asset must sum to <= 10000 (enforced by the API in a transaction).';
COMMENT ON COLUMN assets.parcel_id IS
    'Optional spatial context only; never used to derive or imply ownership.';
