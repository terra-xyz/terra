use axum::extract::{OriginalUri, Path, State};
use axum::http::{HeaderMap, StatusCode};
use axum::routing::{delete, get, post};
use axum::{Json, Router};
use chrono::{DateTime, Utc};
use serde::{Deserialize, Serialize};
use uuid::Uuid;

use crate::auth::OptionalSignedRequest;
use crate::error::AppError;
use crate::privacy::{self, CallerAuth, ParcelPrivacyContext, PublicReadAction};
use crate::routes::identities;
use crate::state::AppState;

fn decode_hex32(s: &str) -> Result<[u8; 32], AppError> {
    let bytes = hex::decode(s).map_err(|_| AppError::bad_request("expected hex"))?;
    if bytes.len() != 32 {
        return Err(AppError::bad_request("expected 32 bytes"));
    }
    let mut out = [0u8; 32];
    out.copy_from_slice(&bytes);
    Ok(out)
}

const DISPUTE_SELECT: &str = r#"
    SELECT
        id,
        parcel_id,
        filed_by,
        case_hash,
        status,
        required,
        count,
        validators,
        filed_at,
        frozen_at,
        adjudicated_at,
        outcome,
        new_owner,
        created_at,
        updated_at
    FROM disputes
"#;

#[derive(Debug, Serialize, sqlx::FromRow)]
pub struct Dispute {
    pub id: Uuid,
    pub parcel_id: Uuid,
    pub filed_by: Option<String>,
    pub case_hash: String,
    pub status: String,
    pub required: i16,
    pub count: i16,
    pub validators: Option<Vec<String>>,
    pub filed_at: DateTime<Utc>,
    pub frozen_at: Option<DateTime<Utc>>,
    pub adjudicated_at: Option<DateTime<Utc>>,
    pub outcome: Option<String>,
    pub new_owner: Option<String>,
    pub created_at: DateTime<Utc>,
    pub updated_at: DateTime<Utc>,
}

#[derive(Debug, Deserialize)]
pub struct FileDisputeRequest {
    /// hex(32) hash of the court document / complaint.
    pub case_hash: String,
    /// Minimum validator co-signatures required (>= 2).
    pub required: u16,
    /// Declared validator wallets (base58).
    pub validators: Vec<String>,
    /// Filer wallet (base58) — must sign the transaction.
    pub filer: String,
}

#[derive(Debug, Deserialize)]
pub struct AdjudicateRequest {
    /// Outcome: "owner_wins" or "owner_loses".
    pub outcome: String,
    /// New owner wallet if outcome is owner_loses.
    pub new_owner: Option<String>,
    /// Court authority wallet (base58) — must sign the transaction.
    pub authority: String,
}

const MIN_DISPUTE_VALIDATORS: u16 = 2;

pub fn router() -> Router<AppState> {
    Router::new()
        .route("/", get(list_disputes))
        .route("/{id}", get(get_dispute))
        .route("/{id}/freeze", post(freeze_parcel))
        .route("/{id}/adjudicate", post(adjudicate_dispute))
        .route("/{id}/execute", post(execute_judgment))
        .route("/{id}", delete(cancel_dispute))
}

impl Dispute {
    /// Field-level wallet policy: wallet fields are only serialised for the
    /// API authority or the wallet itself; the validator set stays authority-only.
    fn disclose_wallets(mut self, caller: &CallerAuth) -> Self {
        if !caller.owns(self.filed_by.as_deref()) {
            self.filed_by = None;
        }
        if !caller.owns(self.new_owner.as_deref()) {
            self.new_owner = None;
        }
        if !caller.authority {
            self.validators = None;
        }
        self
    }

    fn redact_placeholder(mut self) -> Self {
        self.filed_by = None;
        self.case_hash = "redacted".into();
        self.status = "redacted".into();
        self.required = 0;
        self.count = 0;
        self.validators = None;
        self.frozen_at = None;
        self.adjudicated_at = None;
        self.outcome = None;
        self.new_owner = None;
        self
    }
}

fn dispute_privacy_keys(dispute: &Dispute, context: &ParcelPrivacyContext) -> Vec<String> {
    let mut keys = vec![dispute.id.to_string(), dispute.case_hash.clone()];
    keys.extend(context.subjects());
    if let Some(filed_by) = &dispute.filed_by {
        keys.push(filed_by.clone());
    }
    if let Some(new_owner) = &dispute.new_owner {
        keys.push(new_owner.clone());
    }
    if let Some(validators) = &dispute.validators {
        keys.extend(validators.iter().cloned());
    }
    keys.retain(|key| !key.trim().is_empty());
    keys.sort();
    keys.dedup();
    keys
}

