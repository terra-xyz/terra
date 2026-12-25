-- 0082_document_intake_and_accuracy.sql
--
-- 1. Accuracy policy assessment persistence (RFC-013 / RFC-015 §4.1).
--    `accuracy_assessment` stores the structured separation between
--    resolution/GSD, relative accuracy, absolute accuracy and uncertainty.
--    It is a verifier-side policy assessment, never a protocol guarantee.
--    A numeric accuracy claim without an assessment/independent validation is
--    rejected by the API before insert.
--
-- 2. Secure ID-document intake (RFC-006 §1.B.6, folded from RFC-017).
--    Raw document bytes are never stored in the database or on-chain.
--    Ciphertext lives in private storage under `storage_ref`; `escrowed_key`
--    holds only the per-document key wrapped under the intake escrow key.
--    Reject/expiry purges the stored ciphertext and deletes the row (destroying
--    the wrapped key); `document_intake_audit` retains only a non-identifying
--    keyed actor pseudonym and non-identifying reason code.

-- ---------------------------------------------------------------------------
-- Accuracy assessment snapshots
-- ---------------------------------------------------------------------------
ALTER TABLE geometry_drafts
    ADD COLUMN IF NOT EXISTS accuracy_assessment JSONB;

ALTER TABLE component_packages
    ADD COLUMN IF NOT EXISTS accuracy_assessment JSONB;

COMMENT ON COLUMN geometry_drafts.accuracy_assessment IS
    'Structured RFC-013/RFC-015 §4.1 accuracy assessment (resolution, relative, absolute, uncertainty, warnings). Verifier-side policy, not a protocol guarantee.';
COMMENT ON COLUMN component_packages.accuracy_assessment IS
    'Structured RFC-015 §4.1 accuracy assessment computed on submission; numeric accuracy claims require independent validation.';

-- ---------------------------------------------------------------------------
-- Secure ID-document intake requests (encrypted quarantine)
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS document_intake_requests (
    id                        UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    uploaded_by               TEXT NOT NULL,
    content_type              TEXT NOT NULL,
    size_bytes                BIGINT NOT NULL CHECK (size_bytes > 0),
    page_count                INTEGER NOT NULL CHECK (page_count > 0),
    keyed_commitment          TEXT NOT NULL,
    storage_ref               TEXT NOT NULL,
    storage_backend           TEXT NOT NULL,
    -- Per-document AES-256-GCM key wrapped under the intake escrow key.
    -- Never unwrapped by the API process; only a sandbox boundary opens it.
    escrowed_key              BYTEA NOT NULL,
    forensic_session          TEXT NOT NULL,
    status                    TEXT NOT NULL DEFAULT 'quarantined'
                              CHECK (status IN ('quarantined', 'processed', 'confirmed')),
    scan_passed               BOOLEAN,
    scan_engine               TEXT,
    cdr_applied               BOOLEAN NOT NULL DEFAULT FALSE,
    safe_rendition_commitment TEXT,
    forensic_mark             TEXT,
    ocr_extraction            JSONB,
    ocr_commitment            TEXT,
    confirmed_by              TEXT,
    confirmed_at              TIMESTAMPTZ,
    rejection_reason          TEXT,
    expires_at                TIMESTAMPTZ NOT NULL,
    created_at                TIMESTAMPTZ NOT NULL DEFAULT now(),
    updated_at                TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_document_intake_requests_expires_at
    ON document_intake_requests (expires_at);
CREATE INDEX IF NOT EXISTS idx_document_intake_requests_status_uploader
    ON document_intake_requests (uploaded_by, status);
CREATE INDEX IF NOT EXISTS idx_document_intake_requests_commitment
    ON document_intake_requests (keyed_commitment);

COMMENT ON TABLE document_intake_requests IS
    'Private encrypted quarantine metadata for ID-document intake. Raw bytes are never stored in the DB; storage_ref points at ciphertext only.';
COMMENT ON COLUMN document_intake_requests.escrowed_key IS
    'Wrapped per-document key; destroyed with the row on reject/expiry (cryptographic erasure if storage purge is unavailable).';
COMMENT ON COLUMN document_intake_requests.ocr_extraction IS
    'OCR extraction produced only from a sandbox CDR safe rendition, pending validator confirmation.';

-- ---------------------------------------------------------------------------
-- Non-identifying document intake audit trail
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS document_intake_audit (
    id               BIGSERIAL PRIMARY KEY,
    request_id       UUID NOT NULL,
    event            TEXT NOT NULL
                     CHECK (event IN ('uploaded', 'processed', 'confirmed', 'rejected', 'expired')),
    outcome          TEXT NOT NULL,
    reason_code      TEXT,
    actor_commitment TEXT NOT NULL,
    created_at       TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_document_intake_audit_actor
    ON document_intake_audit (actor_commitment, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_document_intake_audit_request
    ON document_intake_audit (request_id);

COMMENT ON TABLE document_intake_audit IS
    'Non-identifying audit lines retained after reject/expiry purge. Contains only a keyed actor pseudonym, event, outcome and reason code.';
