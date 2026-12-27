-- 0083_reconstruction_amendment.sql
--
-- Consolidated 2026-12-26 reconstruction amendment (RFC-015 amendment,
-- RFC-013 §11, RFC-014 compute market, Book of Intents Chapter 11).
-- Additive storage only; does not duplicate component_packages or derived_jobs.

-- ---------------------------------------------------------------------------
-- 1. Component package amendment fields & constraints
-- ---------------------------------------------------------------------------

ALTER TABLE component_packages
    ADD COLUMN IF NOT EXISTS evidence_support_map JSONB,
    ADD COLUMN IF NOT EXISTS source_artifact_digest TEXT,
    ADD COLUMN IF NOT EXISTS processing_manifest_digest TEXT,
    ADD COLUMN IF NOT EXISTS processing_manifest JSONB,
    ADD COLUMN IF NOT EXISTS package_digest TEXT,
    ADD COLUMN IF NOT EXISTS asset_kind TEXT,
    ADD COLUMN IF NOT EXISTS tolerance_profile_ref TEXT,
    ADD COLUMN IF NOT EXISTS accuracy_input JSONB,
    ADD COLUMN IF NOT EXISTS validation_state_history JSONB NOT NULL DEFAULT '[]'::jsonb;

-- Provenance vocabulary expanded by the amendment: human_authored (design /
-- CAD-BIM authoring) and unknown (explicitly missing provenance).
ALTER TABLE component_packages
    DROP CONSTRAINT IF EXISTS component_packages_provenance_check;
ALTER TABLE component_packages
    ADD CONSTRAINT component_packages_provenance_check
    CHECK (provenance_classification IN (
        'imported', 'observed', 'surveyed', 'reconstructed', 'inferred',
        'manually_corrected', 'human_authored', 'unknown'
    ));

ALTER TABLE component_packages
    DROP CONSTRAINT IF EXISTS component_packages_digest_hex_check;
ALTER TABLE component_packages
    ADD CONSTRAINT component_packages_digest_hex_check
    CHECK (
        (source_artifact_digest IS NULL OR source_artifact_digest ~ '^[0-9a-f]{64}$')
        AND (processing_manifest_digest IS NULL OR processing_manifest_digest ~ '^[0-9a-f]{64}$')
        AND (package_digest IS NULL OR package_digest ~ '^[0-9a-f]{64}$')
    );

-- Three distinct digest identities must remain distinct; a source or manifest
-- digest that equals the canonical geometry digest is a conflation error.
ALTER TABLE component_packages
    DROP CONSTRAINT IF EXISTS component_packages_distinct_digests_check;
ALTER TABLE component_packages
    ADD CONSTRAINT component_packages_distinct_digests_check
    CHECK (
        (source_artifact_digest IS NULL OR source_artifact_digest <> geometry_digest)
        AND (processing_manifest_digest IS NULL OR processing_manifest_digest <> geometry_digest)
        AND (
            source_artifact_digest IS NULL
            OR processing_manifest_digest IS NULL
            OR source_artifact_digest <> processing_manifest_digest
        )
    );

ALTER TABLE component_packages
    DROP CONSTRAINT IF EXISTS component_packages_asset_kind_check;
ALTER TABLE component_packages
    ADD CONSTRAINT component_packages_asset_kind_check
    CHECK (asset_kind IS NULL OR asset_kind IN (
        'canonical_measurement', 'measurement', 'measurement_mesh',
        'measurement_point_cloud', 'presentation_only', 'splat',
        'neural_field', 'lod_visual', 'textures'
    ));

CREATE UNIQUE INDEX IF NOT EXISTS idx_component_packages_package_digest
    ON component_packages (package_digest) WHERE package_digest IS NOT NULL;
CREATE INDEX IF NOT EXISTS idx_component_packages_source_digest
    ON component_packages (source_artifact_digest) WHERE source_artifact_digest IS NOT NULL;

