-- 0070_identity_accounts_mirror.sql
--
-- Sprint 075: typed chain mirrors for the remaining `terra_identity` account
-- types: `Identity`, `PqRotation`, and `Succession`.
--
-- These are distinct from the app-level `identities`/`successions` tables
-- (migration 0006): those are writable REST mirrors, while these tables are
-- written only by the indexer from decoded on-chain bytes with ADR-026
-- transaction provenance (`chain_verified` / `chain_slot` / `chain_signature`)
-- and a trigger-computed drift hash.

CREATE TABLE IF NOT EXISTS identity_accounts (
    pda TEXT PRIMARY KEY,
    identity_hash TEXT NOT NULL UNIQUE,
    owner TEXT NOT NULL,
    recovery TEXT NOT NULL,
    parcel_count INTEGER NOT NULL,
    created_at BIGINT NOT NULL,
    updated_at BIGINT NOT NULL,
    pending_revocation BOOLEAN NOT NULL,
    pending_new_owner TEXT NOT NULL,
    revoke_after BIGINT NOT NULL,
    pq_keyset_root TEXT NOT NULL,
    pq_keyset_epoch BIGINT NOT NULL,
    mirror_hash TEXT,
    chain_verified BOOLEAN NOT NULL DEFAULT FALSE,
    chain_slot BIGINT,
    chain_signature TEXT,
    mirrored_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_identity_accounts_unverified
    ON identity_accounts (chain_verified) WHERE chain_verified = FALSE;

CREATE OR REPLACE FUNCTION compute_identity_account_mirror_hash()
RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
    NEW.mirror_hash := encode(digest(
        NEW.pda || '|' ||
        NEW.identity_hash || '|' ||
        NEW.owner || '|' ||
        NEW.recovery || '|' ||
        NEW.parcel_count::text || '|' ||
        NEW.created_at::text || '|' ||
        NEW.updated_at::text || '|' ||
        NEW.pending_revocation::text || '|' ||
        NEW.pending_new_owner || '|' ||
        NEW.revoke_after::text || '|' ||
        NEW.pq_keyset_root || '|' ||
        NEW.pq_keyset_epoch::text,
        'sha256'), 'hex');
    RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_identity_account_mirror_hash
    ON identity_accounts;
CREATE TRIGGER trg_identity_account_mirror_hash
    BEFORE INSERT OR UPDATE ON identity_accounts
    FOR EACH ROW EXECUTE FUNCTION compute_identity_account_mirror_hash();

CREATE TABLE IF NOT EXISTS pq_rotations (
    pda TEXT PRIMARY KEY,
    identity TEXT NOT NULL UNIQUE,
    new_root TEXT NOT NULL,
    new_epoch BIGINT NOT NULL,
    requested_at BIGINT NOT NULL,
    effective_at BIGINT NOT NULL,
    requested_by TEXT NOT NULL,
    mirror_hash TEXT,
    chain_verified BOOLEAN NOT NULL DEFAULT FALSE,
    chain_slot BIGINT,
    chain_signature TEXT,
    mirrored_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_pq_rotations_unverified
    ON pq_rotations (chain_verified) WHERE chain_verified = FALSE;

CREATE OR REPLACE FUNCTION compute_pq_rotation_mirror_hash()
RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
    NEW.mirror_hash := encode(digest(
        NEW.pda || '|' ||
        NEW.identity || '|' ||
        NEW.new_root || '|' ||
        NEW.new_epoch::text || '|' ||
        NEW.requested_at::text || '|' ||
        NEW.effective_at::text || '|' ||
        NEW.requested_by,
        'sha256'), 'hex');
    RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_pq_rotation_mirror_hash
    ON pq_rotations;
CREATE TRIGGER trg_pq_rotation_mirror_hash
    BEFORE INSERT OR UPDATE ON pq_rotations
    FOR EACH ROW EXECUTE FUNCTION compute_pq_rotation_mirror_hash();

CREATE TABLE IF NOT EXISTS succession_accounts (
    pda TEXT PRIMARY KEY,
    identity TEXT NOT NULL,
    successor TEXT NOT NULL,
    kind SMALLINT NOT NULL,
    requested_at BIGINT NOT NULL,
    effective_at BIGINT NOT NULL,
    grace_secs BIGINT NOT NULL,
    required SMALLINT NOT NULL,
    validations_count SMALLINT NOT NULL,
    validators JSONB NOT NULL DEFAULT '[]'::jsonb,
    endorsers JSONB NOT NULL DEFAULT '[]'::jsonb,
    endorsers_count SMALLINT NOT NULL,
    mirror_hash TEXT,
    chain_verified BOOLEAN NOT NULL DEFAULT FALSE,
    chain_slot BIGINT,
    chain_signature TEXT,
    mirrored_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    UNIQUE (identity, successor)
);

CREATE INDEX IF NOT EXISTS idx_succession_accounts_identity
    ON succession_accounts (identity);
CREATE INDEX IF NOT EXISTS idx_succession_accounts_unverified
    ON succession_accounts (chain_verified) WHERE chain_verified = FALSE;

CREATE OR REPLACE FUNCTION compute_succession_account_mirror_hash()
RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
    NEW.mirror_hash := encode(digest(
        NEW.pda || '|' ||
        NEW.identity || '|' ||
        NEW.successor || '|' ||
        NEW.kind::text || '|' ||
        NEW.requested_at::text || '|' ||
        NEW.effective_at::text || '|' ||
        NEW.grace_secs::text || '|' ||
        NEW.required::text || '|' ||
        NEW.validations_count::text || '|' ||
        coalesce(NEW.validators::text, '[]') || '|' ||
        coalesce(NEW.endorsers::text, '[]') || '|' ||
        NEW.endorsers_count::text,
        'sha256'), 'hex');
    RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_succession_account_mirror_hash
    ON succession_accounts;
CREATE TRIGGER trg_succession_account_mirror_hash
    BEFORE INSERT OR UPDATE ON succession_accounts
    FOR EACH ROW EXECUTE FUNCTION compute_succession_account_mirror_hash();
