-- 0069_institutional_identity_mirror.sql
--
-- Sprint 073: chain mirror for `terra_identity` institutional accounts.
--
-- The API previously failed closed for `GET /institutional-identity/{hash}`
-- because no mirror existed. These tables are typed projections of the
-- `InstitutionalIdentity` and `InstitutionalSignature` PDAs, written only by
-- the indexer from decoded on-chain bytes with ADR-026 transaction provenance
-- (`chain_verified` / `chain_slot` / `chain_signature`) and a drift hash.
-- No off-chain client writes to these tables.

CREATE TABLE IF NOT EXISTS institutional_identities (
    pda TEXT PRIMARY KEY,
    identity_hash TEXT NOT NULL UNIQUE,
    name TEXT NOT NULL,
    authority_wallet TEXT NOT NULL,
    members JSONB NOT NULL DEFAULT '[]'::jsonb,
    member_count SMALLINT NOT NULL,
    required_signatures SMALLINT NOT NULL,
    status SMALLINT NOT NULL,
    created_at BIGINT NOT NULL,
    updated_at BIGINT NOT NULL,
    mirror_hash TEXT,
    chain_verified BOOLEAN NOT NULL DEFAULT FALSE,
    chain_slot BIGINT,
    chain_signature TEXT,
    mirrored_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_institutional_identities_unverified
    ON institutional_identities (chain_verified) WHERE chain_verified = FALSE;

CREATE OR REPLACE FUNCTION compute_institutional_identity_mirror_hash()
RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
    NEW.mirror_hash := encode(digest(
        NEW.pda || '|' ||
        NEW.identity_hash || '|' ||
        NEW.name || '|' ||
        NEW.authority_wallet || '|' ||
        coalesce(NEW.members::text, '[]') || '|' ||
        NEW.member_count::text || '|' ||
        NEW.required_signatures::text || '|' ||
        NEW.status::text || '|' ||
        NEW.created_at::text || '|' ||
        NEW.updated_at::text,
        'sha256'), 'hex');
    RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_institutional_identity_mirror_hash
    ON institutional_identities;
CREATE TRIGGER trg_institutional_identity_mirror_hash
    BEFORE INSERT OR UPDATE ON institutional_identities
    FOR EACH ROW EXECUTE FUNCTION compute_institutional_identity_mirror_hash();

CREATE TABLE IF NOT EXISTS institutional_signatures (
    pda TEXT PRIMARY KEY,
    institutional_identity TEXT NOT NULL,
    action_hash TEXT NOT NULL,
    signer_wallets JSONB NOT NULL DEFAULT '[]'::jsonb,
    signer_count SMALLINT NOT NULL,
    signed_at BIGINT NOT NULL,
    mirror_hash TEXT,
    chain_verified BOOLEAN NOT NULL DEFAULT FALSE,
    chain_slot BIGINT,
    chain_signature TEXT,
    mirrored_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    UNIQUE (institutional_identity, action_hash)
);

CREATE INDEX IF NOT EXISTS idx_institutional_signatures_action
    ON institutional_signatures (action_hash);
CREATE INDEX IF NOT EXISTS idx_institutional_signatures_unverified
    ON institutional_signatures (chain_verified) WHERE chain_verified = FALSE;

CREATE OR REPLACE FUNCTION compute_institutional_signature_mirror_hash()
RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
    NEW.mirror_hash := encode(digest(
        NEW.pda || '|' ||
        NEW.institutional_identity || '|' ||
        NEW.action_hash || '|' ||
        coalesce(NEW.signer_wallets::text, '[]') || '|' ||
        NEW.signer_count::text || '|' ||
        NEW.signed_at::text,
        'sha256'), 'hex');
    RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_institutional_signature_mirror_hash
    ON institutional_signatures;
CREATE TRIGGER trg_institutional_signature_mirror_hash
    BEFORE INSERT OR UPDATE ON institutional_signatures
    FOR EACH ROW EXECUTE FUNCTION compute_institutional_signature_mirror_hash();
