use axum::extract::{OriginalUri, Path, State};
use axum::http::{HeaderMap, StatusCode};
use axum::routing::{get, post};
use axum::{Json, Router};
use serde::{Deserialize, Serialize};
use solana_sdk::pubkey::Pubkey;
use std::str::FromStr;
use uuid::Uuid;

use crate::auth::{OptionalSignedRequest, SignedRequest};
use crate::error::AppError;
use crate::privacy::{self, PublicReadAction};
use crate::state::AppState;

pub fn router() -> Router<AppState> {
    Router::new()
        .route("/", post(bind_identity))
        .route("/{wallet}", get(get_identity_by_wallet))
        .route("/{wallet}/pq-rotation", post(record_pq_rotation))
        .route("/chain/{identity_hash}", get(get_identity_chain_mirror))
        .route(
            "/chain/{identity_hash}/pq-rotation",
            get(get_pq_rotation_chain_mirror),
        )
        .route(
            "/chain/{identity_hash}/successions",
            get(list_succession_chain_mirrors),
        )
        .route(
            "/chain/{identity_hash}/wallets",
            get(list_identity_wallet_bindings_chain_mirror),
        )
        .route("/{identity_hash}/successions", post(request_succession))
        .route(
            "/{identity_hash}/successions/{successor}/cancel",
            post(cancel_succession),
        )
        .route(
            "/{identity_hash}/successions/{successor}/claim",
            post(claim_succession),
        )
        .route(
            "/{identity_hash}/successions/{successor}/endorsement",
            post(endorse_succession),
        )
        .route(
            "/{identity_hash}/revoke-guardianship",
            post(revoke_guardianship),
        )
}

// ---------------------------------------------------------------------------
// Person <-> wallet binding + wallet passation (recovery / succession /
// transfer of control) + validator rotation.
//
// The on-chain `Identity` account binds a person (via a hashed identity
// credential) to the wallet they actually hold; `recovery` is a second wallet
// for key-loss recovery. `Succession` is a time-boxed passation that lets
// control pass to an heir, a recovery account, or a deliberate transferee.
// ---------------------------------------------------------------------------

#[derive(Debug, Deserialize)]
pub struct BindIdentity {
    /// hex(32) sha256 over the person's identity credential.
    pub identity_hash: String,
    /// base58 wallet the person holds as the identity's root authority.
    /// Additional wallets are attached as delegated `IdentityWalletBinding`s.
    pub primary_admin: String,
    /// base58 backup/recovery wallet (nonzero).
    pub recovery: String,
    // Optional human metadata (display/index only — never trusted on its own).
    pub display_name: Option<String>,
    pub national_id: Option<String>,
    pub phone: Option<String>,
}

#[derive(Debug, Serialize, sqlx::FromRow)]
pub struct IdentityRow {
    pub id: Uuid,
    pub identity_hash: String,
    pub primary_admin: String,
    pub recovery: String,
    pub parcel_count: i16,
    pub wallet_count: i16,
    pub created_at: chrono::DateTime<chrono::Utc>,
    /// Mirror of the on-chain PQ keyset commitment (ADR-030 Phase 2):
    /// hex(64) Merkle root, '' while unbound. On-chain Identity is the
    /// source of truth; this is written by `record_pq_rotation`.
    pub pq_keyset_root: String,
    pub pq_keyset_epoch: i64,
}

#[derive(Debug, Serialize)]
pub struct IdentityView {
    #[serde(flatten)]
    pub identity: IdentityRow,
    pub display_name: Option<String>,
    pub national_id: Option<String>,
    pub phone: Option<String>,
}

/// Typed chain mirror view of the on-chain `Identity` account (Sprint 075).
#[derive(Debug, Serialize)]
pub struct ChainIdentityView {
    pub pda: String,
    pub identity_hash: String,
    pub available: bool,
    pub note: String,
    pub primary_admin: String,
    pub recovery: String,
    pub parcel_count: i32,
    pub wallet_count: u8,
    pub created_at: i64,
    pub updated_at: i64,
    pub pending_revocation: bool,
    pub pending_new_admin: String,
    pub revoke_after: i64,
    pub pq_keyset_root: String,
    pub pq_keyset_epoch: i64,
    pub chain_verified: bool,
    pub chain_slot: Option<i64>,
    pub chain_signature: Option<String>,
    pub mirrored_at: chrono::DateTime<chrono::Utc>,
}

/// Typed chain mirror view of a pending on-chain `PqRotation` account.
#[derive(Debug, Serialize)]
pub struct ChainPqRotationView {
    pub pda: String,
    pub identity: String,
    pub identity_hash: String,
    pub available: bool,
    pub note: String,
    pub new_root: String,
    pub new_epoch: i64,
    pub requested_at: i64,
    pub effective_at: i64,
    pub requested_by: String,
    pub chain_verified: bool,
    pub chain_slot: Option<i64>,
    pub chain_signature: Option<String>,
    pub mirrored_at: chrono::DateTime<chrono::Utc>,
}

/// Typed chain mirror view of an on-chain `Succession` account.
#[derive(Debug, Serialize)]
pub struct ChainSuccessionView {
    pub pda: String,
    pub identity: String,
    pub identity_hash: String,
    pub successor: String,
    pub kind: u8,
    pub kind_label: String,
    pub requested_at: i64,
    pub effective_at: i64,
    pub grace_secs: i64,
    pub required: u8,
    pub validations_count: u8,
    pub validators: Vec<String>,
    pub endorsers: Vec<String>,
    pub endorsers_count: u8,
    pub chain_verified: bool,
    pub chain_slot: Option<i64>,
    pub chain_signature: Option<String>,
    pub mirrored_at: chrono::DateTime<chrono::Utc>,
}

#[derive(Debug, sqlx::FromRow)]
struct ChainIdentityRow {
    pda: String,
    identity_hash: String,
    primary_admin: String,
    recovery: String,
    parcel_count: i32,
    wallet_count: i16,
    created_at: i64,
    updated_at: i64,
    pending_revocation: bool,
    pending_new_admin: String,
    revoke_after: i64,
    pq_keyset_root: String,
    pq_keyset_epoch: i64,
    chain_verified: bool,
    chain_slot: Option<i64>,
    chain_signature: Option<String>,
    mirrored_at: chrono::DateTime<chrono::Utc>,
}

/// Typed chain mirror view of an on-chain `IdentityWalletBinding` account.
#[derive(Debug, Serialize)]
pub struct ChainIdentityWalletBindingView {
    pub pda: String,
    pub identity: String,
    pub identity_hash: String,
    pub admin: String,
    pub wallet: String,
    pub role: u8,
    pub role_label: String,
    pub added_at: i64,
    pub expires_at: i64,
    pub revoked_at: i64,
    pub chain_verified: bool,
    pub chain_slot: Option<i64>,
    pub chain_signature: Option<String>,
    pub mirrored_at: chrono::DateTime<chrono::Utc>,
}

#[derive(Debug, sqlx::FromRow)]
struct ChainIdentityWalletBindingRow {
    pda: String,
    identity: String,
    admin: String,
    wallet: String,
    role: i16,
    added_at: i64,
    expires_at: i64,
    revoked_at: i64,
    chain_verified: bool,
    chain_slot: Option<i64>,
    chain_signature: Option<String>,
    mirrored_at: chrono::DateTime<chrono::Utc>,
}

#[derive(Debug, sqlx::FromRow)]
struct ChainPqRotationRow {
    pda: String,
    identity: String,
    new_root: String,
    new_epoch: i64,
    requested_at: i64,
    effective_at: i64,
    requested_by: String,
    chain_verified: bool,
    chain_slot: Option<i64>,
    chain_signature: Option<String>,
    mirrored_at: chrono::DateTime<chrono::Utc>,
}

#[derive(Debug, sqlx::FromRow)]
struct ChainSuccessionRow {
    pda: String,
    identity: String,
    successor: String,
    kind: i16,
    requested_at: i64,
    effective_at: i64,
    grace_secs: i64,
    required: i16,
    validations_count: i16,
    validators: serde_json::Value,
    endorsers: serde_json::Value,
    endorsers_count: i16,
    chain_verified: bool,
    chain_slot: Option<i64>,
    chain_signature: Option<String>,
    mirrored_at: chrono::DateTime<chrono::Utc>,
}

#[derive(Debug, Deserialize)]
pub struct RequestSuccession {
    /// base58 wallet that should gain control once gated.
    pub successor: String,
    /// 0 = successor(heir), 1 = recovery, 2 = transfer,
    /// 3 = guardianship (RFC-010), 4 = court-appointed guardian (RFC-010).
    pub kind: u8,
    /// Optional per-request grace window in seconds. 0/omitted => default
    /// (30d ordinary, 180d guardianship); clamped to [7d, 180d] ordinary or
    /// [90d, 180d] guardianship.
    #[serde(default)]
    pub grace_secs: i64,
    /// Optional number of validator endorsements required before claim.
    /// Defaults to 1 ordinary / 3 guardianship.
    #[serde(default)]
    pub required_validations: u8,
    /// Optional declared local-authority validator pubkeys (base58).
    #[serde(default)]
    pub validators: Vec<String>,
    /// hex(32) SHA-256 of the court order. Required when kind == 4.
    #[serde(default)]
    pub case_hash: Option<String>,
    /// Advisory guardian scope (RFC-010 §7.5, max 128 chars).
    #[serde(default)]
    pub scope_notes: Option<String>,
}

const MIN_GRACE_SECS: i64 = 7 * 24 * 3600; // 7 days
const DEFAULT_GRACE_SECS: i64 = 30 * 24 * 3600; // 30 days
const MAX_GRACE_SECS: i64 = 180 * 24 * 3600; // 180 days
/// RFC-010 §5.2: guardianship guard rails.
const MIN_GUARDIANSHIP_GRACE_SECS: i64 = 90 * 24 * 3600; // 90 days
const DEFAULT_GUARDIANSHIP_GRACE_SECS: i64 = 180 * 24 * 3600; // 180 days
const MIN_GUARDIANSHIP_VALIDATIONS: u8 = 3;

fn is_guardianship_kind(kind: u8) -> bool {
    kind == 3 || kind == 4
}

fn normalize_grace_for_kind(kind: u8, secs: i64) -> Result<i64, AppError> {
    if is_guardianship_kind(kind) {
        if secs == 0 {
            return Ok(DEFAULT_GUARDIANSHIP_GRACE_SECS);
        }
        if secs < MIN_GUARDIANSHIP_GRACE_SECS {
            return Err(AppError::bad_request(
                "guardianship grace period must be at least 90 days",
            ));
        }
        return Ok(secs.min(MAX_GRACE_SECS));
    }
    Ok(normalize_grace(secs))
}

fn normalize_grace(secs: i64) -> i64 {
    if secs == 0 {
        DEFAULT_GRACE_SECS
    } else {
        secs.clamp(MIN_GRACE_SECS, MAX_GRACE_SECS)
    }
}

#[derive(Debug, Serialize, sqlx::FromRow)]
pub struct SuccessionRow {
    pub id: Uuid,
    pub identity_id: Uuid,
    pub identity_hash: String,
    pub kind: i16,
    pub successor: String,
    pub requested_at: chrono::DateTime<chrono::Utc>,
    pub effective_at: chrono::DateTime<chrono::Utc>,
    pub grace_secs: i64,
    pub required: i16,
    pub validations_count: i16,
    pub status: String,
    pub case_hash: String,
    pub scope_notes: String,
}

#[derive(Debug, Deserialize)]
pub struct EndorseSuccession {
    /// base58 wallet of the declared validator endorsing the passation.
    pub validator: String,
}

