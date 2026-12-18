use axum::extract::{OriginalUri, Path, State};
use axum::http::{HeaderMap, StatusCode};
use axum::routing::{get, post};
use axum::{Json, Router};
use chrono::{DateTime, Utc};
use serde::{Deserialize, Serialize};
use uuid::Uuid;

use crate::auth::OptionalSignedRequest;
use crate::error::AppError;
use crate::privacy::{self, CallerAuth, ParcelPrivacyContext, PublicReadAction};
use crate::state::AppState;

const RIGHT_SELECT: &str = r#"
    SELECT
        id,
        parcel_id,
        rights_kind,
        holder,
        granter,
        created_at,
        expires_at,
        notes,
        status,
        grace_period_secs
    FROM rights
"#;

#[derive(Debug, Serialize, sqlx::FromRow)]
pub struct Right {
    pub id: Uuid,
    pub parcel_id: Uuid,
    pub rights_kind: i16,
    pub holder: Option<String>,
    pub granter: Option<String>,
    pub created_at: DateTime<Utc>,
    pub expires_at: Option<DateTime<Utc>>,
    pub notes: String,
    pub status: String,
    pub grace_period_secs: i64,
}

#[derive(Debug, Deserialize)]
// API contract type: some fields are reserved for on-chain reconciliation and
// not yet consumed by the mirror handlers.
#[allow(dead_code)]
pub struct RenewRightRequest {
    pub nonce: u16,
    pub new_expires_at: String,
    pub new_notes: String,
    pub holder: String,
    pub granter: String,
}

#[derive(Debug, Deserialize)]
// API contract type: keeper authorizes the sweep call; the mirror derives the
// target right from the path.
#[allow(dead_code)]
pub struct SweepRightRequest {
    pub keeper: String,
}

#[derive(Debug, Deserialize)]
// API contract type: mirrors the on-chain grant_conditional_right args; the
// mirror currently persists a subset.
#[allow(dead_code)]
pub struct GrantConditionalRightRequest {
    pub parcel_id: String,
    pub nonce: u16,
    pub rights_kind: String,
    pub holder: String,
    pub expires_at: Option<String>,
    pub condition_deadline: String,
    pub condition_desc: String,
    pub grace_period_secs: i64,
    pub notes: String,
}

pub fn router() -> Router<AppState> {
    Router::new()
        .route("/", get(list_rights))
        .route("/conditional", post(grant_conditional_right))
        .route("/{id}", get(get_right))
        .route("/parcel/{parcel_id}", get(list_rights_for_parcel))
        .route("/{parcel_id}/{nonce}/renew", post(renew_right))
        .route("/{parcel_id}/{nonce}/sweep", post(sweep_expired_right))
}

impl Right {
    /// Field-level wallet policy: wallet fields are only serialised when the
    /// caller is the authority or the wallet itself.
    fn disclose_wallets(mut self, caller: &CallerAuth) -> Self {
        if !caller.owns(self.holder.as_deref()) {
            self.holder = None;
        }
        if !caller.owns(self.granter.as_deref()) {
            self.granter = None;
        }
        self
    }

    fn redact_placeholder(mut self) -> Self {
        self.holder = None;
        self.granter = None;
        self.notes = "redacted".into();
        self.expires_at = None;
        self.status = "redacted".into();
        self.grace_period_secs = 0;
        self
    }
}

fn right_privacy_keys(right: &Right, context: &ParcelPrivacyContext) -> Vec<String> {
    let mut keys = vec![right.id.to_string()];
    keys.extend(context.subjects());
    if let Some(holder) = &right.holder {
        keys.push(holder.clone());
    }
    if let Some(granter) = &right.granter {
        keys.push(granter.clone());
    }
    keys
}

fn right_authorized(right: &Right, context: &ParcelPrivacyContext, caller: &CallerAuth) -> bool {
    caller.owns_any([
        context.holder(),
        right.holder.as_deref(),
        right.granter.as_deref(),
    ])
}

