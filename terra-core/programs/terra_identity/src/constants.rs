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

/// Maximum active wallets bound to one identity (primary admin + delegates).
pub const MAX_IDENTITY_WALLETS: u8 = 16;

/// Maximum scope-notes length for court guardianship.
pub const MAX_SCOPE_NOTES_LEN: usize = 128;

// ---------------------------------------------------------------------------
// Identity wallet bindings (one person, many wallets)
// ---------------------------------------------------------------------------

/// Binding roles. Lower value = higher privilege, so a role satisfies any
/// requirement at or above its own number.
pub mod wallet_role {
    /// Root authority: add/revoke bindings, succession, PQ rotation.
    pub const PRIMARY_ADMIN: u8 = 0;
    /// May sign personhood co-attestations and MHE relationship edges.
    pub const OPERATOR: u8 = 1;
    /// Presentation/verification only; cannot sign state changes.
    pub const READ_ONLY: u8 = 2;
    pub const MAX: u8 = READ_ONLY;
}

// ---------------------------------------------------------------------------
// Post-quantum keyset rotation (ADR-030 Phase 2)
// ---------------------------------------------------------------------------

/// Timelock between `request_pq_rotation` and `apply_pq_rotation` (72 h).
/// Protects against a compromised classical primary-admin key silently swapping the
/// committed PQ keyset root: monitors have 72 h to cancel via recovery.
pub const PQ_ROTATION_DELAY_SECS: i64 = 72 * 3600;

// ---------------------------------------------------------------------------
// Institutional member PQ key rotation (Q-039)
// ---------------------------------------------------------------------------

/// Timelock for institutional member PQ-key rotation. Reuses the identity
/// admin-transfer timelock constant (72 h) so policy stays consistent.
pub const MEMBER_PQ_ROTATION_DELAY_SECS: i64 = PERSONHOOD_ADMIN_TRANSFER_DELAY_SECS;

/// Member PQ key lifecycle status. Suspension is non-terminal: a suspended
/// key cannot authorise new attestations but its historical signatures remain
/// verifiable and the key can be reinstated until rotated.
pub mod member_pq_status {
    pub const ACTIVE: u8 = 0;
    pub const SUSPENDED: u8 = 1;
    pub const MAX: u8 = SUSPENDED;
}

/// Append-only rotation record status.
pub mod member_pq_rotation_status {
    pub const PENDING: u8 = 0;
    pub const ACTIVATED: u8 = 1;
    pub const CANCELLED: u8 = 2;
    pub const MAX: u8 = CANCELLED;
}

/// Reason codes for institutional member PQ-key rotation / suspension.
pub mod member_pq_reason {
    pub const COMPROMISED: u8 = 0;
    pub const SCHEDULED: u8 = 1;
    pub const EXPIRED: u8 = 2;
    pub const ALGORITHM_MIGRATION: u8 = 3;
    pub const OTHER: u8 = 4;
    pub const MAX: u8 = OTHER;
}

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

// ---------------------------------------------------------------------------
// Personhood / MHE (RFC-006)
// ---------------------------------------------------------------------------

/// Timelock for personhood registry admin transfers (72 h).
pub const PERSONHOOD_ADMIN_TRANSFER_DELAY_SECS: i64 = 72 * 3600;
/// Relationship/issuance epoch length (30 days; Duniter-style epoch cap).
pub const PERSONHOOD_EPOCH_SECS: i64 = 30 * 24 * 3600;

/// Defaults for the admin-configurable MHE relationship parameters.
pub const DEFAULT_MAX_INTRODUCTIONS_PER_EPOCH: u16 = 16;
pub const DEFAULT_MAX_ENDORSEMENTS_PER_EPOCH: u16 = 32;
pub const DEFAULT_MAX_VERIFICATIONS_PER_EPOCH: u16 = 32;
pub const MAX_RELATIONSHIP_AGE_SECS: i64 = 2 * 365 * 24 * 3600;
pub const DEFAULT_RELATIONSHIP_EXPIRY_SECS: i64 = 2 * 365 * 24 * 3600;
pub const MIN_RELATIONSHIP_EXPIRY_SECS: i64 = 7 * 24 * 3600;
pub const MAX_MHE_EPOCH_CAP: u16 = 1000;

/// MHE distinct, non-interchangeable signed actions.
pub mod relationship_action {
    pub const INTRODUCTION: u8 = 0;
    pub const ENDORSEMENT: u8 = 1;
    pub const VERIFICATION: u8 = 2;
    pub const MAX: u8 = VERIFICATION;
}

// ---------------------------------------------------------------------------
// Private Agreements
// ---------------------------------------------------------------------------

/// Private agreement lifecycle status.
pub mod private_agreement_status {
    pub const PROPOSED: u8 = 0;
    pub const ACCEPTED: u8 = 1;
    pub const REVOKED: u8 = 2;
    pub const EXECUTED: u8 = 3;
    pub const MAX: u8 = EXECUTED;
}

/// Maximum scope-notes length for a private agreement.
pub const MAX_PRIVATE_AGREEMENT_NOTES_LEN: usize = 128;