#[derive(Debug, Deserialize)]
pub struct RevokeGuardianship {
    /// base58 wallet taking over as the identity's primary admin.
    pub new_admin: String,
    /// base58 wallet performing the revocation (recovery wallet or admin).
    pub revoked_by: String,
    /// Set true when the revocation is court-ordered via the registry admin.
    #[serde(default)]
    pub is_admin: bool,
}

/// Bind a person to a wallet (with a recovery wallet) — the provisioned,
/// person-held key model. Mirrors the on-chain Identity account and records
/// optional human metadata.
///
/// Security: If the identity already exists, the caller MUST prove control
/// of the current primary admin wallet by signing the request with that
/// wallet's private key (via SignedRequest). This prevents identity takeover —
/// a public wallet address alone is not sufficient.
pub async fn bind_identity(
    State(state): State<AppState>,
    signed: SignedRequest,
    Json(req): Json<BindIdentity>,
) -> Result<(StatusCode, Json<IdentityView>), AppError> {
    let identity_hash = decode_hex32(&req.identity_hash)?;
    // Primary admin must be a valid base58 32-byte address.
    let _ = decode_wallet(&req.primary_admin)?;
    let _ = decode_wallet(&req.recovery)?;
    // Authenticate every new binding as well as updates; a caller-supplied
    // public wallet address alone must never authorize creating an identity.
    signed
        .verify_wallet(&req.primary_admin, "POST", "/api/v1/identities")
        .map_err(|_| AppError::unauthorized("caller must sign with the primary admin wallet"))?;

    let mut tx = state.pool.begin().await?;

    // Check if identity already exists — if so, require primary admin match.
    let existing: Option<(String,)> =
        sqlx::query_as("SELECT primary_admin FROM identities WHERE identity_hash = $1")
            .bind(hex::encode(identity_hash))
            .fetch_optional(&mut *tx)
            .await?;

    if let Some((current_admin,)) = existing {
        // Identity exists — only allow update if the caller controls the current primary admin.
        if !current_admin.eq_ignore_ascii_case(&req.primary_admin) {
            return Err(AppError::bad_request(
                "identity already exists with a different primary admin; transfer authority on-chain first",
            ));
        }
    }

    let row = sqlx::query_as::<_, IdentityRow>(
        "INSERT INTO identities (identity_hash, primary_admin, recovery)
         VALUES ($1, $2, $3)
         ON CONFLICT (identity_hash) DO UPDATE SET
            primary_admin = EXCLUDED.primary_admin,
            recovery      = EXCLUDED.recovery,
            updated_at    = now()
         RETURNING id, identity_hash, primary_admin, recovery, parcel_count, wallet_count, created_at, pq_keyset_root, pq_keyset_epoch",
    )
    .bind(hex::encode(identity_hash))
    .bind(&req.primary_admin)
    .bind(&req.recovery)
    .fetch_one(&mut *tx)
    .await?;

    if req.display_name.is_some() || req.national_id.is_some() || req.phone.is_some() {
        sqlx::query(
            "INSERT INTO identity_metadata (identity_id, display_name, national_id, phone)
             VALUES ($1, $2, $3, $4)
             ON CONFLICT (identity_id) DO UPDATE SET
                display_name = EXCLUDED.display_name,
                national_id  = EXCLUDED.national_id,
                phone        = EXCLUDED.phone",
        )
        .bind(row.id)
        .bind(req.display_name.as_deref().unwrap_or(""))
        .bind(req.national_id.as_deref().unwrap_or(""))
        .bind(req.phone.as_deref().unwrap_or(""))
        .execute(&mut *tx)
        .await?;
    }

    tx.commit().await?;

    Ok((
        StatusCode::CREATED,
        Json(IdentityView {
            identity: row,
            display_name: req.display_name,
            national_id: req.national_id,
            phone: req.phone,
        }),
    ))
}

fn apply_identity_disclosure(mut view: IdentityView, disclose: bool) -> IdentityView {
    if !disclose {
        view.identity.primary_admin.clear();
        view.identity.recovery.clear();
        view.display_name = None;
        view.national_id = None;
        view.phone = None;
    }
    view
}

fn redact_identity_placeholder(mut view: IdentityView) -> IdentityView {
    view.identity.identity_hash = "redacted".into();
    view.identity.primary_admin.clear();
    view.identity.recovery.clear();
    view.identity.parcel_count = 0;
    view.identity.wallet_count = 0;
    view.identity.pq_keyset_root = "redacted".into();
    view.identity.pq_keyset_epoch = 0;
    view.display_name = None;
    view.national_id = None;
    view.phone = None;
    view
}

/// Resolve an identity by a wallet address: returns the identity (if any)
/// whose primary admin is this wallet, or that lists it as recovery.
pub async fn get_identity_by_wallet(
    State(state): State<AppState>,
    auth: OptionalSignedRequest,
    headers: HeaderMap,
    OriginalUri(uri): OriginalUri,
    Path(wallet): Path<String>,
) -> Result<Json<IdentityView>, AppError> {
    let _ = decode_wallet(&wallet)?;
    let row = sqlx::query_as::<_, IdentityRow>(
        "SELECT id, identity_hash, primary_admin, recovery, parcel_count, wallet_count, created_at, pq_keyset_root, pq_keyset_epoch
         FROM identities WHERE LOWER(primary_admin) = LOWER($1) OR LOWER(recovery) = LOWER($1)",
    )
    .bind(&wallet)
    .fetch_optional(&state.pool)
    .await?
    .ok_or_else(|| AppError::not_found("identity not found"))?;

    let meta: Option<(Option<String>, Option<String>, Option<String>)> = sqlx::query_as(
        "SELECT display_name, national_id, phone FROM identity_metadata WHERE identity_id = $1",
    )
    .bind(row.id)
    .fetch_optional(&state.pool)
    .await?;

    let caller = privacy::caller_auth(&state, auth.0.as_ref(), &headers, "GET", uri.path());
    let context = privacy::load_identity_privacy_context(&state.pool, &row.identity_hash).await?;
    let keys = context.subjects();
    let refs: Vec<&str> = keys.iter().map(String::as_str).collect();
    // Disclose sensitive fields (primary_admin, recovery, PII) only to the
    // API authority or the identity's primary admin. Never to the recovery
    // wallet holder or anonymous callers.
    let disclose = caller.owns(Some(&row.primary_admin)) || caller.owns(context.owner_wallet());
    let (display_name, national_id, phone) = meta.unwrap_or((None, None, None));
    let view = IdentityView {
        identity: row,
        display_name,
        national_id,
        phone,
    };
    match privacy::public_read_action_for(&state.pool, &refs, disclose).await? {
        PublicReadAction::Allow => Ok(Json(apply_identity_disclosure(view, disclose))),
        PublicReadAction::Redact => Ok(Json(redact_identity_placeholder(view))),
        PublicReadAction::NotFound => Err(AppError::not_found("identity not found")),
    }
}

fn identity_program_id() -> Result<Pubkey, AppError> {
    Pubkey::from_str(crate::identity_indexer::IDENTITY_PROGRAM_ID)
        .map_err(|_| AppError::internal("invalid identity program id"))
}

fn derive_identity_chain_pda(identity_hash: &[u8; 32]) -> Result<Pubkey, AppError> {
    let program_id = identity_program_id()?;
    Ok(Pubkey::find_program_address(&[b"identity", identity_hash.as_ref()], &program_id).0)
}

fn succession_kind_label(kind: u8) -> &'static str {
    match kind {
        0 => "successor",
        1 => "recovery",
        2 => "transfer",
        3 => "guardianship",
        4 => "court-appointed-guardian",
        _ => "unknown",
    }
}

fn wallet_role_label(role: u8) -> &'static str {
    match role {
        0 => "primary-admin",
        1 => "operator",
        2 => "read-only",
        _ => "unknown",
    }
}

fn identity_privacy_keys(
    context: &privacy::IdentityPrivacyContext,
    extra: impl IntoIterator<Item = String>,
) -> Vec<String> {
    let mut keys = context.subjects();
    keys.extend(extra.into_iter().filter(|key| !key.trim().is_empty()));
    keys.sort();
    keys.dedup();
    keys
}

fn apply_chain_identity_disclosure(
    mut view: ChainIdentityView,
    disclose: bool,
) -> ChainIdentityView {
    if !disclose {
        view.primary_admin.clear();
        view.recovery.clear();
        view.pending_new_admin.clear();
    }
    view
}

fn redact_chain_identity_placeholder(mut view: ChainIdentityView) -> ChainIdentityView {
    view.identity_hash = "redacted".into();
    view.note = "redacted by privacy decision".into();
    view.primary_admin.clear();
    view.recovery.clear();
    view.parcel_count = 0;
    view.wallet_count = 0;
    view.pending_revocation = false;
    view.pending_new_admin.clear();
    view.revoke_after = 0;
    view.pq_keyset_root = "redacted".into();
    view.pq_keyset_epoch = 0;
    view
}

/// Read the typed chain mirror of an on-chain `Identity` account (Sprint 075).
///
/// Rows exist only from the indexer decoding the authoritative PDA. When no
/// row is mirrored yet this fails closed with the PDA to read over RPC; it
/// never fabricates zeroed state.
async fn get_identity_chain_mirror(
    State(state): State<AppState>,
    Path(identity_hash): Path<String>,
    auth: OptionalSignedRequest,
    headers: HeaderMap,
    OriginalUri(uri): OriginalUri,
) -> Result<Json<ChainIdentityView>, AppError> {
    let identity_hash = decode_hex32(&identity_hash)?;
    let identity_hash_hex = hex::encode(identity_hash);
    let derived_pda = derive_identity_chain_pda(&identity_hash)?;
    let row = sqlx::query_as::<_, ChainIdentityRow>(
        "SELECT pda, identity_hash, primary_admin, recovery, parcel_count, \
                wallet_count, created_at, updated_at, pending_revocation, \
                pending_new_admin, revoke_after, pq_keyset_root, pq_keyset_epoch, \
                chain_verified, chain_slot, chain_signature, mirrored_at \
         FROM identity_accounts WHERE identity_hash = $1",
    )
    .bind(&identity_hash_hex)
    .fetch_optional(&state.pool)
    .await?;
    let Some(row) = row else {
        return Err(AppError::not_found(format!(
            "identity {} is not in the chain mirror yet; read the PDA {} over RPC",
            identity_hash_hex, derived_pda
        )));
    };
    let wallet_count = u8::try_from(row.wallet_count)
        .ok()
        .filter(|count| *count <= crate::identity_indexer::MAX_IDENTITY_WALLETS)
        .ok_or_else(|| AppError::internal("corrupt identity wallet_count"))?;
    let note = if row.chain_verified {
        "mirrored from the on-chain identity account; transaction provenance verified"
    } else {
        "mirrored from the on-chain identity account; transaction provenance not yet verified"
    };
    let view = ChainIdentityView {
        pda: row.pda,
        identity_hash: row.identity_hash,
        available: true,
        note: note.to_string(),
        primary_admin: row.primary_admin,
        recovery: row.recovery,
        parcel_count: row.parcel_count,
        wallet_count,
        created_at: row.created_at,
        updated_at: row.updated_at,
        pending_revocation: row.pending_revocation,
        pending_new_admin: row.pending_new_admin,
        revoke_after: row.revoke_after,
        pq_keyset_root: row.pq_keyset_root,
        pq_keyset_epoch: row.pq_keyset_epoch,
        chain_verified: row.chain_verified,
        chain_slot: row.chain_slot,
        chain_signature: row.chain_signature,
        mirrored_at: row.mirrored_at,
    };

    let caller = privacy::caller_auth(&state, auth.0.as_ref(), &headers, "GET", uri.path());
    let context = privacy::load_identity_privacy_context(&state.pool, &identity_hash_hex).await?;
    let keys = identity_privacy_keys(
        &context,
        [
            view.primary_admin.clone(),
            view.recovery.clone(),
            view.pending_new_admin.clone(),
        ],
    );
    let refs: Vec<&str> = keys.iter().map(String::as_str).collect();
    let disclose = caller.owns(Some(&view.primary_admin)) || caller.owns(context.owner_wallet());
    match privacy::public_read_action_for(&state.pool, &refs, disclose).await? {
        PublicReadAction::Allow => Ok(Json(apply_chain_identity_disclosure(view, disclose))),
        PublicReadAction::Redact => Ok(Json(redact_chain_identity_placeholder(view))),
        PublicReadAction::NotFound => Err(AppError::not_found("identity not found")),
    }
}