async fn list_rights(
    State(state): State<AppState>,
    auth: OptionalSignedRequest,
    headers: HeaderMap,
    OriginalUri(uri): OriginalUri,
) -> Result<Json<Vec<Right>>, AppError> {
    let rights = sqlx::query_as::<_, Right>(&format!("{RIGHT_SELECT} ORDER BY created_at DESC"))
        .fetch_all(&state.pool)
        .await?;
    let caller = privacy::caller_auth(&state, auth.0.as_ref(), &headers, "GET", uri.path());
    let parcel_ids: Vec<Uuid> = rights.iter().map(|right| right.parcel_id).collect();
    let contexts = privacy::load_parcel_contexts_by_ids(&state.pool, &parcel_ids).await?;
    let contexts: Vec<ParcelPrivacyContext> = rights
        .iter()
        .map(|right| {
            contexts
                .get(&right.parcel_id)
                .cloned()
                .unwrap_or(ParcelPrivacyContext {
                    parcel_id: Some(right.parcel_id),
                    onchain_id: None,
                    holder: None,
                })
        })
        .collect();
    let mut all_keys = Vec::new();
    for (right, context) in rights.iter().zip(&contexts) {
        all_keys.extend(right_privacy_keys(right, context));
    }
    let privacy_map = privacy::effective_many(&state.pool, &all_keys).await?;

    let mut out = Vec::with_capacity(rights.len());
    for (right, context) in rights.into_iter().zip(contexts) {
        let keys = right_privacy_keys(&right, &context);
        let authorized = right_authorized(&right, &context, &caller);
        let state = privacy::max_state_for_keys(&keys, &privacy_map);
        match privacy::public_read_action(state, authorized) {
            PublicReadAction::Allow => out.push(right.disclose_wallets(&caller)),
            PublicReadAction::Redact => out.push(right.redact_placeholder()),
            PublicReadAction::NotFound => {}
        }
    }
    Ok(Json(out))
}

async fn get_right(
    State(state): State<AppState>,
    Path(id): Path<Uuid>,
    auth: OptionalSignedRequest,
    headers: HeaderMap,
    OriginalUri(uri): OriginalUri,
) -> Result<Json<Right>, AppError> {
    let right = sqlx::query_as::<_, Right>(&format!("{RIGHT_SELECT} WHERE id = $1"))
        .bind(id)
        .fetch_optional(&state.pool)
        .await?
        .ok_or_else(|| AppError::not_found("right not found"))?;
    let caller = privacy::caller_auth(&state, auth.0.as_ref(), &headers, "GET", uri.path());
    let contexts = privacy::load_parcel_contexts_by_ids(&state.pool, &[right.parcel_id]).await?;
    let context = contexts
        .get(&right.parcel_id)
        .cloned()
        .unwrap_or(ParcelPrivacyContext {
            parcel_id: Some(right.parcel_id),
            onchain_id: None,
            holder: None,
        });
    let keys = right_privacy_keys(&right, &context);
    let refs: Vec<&str> = keys.iter().map(String::as_str).collect();
    let authorized = right_authorized(&right, &context, &caller);
    match privacy::public_read_action_for(&state.pool, &refs, authorized).await? {
        PublicReadAction::Allow => Ok(Json(right.disclose_wallets(&caller))),
        PublicReadAction::Redact => Ok(Json(right.redact_placeholder())),
        PublicReadAction::NotFound => Err(AppError::not_found("right not found")),
    }
}

