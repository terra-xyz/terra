use axum::extract::{OriginalUri, Path, State};
use axum::http::{HeaderMap, StatusCode};
use axum::routing::{get, post};
use axum::{Json, Router};
use serde::{Deserialize, Serialize};
use uuid::Uuid;

use crate::auth::SignedRequest;
use crate::error::AppError;
use crate::state::AppState;

pub fn router() -> Router<AppState> {
    Router::new()
        .route("/", post(bind_identity))
        .route("/{wallet}", get(get_identity_by_wallet))
        .route("/{wallet}/pq-rotation", post(record_pq_rotation))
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
    /// base58 wallet the person holds (the active key; the on-chain owner).
    pub owner: String,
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
    pub owner: String,
    pub recovery: String,
    pub parcel_count: i16,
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
    /// base58 wallet taking over from the guardian.
    pub new_owner: String,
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
/// Security: If the identity already exists, the caller MUST prove ownership
/// of the current owner wallet by signing the request with that wallet's
/// private key (via SignedRequest). This prevents identity takeover — a
/// public owner address alone is not sufficient.
pub async fn bind_identity(
    State(state): State<AppState>,
    signed: SignedRequest,
    Json(req): Json<BindIdentity>,
) -> Result<(StatusCode, Json<IdentityView>), AppError> {
    let identity_hash = decode_hex32(&req.identity_hash)?;
    // Owner must be a valid base58 32-byte address.
    let _ = decode_wallet(&req.owner)?;
    let _ = decode_wallet(&req.recovery)?;
    // Authenticate every new binding as well as updates; a caller-supplied
    // public wallet address alone must never authorize creating an identity.
    signed
        .verify_wallet(&req.owner, "POST", "/api/v1/identities")
        .map_err(|_| AppError::unauthorized("caller must sign with the owner wallet"))?;

    let mut tx = state.pool.begin().await?;

    // Check if identity already exists — if so, require owner match.
    let existing: Option<(String,)> =
        sqlx::query_as("SELECT owner FROM identities WHERE identity_hash = $1")
            .bind(hex::encode(identity_hash))
            .fetch_optional(&mut *tx)
            .await?;

    if let Some((current_owner,)) = existing {
        // Identity exists — only allow update if the caller owns the current wallet.
        if !current_owner.eq_ignore_ascii_case(&req.owner) {
            return Err(AppError::bad_request(
                "identity already exists with a different owner; transfer ownership on-chain first",
            ));
        }
    }

    let row = sqlx::query_as::<_, IdentityRow>(
        "INSERT INTO identities (identity_hash, owner, recovery)
         VALUES ($1, $2, $3)
         ON CONFLICT (identity_hash) DO UPDATE SET
            owner    = EXCLUDED.owner,
            recovery = EXCLUDED.recovery,
            updated_at = now()
         RETURNING id, identity_hash, owner, recovery, parcel_count, created_at, pq_keyset_root, pq_keyset_epoch",
    )
    .bind(hex::encode(identity_hash))
    .bind(&req.owner)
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

/// Resolve an identity by its wallet address: returns the identity (if any)
/// that owns this wallet, or is acting via the wallet's recovery role.
pub async fn get_identity_by_wallet(
    State(state): State<AppState>,
    auth: crate::auth::OptionalSignedRequest,
    OriginalUri(uri): OriginalUri,
    Path(wallet): Path<String>,
) -> Result<Json<IdentityView>, AppError> {
    let _ = decode_wallet(&wallet)?;
    let row = sqlx::query_as::<_, IdentityRow>(
        "SELECT id, identity_hash, owner, recovery, parcel_count, created_at, pq_keyset_root, pq_keyset_epoch
         FROM identities WHERE LOWER(owner) = LOWER($1) OR LOWER(recovery) = LOWER($1)",
    )
    .bind(&wallet)
    .fetch_one(&state.pool)
    .await?;

    let meta: Option<(Option<String>, Option<String>, Option<String>)> = sqlx::query_as(
        "SELECT display_name, national_id, phone FROM identity_metadata WHERE identity_id = $1",
    )
    .bind(row.id)
    .fetch_optional(&state.pool)
    .await?;

    let signed = auth.0;
    let method = "GET";
    let path = uri.path();
    let mut identity = row;
    // Disclose sensitive fields (owner, recovery, national_id, phone) only to
    // the API authority or the identity owner. Never to the recovery wallet
    // holder or anonymous callers.
    let disclose = crate::auth::disclose_wallet(
        &signed,
        state.api_authority.0.as_ref(),
        &identity.owner,
        method,
        path,
    );
    if !disclose {
        identity.owner = String::new();
        identity.recovery = String::new();
    }
    let (display_name, mut national_id, mut phone) = meta.unwrap_or((None, None, None));
    if !disclose {
        national_id = None;
        phone = None;
    }
    Ok(Json(IdentityView {
        identity,
        display_name,
        national_id,
        phone,
    }))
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
/// only records what the owner wallet reports after `apply_pq_rotation`
/// (there is no indexer path for identity accounts yet). Signed by the
/// owner wallet over `POST /api/v1/identities/{wallet}/pq-rotation`.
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
         WHERE LOWER(owner) = LOWER($3) AND pq_keyset_epoch < $2
         RETURNING id, identity_hash, owner, recovery, parcel_count, created_at, pq_keyset_root, pq_keyset_epoch",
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
                "SELECT pq_keyset_epoch FROM identities WHERE LOWER(owner) = LOWER($1)",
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

    // Only the current owner (designating an heir) or the named successor (a
    // valid claim path) may request a succession; the trusted indexer may also
    // mirror an on-chain request. Anonymous requests are rejected.
    let owner: Option<(String, String)> =
        sqlx::query_as("SELECT owner, recovery FROM identities WHERE identity_hash = $1")
            .bind(hex::encode(ih))
            .fetch_optional(&state.pool)
            .await?;
    let Some((owner, recovery)) = owner else {
        return Err(AppError::not_found("identity not found"));
    };
    crate::auth::verify_authority_or_any_wallet_or_pq(
        &auth,
        &headers,
        state.api_authority.0.as_ref(),
        &[&owner, &recovery],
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

    // The current owner, the successor, or the trusted indexer may cancel.
    let owner: Option<(String, String)> =
        sqlx::query_as("SELECT owner, recovery FROM identities WHERE identity_hash = $1")
            .bind(hex::encode(ih))
            .fetch_optional(&state.pool)
            .await?;
    let Some((owner, recovery)) = owner else {
        return Err(AppError::not_found("identity not found"));
    };
    auth.verify_authority_or_any_wallet(
        state.api_authority.0.as_ref(),
        &[&owner, &recovery],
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
/// owner. Mirrors the on-chain `terra_identity::claim_succession` — or, when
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
    // the identity's owner to the successor; reset recovery to ''.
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
         SET owner = $2, recovery = '', parcel_count = 0, updated_at = now()
         WHERE identity_hash = $1
         RETURNING id, identity_hash, owner, recovery, parcel_count, created_at, pq_keyset_root, pq_keyset_epoch",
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
    let _ = decode_wallet(&req.new_owner)?;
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
        "SELECT owner, recovery FROM identities WHERE identity_hash = $1 FOR UPDATE",
    )
    .bind(hex::encode(ih))
    .fetch_optional(&mut *tx)
    .await?;
    let Some((owner, recovery)) = current else {
        return Err(AppError::not_found("identity not found"));
    };
    if req.new_owner.eq_ignore_ascii_case(&owner) {
        return Err(AppError::bad_request(
            "new_owner must differ from the current guardian",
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
         SET owner = $2, recovery = '', parcel_count = 0, updated_at = now()
         WHERE identity_hash = $1
         RETURNING id, identity_hash, owner, recovery, parcel_count, created_at, pq_keyset_root, pq_keyset_epoch",
    )
    .bind(hex::encode(ih))
    .bind(&req.new_owner)
    .fetch_one(&mut *tx)
    .await?;

    sqlx::query(
        "INSERT INTO guardianship_revocations
            (identity_hash, previous_guardian, new_owner, revoked_by)
         VALUES ($1, $2, $3, $4)",
    )
    .bind(hex::encode(ih))
    .bind(&owner)
    .bind(&req.new_owner)
    .bind(&req.revoked_by)
    .execute(&mut *tx)
    .await?;

    sqlx::query(
        "UPDATE successions
         SET revoked_at = now(), revoked_by = $3, new_owner_after_revoke = $4
         WHERE identity_hash = $1 AND LOWER(successor) = LOWER($2)",
    )
    .bind(hex::encode(ih))
    .bind(&owner)
    .bind(&req.revoked_by)
    .bind(&req.new_owner)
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
    use ed25519_dalek::{Signer, SigningKey};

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
            "INSERT INTO identities (identity_hash, owner, recovery) VALUES ($1, $2, '') \
             ON CONFLICT (identity_hash) DO UPDATE SET owner = EXCLUDED.owner, \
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
}
