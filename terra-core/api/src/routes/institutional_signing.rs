//! Institutional identity signing (Sprint 072).
//!
//! Two surfaces live here:
//!
//! 1. **On-chain instruction builders** for the `terra_identity` institutional
//!    identity module (`create_institutional_identity`, member add/remove,
//!    threshold, sign, verify, suspend/revoke). Every builder now verifies the
//!    caller's signed request before returning an instruction, so the API can
//!    never be used as an unauthenticated PDA oracle.
//! 2. **Post-quantum member signatures.** ML-DSA (§ FIPS 204) signatures do
//!    not fit a Solana transaction (3,309 B for ML-DSA-65 vs the 1,232 B
//!    packet limit), so — like the PQ manifest path — the PQ signature is
//!    verified off-chain and its digest is recorded, while the on-chain action
//!    stays a classical member transaction. A member registers an ML-DSA key
//!    once; from then on the API refuses to build an `institutional_sign`
//!    instruction until a PQ signature over the canonical action message has
//!    been verified.
//!
//! Canonical action message (frozen):
//!
//! ```text
//! "terra.institutional.action.pq.v1\0"
//!   || identity_hash   (32 bytes)
//!   || member wallet   (32 bytes, decoded from base58)
//!   || action_hash     (32 bytes)
//!   || keyset_epoch    (8 bytes, little-endian)
//! ```

use axum::extract::{OriginalUri, Path, State};
use axum::routing::{get, post};
use axum::{Json, Router};
use bs58;
use serde::{Deserialize, Serialize};
use sha2::{Digest, Sha256};
use solana_sdk::pubkey::Pubkey;

use terra_crypto::suites::{MlDsa44Verifier, MlDsa65Verifier, MlDsa87Verifier};
use terra_crypto::{AlgorithmId, AlgorithmRegistry, SignatureScheme};

use crate::auth::SignedRequest;
use crate::error::AppError;
use crate::state::AppState;

const IDENTITY_PROGRAM_ID: &str = "HyjpaHY9yQg1KneLZGjpLDQfP9WV4LUEbNZcb7C4Vo6p";
const SYSTEM_PROGRAM_ID: &str = "11111111111111111111111111111111";
/// Matches `terra_identity::constants::MAX_VALIDATORS`.
const MAX_INSTITUTIONAL_MEMBERS: u8 = 8;
/// Domain separator for institutional PQ action signatures (frozen).
pub const INSTITUTIONAL_ACTION_DOMAIN: &[u8] = b"terra.institutional.action.pq.v1\0";
/// Domain separator for Q-039 member PQ-key rotation proof-of-possession.
pub const MEMBER_PQ_ROTATION_CONSENT_DOMAIN: &[u8] =
    b"terra.institutional.pq-rotation.consent.v1\0";
/// Q-039 reuses the 72 h identity admin-transfer timelock.
pub const MEMBER_PQ_ROTATION_DELAY_HOURS: i64 = 72;
/// Reason codes: 0 compromised, 1 scheduled, 2 expired, 3 algorithm migration, 4 other.
pub const MAX_MEMBER_PQ_REASON_CODE: u8 = 4;

pub fn router() -> Router<AppState> {
    Router::new()
        .route(
            "/institutional-identity/create",
            post(create_institutional_identity),
        )
        .route(
            "/institutional-identity/add-member",
            post(add_institutional_member),
        )
        .route(
            "/institutional-identity/remove-member",
            post(remove_institutional_member),
        )
        .route(
            "/institutional-identity/set-threshold",
            post(set_institutional_threshold),
        )
        .route(
            "/institutional-identity/suspend",
            post(suspend_institutional_identity),
        )
        .route(
            "/institutional-identity/revoke",
            post(revoke_institutional_identity),
        )
        .route(
            "/institutional-identity/pq-key",
            post(register_institutional_pq_key),
        )
        .route(
            "/institutional-identity/pq-key/rotate",
            post(rotate_institutional_pq_key),
        )
        .route(
            "/institutional-identity/pq-key/rotate/consent",
            post(consent_institutional_pq_key_rotation),
        )
        .route(
            "/institutional-identity/pq-key/rotate/confirm",
            post(confirm_institutional_pq_key_rotation),
        )
        .route(
            "/institutional-identity/pq-key/suspend",
            post(suspend_member_pq_key),
        )
        .route(
            "/institutional-identity/pq-key/reinstate",
            post(reinstate_member_pq_key),
        )
        .route(
            "/institutional-identity/pq-key/history/{identity_hash}/{member}",
            get(get_institutional_pq_key_history),
        )
        .route("/institutional-sign", post(institutional_sign))
        .route("/institutional-sign/pq", post(institutional_sign_pq))
        .route(
            "/institutional-sign/pq/message/{identity_hash}/{action_hash}/{member}",
            get(get_institutional_pq_message),
        )
        .route(
            "/institutional-signature/verify/{identity_hash}/{action_hash}",
            get(verify_institutional_signature),
        )
        .route(
            "/institutional-identity/{identity_hash}",
            get(get_institutional_identity),
        )
}

// ---------------------------------------------------------------------------
// Shared helpers
// ---------------------------------------------------------------------------

fn program_id() -> Pubkey {
    IDENTITY_PROGRAM_ID
        .parse()
        .expect("identity program id is valid base58")
}

fn base58_to_pubkey(s: &str) -> Result<Pubkey, AppError> {
    let bytes = bs58::decode(s)
        .into_vec()
        .map_err(|_| AppError::bad_request(format!("invalid base58 public key: {s}")))?;
    if bytes.len() != 32 {
        return Err(AppError::bad_request(
            "public key must be 32 bytes".to_string(),
        ));
    }
    let arr: [u8; 32] = bytes
        .try_into()
        .map_err(|_| AppError::bad_request("public key must be 32 bytes".to_string()))?;
    Ok(Pubkey::new_from_array(arr))
}

fn decode_hex32(value: &str, field: &str) -> Result<[u8; 32], AppError> {
    let bytes = hex::decode(value)
        .map_err(|_| AppError::bad_request(format!("{field} must be valid hex")))?;
    if bytes.len() != 32 {
        return Err(AppError::bad_request(format!("{field} must be 32 bytes")));
    }
    let mut out = [0u8; 32];
    out.copy_from_slice(&bytes);
    Ok(out)
}

/// Derive the InstitutionalIdentity PDA: ["institutional_identity", identity_hash].
fn derive_institutional_identity_pda(identity_hash: &[u8; 32]) -> (Pubkey, u8) {
    Pubkey::find_program_address(
        &[b"institutional_identity", identity_hash.as_ref()],
        &program_id(),
    )
}

/// Derive the InstitutionalSignature PDA:
/// ["institutional_signature", institutional_identity.key(), action_hash].
fn derive_institutional_signature_pda(
    institutional_identity: &Pubkey,
    action_hash: &[u8; 32],
) -> (Pubkey, u8) {
    Pubkey::find_program_address(
        &[
            b"institutional_signature",
            institutional_identity.as_ref(),
            action_hash.as_ref(),
        ],
        &program_id(),
    )
}

/// Fail closed unless the signed request is from `wallet` (or the API
/// authority). Every mutation builder calls this before emitting anything.
fn require_wallet_auth(
    auth: &SignedRequest,
    state: &AppState,
    wallet: &str,
    uri: &axum::http::Uri,
) -> Result<(), AppError> {
    auth.verify_authority_or_wallet(
        state.api_authority.0.as_ref(),
        Some(wallet),
        "POST",
        uri.path(),
    )
}

fn validate_threshold(required_signatures: u8) -> Result<(), AppError> {
    if !(1..=MAX_INSTITUTIONAL_MEMBERS).contains(&required_signatures) {
        return Err(AppError::bad_request(format!(
            "required_signatures must be between 1 and {MAX_INSTITUTIONAL_MEMBERS}"
        )));
    }
    Ok(())
}

/// Canonical message a PQ-capable member signs for an institutional action.
pub fn institutional_action_message(
    identity_hash: &[u8; 32],
    member: &[u8; 32],
    action_hash: &[u8; 32],
    keyset_epoch: u64,
) -> Vec<u8> {
    let mut msg = Vec::with_capacity(INSTITUTIONAL_ACTION_DOMAIN.len() + 32 + 32 + 32 + 8);
    msg.extend_from_slice(INSTITUTIONAL_ACTION_DOMAIN);
    msg.extend_from_slice(identity_hash);
    msg.extend_from_slice(member);
    msg.extend_from_slice(action_hash);
    msg.extend_from_slice(&keyset_epoch.to_le_bytes());
    msg
}

/// Canonical proof-of-possession message the member's *new* ML-DSA key signs
/// to consent to an institutional PQ-key rotation (Q-039).
///
/// ```text
/// "terra.institutional.pq-rotation.consent.v1\0"
///   || identity_hash       (32)
///   || member wallet       (32, decoded base58)
///   || old public key hash (32)
///   || new public key hash (32)
///   || new key version     (8, little-endian)
///   || new algorithm id    (1)
///   || reason code         (1)
/// ```
pub fn institutional_pq_rotation_consent_message(
    identity_hash: &[u8; 32],
    member: &[u8; 32],
    old_key_hash: &[u8; 32],
    new_key_hash: &[u8; 32],
    new_key_version: u64,
    algorithm_id: u8,
    reason_code: u8,
) -> Vec<u8> {
    let mut msg =
        Vec::with_capacity(MEMBER_PQ_ROTATION_CONSENT_DOMAIN.len() + 32 + 32 + 32 + 32 + 8 + 2);
    msg.extend_from_slice(MEMBER_PQ_ROTATION_CONSENT_DOMAIN);
    msg.extend_from_slice(identity_hash);
    msg.extend_from_slice(member);
    msg.extend_from_slice(old_key_hash);
    msg.extend_from_slice(new_key_hash);
    msg.extend_from_slice(&new_key_version.to_le_bytes());
    msg.push(algorithm_id);
    msg.push(reason_code);
    msg
}

fn hex32_to_bytes(value: &str, field: &str) -> Result<[u8; 32], AppError> {
    let bytes = hex::decode(value)
        .map_err(|_| AppError::internal(format!("corrupt stored {field} hex")))?;
    if bytes.len() != 32 {
        return Err(AppError::internal(format!("corrupt stored {field} length")));
    }
    let mut out = [0u8; 32];
    out.copy_from_slice(&bytes);
    Ok(out)
}

fn validate_reason_code(reason_code: u8) -> Result<(), AppError> {
    if reason_code > MAX_MEMBER_PQ_REASON_CODE {
        return Err(AppError::bad_request(format!(
            "reason_code must be between 0 and {MAX_MEMBER_PQ_REASON_CODE}"
        )));
    }
    Ok(())
}

fn pq_suite(algorithm_id: u8) -> Option<&'static dyn SignatureScheme> {
    match AlgorithmId(algorithm_id) {
        AlgorithmId::ML_DSA_44 => Some(&MlDsa44Verifier),
        AlgorithmId::ML_DSA_65 => Some(&MlDsa65Verifier),
        AlgorithmId::ML_DSA_87 => Some(&MlDsa87Verifier),
        _ => None,
    }
}

fn pq_key_and_signature_lengths(algorithm_id: u8) -> Result<(usize, usize), AppError> {
    let algorithm = AlgorithmId(algorithm_id);
    let descriptor = AlgorithmRegistry::descriptor(algorithm)
        .map_err(|e| AppError::bad_request(format!("unsupported PQ algorithm: {e}")))?;
    let public_key_len = descriptor
        .public_key_len
        .ok_or_else(|| AppError::bad_request("PQ algorithm has no public key length"))?;
    let signature_len = descriptor
        .signature_len
        .ok_or_else(|| AppError::bad_request("PQ algorithm has no signature length"))?;
    Ok((public_key_len, signature_len))
}

fn sha256_hex(bytes: &[u8]) -> String {
    hex::encode(Sha256::digest(bytes))
}

// ---------------------------------------------------------------------------
// Request / response types
// ---------------------------------------------------------------------------

#[derive(Debug, Deserialize)]
pub struct CreateInstitutionalIdentityRequest {
    /// Human-readable institution name (e.g. "Ministry of Lands").
    pub name: String,
    /// Hex-encoded 32-byte hash of the institutional credential / charter.
    pub identity_hash: String,
    /// Threshold of distinct member signatures required. Creation is 1-of-1;
    /// add members and call `set-threshold` to raise it.
    #[serde(default)]
    pub required_signatures: u8,
    /// Base58 authority wallet (payer + sole initial member).
    pub authority: String,
}

#[derive(Debug, Serialize)]
pub struct CreateInstitutionalIdentityResponse {
    pub program_id: String,
    pub instruction: String,
    pub accounts: CreateInstitutionalIdentityAccounts,
    pub args: CreateInstitutionalIdentityArgs,
    pub institutional_identity_pda: String,
    pub bump: u8,
}

#[derive(Debug, Serialize)]
pub struct CreateInstitutionalIdentityAccounts {
    pub institutional_identity: String,
    pub authority: String,
    pub system_program: String,
}

#[derive(Debug, Serialize)]
pub struct CreateInstitutionalIdentityArgs {
    pub name: String,
    pub identity_hash: [u8; 32],
    pub required_signatures: u8,
}

#[derive(Debug, Deserialize)]
pub struct AddRemoveMemberRequest {
    /// Hex-encoded 32-byte hash identifying the institutional identity.
    pub identity_hash: String,
    /// Base58 member wallet to add or remove.
    pub member: String,
    /// Base58 authority wallet (must match institutional identity authority).
    pub authority: String,
}