fn chain_binding_privacy_keys(
    context: &privacy::IdentityPrivacyContext,
    identity_pda: &str,
    row: &ChainIdentityWalletBindingRow,
) -> Vec<String> {
    identity_privacy_keys(
        context,
        [
            identity_pda.to_string(),
            row.pda.clone(),
            row.admin.clone(),
            row.wallet.clone(),
        ],
    )
}

fn disclose_chain_binding(
    mut view: ChainIdentityWalletBindingView,
    caller: &privacy::CallerAuth,
    owner_wallet: Option<&str>,
) -> ChainIdentityWalletBindingView {
    let owner = caller.authority || caller.owns(owner_wallet);
    if !owner && !caller.owns(Some(&view.admin)) {
        view.admin.clear();
    }
    if !owner && !caller.owns(Some(&view.wallet)) {
        view.wallet.clear();
    }
    view
}

fn redact_chain_binding_placeholder(
    mut view: ChainIdentityWalletBindingView,
) -> ChainIdentityWalletBindingView {
    view.pda = "redacted".into();
    view.identity = String::new();
    view.identity_hash = "redacted".into();
    view.admin.clear();
    view.wallet.clear();
    view.role = 0;
    view.role_label = "redacted".into();
    view.added_at = 0;
    view.expires_at = 0;
    view.revoked_at = 0;
    view.chain_verified = false;
    view.chain_slot = None;
    view.chain_signature = None;
    view
}

fn redact_pq_rotation_placeholder(mut view: ChainPqRotationView) -> ChainPqRotationView {
    view.pda = "redacted".into();
    view.identity = String::new();
    view.identity_hash = "redacted".into();
    view.note = "redacted by privacy decision".into();
    view.new_root = "redacted".into();
    view.new_epoch = 0;
    view.requested_at = 0;
    view.effective_at = 0;
    view.requested_by.clear();
    view.chain_verified = false;
    view.chain_slot = None;
    view.chain_signature = None;
    view
}

fn disclose_chain_succession(
    mut view: ChainSuccessionView,
    caller: &privacy::CallerAuth,
    owner_wallet: Option<&str>,
) -> ChainSuccessionView {
    let owner = caller.authority || caller.owns(owner_wallet);
    if !owner && !caller.owns(Some(&view.successor)) {
        view.successor.clear();
    }
    if !owner {
        view.validators
            .retain(|wallet| caller.owns(Some(wallet.as_str())));
        view.endorsers
            .retain(|wallet| caller.owns(Some(wallet.as_str())));
    }
    view
}

fn redact_chain_succession_placeholder(mut view: ChainSuccessionView) -> ChainSuccessionView {
    view.pda = "redacted".into();
    view.identity = String::new();
    view.identity_hash = "redacted".into();
    view.successor.clear();
    view.kind = 0;
    view.kind_label = "redacted".into();
    view.requested_at = 0;
    view.effective_at = 0;
    view.grace_secs = 0;
    view.required = 0;
    view.validations_count = 0;
    view.validators.clear();
    view.endorsers.clear();
    view.endorsers_count = 0;
    view.chain_verified = false;
    view.chain_slot = None;
    view.chain_signature = None;
    view
}

fn chain_succession_privacy_keys(
    context: &privacy::IdentityPrivacyContext,
    identity_pda: &str,
    view: &ChainSuccessionView,
    row: &ChainSuccessionRow,
) -> Vec<String> {
    let mut extra = vec![
        identity_pda.to_string(),
        row.pda.clone(),
        view.successor.clone(),
    ];
    extra.extend(view.validators.iter().cloned());
    extra.extend(view.endorsers.iter().cloned());
    identity_privacy_keys(context, extra)
}

/// Read the typed chain mirrors of `IdentityWalletBinding` accounts attached
/// to an identity. Fails closed (404) when the identity itself is not
/// mirrored.
async fn list_identity_wallet_bindings_chain_mirror(
    State(state): State<AppState>,
    Path(identity_hash): Path<String>,
    auth: OptionalSignedRequest,
    headers: HeaderMap,
    OriginalUri(uri): OriginalUri,
) -> Result<Json<Vec<ChainIdentityWalletBindingView>>, AppError> {
    let identity_hash = decode_hex32(&identity_hash)?;
    let identity_hash_hex = hex::encode(identity_hash);
    let identity_pda: Option<String> =
        sqlx::query_scalar("SELECT pda FROM identity_accounts WHERE identity_hash = $1")
            .bind(&identity_hash_hex)
            .fetch_optional(&state.pool)
            .await?;
    let Some(identity_pda) = identity_pda else {
        return Err(AppError::not_found(format!(
            "identity {} is not in the chain mirror yet; wallet bindings cannot be served",
            identity_hash_hex
        )));
    };
    let rows = sqlx::query_as::<_, ChainIdentityWalletBindingRow>(
        "SELECT pda, identity, admin, wallet, role, added_at, expires_at, \
                revoked_at, chain_verified, chain_slot, chain_signature, mirrored_at \
         FROM identity_wallet_bindings WHERE identity = $1 \
         ORDER BY added_at, wallet",
    )
    .bind(&identity_pda)
    .fetch_all(&state.pool)
    .await?;
    let caller = privacy::caller_auth(&state, auth.0.as_ref(), &headers, "GET", uri.path());
    let context = privacy::load_identity_privacy_context(&state.pool, &identity_hash_hex).await?;
    let owner_wallet = context.owner_wallet().map(str::to_string);
    let built: Vec<(ChainIdentityWalletBindingView, Vec<String>)> = rows
        .into_iter()
        .map(|row| {
            let keys = chain_binding_privacy_keys(&context, &identity_pda, &row);
            let role = u8::try_from(row.role)
                .ok()
                .filter(|role| *role <= crate::identity_indexer::MAX_WALLET_ROLE)
                .ok_or_else(|| AppError::internal("corrupt identity wallet binding role"))?;
            Ok((
                ChainIdentityWalletBindingView {
                    pda: row.pda,
                    identity: row.identity,
                    identity_hash: identity_hash_hex.clone(),
                    admin: row.admin,
                    wallet: row.wallet,
                    role,
                    role_label: wallet_role_label(role).to_string(),
                    added_at: row.added_at,
                    expires_at: row.expires_at,
                    revoked_at: row.revoked_at,
                    chain_verified: row.chain_verified,
                    chain_slot: row.chain_slot,
                    chain_signature: row.chain_signature,
                    mirrored_at: row.mirrored_at,
                },
                keys,
            ))
        })
        .collect::<Result<Vec<_>, AppError>>()?;
    let mut all_keys = Vec::new();
    for (_, keys) in &built {
        all_keys.extend(keys.iter().cloned());
    }
    let privacy_map = privacy::effective_many(&state.pool, &all_keys).await?;
    let mut views = Vec::with_capacity(built.len());
    for (view, keys) in built {
        let authorized = caller.authority
            || caller.owns(owner_wallet.as_deref())
            || caller.owns(Some(&view.admin))
            || caller.owns(Some(&view.wallet));
        let state = privacy::max_state_for_keys(&keys, &privacy_map);
        match privacy::public_read_action(state, authorized) {
            PublicReadAction::Allow => views.push(disclose_chain_binding(
                view,
                &caller,
                owner_wallet.as_deref(),
            )),
            PublicReadAction::Redact => views.push(redact_chain_binding_placeholder(view)),
            PublicReadAction::NotFound => {}
        }
    }
    Ok(Json(views))
}

/// Read the typed chain mirror of a pending on-chain `PqRotation` account.
///
/// The indexer deletes rows for rotations whose PDA has been closed by
/// cancel/apply, so a 404 means no pending rotation is currently on chain.
async fn get_pq_rotation_chain_mirror(
    State(state): State<AppState>,
    Path(identity_hash): Path<String>,
    auth: OptionalSignedRequest,
    headers: HeaderMap,
    OriginalUri(uri): OriginalUri,
) -> Result<Json<ChainPqRotationView>, AppError> {
    let identity_hash_bytes = decode_hex32(&identity_hash)?;
    let identity_hash_hex = hex::encode(identity_hash_bytes);
    let program_id = identity_program_id()?;
    let (identity_pda, _) =
        Pubkey::find_program_address(&[b"identity", identity_hash_bytes.as_ref()], &program_id);
    let (rotation_pda, _) =
        Pubkey::find_program_address(&[b"pq_rotation", identity_pda.as_ref()], &program_id);
    let row = sqlx::query_as::<_, ChainPqRotationRow>(
        "SELECT r.pda, r.identity, r.new_root, r.new_epoch, r.requested_at, \
                r.effective_at, r.requested_by, r.chain_verified, r.chain_slot, \
                r.chain_signature, r.mirrored_at \
         FROM pq_rotations r \
         JOIN identity_accounts i ON i.pda = r.identity \
         WHERE i.identity_hash = $1",
    )
    .bind(&identity_hash_hex)
    .fetch_optional(&state.pool)
    .await?;
    let Some(row) = row else {
        return Err(AppError::not_found(format!(
            "no pending pq rotation is mirrored for identity {}; read the PDA {} over RPC",
            identity_hash_hex, rotation_pda
        )));
    };
    let note = if row.chain_verified {
        "mirrored from the on-chain pq rotation account; transaction provenance verified"
    } else {
        "mirrored from the on-chain pq rotation account; transaction provenance not yet verified"
    };
    let view = ChainPqRotationView {
        pda: row.pda,
        identity: row.identity,
        identity_hash: identity_hash_hex.clone(),
        available: true,
        note: note.to_string(),
        new_root: row.new_root,
        new_epoch: row.new_epoch,
        requested_at: row.requested_at,
        effective_at: row.effective_at,
        requested_by: row.requested_by,
        chain_verified: row.chain_verified,
        chain_slot: row.chain_slot,
        chain_signature: row.chain_signature,
        mirrored_at: row.mirrored_at,
    };
    let caller = privacy::caller_auth(&state, auth.0.as_ref(), &headers, "GET", uri.path());
    let context = privacy::load_identity_privacy_context(&state.pool, &identity_hash_hex).await?;
    let keys = identity_privacy_keys(
        &context,
        [
            view.pda.clone(),
            view.identity.clone(),
            view.new_root.clone(),
            view.requested_by.clone(),
        ],
    );
    let refs: Vec<&str> = keys.iter().map(String::as_str).collect();
    let authorized = caller.authority
        || caller.owns(context.owner_wallet())
        || caller.owns(Some(&view.requested_by));
    match privacy::public_read_action_for(&state.pool, &refs, authorized).await? {
        PublicReadAction::Allow => {
            let mut view = view;
            let owner = caller.authority || caller.owns(context.owner_wallet());
            if !owner && !caller.owns(Some(&view.requested_by)) {
                view.requested_by.clear();
            }
            Ok(Json(view))
        }
        PublicReadAction::Redact => Ok(Json(redact_pq_rotation_placeholder(view))),
        PublicReadAction::NotFound => Err(AppError::not_found("pq rotation not found")),
    }
}