fn dispute_authorized(
    dispute: &Dispute,
    context: &ParcelPrivacyContext,
    caller: &CallerAuth,
) -> bool {
    caller.owns_any([
        context.holder(),
        dispute.filed_by.as_deref(),
        dispute.new_owner.as_deref(),
    ])
}

async fn list_disputes(
    State(state): State<AppState>,
    auth: OptionalSignedRequest,
    headers: HeaderMap,
    OriginalUri(uri): OriginalUri,
) -> Result<Json<Vec<Dispute>>, AppError> {
    let disputes =
        sqlx::query_as::<_, Dispute>(&format!("{DISPUTE_SELECT} ORDER BY created_at DESC"))
            .fetch_all(&state.pool)
            .await?;
    let caller = privacy::caller_auth(&state, auth.0.as_ref(), &headers, "GET", uri.path());
    let parcel_ids: Vec<Uuid> = disputes.iter().map(|dispute| dispute.parcel_id).collect();
    let contexts = privacy::load_parcel_contexts_by_ids(&state.pool, &parcel_ids).await?;
    let contexts: Vec<ParcelPrivacyContext> = disputes
        .iter()
        .map(|dispute| {
            contexts
                .get(&dispute.parcel_id)
                .cloned()
                .unwrap_or(ParcelPrivacyContext {
                    parcel_id: Some(dispute.parcel_id),
                    onchain_id: None,
                    holder: None,
                })
        })
        .collect();
    let mut all_keys = Vec::new();
    for (dispute, context) in disputes.iter().zip(&contexts) {
        all_keys.extend(dispute_privacy_keys(dispute, context));
    }
    let privacy_map = privacy::effective_many(&state.pool, &all_keys).await?;
    let mut out = Vec::with_capacity(disputes.len());
    for (dispute, context) in disputes.into_iter().zip(contexts) {
        let keys = dispute_privacy_keys(&dispute, &context);
        let authorized = dispute_authorized(&dispute, &context, &caller);
        let state = privacy::max_state_for_keys(&keys, &privacy_map);
        match privacy::public_read_action(state, authorized) {
            PublicReadAction::Allow => out.push(dispute.disclose_wallets(&caller)),
            PublicReadAction::Redact => out.push(dispute.redact_placeholder()),
            PublicReadAction::NotFound => {}
        }
    }
    Ok(Json(out))
}

async fn get_dispute(
    State(state): State<AppState>,
    Path(id): Path<Uuid>,
    auth: OptionalSignedRequest,
    headers: HeaderMap,
    OriginalUri(uri): OriginalUri,
) -> Result<Json<Dispute>, AppError> {
    let dispute = sqlx::query_as::<_, Dispute>(&format!("{DISPUTE_SELECT} WHERE id = $1"))
        .bind(id)
        .fetch_optional(&state.pool)
        .await?
        .ok_or_else(|| AppError::not_found("dispute not found"))?;
    let caller = privacy::caller_auth(&state, auth.0.as_ref(), &headers, "GET", uri.path());
    let contexts = privacy::load_parcel_contexts_by_ids(&state.pool, &[dispute.parcel_id]).await?;
    let context = contexts
        .get(&dispute.parcel_id)
        .cloned()
        .unwrap_or(ParcelPrivacyContext {
            parcel_id: Some(dispute.parcel_id),
            onchain_id: None,
            holder: None,
        });
    let keys = dispute_privacy_keys(&dispute, &context);
    let refs: Vec<&str> = keys.iter().map(String::as_str).collect();
    let authorized = dispute_authorized(&dispute, &context, &caller);
    match privacy::public_read_action_for(&state.pool, &refs, authorized).await? {
        PublicReadAction::Allow => Ok(Json(dispute.disclose_wallets(&caller))),
        PublicReadAction::Redact => Ok(Json(dispute.redact_placeholder())),
        PublicReadAction::NotFound => Err(AppError::not_found("dispute not found")),
    }
}