#[derive(Debug, Serialize)]
pub struct AddRemoveMemberResponse {
    pub program_id: String,
    pub instruction: String,
    pub accounts: AddRemoveMemberAccounts,
    pub args: AddRemoveMemberArgs,
}

#[derive(Debug, Serialize)]
pub struct AddRemoveMemberAccounts {
    pub institutional_identity: String,
    pub authority: String,
    pub system_program: String,
}

#[derive(Debug, Serialize)]
pub struct AddRemoveMemberArgs {
    pub identity_hash: [u8; 32],
    pub member: Pubkey,
}

#[derive(Debug, Deserialize)]
pub struct SetInstitutionalThresholdRequest {
    pub identity_hash: String,
    pub authority: String,
    pub required_signatures: u8,
}

#[derive(Debug, Serialize)]
pub struct SetInstitutionalThresholdResponse {
    pub program_id: String,
    pub instruction: String,
    pub accounts: AddRemoveMemberAccounts,
    pub args: SetInstitutionalThresholdArgs,
}

#[derive(Debug, Serialize)]
pub struct SetInstitutionalThresholdArgs {
    pub required_signatures: u8,
}

#[derive(Debug, Deserialize)]
pub struct InstitutionalStatusRequest {
    pub identity_hash: String,
    pub authority: String,
}

#[derive(Debug, Serialize)]
pub struct InstitutionalStatusResponse {
    pub program_id: String,
    pub instruction: String,
    pub accounts: InstitutionalStatusAccounts,
    pub args: InstitutionalStatusArgs,
}

#[derive(Debug, Serialize)]
pub struct InstitutionalStatusAccounts {
    pub institutional_identity: String,
    pub authority: String,
}

#[derive(Debug, Serialize)]
pub struct InstitutionalStatusArgs {
    pub identity_hash: [u8; 32],
}

#[derive(Debug, Deserialize)]
pub struct InstitutionalSignRequest {
    /// Hex-encoded 32-byte hash identifying the institutional identity.
    pub identity_hash: String,
    /// Hex-encoded 32-byte hash of the action being signed.
    pub action_hash: String,
    /// Base58 member wallet signing the action.
    pub member: String,
}

#[derive(Debug, Serialize)]
pub struct InstitutionalSignResponse {
    pub program_id: String,
    pub instruction: String,
    pub accounts: InstitutionalSignAccounts,
    pub args: InstitutionalSignArgs,
    pub institutional_signature_pda: String,
    pub bump: u8,
}

#[derive(Debug, Serialize)]
pub struct InstitutionalSignAccounts {
    pub institutional_identity: String,
    pub institutional_signature: String,
    pub member: String,
    pub system_program: String,
}

#[derive(Debug, Serialize)]
pub struct InstitutionalSignArgs {
    pub action_hash: [u8; 32],
}

#[derive(Debug, Deserialize)]
pub struct RegisterInstitutionalPqKeyRequest {
    pub identity_hash: String,
    /// Base58 member wallet that owns this PQ key.
    pub member: String,
    /// ML-DSA algorithm id (`1` = 44, `2` = 65, `3` = 87). Defaults to 65.
    #[serde(default = "default_pq_algorithm")]
    pub algorithm_id: u8,
    /// Hex-encoded ML-DSA public key.
    pub public_key: String,
}

fn default_pq_algorithm() -> u8 {
    AlgorithmId::ML_DSA_65.get()
}

#[derive(Debug, Serialize)]
pub struct RegisterInstitutionalPqKeyResponse {
    pub identity_hash: String,
    pub member: String,
    pub algorithm_id: u8,
    pub keyset_epoch: i64,
    pub public_key_digest: String,
    pub registered: bool,
}

/// Q-039: institutional PQ key rotation request (authority initiates).
///
/// Requires institution authority (initiates old-key-hash -> new-key-hash
/// with a reason code), then the member's new ML-DSA key co-signs via
/// `/pq-key/rotate/consent`. A 72-hour timelock delays activation.
#[derive(Debug, Deserialize)]
pub struct RotateInstitutionalPqKeyRequest {
    pub identity_hash: String,
    /// Base58 member wallet that owns the PQ key (must later re-consent).
    pub member: String,
    /// Base58 institution authority wallet initiating the rotation.
    pub authority: String,
    /// ML-DSA algorithm id (`1` = 44, `2` = 65, `3` = 87).
    #[serde(default = "default_pq_algorithm")]
    pub algorithm_id: u8,
    /// Hex-encoded new ML-DSA public key.
    pub new_public_key: String,
    /// 0=compromised, 1=scheduled, 2=expired, 3=algorithm_migration, 4=other.
    #[serde(default)]
    pub reason_code: u8,
}

/// Q-039: institutional PQ key rotation response.
#[derive(Debug, Serialize)]
pub struct RotateInstitutionalPqKeyResponse {
    pub identity_hash: String,
    pub member: String,
    pub algorithm_id: u8,
    pub previous_epoch: i64,
    pub new_epoch: i64,
    pub new_public_key_digest: String,
    pub reason_code: u8,
    pub effective_at: String,
    pub status: String,
}

/// Q-039: member proof-of-possession consent request for a pending rotation.
#[derive(Debug, Deserialize)]
pub struct ConsentInstitutionalPqKeyRotationRequest {
    pub identity_hash: String,
    pub member: String,
    /// ML-DSA algorithm id (`1` = 44, `2` = 65, `3` = 87).
    #[serde(default = "default_pq_algorithm")]
    pub algorithm_id: u8,
    /// Hex-encoded new ML-DSA public key (must match pending rotation).
    pub new_public_key: String,
    /// Hex-encoded ML-DSA signature by the *new* key over
    /// `institutional_pq_rotation_consent_message`.
    pub signature: String,
}

#[derive(Debug, Serialize)]
pub struct ConsentInstitutionalPqKeyRotationResponse {
    pub identity_hash: String,
    pub member: String,
    pub algorithm_id: u8,
    pub previous_epoch: i64,
    pub new_epoch: i64,
    pub new_public_key_digest: String,
    pub consent_digest: String,
    pub effective_at: String,
    pub status: String,
}

/// Q-039: confirm institutional PQ key rotation request.
#[derive(Debug, Deserialize)]
pub struct ConfirmInstitutionalPqKeyRotationRequest {
    pub identity_hash: String,
    pub member: String,
    /// Base58 institution authority wallet confirming the rotation.
    pub authority: String,
}

/// Q-039: confirm institutional PQ key rotation response.
#[derive(Debug, Serialize)]
pub struct ConfirmInstitutionalPqKeyRotationResponse {
    pub identity_hash: String,
    pub member: String,
    pub algorithm_id: i16,
    pub previous_epoch: i64,
    pub new_epoch: i64,
    pub new_public_key_digest: String,
    pub reason_code: i16,
    pub consent_digest: String,
    pub status: String,
}

#[derive(Debug, Deserialize)]
pub struct SuspendMemberPqKeyRequest {
    pub identity_hash: String,
    pub member: String,
    /// Base58 institution authority wallet.
    pub authority: String,
    #[serde(default)]
    pub reason_code: u8,
}

#[derive(Debug, Serialize)]
pub struct SuspendMemberPqKeyResponse {
    pub identity_hash: String,
    pub member: String,
    pub status: String,
    pub reason_code: u8,
    pub suspended_at: String,
}

#[derive(Debug, Deserialize)]
pub struct ReinstateMemberPqKeyRequest {
    pub identity_hash: String,
    pub member: String,
    /// Base58 institution authority wallet.
    pub authority: String,
}

#[derive(Debug, Serialize)]
pub struct ReinstateMemberPqKeyResponse {
    pub identity_hash: String,
    pub member: String,
    pub status: String,
}

#[derive(Debug, Serialize)]
pub struct InstitutionalPqKeyVersionView {
    pub algorithm_id: i16,
    pub public_key_digest: String,
    pub key_version: i64,
    pub status: String,
    pub reason_code: Option<i16>,
    pub created_at: chrono::DateTime<chrono::Utc>,
    pub retired_at: Option<chrono::DateTime<chrono::Utc>>,
}

#[derive(Debug, Serialize)]
pub struct InstitutionalPqKeyHistoryResponse {
    pub identity_hash: String,
    pub member: String,
    pub current: Option<InstitutionalPqKeyVersionView>,
    pub history: Vec<InstitutionalPqKeyVersionView>,
}

#[derive(Debug, Deserialize)]
pub struct InstitutionalSignPqRequest {
    pub identity_hash: String,
    pub action_hash: String,
    pub member: String,
    /// Hex-encoded ML-DSA signature over the canonical action message.
    pub signature: String,
}

#[derive(Debug, Serialize)]
pub struct InstitutionalSignPqResponse {
    pub verified: bool,
    pub identity_hash: String,
    pub action_hash: String,
    pub member: String,
    pub algorithm_id: u8,
    pub keyset_epoch: i64,
    pub message_digest: String,
    pub instruction: InstitutionalSignResponse,
}

#[derive(Debug, Serialize)]
pub struct InstitutionalPqMessageResponse {
    pub identity_hash: String,
    pub member: String,
    pub action_hash: String,
    pub algorithm_id: Option<u8>,
    pub keyset_epoch: i64,
    pub message_hex: String,
    pub message_digest: String,
}

#[derive(Debug, Serialize)]
pub struct InstitutionalPqSignatureRow {
    pub member: String,
    pub algorithm_id: i16,
    pub keyset_epoch: i64,
    pub message_digest: String,
    pub verified_at: chrono::DateTime<chrono::Utc>,
    /// Archived key status for the version that produced this signature
    /// (`active`/`suspended`/`retired`); historical rows remain verifiable.
    pub key_status: String,
    /// Re-verified against the key version archived for `keyset_epoch`.
    pub cryptographically_valid: bool,
}

#[derive(Debug, Serialize)]
pub struct VerifyInstitutionalSignatureResponse {
    pub program_id: String,
    pub instruction: String,
    pub accounts: VerifyInstitutionalSignatureAccounts,
    pub args: VerifyInstitutionalSignatureArgs,
    pub institutional_identity_pda: String,
    pub institutional_signature_pda: String,
    /// Off-chain PQ signatures verified for this action (empty when no member
    /// has registered an ML-DSA key).
    pub pq_signatures: Vec<InstitutionalPqSignatureRow>,
    /// On-chain `InstitutionalSignature` record mirrored by the indexer, when
    /// the indexer has observed it (Sprint 073). `None` means not mirrored,
    /// never fabricated signature state.
    pub onchain_signature: Option<InstitutionalSignatureView>,
}

#[derive(Debug, Serialize)]
pub struct VerifyInstitutionalSignatureAccounts {
    pub institutional_identity: String,
    pub institutional_signature: String,
}

#[derive(Debug, Serialize)]
pub struct VerifyInstitutionalSignatureArgs {
    pub action_hash: [u8; 32],
}

#[derive(Debug, Serialize)]
pub struct InstitutionalIdentityView {
    pub pda: String,
    pub identity_hash: String,
    pub available: bool,
    pub note: String,
    pub name: String,
    pub authority_wallet: String,
    pub members: Vec<String>,
    pub member_count: u8,
    pub required_signatures: u8,
    /// 0 = ACTIVE, 1 = SUSPENDED, 2 = REVOKED.
    pub status: u8,
    pub status_label: String,
    pub created_at: i64,
    pub updated_at: i64,
    /// ADR-026 provenance: TRUE only when a real transaction was resolved.
    pub chain_verified: bool,
    pub chain_slot: Option<i64>,
    pub chain_signature: Option<String>,
    pub mirrored_at: chrono::DateTime<chrono::Utc>,
}

/// Mirrored on-chain `InstitutionalSignature` record.
#[derive(Debug, Serialize)]
pub struct InstitutionalSignatureView {
    pub pda: String,
    pub institutional_identity: String,
    pub action_hash: String,
    pub signer_wallets: Vec<String>,
    pub signer_count: u8,
    pub signed_at: i64,
    pub chain_verified: bool,
    pub chain_slot: Option<i64>,
    pub chain_signature: Option<String>,
    pub mirrored_at: chrono::DateTime<chrono::Utc>,
}

fn institutional_status_label(status: u8) -> &'static str {
    match status {
        0 => "active",
        1 => "suspended",
        2 => "revoked",
        _ => "unknown",
    }
}

fn sign_response(
    identity_hash: &[u8; 32],
    action_hash: [u8; 32],
    member: Pubkey,
) -> InstitutionalSignResponse {
    let (inst_pda, _inst_bump) = derive_institutional_identity_pda(identity_hash);
    let (sig_pda, sig_bump) = derive_institutional_signature_pda(&inst_pda, &action_hash);
    InstitutionalSignResponse {
        program_id: IDENTITY_PROGRAM_ID.to_string(),
        instruction: "institutional_sign".to_string(),
        accounts: InstitutionalSignAccounts {
            institutional_identity: inst_pda.to_string(),
            institutional_signature: sig_pda.to_string(),
            member: member.to_string(),
            system_program: SYSTEM_PROGRAM_ID.to_string(),
        },
        args: InstitutionalSignArgs { action_hash },
        institutional_signature_pda: sig_pda.to_string(),
        bump: sig_bump,
    }
}

// ---------------------------------------------------------------------------
// Handlers — on-chain instruction builders
// ---------------------------------------------------------------------------