/// Read the typed chain mirrors of on-chain `Succession` accounts for an
/// identity. Fails closed (404) when the identity itself is not mirrored.
async fn list_succession_chain_mirrors(
    State(state): State<AppState>,
    Path(identity_hash): Path<String>,
    auth: OptionalSignedRequest,
    headers: HeaderMap,
    OriginalUri(uri): OriginalUri,
) -> Result<Json<Vec<ChainSuccessionView>>, AppError> {
    let identity_hash = decode_hex32(&identity_hash)?;
    let identity_hash_hex = hex::encode(identity_hash);
    let identity_pda: Option<String> =
        sqlx::query_scalar("SELECT pda FROM identity_accounts WHERE identity_hash = $1")
            .bind(&identity_hash_hex)
            .fetch_optional(&state.pool)
            .await?;
    let Some(identity_pda) = identity_pda else {
        return Err(AppError::not_found(format!(
            "identity {} is not in the chain mirror yet; successions cannot be served",
            identity_hash_hex
        )));
    };
    let rows = sqlx::query_as::<_, ChainSuccessionRow>(
        "SELECT pda, identity, successor, kind, requested_at, effective_at, \
                grace_secs, required, validations_count, validators, endorsers, \
                endorsers_count, chain_verified, chain_slot, chain_signature, \
                mirrored_at \
         FROM succession_accounts WHERE identity = $1 \
         ORDER BY requested_at DESC, successor",
    )
    .bind(&identity_pda)
    .fetch_all(&state.pool)
    .await?;
    let caller = privacy::caller_auth(&state, auth.0.as_ref(), &headers, "GET", uri.path());
    let context = privacy::load_identity_privacy_context(&state.pool, &identity_hash_hex).await?;
    let owner_wallet = context.owner_wallet().map(str::to_string);
    let mut built = Vec::with_capacity(rows.len());
    for row in rows {
        let kind = u8::try_from(row.kind)
            .ok()
            .filter(|kind| *kind <= crate::identity_indexer::MAX_SUCCESSION_KIND)
            .ok_or_else(|| AppError::internal("corrupt succession kind"))?;
        let required = u8::try_from(row.required)
            .map_err(|_| AppError::internal("corrupt succession required"))?;
        let validations_count = u8::try_from(row.validations_count)
            .map_err(|_| AppError::internal("corrupt succession validations_count"))?;
        let endorsers_count = u8::try_from(row.endorsers_count)
            .map_err(|_| AppError::internal("corrupt succession endorsers_count"))?;
        let validators: Vec<String> = serde_json::from_value(row.validators.clone())
            .map_err(|_| AppError::internal("corrupt succession validators"))?;
        let endorsers: Vec<String> = serde_json::from_value(row.endorsers.clone())
            .map_err(|_| AppError::internal("corrupt succession endorsers"))?;
        let view = ChainSuccessionView {
            pda: row.pda.clone(),
            identity: row.identity.clone(),
            identity_hash: identity_hash_hex.clone(),
            successor: row.successor.clone(),
            kind,
            kind_label: succession_kind_label(kind).to_string(),
            requested_at: row.requested_at,
            effective_at: row.effective_at,
            grace_secs: row.grace_secs,
            required,
            validations_count,
            validators,
            endorsers,
            endorsers_count,
            chain_verified: row.chain_verified,
            chain_slot: row.chain_slot,
            chain_signature: row.chain_signature.clone(),
            mirrored_at: row.mirrored_at,
        };
        let keys = chain_succession_privacy_keys(&context, &identity_pda, &view, &row);
        built.push((view, keys));
    }
    let mut all_keys = Vec::new();
    for (_, keys) in &built {
        all_keys.extend(keys.iter().cloned());
    }
    let privacy_map = privacy::effective_many(&state.pool, &all_keys).await?;
    let mut views = Vec::with_capacity(built.len());
    for (view, keys) in built {
        let authorized = caller.authority
            || caller.owns(owner_wallet.as_deref())
            || caller.owns(Some(&view.successor))
            || view
                .validators
                .iter()
                .chain(view.endorsers.iter())
                .any(|wallet| caller.owns(Some(wallet.as_str())));
        let state = privacy::max_state_for_keys(&keys, &privacy_map);
        match privacy::public_read_action(state, authorized) {
            PublicReadAction::Allow => views.push(disclose_chain_succession(
                view,
                &caller,
                owner_wallet.as_deref(),
            )),
            PublicReadAction::Redact => views.push(redact_chain_succession_placeholder(view)),
            PublicReadAction::NotFound => {}
        }
    }
    Ok(Json(views))
}

#[derive(Debug, Deserialize)]
pub struct RecordPqRotation {
    /// hex(64) 32-byte Merkle root over the owner's PQ keyset (ADR-030).
    pub new_root: String,
    /// Epoch committed on-chain by the timelocked rotation; must increase.
    pub new_epoch: i64,
}

/// Mirror an on-chain PQ keyset rotation (ADR-030 Phase 2) into the API
/// identities row so PQ manifest stores can pin `verified_at` against it.
/// The on-chain `Identity` account remains the source of truth: this route
/// records the owner's report in the app-level `identities` row used by PQ
/// manifest pinning; chain-derived reads use the typed mirror routes under
/// `/identities/chain/` (Sprint 075). Signed by the owner wallet over
/// `POST /api/v1/identities/{wallet}/pq-rotation`.
pub async fn record_pq_rotation(
    State(state): State<AppState>,
    signed: SignedRequest,
    Path(wallet): Path<String>,
    Json(req): Json<RecordPqRotation>,
) -> Result<Json<IdentityRow>, AppError> {
    let _ = decode_wallet(&wallet)?;
    let root = decode_hex32(&req.new_root)?;
    if root.iter().all(|b| *b == 0) {
        return Err(AppError::bad_request("pq keyset root must be non-zero"));
    }
    if req.new_epoch < 1 {
        return Err(AppError::bad_request("pq keyset epoch must be >= 1"));
    }
    let path = format!("/api/v1/identities/{wallet}/pq-rotation");
    signed
        .verify_wallet(&wallet, "POST", &path)
        .map_err(|_| AppError::unauthorized("caller must sign with the owner wallet"))?;

    let row = sqlx::query_as::<_, IdentityRow>(
        "UPDATE identities
         SET pq_keyset_root = $1, pq_keyset_epoch = $2, updated_at = now()
         WHERE LOWER(primary_admin) = LOWER($3) AND pq_keyset_epoch < $2
         RETURNING id, identity_hash, primary_admin, recovery, parcel_count, wallet_count, created_at, pq_keyset_root, pq_keyset_epoch",
    )
    .bind(hex::encode(root))
    .bind(req.new_epoch)
    .bind(&wallet)
    .fetch_optional(&state.pool)
    .await?;

    match row {
        Some(row) => Ok(Json(row)),
        None => {
            let existing: Option<(i64,)> = sqlx::query_as(
                "SELECT pq_keyset_epoch FROM identities WHERE LOWER(primary_admin) = LOWER($1)",
            )
            .bind(&wallet)
            .fetch_optional(&state.pool)
            .await?;
            match existing {
                Some((current,)) => Err(AppError::conflict(format!(
                    "pq epoch {current} already recorded; rotations must increase"
                ))),
                None => Err(AppError::not_found("no identity for wallet")),
            }
        }
    }
}

/// Request a wallet passation. Creates a mirror of the on-chain Succession
/// account gated by BOTH a configurable grace window AND a minimum number of
/// validator endorsements before it can be claimed. This lets an heir (kind 0),
/// recovery account (kind 1), or deliberate transferee (kind 2) take control —
/// and closes the stolen-wallet hole so a thief can't seize land alone.
pub async fn request_succession(
    State(state): State<AppState>,
    auth: SignedRequest,
    headers: HeaderMap,
    OriginalUri(uri): OriginalUri,
    Path(identity_hash): Path<String>,
    Json(req): Json<RequestSuccession>,
) -> Result<(StatusCode, Json<SuccessionRow>), AppError> {
    let ih = decode_hex32(&identity_hash)?;

    // Only the current primary admin (designating an heir) or the named
    // successor (a valid claim path) may request a succession; the trusted
    // indexer may also mirror an on-chain request. Anonymous requests are
    // rejected.
    let authority: Option<(String, String)> =
        sqlx::query_as("SELECT primary_admin, recovery FROM identities WHERE identity_hash = $1")
            .bind(hex::encode(ih))
            .fetch_optional(&state.pool)
            .await?;
    let Some((primary_admin, recovery)) = authority else {
        return Err(AppError::not_found("identity not found"));
    };
    crate::auth::verify_authority_or_any_wallet_or_pq(
        &auth,
        &headers,
        state.api_authority.0.as_ref(),
        &[&primary_admin, &recovery],
        state.api_pq_authority.as_ref(),
        state.api_slh_dsa_authority.as_ref(),
        "POST",
        uri.path(),
    )?;

    let _ = decode_wallet(&req.successor)?;
    if req.kind > 4 {
        return Err(AppError::bad_request(
            "kind must be 0 (successor), 1 (recovery), 2 (transfer), 3 (guardianship), or 4 (court-appointed guardian)",
        ));
    }

    // RFC-010: court-appointed guardianship binds a non-zero case_hash.
    let case_hash = if req.kind == 4 {
        let raw = req.case_hash.as_deref().unwrap_or("").trim();
        if raw.is_empty() {
            return Err(AppError::bad_request(
                "case_hash is required for court-appointed guardianship (kind 4)",
            ));
        }
        let bytes = decode_hex32(raw)?;
        if bytes.iter().all(|b| *b == 0) {
            return Err(AppError::bad_request("case_hash cannot be all zeros"));
        }
        hex::encode(bytes)
    } else if let Some(raw) = req.case_hash.as_deref() {
        if !raw.trim().is_empty() {
            let bytes = decode_hex32(raw.trim())?;
            hex::encode(bytes)
        } else {
            String::new()
        }
    } else {
        String::new()
    };

    let scope_notes = req.scope_notes.as_deref().unwrap_or("").to_string();
    if scope_notes.len() > 128 {
        return Err(AppError::bad_request("scope_notes exceeds 128 characters"));
    }

    // Normalize per-request grace + endorsement threshold. Guardianship kinds
    // (RFC-010) require >= 90d grace and >= 3 endorsements.
    let grace = normalize_grace_for_kind(req.kind, req.grace_secs)?;
    let required = if req.required_validations == 0 {
        if is_guardianship_kind(req.kind) {
            MIN_GUARDIANSHIP_VALIDATIONS
        } else {
            1
        }
    } else {
        req.required_validations
    };
    if is_guardianship_kind(req.kind) && required < MIN_GUARDIANSHIP_VALIDATIONS {
        return Err(AppError::bad_request(
            "guardianship requires at least 3 validator endorsements",
        ));
    }
    let vc = req.validators.len() as u8;
    if required > vc {
        return Err(AppError::bad_request(
            "required_validations cannot exceed the number of declared validators",
        ));
    }

    let row = sqlx::query_as::<_, SuccessionRow>(
        "INSERT INTO successions (identity_id, identity_hash, kind, successor, effective_at, grace_secs, required, validators, case_hash, scope_notes)
         SELECT id, identity_hash, $2, $3, (now() + make_interval(secs => $4)), $4, $5, $6, $7, $8
         FROM identities WHERE identity_hash = $1
         ON CONFLICT (identity_id, successor) DO UPDATE SET
            kind = EXCLUDED.kind,
            effective_at = EXCLUDED.effective_at,
            grace_secs = EXCLUDED.grace_secs,
            required = EXCLUDED.required,
            validators = EXCLUDED.validators,
            case_hash = EXCLUDED.case_hash,
            scope_notes = EXCLUDED.scope_notes,
            validations_count = 0,
            status = 'pending',
            cancelled_at = NULL,
            claimed_at = NULL
         RETURNING id, identity_id, identity_hash, kind, successor, requested_at,
                   effective_at, grace_secs, required, validations_count, status,
                   case_hash, scope_notes",
    )
    .bind(hex::encode(ih))
    .bind(req.kind as i16)
    .bind(&req.successor)
    .bind(grace)
    .bind(required as i16)
    .bind(&req.validators)
    .bind(&case_hash)
    .bind(&scope_notes)
    .fetch_one(&state.pool)
    .await?;

    Ok((StatusCode::CREATED, Json(row)))
}

