-- 0062_signed_manifests_pq.sql
--
-- ADR-030 (Proposed, candidate) / Sprint 064 Phase 1: storage for
-- `terra.manifest.pq.v2` envelopes.
--
-- This migration is ADDITIVE and currently UNUSED: no application code reads or
-- writes this table yet. It exists so the storage shape can be reviewed with
-- the migration plan. The v1 `signed_manifests` table (migration 0044) is
-- untouched and remains authoritative; v2 envelopes are new rows in a separate
-- table (ADR-030 §6 coexistence, not migration-by-rewrite).
--
-- Trust rules for the future writers:
--   * `verified_at` is NULL until the API has verified the envelope with
--     `terra-crypto` AND checked that `keyset_root`/`keyset_epoch` match the
--     on-chain `Identity` commitment AND that `publisher_public_key` is a leaf
--     of `keyset_root`.
--   * `content_address` is SHA-256 of the same canonical payload bytes used by
--     v1 (`ManifestPayload::to_bytes()`), so identity/discovery keys are stable.
--   * `payload_digest` is SHA3-384 of those bytes, used only in the signature
--     input. SHA-256 content addresses are never replaced.
--   * `signature` is hex of an ML-DSA/SLH-DSA signature (2.4 KB–30 KB); this is
--     off-chain storage, never a Solana transaction.

CREATE TABLE IF NOT EXISTS signed_manifests_pq (
    content_address      TEXT        NOT NULL
        CHECK (content_address LIKE 'sha256:%'),
    keyset_root          TEXT        NOT NULL
        CHECK (length(keyset_root) = 64),
    algorithm_id         SMALLINT    NOT NULL
        CHECK (algorithm_id BETWEEN 0 AND 255),
    keyset_epoch         BIGINT      NOT NULL
        CHECK (keyset_epoch >= 0),
    region_id            TEXT        NOT NULL,
    region_name          TEXT        NOT NULL,
    version              BIGINT      NOT NULL
        CHECK (version > 0),
    region_cell          TEXT        NOT NULL,
    payload_digest       TEXT        NOT NULL
        CHECK (length(payload_digest) = 96),
    publisher_public_key TEXT        NOT NULL,
    signature            TEXT        NOT NULL,
    envelope             JSONB       NOT NULL
        CHECK (envelope ->> 'schema' = 'terra.manifest.pq.v2'),
    -- Set only after full verification; NULL means stored-but-untrusted.
    verified_at          TIMESTAMPTZ,
    created_at           TIMESTAMPTZ NOT NULL DEFAULT now(),
    PRIMARY KEY (content_address, keyset_root)
);

CREATE INDEX IF NOT EXISTS signed_manifests_pq_region_version_idx
    ON signed_manifests_pq (region_id, version DESC);

CREATE INDEX IF NOT EXISTS signed_manifests_pq_cell_idx
    ON signed_manifests_pq (region_cell);

CREATE INDEX IF NOT EXISTS signed_manifests_pq_keyset_idx
    ON signed_manifests_pq (keyset_root, keyset_epoch DESC);

CREATE INDEX IF NOT EXISTS signed_manifests_pq_unverified_idx
    ON signed_manifests_pq (created_at) WHERE verified_at IS NULL;
