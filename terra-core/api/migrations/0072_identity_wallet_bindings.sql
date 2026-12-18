-- 0072_identity_wallet_bindings.sql
--
-- Identity <-> wallet decoupling: an identity is owned by a `primary_admin`
-- (not an `owner`) and authorizes many wallets through `IdentityWalletBinding`
-- PDAs. Update the app-level `identities` mirror and the typed on-chain
-- `identity_accounts` mirror accordingly, and add the chain mirror for
-- `IdentityWalletBinding`.

-- App-level REST mirror (migration 0006).
ALTER TABLE identities RENAME COLUMN owner TO primary_admin;
ALTER INDEX IF EXISTS idx_identities_owner RENAME TO idx_identities_primary_admin;
ALTER TABLE identities
    ADD COLUMN IF NOT EXISTS wallet_count SMALLINT NOT NULL DEFAULT 1;

-- Guardianship revocation terminology aligned with the admin model.
ALTER TABLE guardianship_revocations RENAME COLUMN new_owner TO new_admin;
ALTER TABLE successions
    RENAME COLUMN new_owner_after_revoke TO new_admin_after_revoke;

-- Typed on-chain `Identity` chain mirror (migration 0070).
ALTER TABLE identity_accounts RENAME COLUMN owner TO primary_admin;
ALTER TABLE identity_accounts RENAME COLUMN pending_new_owner TO pending_new_admin;
ALTER TABLE identity_accounts
    ADD COLUMN IF NOT EXISTS wallet_count SMALLINT NOT NULL DEFAULT 0;

CREATE OR REPLACE FUNCTION compute_identity_account_mirror_hash()
RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
    NEW.mirror_hash := encode(digest(
        NEW.pda || '|' ||
        NEW.identity_hash || '|' ||
        NEW.primary_admin || '|' ||
        NEW.recovery || '|' ||
        NEW.parcel_count::text || '|' ||
        NEW.created_at::text || '|' ||
        NEW.updated_at::text || '|' ||
        NEW.pending_revocation::text || '|' ||
        NEW.pending_new_admin || '|' ||
        NEW.revoke_after::text || '|' ||
        NEW.pq_keyset_root || '|' ||
        NEW.pq_keyset_epoch::text || '|' ||
        NEW.wallet_count::text,
        'sha256'), 'hex');
    RETURN NEW;
END;
$$;

-- Recompute existing mirror hashes under the new row serialization.
UPDATE identity_accounts SET mirror_hash = NULL;

-- Typed chain mirror for `IdentityWalletBinding` PDAs.
CREATE TABLE IF NOT EXISTS identity_wallet_bindings (
    pda TEXT PRIMARY KEY,
    identity TEXT NOT NULL,
    admin TEXT NOT NULL,
    wallet TEXT NOT NULL,
    role SMALLINT NOT NULL,
    added_at BIGINT NOT NULL,
    expires_at BIGINT NOT NULL,
    revoked_at BIGINT NOT NULL,
    mirror_hash TEXT,
    chain_verified BOOLEAN NOT NULL DEFAULT FALSE,
    chain_slot BIGINT,
    chain_signature TEXT,
    mirrored_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    UNIQUE (identity, wallet)
);

CREATE INDEX IF NOT EXISTS idx_identity_wallet_bindings_identity
    ON identity_wallet_bindings (identity);
CREATE INDEX IF NOT EXISTS idx_identity_wallet_bindings_wallet
    ON identity_wallet_bindings (wallet);
CREATE INDEX IF NOT EXISTS idx_identity_wallet_bindings_unverified
    ON identity_wallet_bindings (chain_verified) WHERE chain_verified = FALSE;

CREATE OR REPLACE FUNCTION compute_identity_wallet_binding_mirror_hash()
RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
    NEW.mirror_hash := encode(digest(
        NEW.pda || '|' ||
        NEW.identity || '|' ||
        NEW.admin || '|' ||
        NEW.wallet || '|' ||
        NEW.role::text || '|' ||
        NEW.added_at::text || '|' ||
        NEW.expires_at::text || '|' ||
        NEW.revoked_at::text,
        'sha256'), 'hex');
    RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_identity_wallet_binding_mirror_hash
    ON identity_wallet_bindings;
CREATE TRIGGER trg_identity_wallet_binding_mirror_hash
    BEFORE INSERT OR UPDATE ON identity_wallet_bindings
    FOR EACH ROW EXECUTE FUNCTION compute_identity_wallet_binding_mirror_hash();
