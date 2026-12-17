-- RFC-006 Rev. B: generic provenance mirror for new terra_identity accounts
-- (personhood v2 scoped credentials, MHE relationship edges, parameters,
-- admin transfer, and legacy Sprint 088 accounts) + offline sync queue.

CREATE TABLE IF NOT EXISTS identity_personhood_accounts (
    pda TEXT PRIMARY KEY,
    account_type TEXT NOT NULL,
    discriminator TEXT NOT NULL,
    data BYTEA NOT NULL,
    chain_verified BOOLEAN NOT NULL DEFAULT FALSE,
    chain_slot BIGINT,
    chain_signature TEXT,
    mirrored_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_identity_personhood_accounts_type
    ON identity_personhood_accounts (account_type);

CREATE TABLE IF NOT EXISTS offline_sync_queue (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    wallet TEXT NOT NULL,
    kind TEXT NOT NULL CHECK (kind IN ('personhood', 'evidence', 'endorsement')),
    nonce_hex TEXT NOT NULL,
    device_counter BIGINT NOT NULL DEFAULT 0,
    timestamp BIGINT NOT NULL,
    payload JSONB NOT NULL,
    bundle_hash TEXT NOT NULL,
    status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'anchored', 'conflict')),
    conflict_reason TEXT,
    received_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    processed_at TIMESTAMPTZ
);

CREATE INDEX IF NOT EXISTS idx_offline_sync_queue_wallet
    ON offline_sync_queue (wallet, received_at DESC);

CREATE UNIQUE INDEX IF NOT EXISTS idx_offline_sync_queue_pending_nonce
    ON offline_sync_queue (wallet, kind, nonce_hex)
    WHERE status = 'pending';