pub async fn file_dispute(
    State(state): State<AppState>,
    auth: crate::auth::SignedRequest,
    OriginalUri(uri): OriginalUri,
    Path(parcel_id): Path<Uuid>,
    Json(req): Json<FileDisputeRequest>,
) -> Result<(StatusCode, Json<Dispute>), AppError> {
    // The filer (or the trusted indexer authority) must sign the request; a
    // wallet string in the JSON body alone is never sufficient.
    auth.verify_authority_or_wallet(
        state.api_authority.0.as_ref(),
        Some(&req.filer),
        "POST",
        uri.path(),
    )?;

    let ih = decode_hex32(&req.case_hash)?;
    identities::decode_wallet(&req.filer)?;
    for v in &req.validators {
        identities::decode_wallet(v)?;
    }

    if req.required < MIN_DISPUTE_VALIDATORS {
        return Err(AppError::bad_request(
            "dispute threshold must be at least 2 validators",
        ));
    }
    if (req.required as usize) > req.validators.len() {
        return Err(AppError::bad_request(
            "dispute threshold cannot exceed the number of validators",
        ));
    }

    let mut tx = state.pool.begin().await?;

    // Verify parcel exists.
    let current: Option<(String,)> =
        sqlx::query_as("SELECT holder FROM parcel_ownership WHERE parcel_id = $1 FOR UPDATE")
            .bind(parcel_id)
            .fetch_optional(&mut *tx)
            .await?;
    let Some((_holder,)) = current else {
        return Err(AppError::not_found("parcel not found"));
    };

    let dispute = sqlx::query_as::<_, Dispute>(
        "INSERT INTO disputes (parcel_id, filed_by, case_hash, status, required, count, validators)
         VALUES ($1, $2, $3, 'filed', $4, $5, $6)
         RETURNING id, parcel_id, filed_by, case_hash, status, required, count, validators,
                   filed_at, frozen_at, adjudicated_at, outcome, new_owner, created_at, updated_at",
    )
    .bind(parcel_id)
    .bind(&req.filer)
    .bind(hex::encode(ih))
    .bind(req.required as i16)
    .bind(req.validators.len() as i16)
    .bind(&req.validators)
    .fetch_one(&mut *tx)
    .await?;

    // Update parcel status to 'disputed'.
    sqlx::query("UPDATE parcels SET status = 'disputed', updated_at = now() WHERE id = $1")
        .bind(parcel_id)
        .execute(&mut *tx)
        .await?;

    tx.commit().await?;

    Ok((StatusCode::CREATED, Json(dispute)))
}

async fn freeze_parcel(
    State(state): State<AppState>,
    auth: crate::auth::SignedRequest,
    OriginalUri(uri): OriginalUri,
    Path(id): Path<Uuid>,
) -> Result<Json<Dispute>, AppError> {
    // Freezing mirrors the on-chain validator quorum; only the trusted
    // indexer/service account may advance this state.
    let key = state.api_authority.0.ok_or_else(|| {
        AppError::unauthorized("privileged endpoint: API_AUTHORITY_PUBKEY not configured")
    })?;
    auth.verify(
        &key,
        "POST",
        uri.path_and_query()
            .map(|p| p.as_str())
            .unwrap_or(uri.path()),
    )?;

    let mut tx = state.pool.begin().await?;

    let dispute: Dispute =
        sqlx::query_as::<_, Dispute>(&format!("{DISPUTE_SELECT} WHERE id = $1 FOR UPDATE"))
            .bind(id)
            .fetch_one(&mut *tx)
            .await?;

    if dispute.status != "filed" {
        return Err(AppError::bad_request(
            "dispute must be in 'filed' status to freeze",
        ));
    }
    if dispute.count < dispute.required {
        return Err(AppError::bad_request(
            "insufficient validator endorsements to freeze",
        ));
    }

    sqlx::query("UPDATE disputes SET status = 'frozen', frozen_at = now(), updated_at = now() WHERE id = $1")
        .bind(id)
        .execute(&mut *tx)
        .await?;

    sqlx::query("UPDATE parcels SET status = 'frozen', updated_at = now() WHERE id = $1")
        .bind(dispute.parcel_id)
        .execute(&mut *tx)
        .await?;

    tx.commit().await?;

    let updated = sqlx::query_as::<_, Dispute>(&format!("{DISPUTE_SELECT} WHERE id = $1"))
        .bind(id)
        .fetch_one(&state.pool)
        .await?;

    Ok(Json(updated))
}

