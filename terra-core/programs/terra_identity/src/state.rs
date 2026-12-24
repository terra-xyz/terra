use anchor_lang::prelude::*;

use super::constants::{MAX_PERSONHOOD_ISSUER_NAME_LEN, MAX_VALIDATORS};

// ---------------------------------------------------------------------------
// Account types
// ---------------------------------------------------------------------------

#[account]
#[derive(InitSpace)]
pub struct Identity {
    pub identity_hash: [u8; 32],
    /// The root authority wallet. Additional wallets act through
    /// `IdentityWalletBinding`; this wallet is the one that can add or revoke
    /// bindings and rotate the root authority (succession/guardianship).
    pub primary_admin: Pubkey,
    pub recovery: Pubkey,
    pub parcel_count: u16,
    pub created_at: i64,
    pub updated_at: i64,
    pub pending_revocation: bool,
    pub pending_new_admin: Pubkey,
    pub revoke_after: i64,
    /// 32-byte Merkle root over the identity's multi-scheme PQ keyset.
    /// On-chain commitment; full public keys live off-chain in signed manifests.
    pub pq_keyset_root: [u8; 32],
    /// Monotonic rotation counter for the PQ keyset.
    pub pq_keyset_epoch: u64,
    /// Number of active `IdentityWalletBinding` accounts (the primary admin
    /// binding counts as one). Bounded by `MAX_IDENTITY_WALLETS`.
    pub wallet_count: u8,
}

