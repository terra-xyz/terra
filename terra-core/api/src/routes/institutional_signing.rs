use axum::extract::{Path, State};
use axum::routing::{get, post};
use axum::{Json, Router};
use bs58;
use serde::{Deserialize, Serialize};
use solana_sdk::pubkey::Pubkey;

use crate::auth::SignedRequest;
use crate::error::AppError;
use crate::state::AppState;

const IDENTITY_PROGRAM_ID: &str = "HyjpaHY9yQg1KneLZGjpLDQfP9WV4LUEbNZcb7C4Vo6p";
const SYSTEM_PROGRAM_ID: &str = "11111111111111111111111111111111";

pub fn router() -> Router<AppState> {
    Router::new()
        .route("/institutional-identity/create", post(create_institutional_identity))
        .route(
            "/institutional-identity/add-member",
            post(add_institutional_member),
        )
        .route(
            "/institutional-identity/remove-member",
            post(remove_institutional_member),
        )
        .route("/institutional-sign", post(institutional_sign))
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
    let bytes = bs58::decode(s).into_vec().map_err(|_| {
        AppError::bad_request(format!("invalid base58 public key: {s}"))
    })?;
    if bytes.len() != 32 {
        return Err(AppError::bad_request(
            "public key must be 32 bytes".to_string(),
        ));
    }
    let arr: [u8; 32] = bytes.try_into().map_err(|_| {
        AppError::bad_request("public key must be 32 bytes".to_string())
    })?;
    Ok(Pubkey::new_from_array(arr))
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

// ---------------------------------------------------------------------------
// Request / response types
// ---------------------------------------------------------------------------

#[derive(Debug, Deserialize)]
pub struct CreateInstitutionalIdentityRequest {
    /// Human-readable institution name (e.g. "Ministry of Lands").
    pub name: String,
    /// Hex-encoded 32-byte hash of the institutional credential / charter.
    pub identity_hash: String,
    /// Threshold of distinct member signatures required (must be 1).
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

#[derive(Debug, Serialize)]
pub struct VerifyInstitutionalSignatureResponse {
    pub program_id: String,
    pub instruction: String,
    pub accounts: VerifyInstitutionalSignatureAccounts,
    pub args: VerifyInstitutionalSignatureArgs,
    pub institutional_identity_pda: String,
    pub institutional_signature_pda: String,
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
    pub name: String,
    pub identity_hash: String,
    pub authority_wallet: String,
    pub member_count: u8,
    pub required_signatures: u8,
    pub status: u8,
    pub created_at: i64,
    pub updated_at: i64,
}

// ---------------------------------------------------------------------------
// Handlers
// ---------------------------------------------------------------------------

async fn create_institutional_identity(
    State(_state): State<AppState>,
    auth: SignedRequest,
    Json(payload): Json<CreateInstitutionalIdentityRequest>,
) -> Result<Json<CreateInstitutionalIdentityResponse>, AppError> {
    let _ = auth;
    let identity_hash_hex = &payload.identity_hash;
    let identity_hash_bytes =
        hex::decode(identity_hash_hex).map_err(|_| {
            AppError::bad_request("identity_hash must be valid hex".to_string())
        })?;
    if identity_hash_bytes.len() != 32 {
        return Err(AppError::bad_request(
            "identity_hash must be 32 bytes".to_string(),
        ));
    }
    let mut identity_hash = [0u8; 32];
    identity_hash.copy_from_slice(&identity_hash_bytes);

    let authority = base58_to_pubkey(&payload.authority)?;

    let required_signatures = payload.required_signatures;
    if required_signatures < 1 || required_signatures > 1 {
        return Err(AppError::bad_request(
            "required_signatures must be 1".to_string(),
        ));
    }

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
    State(_state): State<AppState>,
    auth: SignedRequest,
    Json(payload): Json<AddRemoveMemberRequest>,
) -> Result<Json<AddRemoveMemberResponse>, AppError> {
    let _ = auth;
    let identity_hash_bytes = hex::decode(&payload.identity_hash).map_err(|_| {
        AppError::bad_request("identity_hash must be valid hex".to_string())
    })?;
    if identity_hash_bytes.len() != 32 {
        return Err(AppError::bad_request(
            "identity_hash must be 32 bytes".to_string(),
        ));
    }
    let mut identity_hash = [0u8; 32];
    identity_hash.copy_from_slice(&identity_hash_bytes);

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
    State(_state): State<AppState>,
    auth: SignedRequest,
    Json(payload): Json<AddRemoveMemberRequest>,
) -> Result<Json<AddRemoveMemberResponse>, AppError> {
    let _ = auth;
    let identity_hash_bytes = hex::decode(&payload.identity_hash).map_err(|_| {
        AppError::bad_request("identity_hash must be valid hex".to_string())
    })?;
    if identity_hash_bytes.len() != 32 {
        return Err(AppError::bad_request(
            "identity_hash must be 32 bytes".to_string(),
        ));
    }
    let mut identity_hash = [0u8; 32];
    identity_hash.copy_from_slice(&identity_hash_bytes);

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

async fn institutional_sign(
    State(_state): State<AppState>,
    auth: SignedRequest,
    Json(payload): Json<InstitutionalSignRequest>,
) -> Result<Json<InstitutionalSignResponse>, AppError> {
    let _ = auth;
    let identity_hash_bytes = hex::decode(&payload.identity_hash).map_err(|_| {
        AppError::bad_request("identity_hash must be valid hex".to_string())
    })?;
    if identity_hash_bytes.len() != 32 {
        return Err(AppError::bad_request(
            "identity_hash must be 32 bytes".to_string(),
        ));
    }
    let mut identity_hash = [0u8; 32];
    identity_hash.copy_from_slice(&identity_hash_bytes);

    let action_hash_bytes = hex::decode(&payload.action_hash).map_err(|_| {
        AppError::bad_request("action_hash must be valid hex".to_string())
    })?;
    if action_hash_bytes.len() != 32 {
        return Err(AppError::bad_request(
            "action_hash must be 32 bytes".to_string(),
        ));
    }
    let mut action_hash = [0u8; 32];
    action_hash.copy_from_slice(&action_hash_bytes);

    let member = base58_to_pubkey(&payload.member)?;

    let (inst_pda, _inst_bump) = derive_institutional_identity_pda(&identity_hash);
    let (sig_pda, sig_bump) = derive_institutional_signature_pda(&inst_pda, &action_hash);

    Ok(Json(InstitutionalSignResponse {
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
    }))
}

async fn verify_institutional_signature(
    State(_state): State<AppState>,
    Path((identity_hash, action_hash)): Path<(String, String)>,
) -> Result<Json<VerifyInstitutionalSignatureResponse>, AppError> {
    let identity_hash_bytes = hex::decode(&identity_hash).map_err(|_| {
        AppError::bad_request("identity_hash must be valid hex".to_string())
    })?;
    if identity_hash_bytes.len() != 32 {
        return Err(AppError::bad_request(
            "identity_hash must be 32 bytes".to_string(),
        ));
    }
    let mut identity_hash_arr = [0u8; 32];
    identity_hash_arr.copy_from_slice(&identity_hash_bytes);

    let action_hash_bytes = hex::decode(&action_hash).map_err(|_| {
        AppError::bad_request("action_hash must be valid hex".to_string())
    })?;
    if action_hash_bytes.len() != 32 {
        return Err(AppError::bad_request(
            "action_hash must be 32 bytes".to_string(),
        ));
    }
    let mut action_hash_arr = [0u8; 32];
    action_hash_arr.copy_from_slice(&action_hash_bytes);

    let (inst_pda, _inst_bump) = derive_institutional_identity_pda(&identity_hash_arr);
    let (sig_pda, _sig_bump) = derive_institutional_signature_pda(&inst_pda, &action_hash_arr);

    Ok(Json(VerifyInstitutionalSignatureResponse {
        program_id: IDENTITY_PROGRAM_ID.to_string(),
        instruction: "verify_institutional_signature".to_string(),
        accounts: VerifyInstitutionalSignatureAccounts {
            institutional_identity: inst_pda.to_string(),
            institutional_signature: sig_pda.to_string(),
        },
        args: VerifyInstitutionalSignatureArgs {
            action_hash: action_hash_arr,
        },
        institutional_identity_pda: inst_pda.to_string(),
        institutional_signature_pda: sig_pda.to_string(),
    }))
}

async fn get_institutional_identity(
    State(_state): State<AppState>,
    Path(identity_hash): Path<String>,
) -> Result<Json<InstitutionalIdentityView>, AppError> {
    let identity_hash_bytes = hex::decode(&identity_hash).map_err(|_| {
        AppError::bad_request("identity_hash must be valid hex".to_string())
    })?;
    if identity_hash_bytes.len() != 32 {
        return Err(AppError::bad_request(
            "identity_hash must be 32 bytes".to_string(),
        ));
    }
    let mut identity_hash_arr = [0u8; 32];
    identity_hash_arr.copy_from_slice(&identity_hash_bytes);

    let (pda, _bump) = derive_institutional_identity_pda(&identity_hash_arr);

    Ok(Json(InstitutionalIdentityView {
        pda: pda.to_string(),
        name: String::new(),
        identity_hash,
        authority_wallet: String::new(),
        member_count: 0,
        required_signatures: 0,
        status: 0,
        created_at: 0,
        updated_at: 0,
    }))
}