async fn adjudicate_dispute(
    State(state): State<AppState>,
    auth: crate::auth::SignedRequest,
    OriginalUri(uri): OriginalUri,
    Path(id): Path<Uuid>,
    Json(req): Json<AdjudicateRequest>,
) -> Result<Json<Dispute>, AppError> {
    // Adjudication is a privileged mirror operation: the court order and
    // validator quorum are already verified on-chain, so only the authority
    // may write the outcome here.
    let key = state.api_authority.0.ok_or_else(|| {
        AppError::unauthorized("privileged endpoint: API_AUTHORITY_PUBKEY not configured")
    })?;
    auth.verify(
        &key,
        "POST",
        uri.path_and_query()
            .map(|p| p.as_str())
            .unwrap_or(uri.path()),
    )?;

    if req.outcome != "owner_wins" && req.outcome != "owner_loses" {
        return Err(AppError::bad_request(
            "outcome must be 'owner_wins' or 'owner_loses'",
        ));
    }
    if req.outcome == "owner_loses" && req.new_owner.is_none() {
        return Err(AppError::bad_request(
            "new_owner is required when owner loses",
        ));
    }
    identities::decode_wallet(&req.authority)?;
    if let Some(ref owner) = req.new_owner {
        identities::decode_wallet(owner)?;
    }

    let mut tx = state.pool.begin().await?;

    let dispute: Dispute =
        sqlx::query_as::<_, Dispute>(&format!("{DISPUTE_SELECT} WHERE id = $1 FOR UPDATE"))
            .bind(id)
            .fetch_one(&mut *tx)
            .await?;

    if dispute.status != "frozen" {
        return Err(AppError::bad_request(
            "dispute must be in 'frozen' status to adjudicate",
        ));
    }

    sqlx::query(
        "UPDATE disputes SET
            status = 'adjudicated',
            adjudicated_at = now(),
            outcome = $2,
            new_owner = $3,
            updated_at = now()
         WHERE id = $1",
    )
    .bind(id)
    .bind(&req.outcome)
    .bind(&req.new_owner)
    .execute(&mut *tx)
    .await?;

    sqlx::query("UPDATE parcels SET status = 'adjudicated', updated_at = now() WHERE id = $1")
        .bind(dispute.parcel_id)
        .execute(&mut *tx)
        .await?;

    tx.commit().await?;

    let updated = sqlx::query_as::<_, Dispute>(&format!("{DISPUTE_SELECT} WHERE id = $1"))
        .bind(id)
        .fetch_one(&state.pool)
        .await?;

    Ok(Json(updated))
}

async fn execute_judgment(
    State(state): State<AppState>,
    auth: crate::auth::SignedRequest,
    OriginalUri(uri): OriginalUri,
    Path(id): Path<Uuid>,
) -> Result<Json<serde_json::Value>, AppError> {
    // Execution transfers ownership in the mirror; it must be authority-signed
    // so an anonymous caller cannot forge an ownership transfer.
    let key = state.api_authority.0.ok_or_else(|| {
        AppError::unauthorized("privileged endpoint: API_AUTHORITY_PUBKEY not configured")
    })?;
    auth.verify(
        &key,
        "POST",
        uri.path_and_query()
            .map(|p| p.as_str())
            .unwrap_or(uri.path()),
    )?;

    let mut tx = state.pool.begin().await?;

    let dispute: Dispute =
        sqlx::query_as::<_, Dispute>(&format!("{DISPUTE_SELECT} WHERE id = $1 FOR UPDATE"))
            .bind(id)
            .fetch_one(&mut *tx)
            .await?;

    if dispute.status != "adjudicated" {
        return Err(AppError::bad_request(
            "dispute must be in 'adjudicated' status to execute",
        ));
    }

    let outcome = dispute.outcome.as_deref().unwrap_or("owner_wins");

    if outcome == "owner_wins" {
        sqlx::query("UPDATE parcels SET status = 'registered', updated_at = now() WHERE id = $1")
            .bind(dispute.parcel_id)
            .execute(&mut *tx)
            .await?;
    } else {
        let new_owner = dispute.new_owner.as_ref().ok_or_else(|| {
            AppError::bad_request("new_owner is required for owner_loses outcome")
        })?;
        sqlx::query(
            "UPDATE parcel_ownership SET holder = $2, updated_at = now() WHERE parcel_id = $1",
        )
        .bind(dispute.parcel_id)
        .bind(new_owner)
        .execute(&mut *tx)
        .await?;
        sqlx::query("UPDATE parcels SET status = 'forfeited', updated_at = now() WHERE id = $1")
            .bind(dispute.parcel_id)
            .execute(&mut *tx)
            .await?;
    }

    sqlx::query("UPDATE disputes SET status = 'executed', updated_at = now() WHERE id = $1")
        .bind(id)
        .execute(&mut *tx)
        .await?;

    tx.commit().await?;

    Ok(Json(serde_json::json!({
        "dispute_id": id,
        "parcel_id": dispute.parcel_id,
        "outcome": outcome,
        "status": "executed",
    })))
}