/// Authorization record linking a wallet to an identity. One person can hold
/// many wallets without fragmenting identity, credentials, reputation or
/// parcel history.
///
/// PDA: `["identity_wallet_binding", identity, wallet]`.
#[account]
#[derive(InitSpace)]
pub struct IdentityWalletBinding {
    /// Canonical `Identity` PDA this wallet acts for.
    pub identity: Pubkey,
    /// Primary admin in force when this binding was granted. Rotating the
    /// primary admin (succession/guardianship) invalidates every older
    /// delegated binding; the new admin re-grants them explicitly.
    pub admin: Pubkey,
    /// Authorized wallet.
    pub wallet: Pubkey,
    /// 0 = primary admin, 1 = operator (may sign protocol actions),
    /// 2 = read-only (presentation/verification only).
    pub role: u8,
    pub added_at: i64,
    /// 0 = no expiry; otherwise a session-key expiry (unix seconds).
    pub expires_at: i64,
    /// 0 = active; non-zero = revoked unix timestamp.
    pub revoked_at: i64,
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

/// Per-member PQ public key commitment for institutional identity members.
/// Enables key rotation without removing/re-adding the member (Q-039).
///
/// Only the SHA-256 of the member's ML-DSA public key lives on-chain
/// (`algorithm_id || key_hash`); full public keys and historical keys live in
/// the API/mirror so the 1,232-byte Solana transaction limit is never exceeded.
///
/// PDA: `["member_pq_key", institutional_identity, member_wallet]`.
#[account]
#[derive(InitSpace)]
pub struct MemberPqKey {
    /// The institutional identity this member belongs to.
    pub institutional_identity: Pubkey,
    /// The member wallet whose PQ key this is.
    pub member_wallet: Pubkey,
    /// ML-DSA algorithm id (`1` = 44, `2` = 65, `3` = 87).
    pub algorithm_id: u8,
    /// SHA-256 of the canonical ML-DSA public key bytes.
    pub key_hash: [u8; 32],
    /// Key version — incremented on every activation. Signatures reference
    /// the version that created them so old signatures remain verifiable.
    pub key_version: u64,
    /// `member_pq_status::{ACTIVE,SUSPENDED}`. Suspension is non-terminal.
    pub status: u8,
    /// New key hash of the single pending two-party rotation, or zero.
    pub pending_rotation: [u8; 32],
    /// Unix timestamp when the current key was suspended (0 while active).
    pub suspended_at: i64,
    pub created_at: i64,
    pub updated_at: i64,
}

/// Append-only audit record for one two-party member PQ-key rotation (Q-039).
///
/// Created by `rotate_member_pq_key` (institution authority) and never
/// closed. It records old/new key hashes, initiator, reason code, timelock,
/// member proof-of-possession consent digest, and activation status so old
/// keys remain non-repudiably linked to their successor forever.
///
/// PDA: `["member_pq_key_rotation", institutional_identity, member, new_key_hash]`.
#[account]
#[derive(InitSpace)]
pub struct MemberPqKeyRotation {
    pub institutional_identity: Pubkey,
    pub member_wallet: Pubkey,
    pub previous_key_hash: [u8; 32],
    pub new_key_hash: [u8; 32],
    pub previous_key_version: u64,
    pub new_key_version: u64,
    /// Algorithm id of the replacement key.
    pub algorithm_id: u8,
    /// `member_pq_reason::*`.
    pub reason_code: u8,
    /// Institution authority wallet that initiated the rotation.
    pub requested_by: Pubkey,
    pub requested_at: i64,
    /// `requested_at + MEMBER_PQ_ROTATION_DELAY_SECS` (72 h).
    pub effective_at: i64,
    /// SHA-256 digest of the member's new-key ML-DSA proof-of-possession
    /// signature over the rotation consent message. Zero until consented.
    pub consent_digest: [u8; 32],
    /// Member wallet that co-signed consent (default until consented).
    pub consented_by: Pubkey,
    pub consented_at: i64,
    /// Unix timestamp of activation (0 until applied).
    pub applied_at: i64,
    /// Unix timestamp of cancellation (0 unless cancelled).
    pub cancelled_at: i64,
    /// `member_pq_rotation_status::{PENDING,ACTIVATED,CANCELLED}`.
    pub status: u8,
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

/// Sprint 088 legacy personhood accounts (global nullifier) remain readable
/// on-chain as legacy domain `d0`; new attestations use
/// `ScopedPersonhoodAttestation` + `ScopedNullifier` below.
#[account]
#[derive(InitSpace)]
pub struct ScopedPersonhoodAttestation {
    pub identity: Pubkey,
    pub issuer: Pubkey,
    pub domain: [u8; 32],
    pub scope: [u8; 32],
    pub nullifier: [u8; 32],
    pub credential_hash: [u8; 32],
    pub issued_at: i64,
    pub expires_at: i64,
    pub revoked_at: i64,
    pub created_at: i64,
    pub updated_at: i64,
}

/// Scoped nullifier first-use PDA: `["nullifier", domain, scope, nullifier]`.
/// Correlation-resistant: no single global public identifier.
#[account]
#[derive(InitSpace)]
pub struct ScopedNullifier {
    pub domain: [u8; 32],
    pub scope: [u8; 32],
    pub nullifier: [u8; 32],
    pub identity: Pubkey,
    pub issuer: Pubkey,
    pub created_at: i64,
}

/// Pending timelocked personhood admin transfer (72 h).
/// PDA: `["personhood_admin_transfer"]`.
#[account]
#[derive(InitSpace)]
pub struct PersonhoodAdminTransfer {
    pub new_admin: Pubkey,
    pub requested_by: Pubkey,
    pub requested_at: i64,
    pub effective_at: i64,
}

/// Admin-configurable MHE parameters (bounded; never identity freezing).
/// PDA: `["personhood_parameters"]`.
#[account]
#[derive(InitSpace)]
pub struct PersonhoodParameters {
    pub max_introductions_per_epoch: u16,
    pub max_endorsements_per_epoch: u16,
    pub max_verifications_per_epoch: u16,
    pub max_relationship_age_secs: i64,
    pub default_relationship_expiry_secs: i64,
    pub updated_at: i64,
}

/// MHE signed relationship action (Introduction / Endorsement / Verification).
/// PDA: `["relationship_edge", from_identity, to_identity, action, scope]`.
#[account]
#[derive(InitSpace)]
pub struct RelationshipEdge {
    pub from_identity: Pubkey,
    pub to_identity: Pubkey,
    /// 0 = Introduction, 1 = Endorsement, 2 = Verification.
    pub action: u8,
    pub scope: [u8; 32],
    /// Claim referenced by Endorsement/Verification (default for Introduction).
    pub claim: Pubkey,
    /// EvidenceManifest referenced by Verification (default for others).
    pub evidence_manifest: Pubkey,
    pub created_at: i64,
    pub expires_at: i64,
    pub revoked_at: i64,
}

/// Per-identity epoch issuance counters for MHE edges.
/// PDA: `["relationship_budget", identity]`.
#[account]
#[derive(InitSpace)]
pub struct RelationshipBudget {
    pub identity: Pubkey,
    pub epoch: i64,
    pub introductions: u16,
    pub endorsements: u16,
    pub verifications: u16,
    pub created_at: i64,
}

/// A private bilateral agreement between two identity holders.
///
/// Terms and evidence live off-chain; only hashes and lifecycle state are
/// anchored on-chain. Either party may revoke before acceptance; both must
/// sign to execute.
///
/// PDA: `["private_agreement", party_a, party_b, agreement_hash]`.
#[account]
#[derive(InitSpace)]
pub struct PrivateAgreement {
    pub party_a: Pubkey,
    pub party_b: Pubkey,
    pub agreement_hash: [u8; 32],
    pub status: u8,
    pub terms_hash: [u8; 32],
    pub evidence_hash: [u8; 32],
    pub created_at: i64,
    pub accepted_at: i64,
    pub revoked_at: i64,
    pub executed_at: i64,
    #[max_len(128)]
    pub scope_notes: String,
}