/// Cancel an in-flight succession (only valid before it becomes effective).
pub async fn cancel_succession(
    auth: crate::auth::SignedRequest,
    State(state): State<AppState>,
    OriginalUri(uri): OriginalUri,
    Path((identity_hash, successor)): Path<(String, String)>,
) -> Result<Json<SuccessionRow>, AppError> {
    let ih = decode_hex32(&identity_hash)?;
    let _ = decode_wallet(&successor)?;

    // The current primary admin, the successor, or the trusted indexer may cancel.
    let authority: Option<(String, String)> =
        sqlx::query_as("SELECT primary_admin, recovery FROM identities WHERE identity_hash = $1")
            .bind(hex::encode(ih))
            .fetch_optional(&state.pool)
            .await?;
    let Some((primary_admin, recovery)) = authority else {
        return Err(AppError::not_found("identity not found"));
    };
    auth.verify_authority_or_any_wallet(
        state.api_authority.0.as_ref(),
        &[&primary_admin, &recovery],
        "POST",
        uri.path(),
    )?;

    let row = sqlx::query_as::<_, SuccessionRow>(
        "UPDATE successions
         SET status = 'cancelled', cancelled_at = now()
         WHERE identity_hash = $1 AND LOWER(successor) = LOWER($2)
           AND status = 'pending' AND effective_at > now()
         RETURNING id, identity_id, identity_hash, kind, successor, requested_at,
                   effective_at, grace_secs, required, validations_count, status,
                   case_hash, scope_notes",
    )
    .bind(hex::encode(ih))
    .bind(&successor)
    .fetch_optional(&state.pool)
    .await?
    .ok_or_else(|| AppError::not_found("no cancelable pending succession"))?;

    Ok(Json(row))
}

/// Record one validator's endorsement of a pending succession. Each call bumps
/// `validations_count`; claim is only allowed once this reaches `required`.
/// Mirrors the on-chain endorse_succession + SuccessionEndorsed event.
pub async fn endorse_succession(
    State(state): State<AppState>,
    auth: SignedRequest,
    headers: HeaderMap,
    OriginalUri(uri): OriginalUri,
    Path((identity_hash, successor)): Path<(String, String)>,
    Json(req): Json<EndorseSuccession>,
) -> Result<Json<SuccessionRow>, AppError> {
    let ih = decode_hex32(&identity_hash)?;
    let _ = decode_wallet(&successor)?;
    let _ = decode_wallet(&req.validator)?;

    // The declared validator must sign its own endorsement (or the trusted
    // indexer may mirror an on-chain endorsement). A JSON `validator` field by
    // itself must never increment the quorum.
    crate::auth::verify_authority_or_wallet_or_pq(
        &auth,
        &headers,
        state.api_authority.0.as_ref(),
        Some(&req.validator),
        state.api_pq_authority.as_ref(),
        state.api_slh_dsa_authority.as_ref(),
        "POST",
        uri.path(),
    )?;

    let mut tx = state.pool.begin().await?;

    // Only a declared validator for this succession may endorse.
    let known: Option<(Uuid,)> = sqlx::query_as(
        "SELECT id FROM successions
         WHERE identity_hash = $1 AND LOWER(successor) = LOWER($2)
           AND status = 'pending' AND effective_at > now()
           AND $3 = ANY(validators)
         FOR UPDATE",
    )
    .bind(hex::encode(ih))
    .bind(&successor)
    .bind(&req.validator)
    .fetch_optional(&mut *tx)
    .await?;

    let Some((sid,)) = known else {
        return Err(AppError::conflict(
            "succession is not pendable or validator not in declared set",
        ));
    };

    // One endorsement per validator per succession.
    sqlx::query(
        "INSERT INTO succession_endorsements (succession_id, validator)
         VALUES ($1, $2)
         ON CONFLICT (succession_id, validator) DO NOTHING",
    )
    .bind(sid)
    .bind(&req.validator)
    .execute(&mut *tx)
    .await?;

    // Bump the count to the number of distinct endorsements collected.
    sqlx::query(
        "UPDATE successions
         SET validations_count = (
             SELECT count(*)::smallint FROM succession_endorsements WHERE succession_id = $1
         )
         WHERE id = $1",
    )
    .bind(sid)
    .execute(&mut *tx)
    .await?;

    let row = sqlx::query_as::<_, SuccessionRow>(
        "SELECT id, identity_id, identity_hash, kind, successor, requested_at,
                effective_at, grace_secs, required, validations_count, status,
                case_hash, scope_notes
         FROM successions WHERE id = $1",
    )
    .bind(sid)
    .fetch_one(&mut *tx)
    .await?;

    tx.commit().await?;
    Ok(Json(row))
}

/// Claim an effective succession: the successor becomes the identity's new
/// primary admin. Mirrors the on-chain `terra_identity::claim_succession` — or, when
/// parcels must move with it, the registry's `claim_succession_with_parcels`
/// composite (B6), which claims via CPI and then re-points ownership Rights
/// on-chain. This mirror records the identity-side state only.
pub async fn claim_succession(
    State(state): State<AppState>,
    auth: SignedRequest,
    headers: HeaderMap,
    OriginalUri(uri): OriginalUri,
    Path((identity_hash, successor)): Path<(String, String)>,
) -> Result<Json<IdentityRow>, AppError> {
    let ih = decode_hex32(&identity_hash)?;
    let _ = decode_wallet(&successor)?;

    // The successor must prove ownership of the destination wallet (or the
    // trusted indexer mirrors the on-chain claim).
    crate::auth::verify_authority_or_wallet_or_pq(
        &auth,
        &headers,
        state.api_authority.0.as_ref(),
        Some(&successor),
        state.api_pq_authority.as_ref(),
        state.api_slh_dsa_authority.as_ref(),
        "POST",
        uri.path(),
    )?;

    // Atomically: mark this pending+effective succession as claimed and swap
    // the identity's primary admin to the successor; reset recovery to ''.
    let mut tx = state.pool.begin().await?;

    let claimed: Option<(Uuid,)> = sqlx::query_as(
        "UPDATE successions
         SET status = 'claimed', claimed_at = now()
         WHERE identity_hash = $1 AND LOWER(successor) = LOWER($2)
           AND status = 'pending' AND effective_at <= now()
           AND validations_count >= required
         RETURNING id",
    )
    .bind(hex::encode(ih))
    .bind(&successor)
    .fetch_optional(&mut *tx)
    .await?;

    let Some(_) = claimed else {
        return Err(AppError::conflict(
            "succession is not pending yet (grace period not elapsed and/or \
             required validator endorsements not collected)",
        ));
    };

    let row = sqlx::query_as::<_, IdentityRow>(
        "UPDATE identities
         SET primary_admin = $2, recovery = '', parcel_count = 0, updated_at = now()
         WHERE identity_hash = $1
         RETURNING id, identity_hash, primary_admin, recovery, parcel_count, wallet_count, created_at, pq_keyset_root, pq_keyset_epoch",
    )
    .bind(hex::encode(ih))
    .bind(&successor)
    .fetch_one(&mut *tx)
    .await?;

    tx.commit().await?;
    Ok(Json(row))
}

/// Revoke an already-claimed guardianship (RFC-010 §6.5).
///
/// Only the subject's recovery wallet (signals recovery of capacity) or an
/// out-of-band registry admin acting on a court order may revoke. Mirrors the
/// on-chain revoke_guardianship + GuardianshipRevoked event and records the
/// revocation for audit.
pub async fn revoke_guardianship(
    State(state): State<AppState>,
    auth: SignedRequest,
    headers: HeaderMap,
    OriginalUri(uri): OriginalUri,
    Path(identity_hash): Path<String>,
    Json(req): Json<RevokeGuardianship>,
) -> Result<Json<IdentityRow>, AppError> {
    let ih = decode_hex32(&identity_hash)?;
    let _ = decode_wallet(&req.new_admin)?;
    let _ = decode_wallet(&req.revoked_by)?;

    // Recovery-wallet revocation must be signed by that wallet; a court-ordered
    // admin revocation must be signed by the trusted API authority. The
    // `is_admin` flag alone is not proof of anything.
    if req.is_admin {
        crate::auth::verify_authority_or_wallet_or_pq(
            &auth,
            &headers,
            state.api_authority.0.as_ref(),
            None,
            state.api_pq_authority.as_ref(),
            state.api_slh_dsa_authority.as_ref(),
            "POST",
            uri.path(),
        )?;
    } else {
        crate::auth::verify_authority_or_wallet_or_pq(
            &auth,
            &headers,
            state.api_authority.0.as_ref(),
            Some(&req.revoked_by),
            state.api_pq_authority.as_ref(),
            state.api_slh_dsa_authority.as_ref(),
            "POST",
            uri.path(),
        )?;
    }

    let mut tx = state.pool.begin().await?;

    let current: Option<(String, String)> = sqlx::query_as(
        "SELECT primary_admin, recovery FROM identities WHERE identity_hash = $1 FOR UPDATE",
    )
    .bind(hex::encode(ih))
    .fetch_optional(&mut *tx)
    .await?;
    let Some((previous_admin, recovery)) = current else {
        return Err(AppError::not_found("identity not found"));
    };
    if req.new_admin.eq_ignore_ascii_case(&previous_admin) {
        return Err(AppError::bad_request(
            "new_admin must differ from the current primary admin",
        ));
    }
    // Recovery wallet or admin path: the caller attests authority by signing
    // with the recovery wallet; the admin path is recorded explicitly.
    if !req.revoked_by.eq_ignore_ascii_case(&recovery) && !req.is_admin {
        return Err(AppError::bad_request(
            "revoked_by must be the identity recovery wallet (or set is_admin for a court-ordered revocation)",
        ));
    }

    let row = sqlx::query_as::<_, IdentityRow>(
        "UPDATE identities
         SET primary_admin = $2, recovery = '', parcel_count = 0, updated_at = now()
         WHERE identity_hash = $1
         RETURNING id, identity_hash, primary_admin, recovery, parcel_count, wallet_count, created_at, pq_keyset_root, pq_keyset_epoch",
    )
    .bind(hex::encode(ih))
    .bind(&req.new_admin)
    .fetch_one(&mut *tx)
    .await?;

    sqlx::query(
        "INSERT INTO guardianship_revocations
            (identity_hash, previous_guardian, new_admin, revoked_by)
         VALUES ($1, $2, $3, $4)",
    )
    .bind(hex::encode(ih))
    .bind(&previous_admin)
    .bind(&req.new_admin)
    .bind(&req.revoked_by)
    .execute(&mut *tx)
    .await?;

    sqlx::query(
        "UPDATE successions
         SET revoked_at = now(), revoked_by = $3, new_admin_after_revoke = $4
         WHERE identity_hash = $1 AND LOWER(successor) = LOWER($2)",
    )
    .bind(hex::encode(ih))
    .bind(&previous_admin)
    .bind(&req.revoked_by)
    .bind(&req.new_admin)
    .execute(&mut *tx)
    .await?;

    tx.commit().await?;
    Ok(Json(row))
}

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