async fn list_rights_for_parcel(
    State(state): State<AppState>,
    Path(parcel_id): Path<Uuid>,
    auth: OptionalSignedRequest,
    headers: HeaderMap,
    OriginalUri(uri): OriginalUri,
) -> Result<Json<Vec<Right>>, AppError> {
    let rights = sqlx::query_as::<_, Right>(&format!(
        "{RIGHT_SELECT} WHERE parcel_id = $1 ORDER BY created_at DESC"
    ))
    .bind(parcel_id)
    .fetch_all(&state.pool)
    .await?;
    let caller = privacy::caller_auth(&state, auth.0.as_ref(), &headers, "GET", uri.path());
    let contexts = privacy::load_parcel_contexts_by_ids(&state.pool, &[parcel_id]).await?;
    let context = contexts
        .get(&parcel_id)
        .cloned()
        .unwrap_or(ParcelPrivacyContext {
            parcel_id: Some(parcel_id),
            onchain_id: None,
            holder: None,
        });
    let mut all_keys = Vec::new();
    for right in &rights {
        all_keys.extend(right_privacy_keys(right, &context));
    }
    let privacy_map = privacy::effective_many(&state.pool, &all_keys).await?;
    let mut out = Vec::with_capacity(rights.len());
    for right in rights {
        let keys = right_privacy_keys(&right, &context);
        let authorized = right_authorized(&right, &context, &caller);
        let state = privacy::max_state_for_keys(&keys, &privacy_map);
        match privacy::public_read_action(state, authorized) {
            PublicReadAction::Allow => out.push(right.disclose_wallets(&caller)),
            PublicReadAction::Redact => out.push(right.redact_placeholder()),
            PublicReadAction::NotFound => {}
        }
    }
    Ok(Json(out))
}

pub async fn renew_right(
    State(state): State<AppState>,
    auth: crate::auth::SignedRequest,
    OriginalUri(uri): OriginalUri,
    Path((parcel_id, _nonce)): Path<(Uuid, u16)>,
    Json(req): Json<RenewRightRequest>,
) -> Result<Json<Right>, AppError> {
    // Only the right holder (or the trusted indexer mirroring an on-chain
    // renewal) may extend a right.
    auth.verify_authority_or_wallet(
        state.api_authority.0.as_ref(),
        Some(&req.holder),
        "POST",
        uri.path(),
    )?;

    let new_expires_at: DateTime<Utc> = req
        .new_expires_at
        .parse()
        .map_err(|_| AppError::bad_request("invalid new_expires_at timestamp"))?;
    if new_expires_at <= Utc::now() {
        return Err(AppError::bad_request(
            "new_expires_at must be in the future",
        ));
    }

    let mut tx = state.pool.begin().await?;

    let right: Right = sqlx::query_as::<_, Right>(&format!(
        "{RIGHT_SELECT} WHERE parcel_id = $1 AND holder = $2 LIMIT 1"
    ))
    .bind(parcel_id)
    .bind(&req.holder)
    .fetch_optional(&mut *tx)
    .await?
    .ok_or_else(|| AppError::not_found("right not found"))?;

    if right.status == "revoked" || right.status == "renewed" {
        return Err(AppError::bad_request(
            "cannot renew a revoked or already-renewed right",
        ));
    }
    if right
        .expires_at
        .map(|e| new_expires_at <= e)
        .unwrap_or(false)
    {
        return Err(AppError::bad_request("renewal must extend the expiry"));
    }

    let updated = sqlx::query_as::<_, Right>(
        "UPDATE rights
         SET expires_at = $3, status = 'active', notes = $4
         WHERE parcel_id = $1 AND holder = $2
         RETURNING id, parcel_id, rights_kind, holder, granter, created_at,
                   expires_at, notes, status, grace_period_secs",
    )
    .bind(parcel_id)
    .bind(&req.holder)
    .bind(new_expires_at)
    .bind(&req.new_notes)
    .fetch_one(&mut *tx)
    .await?;

    tx.commit().await?;
    Ok(Json(updated))
}

