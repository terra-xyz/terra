-- 0065_identity_pq_keyset_mirror.sql
--
-- Sprint 069 (ADR-030 Phase 2): API mirror of the on-chain PQ keyset
-- commitment on the terra_identity `Identity` account
-- (`pq_keyset_root` + `pq_keyset_epoch`, appended fields).
--
-- The on-chain account remains the source of truth. These columns mirror
-- what the wallet reports via POST /identities/{wallet}/pq-rotation and
-- let the PQ manifest store pin `signed_manifests_pq.verified_at`:
-- a stored v2 envelope is marked verified only when its keyset_root /
-- keyset_epoch match this mirror AND the publisher public key is a leaf
-- of the envelope keyset. Root '' = unbound (epoch 0), never a match
-- for a real envelope root.
--
-- Consistent with the existing identities mirror pattern (migration
-- 0006): rows are written by API routes, not by the chain indexer.

ALTER TABLE identities
    ADD COLUMN IF NOT EXISTS pq_keyset_root  TEXT   NOT NULL DEFAULT '',
    ADD COLUMN IF NOT EXISTS pq_keyset_epoch BIGINT NOT NULL DEFAULT 0;

CREATE INDEX IF NOT EXISTS idx_identities_pq_root
    ON identities (pq_keyset_root) WHERE pq_keyset_root <> '';