async fn create_institutional_identity(
    State(state): State<AppState>,
    auth: SignedRequest,
    OriginalUri(uri): OriginalUri,
    Json(payload): Json<CreateInstitutionalIdentityRequest>,
) -> Result<Json<CreateInstitutionalIdentityResponse>, AppError> {
    require_wallet_auth(&auth, &state, &payload.authority, &uri)?;
    let identity_hash = decode_hex32(&payload.identity_hash, "identity_hash")?;
    let authority = base58_to_pubkey(&payload.authority)?;

    // On-chain creation starts 1-of-1 (the authority is the sole member).
    if payload.required_signatures != 1 && payload.required_signatures != 0 {
        return Err(AppError::bad_request(
            "required_signatures must be 1 at creation; add members then use set-threshold",
        ));
    }
    let required_signatures = 1;

    let (pda, bump) = derive_institutional_identity_pda(&identity_hash);

    Ok(Json(CreateInstitutionalIdentityResponse {
        program_id: IDENTITY_PROGRAM_ID.to_string(),
        instruction: "create_institutional_identity".to_string(),
        accounts: CreateInstitutionalIdentityAccounts {
            institutional_identity: pda.to_string(),
            authority: authority.to_string(),
            system_program: SYSTEM_PROGRAM_ID.to_string(),
        },
        args: CreateInstitutionalIdentityArgs {
            name: payload.name,
            identity_hash,
            required_signatures,
        },
        institutional_identity_pda: pda.to_string(),
        bump,
    }))
}

async fn add_institutional_member(
    State(state): State<AppState>,
    auth: SignedRequest,
    OriginalUri(uri): OriginalUri,
    Json(payload): Json<AddRemoveMemberRequest>,
) -> Result<Json<AddRemoveMemberResponse>, AppError> {
    require_wallet_auth(&auth, &state, &payload.authority, &uri)?;
    let identity_hash = decode_hex32(&payload.identity_hash, "identity_hash")?;
    let member = base58_to_pubkey(&payload.member)?;
    let authority = base58_to_pubkey(&payload.authority)?;
    let (pda, _bump) = derive_institutional_identity_pda(&identity_hash);

    Ok(Json(AddRemoveMemberResponse {
        program_id: IDENTITY_PROGRAM_ID.to_string(),
        instruction: "add_institutional_member".to_string(),
        accounts: AddRemoveMemberAccounts {
            institutional_identity: pda.to_string(),
            authority: authority.to_string(),
            system_program: SYSTEM_PROGRAM_ID.to_string(),
        },
        args: AddRemoveMemberArgs {
            identity_hash,
            member,
        },
    }))
}

async fn remove_institutional_member(
    State(state): State<AppState>,
    auth: SignedRequest,
    OriginalUri(uri): OriginalUri,
    Json(payload): Json<AddRemoveMemberRequest>,
) -> Result<Json<AddRemoveMemberResponse>, AppError> {
    require_wallet_auth(&auth, &state, &payload.authority, &uri)?;
    let identity_hash = decode_hex32(&payload.identity_hash, "identity_hash")?;
    let member = base58_to_pubkey(&payload.member)?;
    let authority = base58_to_pubkey(&payload.authority)?;
    let (pda, _bump) = derive_institutional_identity_pda(&identity_hash);

    Ok(Json(AddRemoveMemberResponse {
        program_id: IDENTITY_PROGRAM_ID.to_string(),
        instruction: "remove_institutional_member".to_string(),
        accounts: AddRemoveMemberAccounts {
            institutional_identity: pda.to_string(),
            authority: authority.to_string(),
            system_program: SYSTEM_PROGRAM_ID.to_string(),
        },
        args: AddRemoveMemberArgs {
            identity_hash,
            member,
        },
    }))
}

async fn set_institutional_threshold(
    State(state): State<AppState>,
    auth: SignedRequest,
    OriginalUri(uri): OriginalUri,
    Json(payload): Json<SetInstitutionalThresholdRequest>,
) -> Result<Json<SetInstitutionalThresholdResponse>, AppError> {
    require_wallet_auth(&auth, &state, &payload.authority, &uri)?;
    validate_threshold(payload.required_signatures)?;
    let identity_hash = decode_hex32(&payload.identity_hash, "identity_hash")?;
    let authority = base58_to_pubkey(&payload.authority)?;
    let (pda, _bump) = derive_institutional_identity_pda(&identity_hash);

    Ok(Json(SetInstitutionalThresholdResponse {
        program_id: IDENTITY_PROGRAM_ID.to_string(),
        instruction: "set_institutional_threshold".to_string(),
        accounts: AddRemoveMemberAccounts {
            institutional_identity: pda.to_string(),
            authority: authority.to_string(),
            system_program: SYSTEM_PROGRAM_ID.to_string(),
        },
        args: SetInstitutionalThresholdArgs {
            required_signatures: payload.required_signatures,
        },
    }))
}

async fn suspend_institutional_identity(
    State(state): State<AppState>,
    auth: SignedRequest,
    OriginalUri(uri): OriginalUri,
    Json(payload): Json<InstitutionalStatusRequest>,
) -> Result<Json<InstitutionalStatusResponse>, AppError> {
    status_instruction(
        &state,
        &auth,
        &uri,
        payload,
        "suspend_institutional_identity",
    )
}

async fn revoke_institutional_identity(
    State(state): State<AppState>,
    auth: SignedRequest,
    OriginalUri(uri): OriginalUri,
    Json(payload): Json<InstitutionalStatusRequest>,
) -> Result<Json<InstitutionalStatusResponse>, AppError> {
    status_instruction(
        &state,
        &auth,
        &uri,
        payload,
        "revoke_institutional_identity",
    )
}

fn status_instruction(
    state: &AppState,
    auth: &SignedRequest,
    uri: &axum::http::Uri,
    payload: InstitutionalStatusRequest,
    instruction: &str,
) -> Result<Json<InstitutionalStatusResponse>, AppError> {
    require_wallet_auth(auth, state, &payload.authority, uri)?;
    let identity_hash = decode_hex32(&payload.identity_hash, "identity_hash")?;
    let authority = base58_to_pubkey(&payload.authority)?;
    let (pda, _bump) = derive_institutional_identity_pda(&identity_hash);
    Ok(Json(InstitutionalStatusResponse {
        program_id: IDENTITY_PROGRAM_ID.to_string(),
        instruction: instruction.to_string(),
        accounts: InstitutionalStatusAccounts {
            institutional_identity: pda.to_string(),
            authority: authority.to_string(),
        },
        args: InstitutionalStatusArgs { identity_hash },
    }))
}

// ---------------------------------------------------------------------------
// Handlers — PQ key registration + signature verification
// ---------------------------------------------------------------------------

async fn register_institutional_pq_key(
    State(state): State<AppState>,
    auth: SignedRequest,
    OriginalUri(uri): OriginalUri,
    Json(payload): Json<RegisterInstitutionalPqKeyRequest>,
) -> Result<Json<RegisterInstitutionalPqKeyResponse>, AppError> {
    require_wallet_auth(&auth, &state, &payload.member, &uri)?;
    let identity_hash = decode_hex32(&payload.identity_hash, "identity_hash")?;
    let member = base58_to_pubkey(&payload.member)?;
    if pq_suite(payload.algorithm_id).is_none() {
        return Err(AppError::bad_request(
            "algorithm_id must be 1 (ML-DSA-44), 2 (ML-DSA-65) or 3 (ML-DSA-87)",
        ));
    }
    let (public_key_len, _) = pq_key_and_signature_lengths(payload.algorithm_id)?;
    let public_key = hex::decode(&payload.public_key)
        .map_err(|_| AppError::bad_request("public_key must be valid hex"))?;
    if public_key.len() != public_key_len {
        return Err(AppError::bad_request(format!(
            "ML-DSA public key must be {public_key_len} bytes, got {}",
            public_key.len()
        )));
    }

    // One immutable key per (identity, member). Re-registering the same bytes
    // is idempotent; rotating to different bytes needs a dedicated rotation
    // path (founder decision, Q-039).
    let existing: Option<(i16, Vec<u8>)> = sqlx::query_as(
        "SELECT algorithm_id, public_key FROM institutional_pq_keys
         WHERE identity_hash = $1 AND member = $2",
    )
    .bind(identity_hash.as_slice())
    .bind(member.to_string())
    .fetch_optional(&state.pool)
    .await?;
    if let Some((existing_algorithm, existing_key)) = existing {
        if existing_algorithm == i16::from(payload.algorithm_id) && existing_key == public_key {
            return Ok(Json(RegisterInstitutionalPqKeyResponse {
                identity_hash: hex::encode(identity_hash),
                member: member.to_string(),
                algorithm_id: payload.algorithm_id,
                keyset_epoch: 0,
                public_key_digest: sha256_hex(&public_key),
                registered: true,
            }));
        }
        return Err(AppError::conflict(
            "member already registered a different PQ key for this institution",
        ));
    }

    let mut tx = state.pool.begin().await?;
    sqlx::query(
        "INSERT INTO institutional_pq_keys
            (identity_hash, member, algorithm_id, public_key, keyset_epoch)
         VALUES ($1, $2, $3, $4, 0)",
    )
    .bind(identity_hash.as_slice())
    .bind(member.to_string())
    .bind(i16::from(payload.algorithm_id))
    .bind(&public_key)
    .execute(&mut *tx)
    .await?;
    // Append-only key history: version 0 is never deleted, including after
    // rotation/suspension.
    sqlx::query(
        "INSERT INTO institutional_pq_key_history
            (identity_hash, member, algorithm_id, public_key, public_key_digest,
             key_version, status)
         VALUES ($1, $2, $3, $4, $5, 0, 'active')
         ON CONFLICT (identity_hash, member, key_version) DO NOTHING",
    )
    .bind(identity_hash.as_slice())
    .bind(member.to_string())
    .bind(i16::from(payload.algorithm_id))
    .bind(&public_key)
    .bind(sha256_hex(&public_key))
    .execute(&mut *tx)
    .await?;
    tx.commit().await?;

    Ok(Json(RegisterInstitutionalPqKeyResponse {
        identity_hash: hex::encode(identity_hash),
        member: member.to_string(),
        algorithm_id: payload.algorithm_id,
        keyset_epoch: 0,
        public_key_digest: sha256_hex(&public_key),
        registered: true,
    }))
}

/// Q-039: rotate an institutional member's ML-DSA PQ key.
///
/// Institution authority initiates old-key-hash -> new-key-hash with a
/// reason code. The active key is untouched; activation requires the
/// member's new ML-DSA key proof-of-possession consent and the 72 h
/// timelock. `keyset_epoch` increments only on confirmation.
async fn rotate_institutional_pq_key(
    State(state): State<AppState>,
    auth: SignedRequest,
    OriginalUri(uri): OriginalUri,
    Json(payload): Json<RotateInstitutionalPqKeyRequest>,
) -> Result<Json<RotateInstitutionalPqKeyResponse>, AppError> {
    require_wallet_auth(&auth, &state, &payload.authority, &uri)?;
    validate_reason_code(payload.reason_code)?;
    let identity_hash = decode_hex32(&payload.identity_hash, "identity_hash")?;
    let authority = base58_to_pubkey(&payload.authority)?;
    let member = base58_to_pubkey(&payload.member)?;
    if pq_suite(payload.algorithm_id).is_none() {
        return Err(AppError::bad_request(
            "algorithm_id must be 1 (ML-DSA-44), 2 (ML-DSA-65) or 3 (ML-DSA-87)",
        ));
    }
    let (public_key_len, _) = pq_key_and_signature_lengths(payload.algorithm_id)?;
    let new_public_key = hex::decode(&payload.new_public_key)
        .map_err(|_| AppError::bad_request("new_public_key must be valid hex"))?;
    if new_public_key.len() != public_key_len {
        return Err(AppError::bad_request(format!(
            "ML-DSA public key must be {public_key_len} bytes, got {}",
            new_public_key.len()
        )));
    }

    // Existing key must exist for this (identity, member).
    let existing: Option<(i16, Vec<u8>, i64)> = sqlx::query_as(
        "SELECT algorithm_id, public_key, keyset_epoch FROM institutional_pq_keys
         WHERE identity_hash = $1 AND member = $2",
    )
    .bind(identity_hash.as_slice())
    .bind(member.to_string())
    .fetch_optional(&state.pool)
    .await?;
    let Some((existing_algorithm, existing_public_key, existing_epoch)) = existing else {
        return Err(AppError::not_found(
            "member has no registered PQ key; register one via /institutional-identity/pq-key",
        ));
    };

    // Re-registering the same bytes is a no-op.
    if existing_algorithm == i16::from(payload.algorithm_id)
        && existing_public_key == new_public_key
    {
        return Ok(Json(RotateInstitutionalPqKeyResponse {
            identity_hash: hex::encode(identity_hash),
            member: member.to_string(),
            algorithm_id: payload.algorithm_id,
            previous_epoch: existing_epoch,
            new_epoch: existing_epoch,
            new_public_key_digest: sha256_hex(&new_public_key),
            reason_code: payload.reason_code,
            effective_at: chrono::Utc::now().to_rfc3339(),
            status: "unchanged".to_string(),
        }));
    }

    // Reject a pending rotation for the same (identity, member).
    let pending: Option<(i64,)> = sqlx::query_as(
        "SELECT id FROM institutional_pq_key_rotations
         WHERE identity_hash = $1 AND member = $2 AND status = 'pending'",
    )
    .bind(identity_hash.as_slice())
    .bind(member.to_string())
    .fetch_optional(&state.pool)
    .await?;
    if pending.is_some() {
        return Err(AppError::conflict(
            "a pending PQ key rotation already exists for this member",
        ));
    }

    // Q-039 timelock: activation 72 hours after request (same as identity
    // admin-transfer timelock).
    let effective_at = chrono::Utc::now() + chrono::Duration::hours(MEMBER_PQ_ROTATION_DELAY_HOURS);
    let old_digest = sha256_hex(&existing_public_key);
    let new_digest = sha256_hex(&new_public_key);

    sqlx::query(
        "INSERT INTO institutional_pq_key_rotations
            (identity_hash, member, algorithm_id, new_public_key,
             old_public_key_digest, new_public_key_digest, requested_by,
             effective_at, reason_code, status)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, 'pending')",
    )
    .bind(identity_hash.as_slice())
    .bind(member.to_string())
    .bind(i16::from(payload.algorithm_id))
    .bind(&new_public_key)
    .bind(old_digest)
    .bind(new_digest.clone())
    .bind(authority.to_string())
    .bind(effective_at)
    .bind(i16::from(payload.reason_code))
    .execute(&state.pool)
    .await?;

    Ok(Json(RotateInstitutionalPqKeyResponse {
        identity_hash: hex::encode(identity_hash),
        member: member.to_string(),
        algorithm_id: payload.algorithm_id,
        previous_epoch: existing_epoch,
        new_epoch: existing_epoch,
        new_public_key_digest: new_digest,
        reason_code: payload.reason_code,
        effective_at: effective_at.to_rfc3339(),
        status: "pending".to_string(),
    }))
}