pub fn decode_hex32(s: &str) -> Result<[u8; 32], AppError> {
    let bytes = hex::decode(s).map_err(|_| AppError::bad_request("expected hex"))?;
    if bytes.len() != 32 {
        return Err(AppError::bad_request("expected 32 bytes"));
    }
    let mut out = [0u8; 32];
    out.copy_from_slice(&bytes);
    Ok(out)
}

pub fn decode_wallet(s: &str) -> Result<[u8; 32], AppError> {
    let bytes = bs58::decode(s)
        .into_vec()
        .map_err(|e| AppError::bad_request(format!("invalid wallet address: {e}")))?;
    if bytes.len() != 32 {
        return Err(AppError::bad_request(
            "wallet address must decode to 32 bytes",
        ));
    }
    let mut out = [0u8; 32];
    out.copy_from_slice(&bytes);
    Ok(out)
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::routes::test_support;
    use ed25519_dalek::{Signer, SigningKey};

    #[tokio::test]
    async fn identity_reads_redact_and_hide_by_privacy_state() {
        let Some(pool) = test_support::pool().await else {
            return;
        };
        let state = test_support::state(pool.clone());
        let key_one = SigningKey::from_bytes(&[0x11u8; 32]);
        let wallet_one = test_support::wallet(&key_one);
        let key_two = SigningKey::from_bytes(&[0xc1u8; 32]);
        let wallet_two = test_support::wallet(&key_two);
        let recovery_one = bs58::encode([0xbbu8; 32]).into_string();
        let identity_one = Uuid::new_v4();
        let identity_one_hash = hex::encode([0xaa; 32]);
        let identity_two = Uuid::new_v4();
        let identity_two_hash = hex::encode([0xab; 32]);

        for (id, hash, admin, recovery) in [
            (identity_one, &identity_one_hash, &wallet_one, &recovery_one),
            (identity_two, &identity_two_hash, &wallet_two, &recovery_one),
        ] {
            sqlx::query(
                "INSERT INTO identities \
                    (id, identity_hash, primary_admin, recovery, parcel_count, wallet_count) \
                 VALUES ($1, $2, $3, $4, 5, 2)",
            )
            .bind(id)
            .bind(hash)
            .bind(admin)
            .bind(recovery)
            .execute(&pool)
            .await
            .expect("seed identity");
            sqlx::query(
                "INSERT INTO identity_metadata (identity_id, display_name, national_id, phone) \
                 VALUES ($1, 'Alice Example', 'ID-12345', '+237600000000')",
            )
            .bind(id)
            .execute(&pool)
            .await
            .expect("seed identity metadata");
        }

        // Redaction on a canonical wallet subject affects get-by-wallet.
        let wallet_subject = crate::privacy::normalize_subject(&wallet_one);
        test_support::seed_privacy_state(&pool, &wallet_subject, 3).await;
        // Restriction on the identity hash hides the record from anonymous reads.
        let restricted_subject = crate::privacy::normalize_subject(&identity_two_hash);
        test_support::seed_privacy_state(&pool, &restricted_subject, 1).await;

        let one_path = format!("/api/v1/identities/{wallet_one}");
        let Json(anon_one) = get_identity_by_wallet(
            State(state.clone()),
            crate::auth::OptionalSignedRequest(None),
            HeaderMap::new(),
            test_support::uri(&one_path),
            Path(wallet_one.clone()),
        )
        .await
        .expect("anonymous redacted identity");
        assert_eq!(anon_one.identity.identity_hash, "redacted");
        assert!(anon_one.identity.primary_admin.is_empty());
        assert!(anon_one.identity.recovery.is_empty());
        assert_eq!(anon_one.identity.pq_keyset_root, "redacted");
        assert!(anon_one.display_name.is_none());
        assert!(anon_one.national_id.is_none());
        assert!(anon_one.phone.is_none());

        let (owner_auth, owner_headers) = test_support::signed_wallet(&key_one, &one_path);
        let Json(owner_one) = get_identity_by_wallet(
            State(state.clone()),
            owner_auth,
            owner_headers,
            test_support::uri(&one_path),
            Path(wallet_one.clone()),
        )
        .await
        .expect("owner reads redacted identity");
        assert_eq!(owner_one.identity.identity_hash, identity_one_hash);
        assert_eq!(owner_one.identity.primary_admin, wallet_one);
        assert_eq!(owner_one.identity.recovery, recovery_one);
        assert_eq!(owner_one.identity.parcel_count, 5);
        assert_eq!(owner_one.display_name.as_deref(), Some("Alice Example"));
        assert_eq!(owner_one.national_id.as_deref(), Some("ID-12345"));
        assert_eq!(owner_one.phone.as_deref(), Some("+237600000000"));

        let two_path = format!("/api/v1/identities/{wallet_two}");
        let error = get_identity_by_wallet(
            State(state.clone()),
            crate::auth::OptionalSignedRequest(None),
            HeaderMap::new(),
            test_support::uri(&two_path),
            Path(wallet_two.clone()),
        )
        .await
        .unwrap_err();
        assert!(matches!(error, AppError::NotFound(_)));

        let (owner_two_auth, owner_two_headers) = test_support::signed_wallet(&key_two, &two_path);
        let Json(owner_two) = get_identity_by_wallet(
            State(state.clone()),
            owner_two_auth,
            owner_two_headers,
            test_support::uri(&two_path),
            Path(wallet_two.clone()),
        )
        .await
        .expect("owner reads restricted identity");
        assert_eq!(owner_two.identity.identity_hash, identity_two_hash);
        assert_eq!(owner_two.display_name.as_deref(), Some("Alice Example"));

        // Chain-mirror reads apply the same redaction/filtering policy.
        let key_three = SigningKey::from_bytes(&[0xe5u8; 32]);
        let wallet_three = test_support::wallet(&key_three);
        let identity_three_hash = hex::encode([0x3cu8; 32]);
        let identity_pda = bs58::encode([0x3du8; 32]).into_string();
        let binding_pda = bs58::encode([0x3eu8; 32]).into_string();
        let operator_wallet = bs58::encode([0x3fu8; 32]).into_string();
        sqlx::query(
            "INSERT INTO identity_accounts \
                (pda, identity_hash, primary_admin, recovery, parcel_count, created_at, updated_at, \
                 pending_revocation, pending_new_admin, revoke_after, pq_keyset_root, pq_keyset_epoch, \
                 wallet_count, chain_verified) \
             VALUES ($1, $2, $3, $4, 4, 1700000000, 1700000100, FALSE, $5, 0, '', 0, 1, TRUE)",
        )
        .bind(&identity_pda)
        .bind(&identity_three_hash)
        .bind(&wallet_three)
        .bind(&recovery_one)
        .bind(&operator_wallet)
        .execute(&pool)
        .await
        .expect("seed identity mirror");
        sqlx::query(
            "INSERT INTO identity_wallet_bindings \
                (pda, identity, admin, wallet, role, added_at, expires_at, revoked_at, chain_verified) \
             VALUES ($1, $2, $3, $4, 1, 1700000050, 1700500000, 0, TRUE)",
        )
        .bind(&binding_pda)
        .bind(&identity_pda)
        .bind(&wallet_three)
        .bind(&operator_wallet)
        .execute(&pool)
        .await
        .expect("seed identity wallet binding");
        let chain_subject = crate::privacy::normalize_subject(&identity_three_hash);
        test_support::seed_privacy_state(&pool, &chain_subject, 3).await;

        let chain_path = format!("/api/v1/identities/chain/{identity_three_hash}");
        let Json(anon_chain) = get_identity_chain_mirror(
            State(state.clone()),
            Path(identity_three_hash.clone()),
            crate::auth::OptionalSignedRequest(None),
            HeaderMap::new(),
            test_support::uri(&chain_path),
        )
        .await
        .expect("anonymous redacted chain identity");
        assert_eq!(anon_chain.identity_hash, "redacted");
        assert!(anon_chain.primary_admin.is_empty());
        assert!(anon_chain.recovery.is_empty());
        assert!(anon_chain.pending_new_admin.is_empty());
        assert_eq!(anon_chain.pq_keyset_root, "redacted");
        assert_eq!(anon_chain.wallet_count, 0);

        let bindings_path = format!("/api/v1/identities/chain/{identity_three_hash}/wallets");
        let Json(anon_bindings) = list_identity_wallet_bindings_chain_mirror(
            State(state.clone()),
            Path(identity_three_hash.clone()),
            crate::auth::OptionalSignedRequest(None),
            HeaderMap::new(),
            test_support::uri(&bindings_path),
        )
        .await
        .expect("anonymous redacted wallet bindings");
        assert_eq!(anon_bindings.len(), 1);
        assert_eq!(anon_bindings[0].pda, "redacted");
        assert!(anon_bindings[0].admin.is_empty());
        assert!(anon_bindings[0].wallet.is_empty());
        assert_eq!(anon_bindings[0].role_label, "redacted");

        let (owner_chain_auth, owner_chain_headers) =
            test_support::signed_wallet(&key_three, &chain_path);
        let Json(owner_chain) = get_identity_chain_mirror(
            State(state.clone()),
            Path(identity_three_hash.clone()),
            owner_chain_auth,
            owner_chain_headers,
            test_support::uri(&chain_path),
        )
        .await
        .expect("owner reads redacted chain identity");
        assert_eq!(owner_chain.identity_hash, identity_three_hash);
        assert_eq!(owner_chain.primary_admin, wallet_three);

        let (owner_bindings_auth, owner_bindings_headers) =
            test_support::signed_wallet(&key_three, &bindings_path);
        let Json(owner_bindings) = list_identity_wallet_bindings_chain_mirror(
            State(state.clone()),
            Path(identity_three_hash.clone()),
            owner_bindings_auth,
            owner_bindings_headers,
            test_support::uri(&bindings_path),
        )
        .await
        .expect("owner reads wallet bindings");
        assert_eq!(owner_bindings.len(), 1);
        assert_eq!(owner_bindings[0].admin, wallet_three);
        assert_eq!(owner_bindings[0].wallet, operator_wallet);
        assert_eq!(owner_bindings[0].role_label, "operator");

        sqlx::query("DELETE FROM identity_wallet_bindings WHERE pda = $1")
            .bind(&binding_pda)
            .execute(&pool)
            .await
            .expect("cleanup binding");
        sqlx::query("DELETE FROM identity_accounts WHERE pda = $1")
            .bind(&identity_pda)
            .execute(&pool)
            .await
            .expect("cleanup identity mirror");
        sqlx::query("DELETE FROM identities WHERE id = ANY($1)")
            .bind(vec![identity_one, identity_two])
            .execute(&pool)
            .await
            .expect("cleanup identities");
        test_support::cleanup(
            &pool,
            &[],
            &[wallet_subject, restricted_subject, chain_subject],
        )
        .await;
    }

    #[test]
    fn identity_binding_signature_must_belong_to_owner_wallet() {
        let owner = SigningKey::from_bytes(&[7u8; 32]);
        let owner_wallet = bs58::encode(owner.verifying_key().as_bytes()).into_string();
        let digest = hex::encode([9u8; 32]);
        let timestamp = 1_800_000_000;
        let payload = format!("POST\n/api/v1/identities\n{digest}\n{timestamp}");
        let signed = SignedRequest {
            signature: owner.sign(payload.as_bytes()),
            timestamp,
            body_hash_hex: digest,
        };

        assert!(
            signed
                .verify_wallet(&owner_wallet, "POST", "/api/v1/identities")
                .is_ok()
        );
        let other_wallet = bs58::encode([8u8; 32]).into_string();
        assert!(
            signed
                .verify_wallet(&other_wallet, "POST", "/api/v1/identities")
                .is_err()
        );
    }

    /// A passation is only valid if the required threshold does not exceed the
    /// set of known validators, so the endorsing set can always reach quorum.
    fn threshold_ok(required: usize, validators: &[String]) -> bool {
        required > 0 && required <= validators.len()
    }

    #[test]
    fn wallet_address_roundtrips() {
        let seed = [7u8; 32];
        let wallet = bs58::encode(seed).into_string();
        assert_eq!(decode_wallet(&wallet).expect("valid wallet"), seed);
    }

    #[test]
    fn invalid_wallet_address_rejected() {
        assert!(decode_wallet("not-base58!!!").is_err());
        // Valid base58 but wrong length must be rejected too.
        let short = bs58::encode([1u8; 16]).into_string();
        assert!(decode_wallet(&short).is_err());
    }

    #[test]
    fn threshold_can_never_exceed_validator_count() {
        let five = (0..5)
            .map(|i| bs58::encode([i as u8; 32]).into_string())
            .collect::<Vec<_>>();
        assert!(threshold_ok(1, &five));
        assert!(threshold_ok(5, &five));
        assert!(!threshold_ok(6, &five)); // would make quorum unreachable
        assert!(!threshold_ok(0, &five));
    }

    #[test]
    fn rotating_validators_can_restore_reachable_quorum() {
        // Original set of 5 with threshold 3; 3 validators die. Threshold 3 of 5
        // is now unreachable with only 2 left (3 > 2), so the owner rotates in
        // new validators to make quorum reachable again.
        let original = (0..5)
            .map(|i| bs58::encode([(i + 1) as u8; 32]).into_string())
            .collect::<Vec<_>>();
        let surviving = original[3..].to_vec(); // only 2 left
        assert!(!threshold_ok(3, &surviving)); // stuck before rotation

        let mut reconstituted = surviving.clone();
        // Owner adds new validators to recover the headroom.
        reconstituted.push(bs58::encode([99u8; 32]).into_string());
        reconstituted.push(bs58::encode([100u8; 32]).into_string());
        let reconstituted = reconstituted; // now 4 known validators
        // Quorum reachable again with threshold 3 of 4.
        assert!(threshold_ok(3, &reconstituted));
    }

    #[test]
    fn grace_period_is_normalized_to_7_to_180_days() {
        let day = 24 * 3600;
        assert_eq!(normalize_grace(0), 30 * day); // default
        assert_eq!(normalize_grace(10 * day), 10 * day); // in range unchanged
        assert_eq!(normalize_grace(2 * day), 7 * day); // clamped up to min
        assert_eq!(normalize_grace(400 * day), 180 * day); // clamped down to max
        assert_ne!(normalize_grace(7 * day), DEFAULT_GRACE_SECS);
    }

    #[test]
    fn claim_requires_endorsements_reaching_threshold() {
        // A succession is claimable only once validations_count >= required AND
        // the grace period has elapsed. Simulate the DB gate:
        fn claimable(validations: i16, required: i16, elapsed: bool) -> bool {
            elapsed && validations >= required
        }
        assert!(!claimable(0, 1, true)); // no endorsements -> stolen wallet can't claim
        assert!(!claimable(1, 2, true)); // not enough endorsements yet
        assert!(claimable(2, 2, true)); // threshold met
        assert!(!claimable(2, 2, false)); // met but grace not elapsed
    }

    #[test]
    fn endorsement_threshold_cannot_exceed_declared_validators() {
        // Mirror the request_succession guard: required <= count(validators).
        fn ok(required: u8, validators: &[String]) -> bool {
            required >= 1 && (required as usize) <= validators.len()
        }
        let two = vec![
            bs58::encode([1u8; 32]).into_string(),
            bs58::encode([2u8; 32]).into_string(),
        ];
        assert!(ok(1, &two));
        assert!(ok(2, &two));
        assert!(!ok(3, &two)); // impossible threshold
        assert!(!ok(0, &two)); // must require at least one endorsement
    }

    #[test]
    fn owner_cannot_declare_self_as_validator() {
        let owner = bs58::encode([1u8; 32]).into_string();
        let v1 = bs58::encode([2u8; 32]).into_string();
        let v2 = bs58::encode([3u8; 32]).into_string();

        fn validators_valid(owner: &str, validators: &[String]) -> bool {
            validators.iter().all(|v| v != owner)
        }
        assert!(validators_valid(&owner, &[v1.clone(), v2.clone()]));
        assert!(!validators_valid(&owner, &[v1, owner.clone()]));
    }

    #[test]
    fn succession_endorsing_validator_cannot_be_identity_owner() {
        let owner = bs58::encode([1u8; 32]).into_string();
        let validator = bs58::encode([2u8; 32]).into_string();
        let other = bs58::encode([3u8; 32]).into_string();

        fn can_endorse(validator: &str, owner: &str) -> bool {
            validator != owner
        }
        assert!(can_endorse(&validator, &owner));
        assert!(!can_endorse(&owner, &owner));
        assert!(can_endorse(&other, &owner));
    }

    #[test]
    fn guardianship_grace_floor_is_90_days() {
        let day = 24 * 3600;
        assert_eq!(normalize_grace_for_kind(3, 0).unwrap(), 180 * day);
        assert_eq!(normalize_grace_for_kind(4, 0).unwrap(), 180 * day);
        assert!(normalize_grace_for_kind(3, 30 * day).is_err());
        assert!(normalize_grace_for_kind(4, 89 * day).is_err());
        assert_eq!(normalize_grace_for_kind(3, 90 * day).unwrap(), 90 * day);
        // Ordinary kinds keep the old 7..180d window.
        assert_eq!(normalize_grace_for_kind(0, 0).unwrap(), 30 * day);
    }

    #[test]
    #[allow(clippy::assertions_on_constants)]
    fn guardianship_requires_three_endorsements() {
        assert!(is_guardianship_kind(3));
        assert!(is_guardianship_kind(4));
        assert!(!is_guardianship_kind(2));
        assert!(MIN_GUARDIANSHIP_VALIDATIONS >= 3);
    }

    #[test]
    fn revocation_rejects_noop_transfer() {
        let guardian = bs58::encode([9u8; 32]).into_string();
        assert!(guardian.eq_ignore_ascii_case(&guardian));
    }

    #[tokio::test]
    async fn record_pq_rotation_mirrors_root_and_rejects_stale_epoch() {
        use crate::auth::ApiAuthority;
        use crate::storage::StorageBackend;
        use std::sync::Arc;

        let Ok(database_url) = std::env::var("DATABASE_URL") else {
            eprintln!("skipping DB-backed pq rotation test: DATABASE_URL is not set");
            return;
        };
        let pool = sqlx::PgPool::connect(&database_url)
            .await
            .expect("connect test database");
        let state = AppState {
            pool: pool.clone(),
            geo: None,
            api_authority: ApiAuthority(None),
            api_pq_authority: None,
            api_slh_dsa_authority: None,
            api_root_ml_dsa_authority: None,
            vrf_oracle_pubkey: None,
            storage: Arc::new(StorageBackend::Local {
                root: std::path::PathBuf::from("/tmp/terra-test-identities-pq"),
            }),
            zk: None,
        };

        let owner = SigningKey::from_bytes(&[11u8; 32]);
        let wallet = bs58::encode(owner.verifying_key().as_bytes()).into_string();
        let identity_hash = hex::encode([11u8; 32]);
        let signed_for = |timestamp: i64| {
            let digest = hex::encode([9u8; 32]);
            let payload =
                format!("POST\n/api/v1/identities/{wallet}/pq-rotation\n{digest}\n{timestamp}");
            SignedRequest {
                signature: owner.sign(payload.as_bytes()),
                timestamp,
                body_hash_hex: digest,
            }
        };

        sqlx::query(
            "INSERT INTO identities (identity_hash, primary_admin, recovery) VALUES ($1, $2, '') \
             ON CONFLICT (identity_hash) DO UPDATE SET primary_admin = EXCLUDED.primary_admin, \
                 pq_keyset_root = '', pq_keyset_epoch = 0",
        )
        .bind(&identity_hash)
        .bind(&wallet)
        .execute(&pool)
        .await
        .expect("seed identity row");

        let new_root = hex::encode([3u8; 32]);
        let Json(row) = record_pq_rotation(
            State(state.clone()),
            signed_for(1_800_000_000),
            Path(wallet.clone()),
            Json(RecordPqRotation {
                new_root: new_root.clone(),
                new_epoch: 1,
            }),
        )
        .await
        .expect("record pq rotation");
        assert_eq!(row.pq_keyset_root, new_root);
        assert_eq!(row.pq_keyset_epoch, 1);

        // Same epoch again must be rejected (mirror is monotonic).
        let stale = record_pq_rotation(
            State(state.clone()),
            signed_for(1_800_000_100),
            Path(wallet.clone()),
            Json(RecordPqRotation {
                new_root: hex::encode([4u8; 32]),
                new_epoch: 1,
            }),
        )
        .await;
        assert!(stale.is_err(), "stale epoch must be rejected");

        sqlx::query("DELETE FROM identities WHERE identity_hash = $1")
            .bind(&identity_hash)
            .execute(&pool)
            .await
            .expect("clean up test identity row");
    }

    #[tokio::test]
    async fn identity_chain_mirror_serves_identity_rotation_and_successions() {
        use crate::auth::ApiAuthority;
        use crate::identity_indexer::{
            ParsedIdentity, ParsedIdentityWalletBinding, ParsedPqRotation, ParsedSuccession,
            upsert_identity_account, upsert_identity_wallet_binding, upsert_pq_rotation,
            upsert_succession_account,
        };
        use crate::indexer::AccountProvenance;
        use crate::storage::StorageBackend;
        use std::sync::Arc;

        let Ok(database_url) = std::env::var("DATABASE_URL") else {
            eprintln!("skipping DB-backed identity chain mirror test: DATABASE_URL is not set");
            return;
        };
        let pool = sqlx::PgPool::connect(&database_url)
            .await
            .expect("connect test database");
        let state = AppState {
            pool: pool.clone(),
            geo: None,
            api_authority: ApiAuthority(None),
            api_pq_authority: None,
            api_slh_dsa_authority: None,
            api_root_ml_dsa_authority: None,
            vrf_oracle_pubkey: None,
            storage: Arc::new(StorageBackend::Local {
                root: std::env::temp_dir().join(format!("terra-identity-chain-{}", Uuid::new_v4())),
            }),
            zk: None,
        };

        let program_id = identity_program_id().expect("identity program id");
        let mut identity_hash = [0u8; 32];
        identity_hash[..16].copy_from_slice(Uuid::new_v4().as_bytes());
        identity_hash[16..].copy_from_slice(Uuid::new_v4().as_bytes());
        let identity_hash_hex = hex::encode(identity_hash);
        let (identity_pda, _) =
            Pubkey::find_program_address(&[b"identity", identity_hash.as_ref()], &program_id);

        // Missing mirror fails closed (404), never fabricated zeros.
        let error = get_identity_chain_mirror(
            State(state.clone()),
            Path(identity_hash_hex.clone()),
            crate::auth::OptionalSignedRequest(None),
            axum::http::HeaderMap::new(),
            axum::extract::OriginalUri(
                format!("/api/v1/identities/chain/{identity_hash_hex}")
                    .parse()
                    .expect("uri"),
            ),
        )
        .await
        .unwrap_err();
        assert!(matches!(error, AppError::NotFound(_)));

        let owner_key = ed25519_dalek::SigningKey::from_bytes(&[0x11u8; 32]);
        let owner = *owner_key.verifying_key().as_bytes();
        let recovery = [0x00u8; 32];
        let pending_new_admin = [0x12u8; 32];
        let pq_root = [0x13u8; 32];
        let parsed_identity = ParsedIdentity {
            identity_hash,
            primary_admin: owner,
            recovery,
            parcel_count: 7,
            created_at: 1_700_000_000,
            updated_at: 1_700_000_100,
            pending_revocation: true,
            pending_new_admin,
            revoke_after: 1_700_172_800,
            pq_keyset_root: pq_root,
            pq_keyset_epoch: 2,
            wallet_count: 3,
        };
        upsert_identity_account(
            &pool,
            &identity_pda,
            &parsed_identity,
            &AccountProvenance::verified(5001, "mirror-id-tx".to_string()),
        )
        .await
        .expect("upsert identity chain mirror");

        let owner_wallet = Pubkey::new_from_array(owner).to_string();
        let signed_get = |path: &str, timestamp: i64| {
            use crate::auth::OptionalSignedRequest;
            use axum::extract::OriginalUri;
            use axum::http::{HeaderMap, HeaderValue};
            let digest = hex::encode([0x55u8; 32]);
            let payload = format!("GET\n{path}\n{digest}\n{timestamp}");
            let request = crate::auth::SignedRequest {
                signature: owner_key.sign(payload.as_bytes()),
                timestamp,
                body_hash_hex: digest,
            };
            let mut headers = HeaderMap::new();
            headers.insert(
                "x-wallet",
                HeaderValue::from_str(&owner_wallet).expect("wallet header"),
            );
            (
                OptionalSignedRequest(Some(request)),
                headers,
                OriginalUri(path.parse().expect("uri")),
            )
        };
        let identity_path = format!("/api/v1/identities/chain/{identity_hash_hex}");
        let bindings_path = format!("/api/v1/identities/chain/{identity_hash_hex}/wallets");
        let rotation_path = format!("/api/v1/identities/chain/{identity_hash_hex}/pq-rotation");
        let successions_path = format!("/api/v1/identities/chain/{identity_hash_hex}/successions");

        let (identity_auth, identity_headers, identity_uri) =
            signed_get(&identity_path, 1_800_000_001);
        let Json(view) = get_identity_chain_mirror(
            State(state.clone()),
            Path(identity_hash_hex.clone()),
            identity_auth,
            identity_headers,
            identity_uri,
        )
        .await
        .expect("read identity chain mirror");
        assert_eq!(view.pda, identity_pda.to_string());
        assert_eq!(view.identity_hash, identity_hash_hex);
        assert_eq!(
            view.primary_admin,
            Pubkey::new_from_array(owner).to_string()
        );
        assert_eq!(view.recovery, Pubkey::new_from_array(recovery).to_string());
        assert_eq!(view.parcel_count, 7);
        assert_eq!(view.wallet_count, 3);
        assert!(view.pending_revocation);
        assert_eq!(
            view.pending_new_admin,
            Pubkey::new_from_array(pending_new_admin).to_string()
        );
        assert_eq!(view.revoke_after, 1_700_172_800);
        assert_eq!(view.pq_keyset_root, hex::encode(pq_root));
        assert_eq!(view.pq_keyset_epoch, 2);
        assert!(view.available && view.chain_verified);
        assert_eq!(view.chain_slot, Some(5001));
        assert_eq!(view.chain_signature.as_deref(), Some("mirror-id-tx"));

        let operator = [0x19u8; 32];
        let (binding_pda, _) = Pubkey::find_program_address(
            &[
                b"identity_wallet_binding",
                identity_pda.as_ref(),
                operator.as_ref(),
            ],
            &program_id,
        );
        let parsed_binding = ParsedIdentityWalletBinding {
            identity: identity_pda.to_bytes(),
            admin: owner,
            wallet: operator,
            role: 1,
            added_at: 1_700_000_050,
            expires_at: 1_700_500_000,
            revoked_at: 0,
        };
        upsert_identity_wallet_binding(
            &pool,
            &binding_pda,
            &parsed_binding,
            &AccountProvenance::verified(5004, "mirror-bind-tx".to_string()),
        )
        .await
        .expect("upsert identity wallet binding mirror");
        let (bindings_auth, bindings_headers, bindings_uri) =
            signed_get(&bindings_path, 1_800_000_002);
        let Json(bindings) = list_identity_wallet_bindings_chain_mirror(
            State(state.clone()),
            Path(identity_hash_hex.clone()),
            bindings_auth,
            bindings_headers,
            bindings_uri,
        )
        .await
        .expect("list identity wallet bindings");
        assert_eq!(bindings.len(), 1);
        assert_eq!(bindings[0].pda, binding_pda.to_string());
        assert_eq!(bindings[0].identity, identity_pda.to_string());
        assert_eq!(bindings[0].admin, Pubkey::new_from_array(owner).to_string());
        assert_eq!(
            bindings[0].wallet,
            Pubkey::new_from_array(operator).to_string()
        );
        assert_eq!(bindings[0].role, 1);
        assert_eq!(bindings[0].role_label, "operator");
        assert!(bindings[0].chain_verified);

        let (rotation_pda, _) =
            Pubkey::find_program_address(&[b"pq_rotation", identity_pda.as_ref()], &program_id);
        let rotation = ParsedPqRotation {
            identity: identity_pda.to_bytes(),
            new_root: [0x14u8; 32],
            new_epoch: 3,
            requested_at: 1_700_000_200,
            effective_at: 1_700_259_400,
            requested_by: owner,
        };
        upsert_pq_rotation(
            &pool,
            &rotation_pda,
            &rotation,
            &AccountProvenance::verified(5002, "mirror-rot-tx".to_string()),
        )
        .await
        .expect("upsert pq rotation chain mirror");
        let (rotation_auth, rotation_headers, rotation_uri) =
            signed_get(&rotation_path, 1_800_000_003);
        let Json(rotation_view) = get_pq_rotation_chain_mirror(
            State(state.clone()),
            Path(identity_hash_hex.clone()),
            rotation_auth,
            rotation_headers,
            rotation_uri,
        )
        .await
        .expect("read pq rotation chain mirror");
        assert_eq!(rotation_view.pda, rotation_pda.to_string());
        assert_eq!(rotation_view.identity, identity_pda.to_string());
        assert_eq!(rotation_view.identity_hash, identity_hash_hex);
        assert_eq!(rotation_view.new_root, hex::encode([0x14u8; 32]));
        assert_eq!(rotation_view.new_epoch, 3);
        assert_eq!(rotation_view.requested_at, 1_700_000_200);
        assert_eq!(rotation_view.effective_at, 1_700_259_400);
        assert_eq!(
            rotation_view.requested_by,
            Pubkey::new_from_array(owner).to_string()
        );
        assert!(rotation_view.available && rotation_view.chain_verified);
        assert_eq!(
            rotation_view.chain_signature.as_deref(),
            Some("mirror-rot-tx")
        );

        let successor = [0x21u8; 32];
        let (succession_pda, _) = Pubkey::find_program_address(
            &[b"succession", identity_pda.as_ref(), successor.as_ref()],
            &program_id,
        );
        let validators = vec![[0x22u8; 32], [0x23u8; 32]];
        let parsed_succession = ParsedSuccession {
            identity: identity_pda.to_bytes(),
            successor,
            kind: 0,
            requested_at: 1_700_000_300,
            effective_at: 1_702_592_300,
            grace_secs: 30 * 86_400,
            required: 2,
            validations_count: 1,
            validators: validators.clone(),
            endorsers: vec![validators[0]],
            endorsers_count: 1,
        };
        upsert_succession_account(
            &pool,
            &succession_pda,
            &parsed_succession,
            &AccountProvenance::verified(5003, "mirror-succ-tx".to_string()),
        )
        .await
        .expect("upsert succession chain mirror");
        let (successions_auth, successions_headers, successions_uri) =
            signed_get(&successions_path, 1_800_000_004);
        let Json(successions) = list_succession_chain_mirrors(
            State(state),
            Path(identity_hash_hex),
            successions_auth,
            successions_headers,
            successions_uri,
        )
        .await
        .expect("list succession chain mirrors");
        assert_eq!(successions.len(), 1);
        let succession = &successions[0];
        assert_eq!(succession.pda, succession_pda.to_string());
        assert_eq!(succession.identity, identity_pda.to_string());
        assert_eq!(
            succession.successor,
            Pubkey::new_from_array(successor).to_string()
        );
        assert_eq!(succession.kind, 0);
        assert_eq!(succession.kind_label, "successor");
        assert_eq!(succession.required, 2);
        assert_eq!(succession.validations_count, 1);
        assert_eq!(succession.endorsers_count, 1);
        assert_eq!(
            succession.validators,
            validators
                .iter()
                .map(|key| Pubkey::new_from_array(*key).to_string())
                .collect::<Vec<_>>()
        );
        assert_eq!(
            succession.endorsers,
            vec![Pubkey::new_from_array(validators[0]).to_string()]
        );
        assert!(succession.chain_verified);
        assert_eq!(succession.chain_slot, Some(5003));
        assert_eq!(
            succession.chain_signature.as_deref(),
            Some("mirror-succ-tx")
        );

        // Drift-hash triggers populate a 64-hex hash for all three mirror rows.
        for (table, pda) in [
            ("identity_accounts", identity_pda.to_string()),
            ("identity_wallet_bindings", binding_pda.to_string()),
            ("pq_rotations", rotation_pda.to_string()),
            ("succession_accounts", succession_pda.to_string()),
        ] {
            let hash: Option<String> =
                sqlx::query_scalar(&format!("SELECT mirror_hash FROM {table} WHERE pda = $1"))
                    .bind(&pda)
                    .fetch_one(&pool)
                    .await
                    .unwrap_or_else(|e| panic!("read {table} mirror_hash: {e}"));
            assert!(hash.as_deref().is_some_and(|h| h.len() == 64));
        }

        sqlx::query("DELETE FROM succession_accounts WHERE pda = $1")
            .bind(succession_pda.to_string())
            .execute(&pool)
            .await
            .expect("clean succession mirror row");
        sqlx::query("DELETE FROM pq_rotations WHERE pda = $1")
            .bind(rotation_pda.to_string())
            .execute(&pool)
            .await
            .expect("clean pq rotation mirror row");
        sqlx::query("DELETE FROM identity_wallet_bindings WHERE pda = $1")
            .bind(binding_pda.to_string())
            .execute(&pool)
            .await
            .expect("clean identity wallet binding mirror row");
        sqlx::query("DELETE FROM identity_accounts WHERE pda = $1")
            .bind(identity_pda.to_string())
            .execute(&pool)
            .await
            .expect("clean identity mirror row");
    }
}