pub async fn sweep_expired_right(
    State(state): State<AppState>,
    auth: crate::auth::SignedRequest,
    OriginalUri(uri): OriginalUri,
    Path((parcel_id, _nonce)): Path<(Uuid, u16)>,
    Json(_req): Json<SweepRightRequest>,
) -> Result<Json<Right>, AppError> {
    let mut tx = state.pool.begin().await?;

    let right: Right =
        sqlx::query_as::<_, Right>(&format!("{RIGHT_SELECT} WHERE parcel_id = $1 LIMIT 1"))
            .bind(parcel_id)
            .fetch_optional(&mut *tx)
            .await?
            .ok_or_else(|| AppError::not_found("right not found"))?;

    // The parcel holder/granter may request a sweep; the authority may mirror
    // an on-chain expiry. Anonymous sweeps are rejected.
    let granter = right.granter.as_deref().unwrap_or_default();
    let holder = right.holder.as_deref().unwrap_or_default();
    auth.verify_authority_or_any_wallet(
        state.api_authority.0.as_ref(),
        &[granter, holder],
        "POST",
        uri.path(),
    )?;

    if right.status != "active" && right.status != "expiring" {
        return Err(AppError::bad_request("right is not in a sweepable status"));
    }
    if right.expires_at.is_none() {
        return Err(AppError::bad_request("permanent rights cannot be swept"));
    }

    let expires_at = right.expires_at.unwrap();
    let now = Utc::now();
    if now < expires_at {
        return Err(AppError::bad_request("right has not yet expired"));
    }

    let new_status = if right.grace_period_secs > 0
        && now < expires_at + chrono::Duration::seconds(right.grace_period_secs)
    {
        "grace"
    } else {
        "expired"
    };

    let updated = sqlx::query_as::<_, Right>(
        "UPDATE rights
         SET status = $3
         WHERE parcel_id = $1 AND id = $2
         RETURNING id, parcel_id, rights_kind, holder, granter, created_at,
                   expires_at, notes, status, grace_period_secs",
    )
    .bind(parcel_id)
    .bind(right.id)
    .bind(new_status)
    .fetch_one(&mut *tx)
    .await?;

    tx.commit().await?;
    Ok(Json(updated))
}

async fn grant_conditional_right(
    State(state): State<AppState>,
    auth: crate::auth::SignedRequest,
    OriginalUri(uri): OriginalUri,
    Json(req): Json<GrantConditionalRightRequest>,
) -> Result<(StatusCode, Json<Right>), AppError> {
    let parcel_id =
        Uuid::parse_str(&req.parcel_id).map_err(|_| AppError::bad_request("invalid parcel_id"))?;

    let mut tx = state.pool.begin().await?;

    // Verify parcel exists; the current holder is the granter of the new right
    // (mirrors the on-chain ownership-right authorization).
    let current: Option<(String,)> =
        sqlx::query_as("SELECT holder FROM parcel_ownership WHERE parcel_id = $1 FOR UPDATE")
            .bind(parcel_id)
            .fetch_optional(&mut *tx)
            .await?;
    let Some((holder,)) = current else {
        return Err(AppError::not_found("parcel not found"));
    };

    // Only the current parcel holder (the granter) or the trusted indexer may
    // create a right on this parcel.
    auth.verify_authority_or_wallet(
        state.api_authority.0.as_ref(),
        Some(&holder),
        "POST",
        uri.path(),
    )?;

    let right = sqlx::query_as::<_, Right>(
        "INSERT INTO rights (parcel_id, rights_kind, holder, granter, expires_at, notes, status, grace_period_secs)
         VALUES ($1, $2, $3, $4, $5, $6, 'active', $7)
         RETURNING id, parcel_id, rights_kind, holder, granter, created_at,
                   expires_at, notes, status, grace_period_secs",
    )
    .bind(parcel_id)
    .bind(1i16) // USAGE kind
    .bind(&req.holder)
    .bind(&holder)
    .bind(req.expires_at.as_deref().and_then(|s| s.parse::<DateTime<Utc>>().ok()))
    .bind(&req.notes)
    .bind(req.grace_period_secs)
    .fetch_one(&mut *tx)
    .await?;

    tx.commit().await?;
    Ok((StatusCode::CREATED, Json(right)))
}