/// Q-039: member's new ML-DSA key co-signs a pending rotation (proof of
/// possession). The member wallet also signs the API request.
async fn consent_institutional_pq_key_rotation(
    State(state): State<AppState>,
    auth: SignedRequest,
    OriginalUri(uri): OriginalUri,
    Json(payload): Json<ConsentInstitutionalPqKeyRotationRequest>,
) -> Result<Json<ConsentInstitutionalPqKeyRotationResponse>, AppError> {
    require_wallet_auth(&auth, &state, &payload.member, &uri)?;
    let identity_hash = decode_hex32(&payload.identity_hash, "identity_hash")?;
    let member = base58_to_pubkey(&payload.member)?;
    if pq_suite(payload.algorithm_id).is_none() {
        return Err(AppError::bad_request(
            "algorithm_id must be 1 (ML-DSA-44), 2 (ML-DSA-65) or 3 (ML-DSA-87)",
        ));
    }
    let (public_key_len, signature_len) = pq_key_and_signature_lengths(payload.algorithm_id)?;
    let new_public_key = hex::decode(&payload.new_public_key)
        .map_err(|_| AppError::bad_request("new_public_key must be valid hex"))?;
    if new_public_key.len() != public_key_len {
        return Err(AppError::bad_request(format!(
            "ML-DSA public key must be {public_key_len} bytes, got {}",
            new_public_key.len()
        )));
    }
    let signature = hex::decode(&payload.signature)
        .map_err(|_| AppError::bad_request("signature must be valid hex"))?;
    if signature.len() != signature_len {
        return Err(AppError::bad_request(format!(
            "ML-DSA signature must be {signature_len} bytes, got {}",
            signature.len()
        )));
    }

    type PendingRow = (
        i64,
        i16,
        Vec<u8>,
        String,
        String,
        i64,
        i16,
        chrono::DateTime<chrono::Utc>,
        Option<String>,
        Option<chrono::DateTime<chrono::Utc>>,
    );
    let rotation: Option<PendingRow> = sqlx::query_as(
        "SELECT id, algorithm_id, new_public_key, old_public_key_digest,
                new_public_key_digest, (SELECT keyset_epoch FROM institutional_pq_keys
                    WHERE identity_hash = $1 AND member = $2) AS previous_epoch,
                reason_code, effective_at, consent_digest, consented_at
         FROM institutional_pq_key_rotations
         WHERE identity_hash = $1 AND member = $2 AND status = 'pending'",
    )
    .bind(identity_hash.as_slice())
    .bind(member.to_string())
    .fetch_optional(&state.pool)
    .await?;
    let Some((
        rotation_id,
        algorithm_id,
        pending_public_key,
        old_digest_hex,
        new_digest_hex,
        previous_epoch,
        reason_code,
        effective_at,
        existing_consent,
        _consented_at,
    )) = rotation
    else {
        return Err(AppError::not_found(
            "no pending PQ key rotation for this member",
        ));
    };
    let algorithm_id_u8 = u8::try_from(algorithm_id)
        .map_err(|_| AppError::internal("stored PQ algorithm id out of range"))?;
    if algorithm_id_u8 != payload.algorithm_id || pending_public_key != new_public_key {
        return Err(AppError::bad_request(
            "new_public_key/algorithm_id does not match the pending rotation",
        ));
    }

    let old_hash = hex32_to_bytes(&old_digest_hex, "old_public_key_digest")?;
    let new_hash = hex32_to_bytes(&new_digest_hex, "new_public_key_digest")?;
    let message = institutional_pq_rotation_consent_message(
        &identity_hash,
        &member.to_bytes(),
        &old_hash,
        &new_hash,
        u64::try_from(previous_epoch + 1)
            .map_err(|_| AppError::internal("negative keyset epoch"))?,
        algorithm_id_u8,
        u8::try_from(reason_code).unwrap_or(0),
    );
    let suite = pq_suite(algorithm_id_u8)
        .ok_or_else(|| AppError::internal("stored PQ algorithm is not a signature suite"))?;
    suite
        .verify(&new_public_key, &message, &signature)
        .map_err(|_| {
            AppError::unauthorized("new ML-DSA key proof-of-possession does not verify")
        })?;
    let consent_digest = sha256_hex(&message);
    if let Some(existing) = existing_consent {
        if existing == consent_digest {
            return Ok(Json(ConsentInstitutionalPqKeyRotationResponse {
                identity_hash: hex::encode(identity_hash),
                member: member.to_string(),
                algorithm_id: algorithm_id_u8,
                previous_epoch,
                new_epoch: previous_epoch,
                new_public_key_digest: new_digest_hex,
                consent_digest,
                effective_at: effective_at.to_rfc3339(),
                status: "consented".to_string(),
            }));
        }
        return Err(AppError::conflict(
            "member already consented with a different proof-of-possession digest",
        ));
    }

    sqlx::query(
        "UPDATE institutional_pq_key_rotations
         SET consent_digest = $1, consented_by = $2, consented_at = now()
         WHERE id = $3 AND consent_digest IS NULL",
    )
    .bind(&consent_digest)
    .bind(member.to_string())
    .bind(rotation_id)
    .execute(&state.pool)
    .await?;

    Ok(Json(ConsentInstitutionalPqKeyRotationResponse {
        identity_hash: hex::encode(identity_hash),
        member: member.to_string(),
        algorithm_id: algorithm_id_u8,
        previous_epoch,
        new_epoch: previous_epoch,
        new_public_key_digest: new_digest_hex,
        consent_digest,
        effective_at: effective_at.to_rfc3339(),
        status: "consented".to_string(),
    }))
}

/// Q-039: confirm a pending institutional PQ key rotation after the 72 h
/// timelock AND member proof-of-possession consent.
///
/// Activates the rotation: replaces the member's current key, increments
/// `keyset_epoch`, retires the old key into append-only history (never
/// deleted), and records the confirmation in the rotation audit table.
async fn confirm_institutional_pq_key_rotation(
    State(state): State<AppState>,
    auth: SignedRequest,
    OriginalUri(uri): OriginalUri,
    Json(payload): Json<ConfirmInstitutionalPqKeyRotationRequest>,
) -> Result<Json<ConfirmInstitutionalPqKeyRotationResponse>, AppError> {
    require_wallet_auth(&auth, &state, &payload.authority, &uri)?;
    let identity_hash = decode_hex32(&payload.identity_hash, "identity_hash")?;
    let authority = base58_to_pubkey(&payload.authority)?;
    let member = base58_to_pubkey(&payload.member)?;

    type RotationRow = (
        i64,
        Vec<u8>,
        i16,
        chrono::DateTime<chrono::Utc>,
        Option<String>,
        i16,
    );
    let rotation: Option<RotationRow> = sqlx::query_as(
        "SELECT id, new_public_key, algorithm_id, effective_at, consent_digest, reason_code
             FROM institutional_pq_key_rotations
             WHERE identity_hash = $1 AND member = $2 AND status = 'pending'",
    )
    .bind(identity_hash.as_slice())
    .bind(member.to_string())
    .fetch_optional(&state.pool)
    .await?;
    let Some((
        rotation_id,
        new_public_key,
        algorithm_id,
        effective_at,
        consent_digest,
        reason_code,
    )) = rotation
    else {
        return Err(AppError::not_found(
            "no pending PQ key rotation for this member",
        ));
    };
    let Some(consent_digest) = consent_digest else {
        return Err(AppError::bad_request(
            "rotation is not active: member new-key proof-of-possession consent is required",
        ));
    };
    if chrono::Utc::now() < effective_at {
        return Err(AppError::bad_request(format!(
            "rotation not yet active; effective at {}",
            effective_at.to_rfc3339()
        )));
    }

    let mut tx = state.pool.begin().await?;
    let previous: Option<(Vec<u8>, i64)> = sqlx::query_as(
        "SELECT public_key, keyset_epoch FROM institutional_pq_keys
         WHERE identity_hash = $1 AND member = $2 FOR UPDATE",
    )
    .bind(identity_hash.as_slice())
    .bind(member.to_string())
    .fetch_optional(&mut *tx)
    .await?;
    let Some((old_public_key, previous_epoch)) = previous else {
        return Err(AppError::not_found(
            "member has no registered PQ key to rotate",
        ));
    };
    let new_epoch = previous_epoch + 1;
    let new_digest = sha256_hex(&new_public_key);
    let old_digest = sha256_hex(&old_public_key);

    sqlx::query(
        "UPDATE institutional_pq_keys
         SET public_key = $1, algorithm_id = $2, keyset_epoch = $3,
             status = 'active', suspended_at = NULL, suspended_by = NULL,
             suspension_reason = NULL, updated_at = now()
         WHERE identity_hash = $4 AND member = $5",
    )
    .bind(&new_public_key)
    .bind(algorithm_id)
    .bind(new_epoch)
    .bind(identity_hash.as_slice())
    .bind(member.to_string())
    .execute(&mut *tx)
    .await?;

    // Retire old key in append-only history; never delete it.
    sqlx::query(
        "UPDATE institutional_pq_key_history
         SET status = 'retired', retired_at = now(), reason_code = $3
         WHERE identity_hash = $1 AND member = $2
           AND key_version = $4 AND status <> 'retired'",
    )
    .bind(identity_hash.as_slice())
    .bind(member.to_string())
    .bind(reason_code)
    .bind(previous_epoch)
    .execute(&mut *tx)
    .await?;
    sqlx::query(
        "INSERT INTO institutional_pq_key_history
            (identity_hash, member, algorithm_id, public_key, public_key_digest,
             key_version, status, reason_code, rotation_id)
         VALUES ($1, $2, $3, $4, $5, $6, 'active', $7, $8)
         ON CONFLICT (identity_hash, member, key_version) DO UPDATE
            SET algorithm_id = EXCLUDED.algorithm_id,
                public_key = EXCLUDED.public_key,
                public_key_digest = EXCLUDED.public_key_digest,
                status = 'active',
                reason_code = EXCLUDED.reason_code,
                rotation_id = EXCLUDED.rotation_id,
                retired_at = NULL",
    )
    .bind(identity_hash.as_slice())
    .bind(member.to_string())
    .bind(algorithm_id)
    .bind(&new_public_key)
    .bind(&new_digest)
    .bind(new_epoch)
    .bind(reason_code)
    .bind(rotation_id)
    .execute(&mut *tx)
    .await?;

    sqlx::query(
        "UPDATE institutional_pq_key_rotations
         SET status = 'confirmed', confirmed_at = now(), confirmed_by = $2
         WHERE id = $1",
    )
    .bind(rotation_id)
    .bind(authority.to_string())
    .execute(&mut *tx)
    .await?;
    tx.commit().await?;

    let _ = old_digest;
    Ok(Json(ConfirmInstitutionalPqKeyRotationResponse {
        identity_hash: hex::encode(identity_hash),
        member: member.to_string(),
        algorithm_id,
        previous_epoch,
        new_epoch,
        new_public_key_digest: new_digest,
        reason_code,
        consent_digest,
        status: "confirmed".to_string(),
    }))
}