-- Lifecycle history for validation state transitions (predicate-checked).
CREATE TABLE IF NOT EXISTS component_validation_transitions (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    component_package_id UUID NOT NULL REFERENCES component_packages(id) ON DELETE CASCADE,
    from_state TEXT NOT NULL,
    to_state TEXT NOT NULL,
    actor TEXT,
    reason TEXT,
    created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_component_validation_transitions_package
    ON component_validation_transitions (component_package_id, created_at DESC);

-- ---------------------------------------------------------------------------
-- 2. CAD/BIM human-authored ingestion, scoped change sets & conflicts
-- ---------------------------------------------------------------------------

CREATE TABLE IF NOT EXISTS cad_bim_sources (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    component_package_id UUID REFERENCES component_packages(id) ON DELETE SET NULL,
    component_id TEXT NOT NULL,
    physical_entity_id TEXT NOT NULL,
    source_artifact_digest TEXT NOT NULL CHECK (source_artifact_digest ~ '^[0-9a-f]{64}$'),
    source_format TEXT NOT NULL,
    source_schema_version TEXT,
    authoring_tool TEXT NOT NULL,
    authoring_tool_version TEXT NOT NULL,
    units TEXT NOT NULL CHECK (units IN ('m', 'ft')),
    crs TEXT NOT NULL,
    vertical_ref TEXT,
    semantic_hierarchy JSONB NOT NULL DEFAULT '[]'::jsonb,
    semantic_relationships JSONB NOT NULL DEFAULT '[]'::jsonb,
    conversion_loss JSONB NOT NULL DEFAULT '[]'::jsonb,
    warnings JSONB NOT NULL DEFAULT '[]'::jsonb,
    dropped_properties JSONB NOT NULL DEFAULT '[]'::jsonb,
    author TEXT,
    adapter_id TEXT NOT NULL,
    adapter_version TEXT NOT NULL,
    conversion_settings JSONB NOT NULL DEFAULT '{}'::jsonb,
    global_transform JSONB,
    base_package_version TEXT,
    previous_version_id TEXT,
    submitted_by TEXT,
    created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_cad_bim_sources_component
    ON cad_bim_sources (component_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_cad_bim_sources_digest
    ON cad_bim_sources (source_artifact_digest);

CREATE TABLE IF NOT EXISTS component_change_sets (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    target_asset_id TEXT NOT NULL,
    base_package_version TEXT NOT NULL,
    added TEXT[] NOT NULL DEFAULT '{}',
    changed TEXT[] NOT NULL DEFAULT '{}',
    removed TEXT[] NOT NULL DEFAULT '{}',
    source_artifact_digest TEXT NOT NULL CHECK (source_artifact_digest ~ '^[0-9a-f]{64}$'),
    author TEXT,
    authoring_tool TEXT,
    authoring_tool_version TEXT,
    affected_dependencies TEXT[] NOT NULL DEFAULT '{}',
    current_base_version TEXT NOT NULL,
    outcome TEXT NOT NULL CHECK (outcome IN ('accepted', 'conflict_stale_base', 'invalid')),
    affected_components TEXT[] NOT NULL DEFAULT '{}',
    unchanged_components TEXT[] NOT NULL DEFAULT '{}',
    resolved_version TEXT,
    change_set JSONB NOT NULL,
    preserved_conflict JSONB,
    submitted_by TEXT,
    created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_component_change_sets_target
    ON component_change_sets (target_asset_id, created_at DESC);

CREATE TABLE IF NOT EXISTS component_conflicts (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    change_set_id UUID REFERENCES component_change_sets(id) ON DELETE SET NULL,
    target_asset_id TEXT NOT NULL,
    submitted_against TEXT NOT NULL,
    current_base_version TEXT NOT NULL,
    source_artifact_digest TEXT NOT NULL CHECK (source_artifact_digest ~ '^[0-9a-f]{64}$'),
    reason TEXT NOT NULL,
    change_set JSONB NOT NULL,
    status TEXT NOT NULL DEFAULT 'open' CHECK (status IN ('open', 'resolved', 'dismissed')),
    resolved_version TEXT,
    resolved_by TEXT,
    created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    resolved_at TIMESTAMPTZ
);

CREATE INDEX IF NOT EXISTS idx_component_conflicts_target_status
    ON component_conflicts (target_asset_id, status, created_at DESC);

-- ---------------------------------------------------------------------------
-- 3. Cost-aware compute market: offers, tasks, quotes, receipts, dedup,
--    benchmarks
-- ---------------------------------------------------------------------------

CREATE TABLE IF NOT EXISTS compute_offers (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    provider_id TEXT NOT NULL,
    capability_class TEXT NOT NULL,
    capability_classes TEXT[] NOT NULL DEFAULT '{}',
    accepted_task_profile BOOLEAN NOT NULL,
    privacy_ok BOOLEAN NOT NULL,
    acceptance_ok BOOLEAN NOT NULL,
    price BIGINT NOT NULL CHECK (price >= 0),
    expected_hours DOUBLE PRECISION NOT NULL CHECK (expected_hours > 0),
    risk DOUBLE PRECISION NOT NULL CHECK (risk >= 0 AND risk <= 1),
    sponsored BOOLEAN NOT NULL DEFAULT FALSE,
    output_profiles TEXT[] NOT NULL DEFAULT '{}',
    privacy_classes TEXT[] NOT NULL DEFAULT '{}',
    data_residency TEXT,
    active BOOLEAN NOT NULL DEFAULT TRUE,
    created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_compute_offers_capability
    ON compute_offers (capability_class, active, price);

CREATE TABLE IF NOT EXISTS reconstruction_tasks (
    task_id TEXT PRIMARY KEY,
    requirements JSONB NOT NULL,
    budget JSONB NOT NULL,
    input_digests TEXT[] NOT NULL DEFAULT '{}',
    processing_manifest_digest TEXT NOT NULL,
    dependencies TEXT[] NOT NULL DEFAULT '{}',
    status TEXT NOT NULL DEFAULT 'open'
        CHECK (status IN ('open', 'assigned', 'completed', 'deferred', 'cancelled')),
    selection JSONB,
    created_by TEXT,
    created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_reconstruction_tasks_status
    ON reconstruction_tasks (status, created_at DESC);

CREATE TABLE IF NOT EXISTS resource_quotes (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    quote_id TEXT NOT NULL UNIQUE CHECK (quote_id ~ '^[0-9a-f]{64}$'),
    task_id TEXT NOT NULL REFERENCES reconstruction_tasks(task_id) ON DELETE CASCADE,
    provider_id TEXT NOT NULL,
    capability_class TEXT NOT NULL,
    quoted_cost BIGINT NOT NULL CHECK (quoted_cost >= 0),
    max_cost BIGINT NOT NULL CHECK (max_cost >= 0 AND quoted_cost <= max_cost),
    expected_hours DOUBLE PRECISION NOT NULL CHECK (expected_hours > 0),
    risk DOUBLE PRECISION NOT NULL CHECK (risk >= 0 AND risk <= 1),
    output_profile TEXT NOT NULL,
    processing_manifest_digest TEXT NOT NULL,
    input_digests TEXT[] NOT NULL DEFAULT '{}',
    dependencies TEXT[] NOT NULL DEFAULT '{}',
    sponsored BOOLEAN NOT NULL DEFAULT FALSE,
    created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_resource_quotes_task
    ON resource_quotes (task_id, created_at DESC);

CREATE TABLE IF NOT EXISTS resource_receipts (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    quote_id TEXT NOT NULL REFERENCES resource_quotes(quote_id) ON DELETE RESTRICT,
    task_id TEXT NOT NULL,
    provider_id TEXT NOT NULL,
    quoted_cost BIGINT NOT NULL CHECK (quoted_cost >= 0),
    actual_cost BIGINT NOT NULL CHECK (actual_cost >= 0),
    cpu_time DOUBLE PRECISION,
    gpu_time DOUBLE PRECISION,
    npu_time DOUBLE PRECISION,
    memory_peak DOUBLE PRECISION,
    storage DOUBLE PRECISION,
    network DOUBLE PRECISION,
    completed_stages TEXT[] NOT NULL DEFAULT '{}',
    output_digests TEXT[] NOT NULL CHECK (cardinality(output_digests) > 0),
    processing_manifest_digest TEXT NOT NULL,
    input_digests TEXT[] NOT NULL DEFAULT '{}',
    validation_status TEXT NOT NULL,
    created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_resource_receipts_task
    ON resource_receipts (task_id, created_at DESC);

CREATE TABLE IF NOT EXISTS reconstruction_dedup (
    processing_key TEXT PRIMARY KEY CHECK (processing_key ~ '^[0-9a-f]{64}$'),
    input_digests TEXT[] NOT NULL DEFAULT '{}',
    processing_manifest_digest TEXT NOT NULL,
    dependencies TEXT[] NOT NULL DEFAULT '{}',
    output_digest TEXT NOT NULL,
    created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    last_reused_at TIMESTAMPTZ
);

CREATE TABLE IF NOT EXISTS processing_benchmarks (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    dataset TEXT NOT NULL,
    engine TEXT NOT NULL,
    engine_version TEXT NOT NULL,
    hardware_class TEXT NOT NULL,
    provider_id TEXT,
    provider_price BIGINT NOT NULL CHECK (provider_price >= 0),
    total_cost BIGINT NOT NULL CHECK (total_cost >= 0),
    accepted BOOLEAN NOT NULL,
    cost_per_accepted BIGINT,
    validation_status TEXT NOT NULL,
    output_profile TEXT NOT NULL DEFAULT '',
    quality_metrics JSONB NOT NULL DEFAULT '{}'::jsonb,
    report JSONB NOT NULL,
    created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_processing_benchmarks_engine
    ON processing_benchmarks (engine, hardware_class, created_at DESC);

-- ---------------------------------------------------------------------------
-- 4. Uncertainty-to-capture tasking
-- ---------------------------------------------------------------------------

CREATE TABLE IF NOT EXISTS reconstruction_capture_tasks (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    task_id TEXT NOT NULL UNIQUE,
    source_package_id UUID REFERENCES component_packages(id) ON DELETE SET NULL,
    source_component_id TEXT,
    region_id TEXT NOT NULL,
    priority SMALLINT NOT NULL CHECK (priority BETWEEN 1 AND 5),
    reason TEXT NOT NULL,
    current_status TEXT NOT NULL,
    current_provenance TEXT NOT NULL,
    target_profile TEXT NOT NULL,
    required_uncertainty_m DOUBLE PRECISION,
    recommended_actions JSONB NOT NULL DEFAULT '[]'::jsonb,
    acceptance_criteria JSONB NOT NULL DEFAULT '[]'::jsonb,
    status TEXT NOT NULL DEFAULT 'open'
        CHECK (status IN ('open', 'claimed', 'completed', 'cancelled')),
    created_by TEXT,
    created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_reconstruction_capture_tasks_status
    ON reconstruction_capture_tasks (status, priority, region_id);
