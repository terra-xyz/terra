use anchor_lang::prelude::*;

use super::constants::{MAX_PERSONHOOD_ISSUER_NAME_LEN, MAX_VALIDATORS};

// ---------------------------------------------------------------------------
// Account types
// ---------------------------------------------------------------------------

#[account]
#[derive(InitSpace)]
pub struct Identity {
    pub identity_hash: [u8; 32],
    pub owner: Pubkey,
    pub recovery: Pubkey,
    pub parcel_count: u16,
    pub created_at: i64,
    pub updated_at: i64,
    pub pending_revocation: bool,
    pub pending_new_owner: Pubkey,
    pub revoke_after: i64,
    /// 32-byte Merkle root over the identity's multi-scheme PQ keyset.
    /// On-chain commitment; full public keys live off-chain in signed manifests.
    pub pq_keyset_root: [u8; 32],
    /// Monotonic rotation counter for the PQ keyset.
    pub pq_keyset_epoch: u64,
}

/// Temporary PDA holding a pending timelocked PQ keyset rotation (ADR-030
/// Phase 2). Created by `request_pq_rotation`, closed by
/// `apply_pq_rotation` (after `effective_at`) or `cancel_pq_rotation`;
/// rent is refunded to the closer, so the steady-state cost is only the
/// +40 B on `Identity`.
///
/// PDA: `["pq_rotation", identity.key()]`.
#[account]
#[derive(InitSpace)]
pub struct PqRotation {
    /// The `Identity` PDA this rotation applies to.
    pub identity: Pubkey,
    /// Committed Merkle root over the new PQ keyset.
    pub new_root: [u8; 32],
    /// Must equal `Identity.pq_keyset_epoch + 1` at request time.
    pub new_epoch: u64,
    pub requested_at: i64,
    /// `requested_at + PQ_ROTATION_DELAY_SECS`; apply is rejected before.
    pub effective_at: i64,
    pub requested_by: Pubkey,
}

#[account]
#[derive(InitSpace)]
pub struct Succession {
    pub identity: Pubkey,
    pub successor: Pubkey,
    pub kind: u8,
    pub requested_at: i64,
    pub effective_at: i64,
    pub grace_secs: i64,
    pub required: u8,
    pub validations_count: u8,
    pub validators: [Pubkey; MAX_VALIDATORS],
    /// Tracks which validators have endorsed. Each validator can endorse at most once.
    pub endorsers: [Pubkey; MAX_VALIDATORS],
    pub endorsers_count: u8,
}

/// Institutional identity — represents a government agency, company, or
/// other organisation that interacts with the protocol through an
/// authorized member set rather than a single individual wallet.
///
/// PDA: `["institutional_identity", name.as_bytes()]`.
#[account]
#[derive(InitSpace)]
pub struct InstitutionalIdentity {
    /// Human-readable institution name (e.g. "Ministry of Lands").
    #[max_len(128)]
    pub name: String,
    /// Hash of the institutional credential / charter document.
    pub identity_hash: [u8; 32],
    /// Primary authority wallet — can add/remove members and rotate status.
    pub authority_wallet: Pubkey,
    /// Authorized member wallets (default-padded slots; zero = empty).
    pub members: [Pubkey; MAX_VALIDATORS],
    /// Number of non-default members.
    pub member_count: u8,
    /// Threshold of distinct member signatures required for an institutional action.
    pub required_signatures: u8,
    /// ACTIVE, SUSPENDED, REVOKED.
    pub status: u8,
    pub created_at: i64,
    pub updated_at: i64,
}

/// Record of institutional signatures on a specific action. One account
/// per (institutional_identity, action_hash) accumulates member signatures
/// until the threshold is met.
///
/// PDA: `["institutional_signature", institutional_identity.key(), action_hash]`.
#[account]
#[derive(InitSpace)]
pub struct InstitutionalSignature {
    /// The institutional identity that authorized the signature.
    pub institutional_identity: Pubkey,
    /// Hash of the action / payload that was signed.
    pub action_hash: [u8; 32],
    /// Member wallets that have signed (default-padded slots; zero = empty).
    pub signer_wallets: [Pubkey; MAX_VALIDATORS],
    /// Number of distinct members that have signed.
    pub signer_count: u8,
    /// Unix timestamp when the last signature was recorded.
    pub signed_at: i64,
}

/// Allowlist registry for personhood credential issuers (MVP).
///
/// PDA: `["personhood_registry"]`.
/// The admin bootstraps pilot issuers (e.g. universities/notaries). The
/// registry is intentionally separate from `Identity` so existing identity
/// accounts need no migration.
#[account]
#[derive(InitSpace)]
pub struct PersonhoodRegistry {
    pub admin: Pubkey,
    pub issuer_count: u16,
    pub created_at: i64,
    pub updated_at: i64,
}

/// Trusted personhood issuer authority (wallet allowed to attest).
///
/// PDA: `["personhood_issuer", issuer]`.
#[account]
#[derive(InitSpace)]
pub struct PersonhoodIssuer {
    /// Issuer signing wallet.
    pub issuer: Pubkey,
    /// Human-readable institution / issuer name.
    #[max_len(MAX_PERSONHOOD_ISSUER_NAME_LEN)]
    pub name: String,
    /// ISO 3166-1 alpha-2 jurisdiction or `[0,0]` for global.
    pub jurisdiction: [u8; 2],
    /// 0 = active, 1 = suspended, 2 = revoked.
    pub status: u8,
    /// Number of identities this issuer has attested.
    pub attestation_count: u32,
    pub created_at: i64,
    pub updated_at: i64,
}

/// One active (or revoked) personhood credential per identity.
///
/// PDA: `["personhood_attestation", identity]`.
/// Stores only hashes and the pseudonymous nullifier — no PII or biometrics.
#[account]
#[derive(InitSpace)]
pub struct PersonhoodAttestation {
    pub identity: Pubkey,
    pub issuer: Pubkey,
    pub nullifier: [u8; 32],
    pub credential_hash: [u8; 32],
    pub issued_at: i64,
    /// 0 = no expiry.
    pub expires_at: i64,
    /// 0 = active; non-zero = revoked unix timestamp.
    pub revoked_at: i64,
    pub created_at: i64,
    pub updated_at: i64,
}

/// Global nullifier binding: one personhood credential per nullifier.
///
/// PDA: `["personhood_nullifier", nullifier]`.
/// Remains bound to its identity after revocation to prevent re-registering
/// the same person under a second identity with the same nullifier.
#[account]
#[derive(InitSpace)]
pub struct PersonhoodNullifier {
    pub nullifier: [u8; 32],
    pub identity: Pubkey,
    pub issuer: Pubkey,
    pub created_at: i64,
}