/// Q-039: emergency, non-terminal suspension. Immediately blocks new
/// attestations; historical signatures remain verifiable.
async fn suspend_member_pq_key(
    State(state): State<AppState>,
    auth: SignedRequest,
    OriginalUri(uri): OriginalUri,
    Json(payload): Json<SuspendMemberPqKeyRequest>,
) -> Result<Json<SuspendMemberPqKeyResponse>, AppError> {
    require_wallet_auth(&auth, &state, &payload.authority, &uri)?;
    validate_reason_code(payload.reason_code)?;
    let identity_hash = decode_hex32(&payload.identity_hash, "identity_hash")?;
    let member = base58_to_pubkey(&payload.member)?;
    let existing: Option<(i64,)> = sqlx::query_as(
        "SELECT keyset_epoch FROM institutional_pq_keys
         WHERE identity_hash = $1 AND member = $2",
    )
    .bind(identity_hash.as_slice())
    .bind(member.to_string())
    .fetch_optional(&state.pool)
    .await?;
    let Some((epoch,)) = existing else {
        return Err(AppError::not_found(
            "member has no registered PQ key to suspend",
        ));
    };
    let now = chrono::Utc::now();
    let mut tx = state.pool.begin().await?;
    sqlx::query(
        "UPDATE institutional_pq_keys
         SET status = 'suspended', suspended_at = $3, suspended_by = $4,
             suspension_reason = $5, updated_at = now()
         WHERE identity_hash = $1 AND member = $2",
    )
    .bind(identity_hash.as_slice())
    .bind(member.to_string())
    .bind(now)
    .bind(&payload.authority)
    .bind(i16::from(payload.reason_code))
    .execute(&mut *tx)
    .await?;
    sqlx::query(
        "UPDATE institutional_pq_key_history
         SET status = 'suspended'
         WHERE identity_hash = $1 AND member = $2 AND key_version = $3
           AND status <> 'retired'",
    )
    .bind(identity_hash.as_slice())
    .bind(member.to_string())
    .bind(epoch)
    .execute(&mut *tx)
    .await?;
    tx.commit().await?;

    Ok(Json(SuspendMemberPqKeyResponse {
        identity_hash: hex::encode(identity_hash),
        member: member.to_string(),
        status: "suspended".to_string(),
        reason_code: payload.reason_code,
        suspended_at: now.to_rfc3339(),
    }))
}

/// Q-039: reinstate a suspended member PQ key (non-terminal suspension).
async fn reinstate_member_pq_key(
    State(state): State<AppState>,
    auth: SignedRequest,
    OriginalUri(uri): OriginalUri,
    Json(payload): Json<ReinstateMemberPqKeyRequest>,
) -> Result<Json<ReinstateMemberPqKeyResponse>, AppError> {
    require_wallet_auth(&auth, &state, &payload.authority, &uri)?;
    let identity_hash = decode_hex32(&payload.identity_hash, "identity_hash")?;
    let member = base58_to_pubkey(&payload.member)?;
    let existing: Option<(i64, String)> = sqlx::query_as(
        "SELECT keyset_epoch, status FROM institutional_pq_keys
         WHERE identity_hash = $1 AND member = $2",
    )
    .bind(identity_hash.as_slice())
    .bind(member.to_string())
    .fetch_optional(&state.pool)
    .await?;
    let Some((epoch, status)) = existing else {
        return Err(AppError::not_found(
            "member has no registered PQ key to reinstate",
        ));
    };
    if status == "retired" {
        return Err(AppError::bad_request(
            "retired member PQ key cannot be reinstated",
        ));
    }
    let mut tx = state.pool.begin().await?;
    sqlx::query(
        "UPDATE institutional_pq_keys
         SET status = 'active', suspended_at = NULL, suspended_by = NULL,
             suspension_reason = NULL, updated_at = now()
         WHERE identity_hash = $1 AND member = $2",
    )
    .bind(identity_hash.as_slice())
    .bind(member.to_string())
    .execute(&mut *tx)
    .await?;
    sqlx::query(
        "UPDATE institutional_pq_key_history
         SET status = 'active'
         WHERE identity_hash = $1 AND member = $2 AND key_version = $3
           AND status <> 'retired'",
    )
    .bind(identity_hash.as_slice())
    .bind(member.to_string())
    .bind(epoch)
    .execute(&mut *tx)
    .await?;
    tx.commit().await?;

    Ok(Json(ReinstateMemberPqKeyResponse {
        identity_hash: hex::encode(identity_hash),
        member: member.to_string(),
        status: "active".to_string(),
    }))
}

/// Q-039: read current + append-only historical key versions for a member.
async fn get_institutional_pq_key_history(
    State(state): State<AppState>,
    Path((identity_hash, member)): Path<(String, String)>,
) -> Result<Json<InstitutionalPqKeyHistoryResponse>, AppError> {
    let identity_hash = decode_hex32(&identity_hash, "identity_hash")?;
    let member = base58_to_pubkey(&member)?;
    type HistoryRow = (
        i16,
        String,
        i64,
        String,
        Option<i16>,
        chrono::DateTime<chrono::Utc>,
        Option<chrono::DateTime<chrono::Utc>>,
    );
    let rows: Vec<HistoryRow> = sqlx::query_as(
        "SELECT algorithm_id, public_key_digest, key_version, status,
                reason_code, created_at, retired_at
         FROM institutional_pq_key_history
         WHERE identity_hash = $1 AND member = $2
         ORDER BY key_version ASC",
    )
    .bind(identity_hash.as_slice())
    .bind(member.to_string())
    .fetch_all(&state.pool)
    .await?;
    if rows.is_empty() {
        return Err(AppError::not_found("member PQ key history not found"));
    }
    let current_version: Option<i64> = sqlx::query_scalar(
        "SELECT keyset_epoch FROM institutional_pq_keys
         WHERE identity_hash = $1 AND member = $2",
    )
    .bind(identity_hash.as_slice())
    .bind(member.to_string())
    .fetch_optional(&state.pool)
    .await?;
    let history: Vec<InstitutionalPqKeyVersionView> = rows
        .into_iter()
        .map(
            |(
                algorithm_id,
                public_key_digest,
                key_version,
                status,
                reason_code,
                created_at,
                retired_at,
            )| InstitutionalPqKeyVersionView {
                algorithm_id,
                public_key_digest,
                key_version,
                status,
                reason_code,
                created_at,
                retired_at,
            },
        )
        .collect();
    let current = current_version.and_then(|v| {
        history
            .iter()
            .find(|row| row.key_version == v)
            .map(|row| InstitutionalPqKeyVersionView {
                algorithm_id: row.algorithm_id,
                public_key_digest: row.public_key_digest.clone(),
                key_version: row.key_version,
                status: row.status.clone(),
                reason_code: row.reason_code,
                created_at: row.created_at,
                retired_at: row.retired_at,
            })
    });
    Ok(Json(InstitutionalPqKeyHistoryResponse {
        identity_hash: hex::encode(identity_hash),
        member: member.to_string(),
        current,
        history,
    }))
}

async fn institutional_sign(
    State(state): State<AppState>,
    auth: SignedRequest,
    OriginalUri(uri): OriginalUri,
    Json(payload): Json<InstitutionalSignRequest>,
) -> Result<Json<InstitutionalSignResponse>, AppError> {
    require_wallet_auth(&auth, &state, &payload.member, &uri)?;
    let identity_hash = decode_hex32(&payload.identity_hash, "identity_hash")?;
    let action_hash = decode_hex32(&payload.action_hash, "action_hash")?;
    let member = base58_to_pubkey(&payload.member)?;

    // A member that registered an ML-DSA key must have a verified PQ
    // signature on this exact action before the wallet instruction is built.
    // Suspended keys are blocked from new attestations; historical signatures
    // remain verifiable through the verify endpoint.
    let pq_key: Option<(i16, String)> = sqlx::query_as(
        "SELECT algorithm_id, status FROM institutional_pq_keys
         WHERE identity_hash = $1 AND member = $2",
    )
    .bind(identity_hash.as_slice())
    .bind(member.to_string())
    .fetch_optional(&state.pool)
    .await?;
    if let Some((_algorithm_id, status)) = pq_key {
        if status != "active" {
            return Err(AppError::Forbidden(format!(
                "member PQ key is {status}; suspended/retired keys cannot authorise new attestations"
            )));
        }
        let verified: Option<(i64,)> = sqlx::query_as(
            "SELECT id FROM institutional_pq_signatures
             WHERE identity_hash = $1 AND action_hash = $2 AND member = $3",
        )
        .bind(identity_hash.as_slice())
        .bind(action_hash.as_slice())
        .bind(member.to_string())
        .fetch_optional(&state.pool)
        .await?;
        if verified.is_none() {
            return Err(AppError::Forbidden(
                "member has a registered PQ key; submit a verified ML-DSA signature via \
                 /institutional-sign/pq before building the signing instruction"
                    .to_string(),
            ));
        }
    }

    Ok(Json(sign_response(&identity_hash, action_hash, member)))
}

async fn institutional_sign_pq(
    State(state): State<AppState>,
    auth: SignedRequest,
    OriginalUri(uri): OriginalUri,
    Json(payload): Json<InstitutionalSignPqRequest>,
) -> Result<Json<InstitutionalSignPqResponse>, AppError> {
    require_wallet_auth(&auth, &state, &payload.member, &uri)?;
    let identity_hash = decode_hex32(&payload.identity_hash, "identity_hash")?;
    let action_hash = decode_hex32(&payload.action_hash, "action_hash")?;
    let member = base58_to_pubkey(&payload.member)?;
    let member_bytes: [u8; 32] = member.to_bytes();

    let Some((algorithm_id, public_key, keyset_epoch, key_status)): Option<(
        i16,
        Vec<u8>,
        i64,
        String,
    )> = sqlx::query_as(
        "SELECT algorithm_id, public_key, keyset_epoch, status FROM institutional_pq_keys
         WHERE identity_hash = $1 AND member = $2",
    )
    .bind(identity_hash.as_slice())
    .bind(member.to_string())
    .fetch_optional(&state.pool)
    .await?
    else {
        return Err(AppError::bad_request(
            "member has no registered PQ key; register one via /institutional-identity/pq-key",
        ));
    };
    if key_status != "active" {
        return Err(AppError::Forbidden(format!(
            "member PQ key is {key_status}; suspended/retired keys cannot authorise new attestations"
        )));
    }
    let algorithm_id = u8::try_from(algorithm_id)
        .map_err(|_| AppError::internal("stored PQ algorithm id out of range"))?;
    let suite = pq_suite(algorithm_id)
        .ok_or_else(|| AppError::internal("stored PQ algorithm is not a signature suite"))?;
    let (_, signature_len) = pq_key_and_signature_lengths(algorithm_id)?;

    let signature = hex::decode(&payload.signature)
        .map_err(|_| AppError::bad_request("signature must be valid hex"))?;
    if signature.len() != signature_len {
        return Err(AppError::bad_request(format!(
            "ML-DSA signature must be {signature_len} bytes, got {}",
            signature.len()
        )));
    }

    let message = institutional_action_message(
        &identity_hash,
        &member_bytes,
        &action_hash,
        u64::try_from(keyset_epoch).map_err(|_| AppError::internal("negative keyset epoch"))?,
    );
    suite
        .verify(&public_key, &message, &signature)
        .map_err(|_| AppError::unauthorized("ML-DSA signature does not verify"))?;

    let message_digest = Sha256::digest(&message).to_vec();
    sqlx::query(
        "INSERT INTO institutional_pq_signatures
            (identity_hash, action_hash, member, algorithm_id, signature,
             message_digest, keyset_epoch)
         VALUES ($1, $2, $3, $4, $5, $6, $7)
         ON CONFLICT (identity_hash, action_hash, member) DO NOTHING",
    )
    .bind(identity_hash.as_slice())
    .bind(action_hash.as_slice())
    .bind(member.to_string())
    .bind(i16::from(algorithm_id))
    .bind(&signature)
    .bind(&message_digest)
    .bind(keyset_epoch)
    .execute(&state.pool)
    .await?;

    // A concurrent duplicate is a conflict; a repeated submission of the same
    // verified action is idempotent because the signature bytes are stored
    // once and the instruction is deterministic.
    Ok(Json(InstitutionalSignPqResponse {
        verified: true,
        identity_hash: hex::encode(identity_hash),
        action_hash: hex::encode(action_hash),
        member: member.to_string(),
        algorithm_id,
        keyset_epoch,
        message_digest: hex::encode(&message_digest),
        instruction: sign_response(&identity_hash, action_hash, member),
    }))
}

async fn get_institutional_pq_message(
    State(state): State<AppState>,
    Path((identity_hash, action_hash, member)): Path<(String, String, String)>,
) -> Result<Json<InstitutionalPqMessageResponse>, AppError> {
    let identity_hash = decode_hex32(&identity_hash, "identity_hash")?;
    let action_hash = decode_hex32(&action_hash, "action_hash")?;
    let member = base58_to_pubkey(&member)?;
    let member_bytes: [u8; 32] = member.to_bytes();

    let key: Option<(i16, i64)> = sqlx::query_as(
        "SELECT algorithm_id, keyset_epoch FROM institutional_pq_keys
         WHERE identity_hash = $1 AND member = $2",
    )
    .bind(identity_hash.as_slice())
    .bind(member.to_string())
    .fetch_optional(&state.pool)
    .await?;
    let (algorithm_id, keyset_epoch) = match key {
        Some((algorithm_id, epoch)) => (u8::try_from(algorithm_id).ok(), epoch),
        None => (None, 0),
    };
    let epoch =
        u64::try_from(keyset_epoch).map_err(|_| AppError::internal("negative keyset epoch"))?;
    let message = institutional_action_message(&identity_hash, &member_bytes, &action_hash, epoch);
    Ok(Json(InstitutionalPqMessageResponse {
        identity_hash: hex::encode(identity_hash),
        member: member.to_string(),
        action_hash: hex::encode(action_hash),
        algorithm_id,
        keyset_epoch,
        message_digest: sha256_hex(&message),
        message_hex: hex::encode(message),
    }))
}