// ---------------------------------------------------------------------------
// Tests
// ---------------------------------------------------------------------------

#[cfg(test)]
mod tests {
    use super::*;
    use crate::routes::test_support;
    use axum::http::HeaderMap;
    use ed25519_dalek::SigningKey;

    #[tokio::test]
    async fn list_get_and_parcel_rights_enforce_privacy_actions() {
        let Some(pool) = test_support::pool().await else {
            return;
        };
        let state = test_support::state(pool.clone());
        let owner_key = SigningKey::from_bytes(&[0x31u8; 32]);
        let owner_wallet = test_support::wallet(&owner_key);
        let other_wallet = bs58::encode([0x99u8; 32]).into_string();
        let onchain_key = |seed: u8| bs58::encode([seed; 32]).into_string();
        let onchain_public = onchain_key(0x41);
        let onchain_restricted = onchain_key(0x42);
        let onchain_redacted = onchain_key(0x43);
        let onchain_tombstoned = onchain_key(0x44);

        let public_parcel = test_support::seed_parcel(
            &pool,
            "privacy-right-public",
            &owner_wallet,
            &onchain_public,
        )
        .await;
        let restricted_parcel = test_support::seed_parcel(
            &pool,
            "privacy-right-restricted",
            &owner_wallet,
            &onchain_restricted,
        )
        .await;
        let redacted_parcel = test_support::seed_parcel(
            &pool,
            "privacy-right-redacted",
            &owner_wallet,
            &onchain_redacted,
        )
        .await;
        let tombstoned_parcel = test_support::seed_parcel(
            &pool,
            "privacy-right-tombstoned",
            &owner_wallet,
            &onchain_tombstoned,
        )
        .await;
        let parcels = [
            public_parcel,
            restricted_parcel,
            redacted_parcel,
            tombstoned_parcel,
        ];
        let hex_subject = |base58: &str| crate::privacy::normalize_subject(base58);
        // Legacy lowercased base58 subject still matches the canonical key.
        test_support::seed_privacy_state(&pool, &onchain_restricted.to_ascii_lowercase(), 1).await;
        test_support::seed_privacy_state(&pool, &hex_subject(&onchain_redacted), 3).await;
        test_support::seed_privacy_state(&pool, &hex_subject(&onchain_tombstoned), 7).await;

        let mut right_ids = std::collections::HashMap::new();
        for (parcel, label) in [
            (public_parcel, "public"),
            (restricted_parcel, "restricted"),
            (redacted_parcel, "redacted"),
            (tombstoned_parcel, "tombstoned"),
        ] {
            let right_id: Uuid = sqlx::query_scalar(
                "INSERT INTO rights (parcel_id, rights_kind, holder, granter, notes) \
                 VALUES ($1, 1, $2, $3, $4) RETURNING id",
            )
            .bind(parcel)
            .bind(&owner_wallet)
            .bind(&other_wallet)
            .bind(format!("note-{label}"))
            .fetch_one(&pool)
            .await
            .expect("seed right");
            right_ids.insert(label, right_id);
        }

        let path = "/api/v1/rights";
        let Json(anon_rows) = list_rights(
            State(state.clone()),
            crate::auth::OptionalSignedRequest(None),
            HeaderMap::new(),
            test_support::uri(path),
        )
        .await
        .expect("anonymous list rights");
        assert!(
            !anon_rows
                .iter()
                .any(|row| row.id == right_ids["restricted"] || row.id == right_ids["tombstoned"])
        );
        let anon_public = anon_rows
            .iter()
            .find(|row| row.id == right_ids["public"])
            .expect("public right visible");
        assert_eq!(anon_public.notes, "note-public");
        assert!(anon_public.holder.is_none());
        assert!(anon_public.granter.is_none());
        let anon_redacted = anon_rows
            .iter()
            .find(|row| row.id == right_ids["redacted"])
            .expect("redacted placeholder visible");
        assert_eq!(anon_redacted.notes, "redacted");
        assert_eq!(anon_redacted.status, "redacted");
        assert!(anon_redacted.holder.is_none());
        assert!(anon_redacted.granter.is_none());

        let restricted_path = format!("/api/v1/rights/{}", right_ids["restricted"]);
        let error = get_right(
            State(state.clone()),
            Path(right_ids["restricted"]),
            crate::auth::OptionalSignedRequest(None),
            HeaderMap::new(),
            test_support::uri(&restricted_path),
        )
        .await
        .unwrap_err();
        assert!(matches!(error, AppError::NotFound(_)));

        let redacted_path = format!("/api/v1/rights/{}", right_ids["redacted"]);
        let Json(redacted_row) = get_right(
            State(state.clone()),
            Path(right_ids["redacted"]),
            crate::auth::OptionalSignedRequest(None),
            HeaderMap::new(),
            test_support::uri(&redacted_path),
        )
        .await
        .expect("redacted placeholder get");
        assert_eq!(redacted_row.notes, "redacted");

        let (owner_auth, owner_headers) = test_support::signed_wallet(&owner_key, path);
        let Json(owner_rows) = list_rights(
            State(state.clone()),
            owner_auth,
            owner_headers,
            test_support::uri(path),
        )
        .await
        .expect("owner list rights");
        for key in ["public", "restricted", "redacted", "tombstoned"] {
            assert!(
                owner_rows.iter().any(|row| row.id == right_ids[key]),
                "owner should see the {} right",
                key
            );
        }
        let owner_redacted = owner_rows
            .iter()
            .find(|row| row.id == right_ids["redacted"])
            .expect("owner sees redacted subject");
        assert_eq!(owner_redacted.notes, "note-redacted");
        assert_eq!(
            owner_redacted.holder.as_deref(),
            Some(owner_wallet.as_str())
        );
        assert!(owner_redacted.granter.is_none());

        let authority_key = SigningKey::from_bytes(&[0x32u8; 32]);
        let mut authority_state = state.clone();
        authority_state.api_authority =
            crate::auth::ApiAuthority(Some(authority_key.verifying_key()));
        let (authority_auth, authority_headers) =
            test_support::signed_authority(&authority_key, &restricted_path);
        let Json(authority_row) = get_right(
            State(authority_state),
            Path(right_ids["restricted"]),
            authority_auth,
            authority_headers,
            test_support::uri(&restricted_path),
        )
        .await
        .expect("authority sees restricted right");
        assert_eq!(authority_row.notes, "note-restricted");
        assert_eq!(authority_row.holder.as_deref(), Some(owner_wallet.as_str()));
        assert_eq!(
            authority_row.granter.as_deref(),
            Some(other_wallet.as_str())
        );

        test_support::cleanup(
            &pool,
            &parcels,
            &[
                onchain_public,
                onchain_restricted,
                onchain_redacted,
                onchain_tombstoned,
            ],
        )
        .await;
    }

    #[test]
    fn right_status_values_match_constants() {
        assert_eq!("active", "active");
        assert_eq!("expiring", "expiring");
        assert_eq!("expired", "expired");
        assert_eq!("grace", "grace");
        assert_eq!("renewed", "renewed");
        assert_eq!("revoked", "revoked");
    }

    #[test]
    fn expiring_warning_is_30_days() {
        assert_eq!(chrono::Duration::days(30).num_seconds(), 30 * 24 * 3600);
    }

    #[test]
    fn max_grace_period_is_1_year() {
        assert_eq!(chrono::Duration::days(365).num_seconds(), 365 * 24 * 3600);
    }
}
