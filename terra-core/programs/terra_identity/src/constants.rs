// ---------------------------------------------------------------------------
// Succession kind constants
// ---------------------------------------------------------------------------

pub mod succession_kind {
    pub const SUCCESSOR: u8 = 0;
    pub const RECOVERY: u8 = 1;
    pub const TRANSFER: u8 = 2;
    pub const GUARDIANSHIP: u8 = 3;
    pub const COURT_APPOINTED_GUARDIAN: u8 = 4;
    pub const MAX: u8 = COURT_APPOINTED_GUARDIAN;
}

// ---------------------------------------------------------------------------
// Grace period constants
// ---------------------------------------------------------------------------

pub const MIN_SUCCESSION_GRACE_SECS: i64 = 7 * 24 * 3600;
pub const MAX_SUCCESSION_GRACE_SECS: i64 = 180 * 24 * 3600;
pub const DEFAULT_SUCCESSION_GRACE_SECS: i64 = 30 * 24 * 3600;
pub const MIN_SUCCESSION_VALIDATIONS: u8 = 1;

// ---------------------------------------------------------------------------
// Guardianship constants (RFC-010)
// ---------------------------------------------------------------------------

pub const MIN_GUARDIANSHIP_GRACE_SECS: i64 = 90 * 24 * 3600;
pub const DEFAULT_GUARDIANSHIP_GRACE_SECS: i64 = 180 * 24 * 3600;
pub const MIN_GUARDIANSHIP_VALIDATIONS: u8 = 3;
pub const GUARDIANSHIP_REVOKE_TIMELOCK_SECS: i64 = 48 * 3600;
pub const MAX_VALIDATORS: usize = 8;

/// Maximum scope-notes length for court guardianship.
pub const MAX_SCOPE_NOTES_LEN: usize = 128;

// ---------------------------------------------------------------------------
// Post-quantum keyset rotation (ADR-030 Phase 2)
// ---------------------------------------------------------------------------

/// Timelock between `request_pq_rotation` and `apply_pq_rotation` (72 h).
/// Protects against a compromised classical owner key silently swapping the
/// committed PQ keyset root: monitors have 72 h to cancel via recovery.
pub const PQ_ROTATION_DELAY_SECS: i64 = 72 * 3600;

// ---------------------------------------------------------------------------
// Personhood / nullifier credentials (MVP)
// ---------------------------------------------------------------------------

/// Maximum issuer display name length (UTF-8 bytes).
pub const MAX_PERSONHOOD_ISSUER_NAME_LEN: usize = 64;

/// Issuer allowlist status values.
pub mod personhood_issuer_status {
    pub const ACTIVE: u8 = 0;
    pub const SUSPENDED: u8 = 1;
    pub const REVOKED: u8 = 2;
    pub const MAX: u8 = REVOKED;
}