async fn verify_institutional_signature(
    State(state): State<AppState>,
    Path((identity_hash, action_hash)): Path<(String, String)>,
) -> Result<Json<VerifyInstitutionalSignatureResponse>, AppError> {
    let identity_hash = decode_hex32(&identity_hash, "identity_hash")?;
    let action_hash = decode_hex32(&action_hash, "action_hash")?;

    let (inst_pda, _inst_bump) = derive_institutional_identity_pda(&identity_hash);
    let (sig_pda, _sig_bump) = derive_institutional_signature_pda(&inst_pda, &action_hash);

    type PqRow = (
        String,
        i16,
        Vec<u8>,
        chrono::DateTime<chrono::Utc>,
        i64,
        Vec<u8>,
    );
    let pq_rows: Vec<PqRow> = sqlx::query_as(
        "SELECT member, algorithm_id, message_digest, verified_at,
                keyset_epoch, signature
         FROM institutional_pq_signatures
         WHERE identity_hash = $1 AND action_hash = $2
         ORDER BY verified_at ASC",
    )
    .bind(identity_hash.as_slice())
    .bind(action_hash.as_slice())
    .fetch_all(&state.pool)
    .await?;
    let mut pq_signatures = Vec::with_capacity(pq_rows.len());
    for (member_str, algorithm_id, message_digest, verified_at, keyset_epoch, signature) in pq_rows
    {
        // Re-verify historical signatures against the archived key version,
        // even after suspension or rotation.
        let member_pk = base58_to_pubkey(&member_str)?;
        let epoch_u64 =
            u64::try_from(keyset_epoch).map_err(|_| AppError::internal("negative keyset epoch"))?;
        let message = institutional_action_message(
            &identity_hash,
            &member_pk.to_bytes(),
            &action_hash,
            epoch_u64,
        );
        let archived: Option<(Vec<u8>, String)> = sqlx::query_as(
            "SELECT public_key, status FROM institutional_pq_key_history
             WHERE identity_hash = $1 AND member = $2 AND key_version = $3",
        )
        .bind(identity_hash.as_slice())
        .bind(&member_str)
        .bind(keyset_epoch)
        .fetch_optional(&state.pool)
        .await?;
        let (key_status, cryptographically_valid) = match archived {
            Some((public_key, status)) => {
                let algorithm_u8 = u8::try_from(algorithm_id).unwrap_or(0);
                let valid = pq_suite(algorithm_u8)
                    .and_then(|suite| suite.verify(&public_key, &message, &signature).ok())
                    .is_some();
                (status, valid)
            }
            None => ("unavailable".to_string(), false),
        };
        pq_signatures.push(InstitutionalPqSignatureRow {
            member: member_str,
            algorithm_id,
            keyset_epoch,
            message_digest: hex::encode(message_digest),
            verified_at,
            key_status,
            cryptographically_valid,
        });
    }

    type SignatureRow = (
        String,
        String,
        String,
        serde_json::Value,
        i16,
        i64,
        bool,
        Option<i64>,
        Option<String>,
        chrono::DateTime<chrono::Utc>,
    );
    let signature_row: Option<SignatureRow> = sqlx::query_as(
        "SELECT pda, institutional_identity, action_hash, signer_wallets, signer_count, \
                signed_at, chain_verified, chain_slot, chain_signature, mirrored_at \
         FROM institutional_signatures \
         WHERE institutional_identity = $1 AND action_hash = $2",
    )
    .bind(inst_pda.to_string())
    .bind(hex::encode(action_hash))
    .fetch_optional(&state.pool)
    .await?;
    let onchain_signature: Option<InstitutionalSignatureView> = signature_row
        .map(
            |(
                pda,
                institutional_identity,
                action_hash,
                signer_wallets,
                signer_count,
                signed_at,
                chain_verified,
                chain_slot,
                chain_signature,
                mirrored_at,
            )|
             -> Result<InstitutionalSignatureView, AppError> {
                let signer_wallets: Vec<String> =
                    serde_json::from_value(signer_wallets).unwrap_or_default();
                let signer_count = u8::try_from(signer_count)
                    .map_err(|_| AppError::internal("corrupt mirrored signer_count"))?;
                Ok(InstitutionalSignatureView {
                    pda,
                    institutional_identity,
                    action_hash,
                    signer_wallets,
                    signer_count,
                    signed_at,
                    chain_verified,
                    chain_slot,
                    chain_signature,
                    mirrored_at,
                })
            },
        )
        .transpose()?;

    Ok(Json(VerifyInstitutionalSignatureResponse {
        program_id: IDENTITY_PROGRAM_ID.to_string(),
        instruction: "verify_institutional_signature".to_string(),
        accounts: VerifyInstitutionalSignatureAccounts {
            institutional_identity: inst_pda.to_string(),
            institutional_signature: sig_pda.to_string(),
        },
        args: VerifyInstitutionalSignatureArgs { action_hash },
        institutional_identity_pda: inst_pda.to_string(),
        institutional_signature_pda: sig_pda.to_string(),
        pq_signatures,
        onchain_signature,
    }))
}

/// Read the mirrored on-chain `InstitutionalIdentity` account (Sprint 073).
///
/// Rows exist only from the indexer decoding the authoritative PDA. When no
/// row is mirrored yet this fails closed with the PDA to read over RPC; it
/// never fabricates zeroed state.
async fn get_institutional_identity(
    State(state): State<AppState>,
    Path(identity_hash): Path<String>,
) -> Result<Json<InstitutionalIdentityView>, AppError> {
    let identity_hash = decode_hex32(&identity_hash, "identity_hash")?;
    let identity_hash_hex = hex::encode(identity_hash);
    let (derived_pda, _bump) = derive_institutional_identity_pda(&identity_hash);
    type IdentityRow = (
        String,
        String,
        String,
        String,
        serde_json::Value,
        i16,
        i16,
        i16,
        i64,
        i64,
        bool,
        Option<i64>,
        Option<String>,
        chrono::DateTime<chrono::Utc>,
    );
    let row: Option<IdentityRow> = sqlx::query_as(
        "SELECT pda, identity_hash, name, authority_wallet, members, member_count, \
                required_signatures, status, created_at, updated_at, \
                chain_verified, chain_slot, chain_signature, mirrored_at \
         FROM institutional_identities WHERE identity_hash = $1",
    )
    .bind(&identity_hash_hex)
    .fetch_optional(&state.pool)
    .await?;
    let Some((
        pda,
        identity_hash_hex,
        name,
        authority_wallet,
        members,
        member_count,
        required_signatures,
        status,
        created_at,
        updated_at,
        chain_verified,
        chain_slot,
        chain_signature,
        mirrored_at,
    )) = row
    else {
        return Err(AppError::not_found(format!(
            "institutional identity {} is not in the chain mirror yet; read the PDA {} over RPC",
            identity_hash_hex, derived_pda
        )));
    };
    let member_count =
        u8::try_from(member_count).map_err(|_| AppError::internal("corrupt member_count"))?;
    let required_signatures = u8::try_from(required_signatures)
        .map_err(|_| AppError::internal("corrupt required_signatures"))?;
    let status = u8::try_from(status).map_err(|_| AppError::internal("corrupt status"))?;
    let members: Vec<String> = serde_json::from_value(members).unwrap_or_default();
    let note = if chain_verified {
        "mirrored from the on-chain institutional identity account; transaction provenance verified"
    } else {
        "mirrored from the on-chain institutional identity account; transaction provenance not yet verified"
    };
    Ok(Json(InstitutionalIdentityView {
        pda,
        identity_hash: identity_hash_hex,
        available: true,
        note: note.to_string(),
        name,
        authority_wallet,
        members,
        member_count,
        required_signatures,
        status,
        status_label: institutional_status_label(status).to_string(),
        created_at,
        updated_at,
        chain_verified,
        chain_slot,
        chain_signature,
        mirrored_at,
    }))
}

#[cfg(test)]
mod tests {
    use super::*;
    use ed25519_dalek::{Signer, SigningKey};

    #[test]
    fn canonical_message_binds_identity_member_action_and_epoch() {
        let identity = [1u8; 32];
        let member = [2u8; 32];
        let action = [3u8; 32];
        let msg = institutional_action_message(&identity, &member, &action, 7);
        assert!(msg.starts_with(INSTITUTIONAL_ACTION_DOMAIN));
        assert_eq!(
            msg.len(),
            INSTITUTIONAL_ACTION_DOMAIN.len() + 32 + 32 + 32 + 8
        );
        assert_eq!(
            msg[INSTITUTIONAL_ACTION_DOMAIN.len()..INSTITUTIONAL_ACTION_DOMAIN.len() + 32],
            identity
        );
        let different = institutional_action_message(&identity, &member, &action, 8);
        assert_ne!(msg, different, "epoch must be bound into the message");
    }

    #[test]
    fn pq_suite_accepts_only_ml_dsa_ids() {
        assert!(pq_suite(AlgorithmId::ML_DSA_44.get()).is_some());
        assert!(pq_suite(AlgorithmId::ML_DSA_65.get()).is_some());
        assert!(pq_suite(AlgorithmId::ML_DSA_87.get()).is_some());
        assert!(pq_suite(AlgorithmId::SLH_DSA_SHA2_256S.get()).is_none());
        assert!(pq_suite(0).is_none());
    }

    fn test_state(pool: sqlx::PgPool) -> AppState {
        use crate::auth::ApiAuthority;
        use crate::storage::StorageBackend;
        use std::sync::Arc;
        AppState {
            pool,
            geo: None,
            api_authority: ApiAuthority(None),
            api_pq_authority: None,
            api_slh_dsa_authority: None,
            api_root_ml_dsa_authority: None,
            vrf_oracle_pubkey: None,
            storage: Arc::new(StorageBackend::Local {
                root: std::env::temp_dir().join(format!("terra-inst-{}", uuid::Uuid::new_v4())),
            }),
            zk: None,
        }
    }

    fn signed(
        signer: &SigningKey,
        path: &str,
        nonce: u8,
    ) -> (SignedRequest, axum::extract::OriginalUri) {
        let timestamp = chrono::Utc::now().timestamp();
        let body_hash = hex::encode([nonce; 32]);
        let payload = format!("POST\n{path}\n{body_hash}\n{timestamp}");
        (
            SignedRequest {
                signature: signer.sign(payload.as_bytes()),
                timestamp,
                body_hash_hex: body_hash,
            },
            axum::extract::OriginalUri(axum::http::Uri::try_from(path).expect("uri")),
        )
    }

    #[tokio::test]
    async fn institutional_builder_rejects_wrong_signer() {
        let Ok(database_url) = std::env::var("DATABASE_URL") else {
            eprintln!("skipping DB-backed institutional test: DATABASE_URL is not set");
            return;
        };
        let pool = sqlx::PgPool::connect(&database_url)
            .await
            .expect("connect test database");
        let state = test_state(pool);

        let owner = SigningKey::from_bytes(&[51u8; 32]);
        let attacker = SigningKey::from_bytes(&[52u8; 32]);
        let path = "/api/v1/institutional/institutional-identity/create";
        let (auth, uri) = signed(&attacker, path, 3);
        let error = create_institutional_identity(
            State(state),
            auth,
            uri,
            Json(CreateInstitutionalIdentityRequest {
                name: "Ministry".to_string(),
                identity_hash: hex::encode([61u8; 32]),
                required_signatures: 1,
                authority: bs58::encode(owner.verifying_key().as_bytes()).into_string(),
            }),
        )
        .await
        .unwrap_err();
        assert!(matches!(error, AppError::Unauthorized(_)));
    }