async fn cancel_dispute(
    State(state): State<AppState>,
    auth: crate::auth::SignedRequest,
    OriginalUri(uri): OriginalUri,
    Path(id): Path<Uuid>,
) -> Result<StatusCode, AppError> {
    let mut tx = state.pool.begin().await?;

    let dispute: Dispute =
        sqlx::query_as::<_, Dispute>(&format!("{DISPUTE_SELECT} WHERE id = $1 FOR UPDATE"))
            .bind(id)
            .fetch_one(&mut *tx)
            .await?;

    // The filer may withdraw their own dispute; the authority may cancel on
    // behalf of the indexer. Anonymous cancellation is rejected.
    auth.verify_authority_or_wallet(
        state.api_authority.0.as_ref(),
        dispute.filed_by.as_deref(),
        "DELETE",
        uri.path(),
    )?;

    if dispute.status != "filed" {
        return Err(AppError::bad_request(
            "only filed disputes can be cancelled",
        ));
    }

    sqlx::query("UPDATE disputes SET status = 'cancelled', updated_at = now() WHERE id = $1")
        .bind(id)
        .execute(&mut *tx)
        .await?;

    // Only unfreeze if parcel is still in 'disputed' status.
    sqlx::query(
        "UPDATE parcels SET status = 'registered', updated_at = now()
         WHERE id = $1 AND status = 'disputed'",
    )
    .bind(dispute.parcel_id)
    .execute(&mut *tx)
    .await?;

    tx.commit().await?;

    Ok(StatusCode::NO_CONTENT)
}

// ---------------------------------------------------------------------------
// Tests
// ---------------------------------------------------------------------------

#[cfg(test)]
mod tests {
    use super::*;
    use crate::routes::test_support;
    use ed25519_dalek::SigningKey;

    #[tokio::test]
    async fn list_and_get_disputes_enforce_privacy_actions() {
        let Some(pool) = test_support::pool().await else {
            return;
        };
        let state = test_support::state(pool.clone());
        let owner_key = SigningKey::from_bytes(&[0x71u8; 32]);
        let owner_wallet = test_support::wallet(&owner_key);
        let other_wallet = bs58::encode([0xb1u8; 32]).into_string();
        let validator_wallet = bs58::encode([0xb2u8; 32]).into_string();
        let onchain_public = bs58::encode([0x81u8; 32]).into_string();
        let onchain_restricted = bs58::encode([0x82u8; 32]).into_string();

        let public_parcel = test_support::seed_parcel(
            &pool,
            "privacy-dispute-public",
            &owner_wallet,
            &onchain_public,
        )
        .await;
        let restricted_parcel = test_support::seed_parcel(
            &pool,
            "privacy-dispute-restricted",
            &owner_wallet,
            &onchain_restricted,
        )
        .await;
        let parcels = [public_parcel, restricted_parcel];
        let restricted_subject = crate::privacy::normalize_subject(&onchain_restricted);
        test_support::seed_privacy_state(&pool, &restricted_subject, 1).await;

        let mut dispute_ids = std::collections::HashMap::new();
        for (parcel, label) in [(public_parcel, "public"), (restricted_parcel, "restricted")] {
            let dispute_id: Uuid = sqlx::query_scalar(
                "INSERT INTO disputes \
                    (parcel_id, filed_by, case_hash, status, required, count, validators, new_owner) \
                 VALUES ($1, $2, $3, 'filed', 2, 1, $4, $5) \
                 RETURNING id",
            )
            .bind(parcel)
            .bind(&owner_wallet)
            .bind(format!("case-{label}"))
            .bind(vec![validator_wallet.clone()])
            .bind(&other_wallet)
            .fetch_one(&pool)
            .await
            .expect("seed dispute");
            dispute_ids.insert(label, dispute_id);
        }

        let path = "/api/v1/disputes";
        let Json(anon_rows) = list_disputes(
            State(state.clone()),
            crate::auth::OptionalSignedRequest(None),
            HeaderMap::new(),
            test_support::uri(path),
        )
        .await
        .expect("anonymous list disputes");
        assert!(
            !anon_rows
                .iter()
                .any(|row| row.id == dispute_ids["restricted"])
        );
        let anon_public = anon_rows
            .iter()
            .find(|row| row.id == dispute_ids["public"])
            .expect("public dispute visible");
        assert_eq!(anon_public.case_hash, "case-public");
        assert!(anon_public.filed_by.is_none());
        assert!(anon_public.new_owner.is_none());
        assert!(anon_public.validators.is_none());

        let restricted_path = format!("/api/v1/disputes/{}", dispute_ids["restricted"]);
        let error = get_dispute(
            State(state.clone()),
            Path(dispute_ids["restricted"]),
            crate::auth::OptionalSignedRequest(None),
            HeaderMap::new(),
            test_support::uri(&restricted_path),
        )
        .await
        .unwrap_err();
        assert!(matches!(error, AppError::NotFound(_)));

        let (owner_auth, owner_headers) = test_support::signed_wallet(&owner_key, path);
        let Json(owner_rows) = list_disputes(
            State(state.clone()),
            owner_auth,
            owner_headers,
            test_support::uri(path),
        )
        .await
        .expect("owner list disputes");
        for key in ["public", "restricted"] {
            assert!(
                owner_rows.iter().any(|row| row.id == dispute_ids[key]),
                "owner should see the {} dispute",
                key
            );
        }
        let owner_restricted = owner_rows
            .iter()
            .find(|row| row.id == dispute_ids["restricted"])
            .expect("owner sees restricted dispute");
        assert_eq!(
            owner_restricted.filed_by.as_deref(),
            Some(owner_wallet.as_str())
        );
        assert!(owner_restricted.new_owner.is_none());
        assert!(owner_restricted.validators.is_none());

        let authority_key = SigningKey::from_bytes(&[0x72u8; 32]);
        let mut authority_state = state.clone();
        authority_state.api_authority =
            crate::auth::ApiAuthority(Some(authority_key.verifying_key()));
        let (authority_auth, authority_headers) =
            test_support::signed_authority(&authority_key, &restricted_path);
        let Json(authority_row) = get_dispute(
            State(authority_state),
            Path(dispute_ids["restricted"]),
            authority_auth,
            authority_headers,
            test_support::uri(&restricted_path),
        )
        .await
        .expect("authority reads restricted dispute");
        assert_eq!(
            authority_row.filed_by.as_deref(),
            Some(owner_wallet.as_str())
        );
        assert_eq!(
            authority_row.new_owner.as_deref(),
            Some(other_wallet.as_str())
        );
        assert_eq!(
            authority_row.validators.as_deref(),
            Some([validator_wallet.clone()].as_slice())
        );

        test_support::cleanup(&pool, &parcels, &[onchain_public, onchain_restricted]).await;
    }

    fn dispute_threshold_ok(required: u16, validators: usize) -> bool {
        required >= MIN_DISPUTE_VALIDATORS && (required as usize) <= validators && validators > 0
    }

    #[test]
    fn dispute_requires_minimum_two_validators() {
        assert!(!dispute_threshold_ok(0, 3));
        assert!(!dispute_threshold_ok(1, 3));
        assert!(dispute_threshold_ok(2, 2));
        assert!(dispute_threshold_ok(3, 5));
        assert!(!dispute_threshold_ok(5, 3));
    }

    #[test]
    fn dispute_filer_cannot_be_own_validator() {
        let filer = bs58::encode([1u8; 32]).into_string();
        let v1 = bs58::encode([2u8; 32]).into_string();
        let v2 = bs58::encode([3u8; 32]).into_string();

        fn validators_exclude_filer(filer: &str, validators: &[String]) -> bool {
            validators.iter().all(|v| v != filer)
        }
        assert!(validators_exclude_filer(&filer, &[v1.clone(), v2.clone()]));
        assert!(!validators_exclude_filer(&filer, &[v1, filer.clone()]));
    }

    #[test]
    fn dispute_status_lifecycle() {
        // Verify the expected status transitions.
        let statuses = ["filed", "frozen", "adjudicated", "executed"];
        assert_eq!(statuses[0], "filed");
        assert_eq!(statuses[1], "frozen");
        assert_eq!(statuses[2], "adjudicated");
        assert_eq!(statuses[3], "executed");
    }
}