    #[tokio::test]
    async fn institutional_pq_signature_gates_the_wallet_instruction() {
        use terra_crypto::suites::ml_dsa_65_sign_from_seed;

        let Ok(database_url) = std::env::var("DATABASE_URL") else {
            eprintln!("skipping DB-backed institutional PQ test: DATABASE_URL is not set");
            return;
        };
        let pool = sqlx::PgPool::connect(&database_url)
            .await
            .expect("connect test database");
        let state = test_state(pool.clone());

        let member = SigningKey::from_bytes(&[53u8; 32]);
        let wallet = bs58::encode(member.verifying_key().as_bytes()).into_string();
        let identity_hash = [62u8; 32];
        let action_hash = [63u8; 32];
        let (public_key, _) = ml_dsa_65_sign_from_seed(&[54u8; 32], b"probe").expect("probe sign");
        let algorithm_id = AlgorithmId::ML_DSA_65.get();

        let key_path = "/api/v1/institutional/institutional-identity/pq-key";
        let (key_auth, key_uri) = signed(&member, key_path, 4);
        let Json(key) = register_institutional_pq_key(
            State(state.clone()),
            key_auth,
            key_uri,
            Json(RegisterInstitutionalPqKeyRequest {
                identity_hash: hex::encode(identity_hash),
                member: wallet.clone(),
                algorithm_id,
                public_key: hex::encode(&public_key),
            }),
        )
        .await
        .expect("register pq key");
        assert!(key.registered);
        assert_eq!(key.keyset_epoch, 0);

        // The legacy builder is now closed until a PQ signature is verified.
        let sign_path = "/api/v1/institutional/institutional-sign";
        let (sign_auth, sign_uri) = signed(&member, sign_path, 5);
        let error = institutional_sign(
            State(state.clone()),
            sign_auth,
            sign_uri,
            Json(InstitutionalSignRequest {
                identity_hash: hex::encode(identity_hash),
                action_hash: hex::encode(action_hash),
                member: wallet.clone(),
            }),
        )
        .await
        .unwrap_err();
        assert!(matches!(error, AppError::Forbidden(_)));

        // Message helper matches the verifier's canonical bytes.
        let Json(message) = get_institutional_pq_message(
            State(state.clone()),
            Path((
                hex::encode(identity_hash),
                hex::encode(action_hash),
                wallet.clone(),
            )),
        )
        .await
        .expect("message");
        assert_eq!(message.algorithm_id, Some(algorithm_id));
        assert_eq!(
            message.message_hex,
            hex::encode(institutional_action_message(
                &identity_hash,
                &member.verifying_key().to_bytes(),
                &action_hash,
                0
            ))
        );

        let signature = {
            let message_bytes = hex::decode(&message.message_hex).expect("hex");
            // `ml_dsa_65_sign_from_seed` re-derives the key from the seed, so
            // sign with the same seed used above.
            let (_, sig) =
                ml_dsa_65_sign_from_seed(&[54u8; 32], &message_bytes).expect("sign action");
            sig
        };
        let pq_path = "/api/v1/institutional/institutional-sign/pq";
        let (pq_auth, pq_uri) = signed(&member, pq_path, 6);
        let Json(verified) = institutional_sign_pq(
            State(state.clone()),
            pq_auth,
            pq_uri,
            Json(InstitutionalSignPqRequest {
                identity_hash: hex::encode(identity_hash),
                action_hash: hex::encode(action_hash),
                member: wallet.clone(),
                signature: hex::encode(&signature),
            }),
        )
        .await
        .expect("verify pq signature");
        assert!(verified.verified);
        assert_eq!(verified.keyset_epoch, 0);
        assert_eq!(verified.instruction.instruction, "institutional_sign");

        // A malformed signature fails closed.
        let (bad_auth, bad_uri) = signed(&member, pq_path, 7);
        let error = institutional_sign_pq(
            State(state.clone()),
            bad_auth,
            bad_uri,
            Json(InstitutionalSignPqRequest {
                identity_hash: hex::encode(identity_hash),
                action_hash: hex::encode(action_hash),
                member: wallet.clone(),
                signature: hex::encode(vec![0u8; 3309]),
            }),
        )
        .await
        .unwrap_err();
        assert!(matches!(error, AppError::Unauthorized(_)));

        // With the attestation stored, the wallet instruction is emitted.
        let (ok_auth, ok_uri) = signed(&member, sign_path, 8);
        let Json(built) = institutional_sign(
            State(state.clone()),
            ok_auth,
            ok_uri,
            Json(InstitutionalSignRequest {
                identity_hash: hex::encode(identity_hash),
                action_hash: hex::encode(action_hash),
                member: wallet.clone(),
            }),
        )
        .await
        .expect("build sign instruction after PQ verification");
        assert_eq!(built.instruction, "institutional_sign");

        let Json(verify) = verify_institutional_signature(
            State(state),
            Path((hex::encode(identity_hash), hex::encode(action_hash))),
        )
        .await
        .expect("verify view");
        assert_eq!(verify.pq_signatures.len(), 1);
        assert_eq!(verify.pq_signatures[0].member, wallet);

        sqlx::query("DELETE FROM institutional_pq_signatures WHERE identity_hash = $1")
            .bind(identity_hash.as_slice())
            .execute(&pool)
            .await
            .expect("clean pq signatures");
        sqlx::query("DELETE FROM institutional_pq_key_history WHERE identity_hash = $1")
            .bind(identity_hash.as_slice())
            .execute(&pool)
            .await
            .expect("clean pq key history");
        sqlx::query("DELETE FROM institutional_pq_keys WHERE identity_hash = $1")
            .bind(identity_hash.as_slice())
            .execute(&pool)
            .await
            .expect("clean pq keys");
    }

    #[tokio::test]
    async fn institutional_pq_key_rotation_two_party_timelock_suspension_and_history() {
        use terra_crypto::suites::ml_dsa_65_sign_from_seed;

        let Ok(database_url) = std::env::var("DATABASE_URL") else {
            eprintln!("skipping DB-backed institutional PQ rotation test: DATABASE_URL is not set");
            return;
        };
        let pool = sqlx::PgPool::connect(&database_url)
            .await
            .expect("connect test database");
        let state = test_state(pool.clone());

        let member = SigningKey::from_bytes(&[55u8; 32]);
        let wallet = bs58::encode(member.verifying_key().as_bytes()).into_string();
        let authority = SigningKey::from_bytes(&[56u8; 32]);
        let authority_wallet = bs58::encode(authority.verifying_key().as_bytes()).into_string();
        let identity_hash = [64u8; 32];
        let algorithm_id = AlgorithmId::ML_DSA_65.get();
        let old_seed = [57u8; 32];
        let new_seed = [58u8; 32];

        let clean = || async {
            let _ =
                sqlx::query("DELETE FROM institutional_pq_key_history WHERE identity_hash = $1")
                    .bind(identity_hash.as_slice())
                    .execute(&pool)
                    .await;
            let _ = sqlx::query("DELETE FROM institutional_pq_signatures WHERE identity_hash = $1")
                .bind(identity_hash.as_slice())
                .execute(&pool)
                .await;
            let _ =
                sqlx::query("DELETE FROM institutional_pq_key_rotations WHERE identity_hash = $1")
                    .bind(identity_hash.as_slice())
                    .execute(&pool)
                    .await;
            let _ = sqlx::query("DELETE FROM institutional_pq_keys WHERE identity_hash = $1")
                .bind(identity_hash.as_slice())
                .execute(&pool)
                .await;
        };
        clean().await;

        // Register an initial key (member signs).
        let (public_key, _) = ml_dsa_65_sign_from_seed(&old_seed, b"initial").expect("probe sign");
        let key_path = "/api/v1/institutional/institutional-identity/pq-key";
        let (auth, uri) = signed(&member, key_path, 1);
        let Json(reg) = register_institutional_pq_key(
            State(state.clone()),
            auth,
            uri,
            Json(RegisterInstitutionalPqKeyRequest {
                identity_hash: hex::encode(identity_hash),
                member: wallet.clone(),
                algorithm_id,
                public_key: hex::encode(&public_key),
            }),
        )
        .await
        .expect("register initial pq key");
        assert!(reg.registered);
        assert_eq!(reg.keyset_epoch, 0);

        // Idempotent re-register preserves same bytes; a different key conflicts.
        let (auth_idem, uri_idem) = signed(&member, key_path, 2);
        let Json(reg_again) = register_institutional_pq_key(
            State(state.clone()),
            auth_idem,
            uri_idem,
            Json(RegisterInstitutionalPqKeyRequest {
                identity_hash: hex::encode(identity_hash),
                member: wallet.clone(),
                algorithm_id,
                public_key: hex::encode(&public_key),
            }),
        )
        .await
        .expect("idempotent re-register");
        assert!(reg_again.registered);
        assert_eq!(reg_again.keyset_epoch, 0);
        let (new_public_key, _) =
            ml_dsa_65_sign_from_seed(&new_seed, b"rotated").expect("probe sign");
        let (auth_conflict, uri_conflict) = signed(&member, key_path, 3);
        let err = register_institutional_pq_key(
            State(state.clone()),
            auth_conflict,
            uri_conflict,
            Json(RegisterInstitutionalPqKeyRequest {
                identity_hash: hex::encode(identity_hash),
                member: wallet.clone(),
                algorithm_id,
                public_key: hex::encode(&new_public_key),
            }),
        )
        .await
        .unwrap_err();
        assert!(matches!(err, AppError::Conflict(_)));

        // Verify a historical action under epoch 0 before rotation.
        let action_hash = [0x77u8; 32];
        let old_message = institutional_action_message(
            &identity_hash,
            &member.verifying_key().to_bytes(),
            &action_hash,
            0,
        );
        let (_, old_sig) = ml_dsa_65_sign_from_seed(&old_seed, &old_message).expect("sign old");
        let (pq_auth, pq_uri) = signed(&member, "/api/v1/institutional/institutional-sign/pq", 4);
        let _ = institutional_sign_pq(
            State(state.clone()),
            pq_auth,
            pq_uri,
            Json(InstitutionalSignPqRequest {
                identity_hash: hex::encode(identity_hash),
                action_hash: hex::encode(action_hash),
                member: wallet.clone(),
                signature: hex::encode(&old_sig),
            }),
        )
        .await
        .expect("verify old signature");

        // Authority initiates old -> new with reason code (scheduled = 1).
        let rotate_req_path = "/api/v1/institutional/institutional-identity/pq-key/rotate";
        let (auth2, uri2) = signed(&authority, rotate_req_path, 5);
        let before_request = chrono::Utc::now();
        let Json(rot) = rotate_institutional_pq_key(
            State(state.clone()),
            auth2,
            uri2,
            Json(RotateInstitutionalPqKeyRequest {
                identity_hash: hex::encode(identity_hash),
                member: wallet.clone(),
                authority: authority_wallet.clone(),
                algorithm_id,
                new_public_key: hex::encode(&new_public_key),
                reason_code: 1,
            }),
        )
        .await
        .expect("rotate pq key");
        assert_eq!(rot.status, "pending");
        assert_eq!(rot.previous_epoch, 0);
        assert_eq!(rot.new_epoch, 0); // not yet active
        assert_eq!(rot.reason_code, 1);
        assert_ne!(rot.new_public_key_digest, sha256_hex(&public_key));
        let effective = chrono::DateTime::parse_from_rfc3339(&rot.effective_at)
            .expect("effective_at rfc3339")
            .with_timezone(&chrono::Utc);
        let delay = effective - before_request;
        assert!(
            delay >= chrono::Duration::hours(72) - chrono::Duration::seconds(5)
                && delay <= chrono::Duration::hours(72) + chrono::Duration::seconds(5),
            "rotation timelock must be 72 h, got {delay}"
        );

        // Cannot rotate again while a rotation is pending.
        let (auth3, uri3) = signed(&authority, rotate_req_path, 6);
        let err = rotate_institutional_pq_key(
            State(state.clone()),
            auth3,
            uri3,
            Json(RotateInstitutionalPqKeyRequest {
                identity_hash: hex::encode(identity_hash),
                member: wallet.clone(),
                authority: authority_wallet.clone(),
                algorithm_id,
                new_public_key: hex::encode(&new_public_key),
                reason_code: 1,
            }),
        )
        .await
        .unwrap_err();
        assert!(matches!(err, AppError::Conflict(_)));

        // Confirm before consent is rejected; consent is required for activation.
        let confirm_path = "/api/v1/institutional/institutional-identity/pq-key/rotate/confirm";
        let (auth4, uri4) = signed(&authority, confirm_path, 7);
        let err = confirm_institutional_pq_key_rotation(
            State(state.clone()),
            auth4,
            uri4,
            Json(ConfirmInstitutionalPqKeyRotationRequest {
                identity_hash: hex::encode(identity_hash),
                member: wallet.clone(),
                authority: authority_wallet.clone(),
            }),
        )
        .await
        .unwrap_err();
        assert!(matches!(err, AppError::BadRequest(_)));

        // Member's new ML-DSA key co-signs the rotation consent message.
        let old_hash = {
            use sha2::{Digest, Sha256};
            let d = Sha256::digest(&public_key);
            let mut out = [0u8; 32];
            out.copy_from_slice(&d);
            out
        };
        let new_hash = {
            use sha2::{Digest, Sha256};
            let d = Sha256::digest(&new_public_key);
            let mut out = [0u8; 32];
            out.copy_from_slice(&d);
            out
        };
        let consent_message = institutional_pq_rotation_consent_message(
            &identity_hash,
            &member.verifying_key().to_bytes(),
            &old_hash,
            &new_hash,
            1,
            algorithm_id,
            1,
        );
        let (_, consent_sig) =
            ml_dsa_65_sign_from_seed(&new_seed, &consent_message).expect("sign consent");
        let consent_path = "/api/v1/institutional/institutional-identity/pq-key/rotate/consent";
        let (consent_auth, consent_uri) = signed(&member, consent_path, 8);
        let Json(consented) = consent_institutional_pq_key_rotation(
            State(state.clone()),
            consent_auth,
            consent_uri,
            Json(ConsentInstitutionalPqKeyRotationRequest {
                identity_hash: hex::encode(identity_hash),
                member: wallet.clone(),
                algorithm_id,
                new_public_key: hex::encode(&new_public_key),
                signature: hex::encode(&consent_sig),
            }),
        )
        .await
        .expect("member consent");
        assert_eq!(consented.status, "consented");
        assert_eq!(consented.consent_digest, sha256_hex(&consent_message));

        // Same consent is idempotent; wrong signature fails closed.
        let (consent_auth2, consent_uri2) = signed(&member, consent_path, 9);
        let _ = consent_institutional_pq_key_rotation(
            State(state.clone()),
            consent_auth2,
            consent_uri2,
            Json(ConsentInstitutionalPqKeyRotationRequest {
                identity_hash: hex::encode(identity_hash),
                member: wallet.clone(),
                algorithm_id,
                new_public_key: hex::encode(&new_public_key),
                signature: hex::encode(&consent_sig),
            }),
        )
        .await
        .expect("idempotent consent");
        let (bad_consent_auth, bad_consent_uri) = signed(&member, consent_path, 10);
        let err = consent_institutional_pq_key_rotation(
            State(state.clone()),
            bad_consent_auth,
            bad_consent_uri,
            Json(ConsentInstitutionalPqKeyRotationRequest {
                identity_hash: hex::encode(identity_hash),
                member: wallet.clone(),
                algorithm_id,
                new_public_key: hex::encode(&new_public_key),
                signature: hex::encode(vec![0u8; 3309]),
            }),
        )
        .await
        .unwrap_err();
        assert!(matches!(err, AppError::Unauthorized(_)));

        // Confirming before the 72 h timelock still fails after consent.
        let (auth5, uri5) = signed(&authority, confirm_path, 11);
        let err = confirm_institutional_pq_key_rotation(
            State(state.clone()),
            auth5,
            uri5,
            Json(ConfirmInstitutionalPqKeyRotationRequest {
                identity_hash: hex::encode(identity_hash),
                member: wallet.clone(),
                authority: authority_wallet.clone(),
            }),
        )
        .await
        .unwrap_err();
        assert!(matches!(err, AppError::BadRequest(_)));

        // Simulate clock maturation for the DB-backed test only (production
        // confirms only after the 72 h wall-clock timelock).
        sqlx::query(
            "UPDATE institutional_pq_key_rotations
             SET effective_at = now() - interval '1 second'
             WHERE identity_hash = $1 AND member = $2 AND status = 'pending'",
        )
        .bind(identity_hash.as_slice())
        .bind(&wallet)
        .execute(&pool)
        .await
        .expect("mature rotation timelock");

        let (auth6, uri6) = signed(&authority, confirm_path, 12);
        let Json(confirmed) = confirm_institutional_pq_key_rotation(
            State(state.clone()),
            auth6,
            uri6,
            Json(ConfirmInstitutionalPqKeyRotationRequest {
                identity_hash: hex::encode(identity_hash),
                member: wallet.clone(),
                authority: authority_wallet.clone(),
            }),
        )
        .await
        .expect("confirm rotation");
        assert_eq!(confirmed.status, "confirmed");
        assert_eq!(confirmed.previous_epoch, 0);
        assert_eq!(confirmed.new_epoch, 1);
        assert_eq!(confirmed.reason_code, 1);
        assert_eq!(confirmed.consent_digest, sha256_hex(&consent_message));

        // Append-only history retains old key version and current new version.
        let Json(history) = get_institutional_pq_key_history(
            State(state.clone()),
            Path((hex::encode(identity_hash), wallet.clone())),
        )
        .await
        .expect("key history");
        assert_eq!(history.history.len(), 2);
        assert_eq!(history.history[0].key_version, 0);
        assert_eq!(history.history[0].status, "retired");
        assert_eq!(
            history.history[0].public_key_digest,
            sha256_hex(&public_key)
        );
        assert!(history.history[0].retired_at.is_some());
        assert_eq!(history.history[1].key_version, 1);
        assert_eq!(history.history[1].status, "active");
        assert_eq!(
            history.history[1].public_key_digest,
            sha256_hex(&new_public_key)
        );
        assert_eq!(history.current.as_ref().map(|c| c.key_version), Some(1));

        // Historical signature still verifies cryptographically against the
        // retired archived key after rotation.
        let Json(verified) = verify_institutional_signature(
            State(state.clone()),
            Path((hex::encode(identity_hash), hex::encode(action_hash))),
        )
        .await
        .expect("verify historical signature after rotation");
        assert_eq!(verified.pq_signatures.len(), 1);
        assert_eq!(verified.pq_signatures[0].keyset_epoch, 0);
        assert_eq!(verified.pq_signatures[0].key_status, "retired");
        assert!(verified.pq_signatures[0].cryptographically_valid);

        // Create a signature under the new key (epoch 1) so we can prove
        // suspended-key historical verification directly below.
        let action_new = [0x78u8; 32];
        let new_message = institutional_action_message(
            &identity_hash,
            &member.verifying_key().to_bytes(),
            &action_new,
            1,
        );
        let (_, new_sig) = ml_dsa_65_sign_from_seed(&new_seed, &new_message).expect("sign new");
        let (pq_auth_new, pq_uri_new) =
            signed(&member, "/api/v1/institutional/institutional-sign/pq", 17);
        let Json(verified_new) = institutional_sign_pq(
            State(state.clone()),
            pq_auth_new,
            pq_uri_new,
            Json(InstitutionalSignPqRequest {
                identity_hash: hex::encode(identity_hash),
                action_hash: hex::encode(action_new),
                member: wallet.clone(),
                signature: hex::encode(&new_sig),
            }),
        )
        .await
        .expect("verify new signature");
        assert_eq!(verified_new.keyset_epoch, 1);

        // Emergency suspension blocks new attestations immediately ...
        let suspend_path = "/api/v1/institutional/institutional-identity/pq-key/suspend";
        let (susp_auth, susp_uri) = signed(&authority, suspend_path, 13);
        let Json(suspended) = suspend_member_pq_key(
            State(state.clone()),
            susp_auth,
            susp_uri,
            Json(SuspendMemberPqKeyRequest {
                identity_hash: hex::encode(identity_hash),
                member: wallet.clone(),
                authority: authority_wallet.clone(),
                reason_code: 0,
            }),
        )
        .await
        .expect("suspend member key");
        assert_eq!(suspended.status, "suspended");
        let sign_path = "/api/v1/institutional/institutional-sign";
        let (sign_auth, sign_uri) = signed(&member, sign_path, 14);
        let err = institutional_sign(
            State(state.clone()),
            sign_auth,
            sign_uri,
            Json(InstitutionalSignRequest {
                identity_hash: hex::encode(identity_hash),
                action_hash: hex::encode(action_hash),
                member: wallet.clone(),
            }),
        )
        .await
        .unwrap_err();
        assert!(matches!(err, AppError::Forbidden(_)));

        // Historical signatures still verify while the current key is
        // suspended (both the retired-key and suspended-key signatures).
        let Json(verified_suspended) = verify_institutional_signature(
            State(state.clone()),
            Path((hex::encode(identity_hash), hex::encode(action_new))),
        )
        .await
        .expect("verify suspended-key historical signature");
        assert_eq!(verified_suspended.pq_signatures.len(), 1);
        assert_eq!(verified_suspended.pq_signatures[0].key_status, "suspended");
        assert!(verified_suspended.pq_signatures[0].cryptographically_valid);
        let Json(verified_retired) = verify_institutional_signature(
            State(state.clone()),
            Path((hex::encode(identity_hash), hex::encode(action_hash))),
        )
        .await
        .expect("verify retired-key historical signature");
        assert_eq!(verified_retired.pq_signatures.len(), 1);
        assert_eq!(verified_retired.pq_signatures[0].key_status, "retired");
        assert!(verified_retired.pq_signatures[0].cryptographically_valid);

        // Suspension is non-terminal: reinstate and new attestation works.
        let reinstate_path = "/api/v1/institutional/institutional-identity/pq-key/reinstate";
        let (re_auth, re_uri) = signed(&authority, reinstate_path, 15);
        let Json(reinstated) = reinstate_member_pq_key(
            State(state.clone()),
            re_auth,
            re_uri,
            Json(ReinstateMemberPqKeyRequest {
                identity_hash: hex::encode(identity_hash),
                member: wallet.clone(),
                authority: authority_wallet,
            }),
        )
        .await
        .expect("reinstate member key");
        assert_eq!(reinstated.status, "active");
        let (sign_auth2, sign_uri2) = signed(&member, sign_path, 16);
        let _ = institutional_sign(
            State(state.clone()),
            sign_auth2,
            sign_uri2,
            Json(InstitutionalSignRequest {
                identity_hash: hex::encode(identity_hash),
                action_hash: hex::encode(action_hash),
                member: wallet.clone(),
            }),
        )
        .await
        .expect("historical action builder works after reinstate");

        clean().await;
    }

    #[tokio::test]
    async fn institutional_mirror_serves_verified_identity_and_signature_records() {
        use crate::identity_indexer::{
            ParsedInstitutionalIdentity, ParsedInstitutionalSignature,
            upsert_institutional_identity, upsert_institutional_signature,
        };
        use crate::indexer::AccountProvenance;

        let Ok(database_url) = std::env::var("DATABASE_URL") else {
            eprintln!("skipping DB-backed institutional mirror test: DATABASE_URL is not set");
            return;
        };
        let pool = sqlx::PgPool::connect(&database_url)
            .await
            .expect("connect test database");
        let state = test_state(pool.clone());

        let mut identity_hash = [0u8; 32];
        identity_hash[..16].copy_from_slice(uuid::Uuid::new_v4().as_bytes());
        identity_hash[16..].copy_from_slice(uuid::Uuid::new_v4().as_bytes());
        let (inst_pda, _) = derive_institutional_identity_pda(&identity_hash);
        let mut action_hash = [0u8; 32];
        action_hash[..16].copy_from_slice(uuid::Uuid::new_v4().as_bytes());
        action_hash[16..].copy_from_slice(uuid::Uuid::new_v4().as_bytes());
        let (sig_pda, _) = derive_institutional_signature_pda(&inst_pda, &action_hash);

        // Mirror a two-member institution with real transaction provenance.
        let authority = [0x11u8; 32];
        let second_member = [0x22u8; 32];
        let parsed_identity = ParsedInstitutionalIdentity {
            name: "Ministry of Test".to_string(),
            identity_hash,
            authority_wallet: authority,
            members: vec![authority, second_member],
            member_count: 2,
            required_signatures: 2,
            status: 0,
            created_at: 1_700_000_000,
            updated_at: 1_700_000_500,
        };
        upsert_institutional_identity(
            &pool,
            &inst_pda,
            &parsed_identity,
            &AccountProvenance::verified(4321, "mirror-test-tx".to_string()),
        )
        .await
        .expect("upsert institutional identity mirror row");

        let Json(view) =
            get_institutional_identity(State(state.clone()), Path(hex::encode(identity_hash)))
                .await
                .expect("read mirrored institutional identity");
        assert_eq!(view.pda, inst_pda.to_string());
        assert_eq!(view.identity_hash, hex::encode(identity_hash));
        assert_eq!(view.name, "Ministry of Test");
        assert_eq!(view.member_count, 2);
        assert_eq!(view.required_signatures, 2);
        assert_eq!(view.status, 0);
        assert_eq!(view.status_label, "active");
        assert_eq!(view.members.len(), 2);
        assert_eq!(
            view.authority_wallet,
            Pubkey::new_from_array(authority).to_string()
        );
        assert!(view.available);
        assert!(view.chain_verified);
        assert_eq!(view.chain_slot, Some(4321));
        assert_eq!(view.chain_signature.as_deref(), Some("mirror-test-tx"));

        // The drift hash trigger must have populated a 64-hex mirror_hash.
        let hash: Option<String> =
            sqlx::query_scalar("SELECT mirror_hash FROM institutional_identities WHERE pda = $1")
                .bind(inst_pda.to_string())
                .fetch_one(&pool)
                .await
                .expect("read identity mirror_hash");
        assert!(hash.is_some_and(|h| h.len() == 64));

        // Mirror the shared signature record for the action.
        let parsed_signature = ParsedInstitutionalSignature {
            institutional_identity: inst_pda.to_bytes(),
            action_hash,
            signer_wallets: vec![authority, second_member],
            signer_count: 2,
            signed_at: 1_700_000_900,
        };
        upsert_institutional_signature(
            &pool,
            &sig_pda,
            &parsed_signature,
            &AccountProvenance::verified(4322, "mirror-sig-tx".to_string()),
        )
        .await
        .expect("upsert institutional signature mirror row");

        let Json(verify) = verify_institutional_signature(
            State(state.clone()),
            Path((hex::encode(identity_hash), hex::encode(action_hash))),
        )
        .await
        .expect("verify view with mirrored signature");
        let record = verify
            .onchain_signature
            .expect("mirrored on-chain signature present");
        assert_eq!(record.pda, sig_pda.to_string());
        assert_eq!(record.signer_count, 2);
        assert_eq!(record.signer_wallets.len(), 2);
        assert_eq!(
            record.signer_wallets[1],
            Pubkey::new_from_array(second_member).to_string()
        );
        assert_eq!(record.signed_at, 1_700_000_900);
        assert!(record.chain_verified);
        assert_eq!(record.chain_slot, Some(4322));
        assert_eq!(record.chain_signature.as_deref(), Some("mirror-sig-tx"));

        // A different action has no mirrored signature and must not fabricate one.
        let mut other_action = action_hash;
        other_action[0] ^= 0xff;
        let Json(other) = verify_institutional_signature(
            State(state.clone()),
            Path((hex::encode(identity_hash), hex::encode(other_action))),
        )
        .await
        .expect("verify view without mirrored signature");
        assert!(other.onchain_signature.is_none());

        // Re-mirroring without provenance stays honest (FALSE/NULL/NULL).
        upsert_institutional_identity(
            &pool,
            &inst_pda,
            &parsed_identity,
            &AccountProvenance::unverified(),
        )
        .await
        .expect("upsert unverified identity mirror row");
        let Json(degraded) =
            get_institutional_identity(State(state.clone()), Path(hex::encode(identity_hash)))
                .await
                .expect("read degraded mirror row");
        assert!(!degraded.chain_verified);
        assert_eq!(degraded.chain_slot, None);
        assert_eq!(degraded.chain_signature, None);
        assert!(degraded.note.contains("not yet verified"));

        sqlx::query("DELETE FROM institutional_signatures WHERE pda = $1")
            .bind(sig_pda.to_string())
            .execute(&pool)
            .await
            .expect("clean signature mirror row");
        sqlx::query("DELETE FROM institutional_identities WHERE pda = $1")
            .bind(inst_pda.to_string())
            .execute(&pool)
            .await
            .expect("clean identity mirror row");

        // A missing identity fails closed (404), never with fabricated zeros.
        let error = get_institutional_identity(State(state), Path(hex::encode(identity_hash)))
            .await
            .unwrap_err();
        assert!(matches!(error, AppError::NotFound(_)));
    }
}
