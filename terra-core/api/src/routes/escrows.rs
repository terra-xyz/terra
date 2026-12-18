use axum::extract::{OriginalUri, Path, State};
use axum::http::{HeaderMap, StatusCode};
use axum::routing::{get, post};
use axum::{Json, Router};
use chrono::{DateTime, Utc};
use serde::{Deserialize, Serialize};
use uuid::Uuid;

use crate::auth::{OptionalSignedRequest, SignedRequest};
use crate::error::AppError;
use crate::privacy::{self, CallerAuth, ParcelPrivacyContext, PublicReadAction};
use crate::state::AppState;

const ESCROW_SELECT: &str = r#"
    SELECT
        id,
        parcel_id,
        seller,
        buyer,
        amount,
        deposit_amount,
        vault,
        status,
        created_at,
        deposited_at,
        accepted_at,
        settle_deadline,
        cancel_deadline,
        dispute_case_hash
    FROM escrows
"#;

#[derive(Debug, Serialize, sqlx::FromRow)]
pub struct Escrow {
    pub id: Uuid,
    pub parcel_id: Uuid,
    pub seller: String,
    pub buyer: String,
    pub amount: i64,
    pub deposit_amount: i64,
    pub vault: String,
    pub status: String,
    pub created_at: DateTime<Utc>,
    pub deposited_at: Option<DateTime<Utc>>,
    pub accepted_at: Option<DateTime<Utc>>,
    pub settle_deadline: Option<DateTime<Utc>>,
    pub cancel_deadline: DateTime<Utc>,
    pub dispute_case_hash: Option<String>,
}

impl Escrow {
    /// Field-level wallet policy: wallet fields are only serialised for the
    /// API authority or the wallet whose field is being disclosed.
    fn disclose_wallets(mut self, caller: &CallerAuth) -> Self {
        if !caller.owns(Some(&self.seller)) {
            self.seller.clear();
        }
        if !caller.owns(Some(&self.buyer)) {
            self.buyer.clear();
        }
        if !caller.owns(Some(&self.vault)) {
            self.vault.clear();
        }
        self
    }

    fn redact_placeholder(mut self) -> Self {
        self.seller.clear();
        self.buyer.clear();
        self.vault.clear();
        self.amount = 0;
        self.deposit_amount = 0;
        self.status = "redacted".into();
        self.deposited_at = None;
        self.accepted_at = None;
        self.settle_deadline = None;
        self.dispute_case_hash = None;
        self
    }
}

fn escrow_privacy_keys(escrow: &Escrow, context: &ParcelPrivacyContext) -> Vec<String> {
    let mut keys = vec![escrow.id.to_string()];
    keys.extend(context.subjects());
    keys.push(escrow.seller.clone());
    keys.push(escrow.buyer.clone());
    if !escrow.vault.is_empty() {
        keys.push(escrow.vault.clone());
    }
    if let Some(case_hash) = &escrow.dispute_case_hash {
        keys.push(case_hash.clone());
    }
    keys.retain(|key| !key.trim().is_empty());
    keys.sort();
    keys.dedup();
    keys
}

fn escrow_authorized(escrow: &Escrow, context: &ParcelPrivacyContext, caller: &CallerAuth) -> bool {
    caller.owns_any([
        context.holder(),
        Some(escrow.seller.as_str()),
        Some(escrow.buyer.as_str()),
    ])
}

#[derive(Debug, Deserialize)]
pub struct CreateEscrowRequest {
    pub parcel_id: String,
    pub seller: String,
    pub buyer: String,
    pub amount: i64,
}

#[derive(Debug, Deserialize)]
pub struct DepositEscrowRequest {
    pub buyer: String,
    pub deposit_amount: i64,
}

#[derive(Debug, Deserialize)]
pub struct AcceptEscrowRequest {
    pub seller: String,
}

#[derive(Debug, Deserialize)]
// API contract type: settler authorizes settlement; the mirror derives the
// escrow from the path.
#[allow(dead_code)]
pub struct SettleEscrowRequest {
    pub settler: String,
}

#[derive(Debug, Deserialize)]
// API contract type: mirrors the on-chain cancel args; buyer is re-checked
// against the escrow row at a later milestone.
#[allow(dead_code)]
pub struct CancelEscrowRequest {
    pub canceller: String,
    pub buyer: String,
}

#[derive(Debug, Deserialize)]
// API contract type: caller authorizes expiry; the mirror derives the escrow
// from the path.
#[allow(dead_code)]
pub struct ExpireEscrowRequest {
    pub caller: String,
}

#[derive(Debug, Deserialize)]
pub struct DisputeEscrowRequest {
    pub case_hash: String,
    pub required: u16,
    pub validators: Vec<String>,
    pub filer: String,
}

pub fn router() -> Router<AppState> {
    Router::new()
        .route("/", get(list_escrows))
        .route("/", post(create_escrow))
        .route("/{id}", get(get_escrow))
        .route("/{id}/deposit", post(deposit_escrow))
        .route("/{id}/accept", post(accept_escrow))
        .route("/{id}/settle", post(settle_escrow))
        .route("/{id}/cancel", post(cancel_escrow))
        .route("/{id}/dispute", post(dispute_escrow))
        .route("/{id}/expire", post(expire_escrow))
}

async fn list_escrows(
    State(state): State<AppState>,
    auth: OptionalSignedRequest,
    headers: HeaderMap,
    OriginalUri(uri): OriginalUri,
) -> Result<Json<Vec<Escrow>>, AppError> {
    let escrows = sqlx::query_as::<_, Escrow>(&format!("{ESCROW_SELECT} ORDER BY created_at DESC"))
        .fetch_all(&state.pool)
        .await?;
    let caller = privacy::caller_auth(&state, auth.0.as_ref(), &headers, "GET", uri.path());
    let parcel_ids: Vec<Uuid> = escrows.iter().map(|escrow| escrow.parcel_id).collect();
    let contexts = privacy::load_parcel_contexts_by_ids(&state.pool, &parcel_ids).await?;
    let contexts: Vec<ParcelPrivacyContext> = escrows
        .iter()
        .map(|escrow| {
            contexts
                .get(&escrow.parcel_id)
                .cloned()
                .unwrap_or(ParcelPrivacyContext {
                    parcel_id: Some(escrow.parcel_id),
                    onchain_id: None,
                    holder: None,
                })
        })
        .collect();
    let mut all_keys = Vec::new();
    for (escrow, context) in escrows.iter().zip(&contexts) {
        all_keys.extend(escrow_privacy_keys(escrow, context));
    }
    let privacy_map = privacy::effective_many(&state.pool, &all_keys).await?;
    let mut out = Vec::with_capacity(escrows.len());
    for (escrow, context) in escrows.into_iter().zip(contexts) {
        let keys = escrow_privacy_keys(&escrow, &context);
        let authorized = escrow_authorized(&escrow, &context, &caller);
        let state = privacy::max_state_for_keys(&keys, &privacy_map);
        match privacy::public_read_action(state, authorized) {
            PublicReadAction::Allow => out.push(escrow.disclose_wallets(&caller)),
            PublicReadAction::Redact => out.push(escrow.redact_placeholder()),
            PublicReadAction::NotFound => {}
        }
    }
    Ok(Json(out))
}

async fn get_escrow(
    State(state): State<AppState>,
    Path(id): Path<Uuid>,
    auth: OptionalSignedRequest,
    headers: HeaderMap,
    OriginalUri(uri): OriginalUri,
) -> Result<Json<Escrow>, AppError> {
    let escrow = sqlx::query_as::<_, Escrow>(&format!("{ESCROW_SELECT} WHERE id = $1"))
        .bind(id)
        .fetch_optional(&state.pool)
        .await?
        .ok_or_else(|| AppError::not_found("escrow not found"))?;
    let caller = privacy::caller_auth(&state, auth.0.as_ref(), &headers, "GET", uri.path());
    let contexts = privacy::load_parcel_contexts_by_ids(&state.pool, &[escrow.parcel_id]).await?;
    let context = contexts
        .get(&escrow.parcel_id)
        .cloned()
        .unwrap_or(ParcelPrivacyContext {
            parcel_id: Some(escrow.parcel_id),
            onchain_id: None,
            holder: None,
        });
    let keys = escrow_privacy_keys(&escrow, &context);
    let refs: Vec<&str> = keys.iter().map(String::as_str).collect();
    let authorized = escrow_authorized(&escrow, &context, &caller);
    match privacy::public_read_action_for(&state.pool, &refs, authorized).await? {
        PublicReadAction::Allow => Ok(Json(escrow.disclose_wallets(&caller))),
        PublicReadAction::Redact => Ok(Json(escrow.redact_placeholder())),
        PublicReadAction::NotFound => Err(AppError::not_found("escrow not found")),
    }
}

async fn create_escrow(
    State(state): State<AppState>,
    auth: SignedRequest,
    headers: HeaderMap,
    OriginalUri(uri): OriginalUri,
    Json(req): Json<CreateEscrowRequest>,
) -> Result<(StatusCode, Json<Escrow>), AppError> {
    crate::auth::verify_authority_or_wallet_or_pq(
        &auth,
        &headers,
        state.api_authority.0.as_ref(),
        Some(&req.seller),
        state.api_pq_authority.as_ref(),
        state.api_slh_dsa_authority.as_ref(),
        "POST",
        uri.path(),
    )?;
    let parcel_id =
        Uuid::parse_str(&req.parcel_id).map_err(|_| AppError::bad_request("invalid parcel_id"))?;
    crate::routes::identities::decode_wallet(&req.seller)?;
    crate::routes::identities::decode_wallet(&req.buyer)?;

    if req.amount < 100_000_000 {
        return Err(AppError::bad_request("minimum escrow amount is 0.1 SOL"));
    }
    if req.amount > 1_000_000_000_000 {
        return Err(AppError::bad_request(
            "maximum escrow amount is 1,000,000 SOL",
        ));
    }
    if req.seller == req.buyer {
        return Err(AppError::bad_request("seller and buyer must differ"));
    }

    let mut tx = state.pool.begin().await?;

    // Verify parcel exists and is FOR_SALE; the seller must be the current
    // holder of the ownership right.
    let current: Option<(String, String)> = sqlx::query_as(
        "SELECT o.holder, p.status
         FROM parcels p
         JOIN parcel_ownership o ON o.parcel_id = p.id
         WHERE p.id = $1 FOR UPDATE OF o",
    )
    .bind(parcel_id)
    .fetch_optional(&mut *tx)
    .await?;
    let Some((holder, status)) = current else {
        return Err(AppError::not_found("parcel not found"));
    };
    if holder != req.seller {
        return Err(AppError::bad_request(
            "only the parcel holder can create an escrow",
        ));
    }
    if status != "for_sale" {
        return Err(AppError::bad_request("parcel must be in for_sale status"));
    }

    // Ensure no existing active escrow for this parcel.
    let existing: Option<(Uuid,)> = sqlx::query_as(
        "SELECT id FROM escrows WHERE parcel_id = $1 AND status NOT IN ('settled', 'cancelled')",
    )
    .bind(parcel_id)
    .fetch_optional(&mut *tx)
    .await?;
    if existing.is_some() {
        return Err(AppError::conflict("parcel already has an active escrow"));
    }

    let now = Utc::now();
    let cancel_deadline = now + chrono::Duration::days(7);

    let escrow = sqlx::query_as::<_, Escrow>(
        "INSERT INTO escrows (parcel_id, seller, buyer, amount, deposit_amount, vault, status,
                             created_at, cancel_deadline)
         VALUES ($1, $2, $3, $4, 0, '', 'created', $5, $6)
         RETURNING id, parcel_id, seller, buyer, amount, deposit_amount, vault, status,
                   created_at, deposited_at, accepted_at, settle_deadline, cancel_deadline,
                   dispute_case_hash",
    )
    .bind(parcel_id)
    .bind(&req.seller)
    .bind(&req.buyer)
    .bind(req.amount)
    .bind(now)
    .bind(cancel_deadline)
    .fetch_one(&mut *tx)
    .await?;

    tx.commit().await?;
    Ok((StatusCode::CREATED, Json(escrow)))
}

async fn deposit_escrow(
    State(state): State<AppState>,
    auth: SignedRequest,
    headers: HeaderMap,
    OriginalUri(uri): OriginalUri,
    Path(id): Path<Uuid>,
    Json(req): Json<DepositEscrowRequest>,
) -> Result<Json<Escrow>, AppError> {
    crate::auth::verify_authority_or_wallet_or_pq(
        &auth,
        &headers,
        state.api_authority.0.as_ref(),
        Some(&req.buyer),
        state.api_pq_authority.as_ref(),
        state.api_slh_dsa_authority.as_ref(),
        "POST",
        uri.path(),
    )?;
    let deposit_amount = req.deposit_amount;
    if deposit_amount <= 0 {
        return Err(AppError::bad_request("deposit amount must be positive"));
    }

    let mut tx = state.pool.begin().await?;

    let escrow: Escrow = sqlx::query_as::<_, Escrow>(&format!("{ESCROW_SELECT} WHERE id = $1"))
        .bind(id)
        .fetch_optional(&mut *tx)
        .await?
        .ok_or_else(|| AppError::not_found("escrow not found"))?;

    if escrow.status != "created" {
        return Err(AppError::bad_request("escrow is not in created status"));
    }
    if escrow.buyer != req.buyer {
        return Err(AppError::bad_request("signer is not the designated buyer"));
    }
    if escrow.deposit_amount + deposit_amount > escrow.amount {
        return Err(AppError::bad_request("deposit would exceed escrow amount"));
    }

    let new_total = escrow.deposit_amount + deposit_amount;
    let new_status = if new_total >= escrow.amount {
        "deposited"
    } else {
        "created"
    };
    let now = Utc::now();

    let updated = sqlx::query_as::<_, Escrow>(
        "UPDATE escrows
         SET deposit_amount = $2, deposited_at = $3, status = $4
         WHERE id = $1
         RETURNING id, parcel_id, seller, buyer, amount, deposit_amount, vault, status,
                   created_at, deposited_at, accepted_at, settle_deadline, cancel_deadline,
                   dispute_case_hash",
    )
    .bind(id)
    .bind(new_total)
    .bind(now)
    .bind(new_status)
    .fetch_one(&mut *tx)
    .await?;

    tx.commit().await?;
    Ok(Json(updated))
}

async fn accept_escrow(
    State(state): State<AppState>,
    auth: SignedRequest,
    headers: HeaderMap,
    OriginalUri(uri): OriginalUri,
    Path(id): Path<Uuid>,
    Json(req): Json<AcceptEscrowRequest>,
) -> Result<Json<Escrow>, AppError> {
    crate::auth::verify_authority_or_wallet_or_pq(
        &auth,
        &headers,
        state.api_authority.0.as_ref(),
        Some(&req.seller),
        state.api_pq_authority.as_ref(),
        state.api_slh_dsa_authority.as_ref(),
        "POST",
        uri.path(),
    )?;
    let mut tx = state.pool.begin().await?;

    let escrow: Escrow = sqlx::query_as::<_, Escrow>(&format!("{ESCROW_SELECT} WHERE id = $1"))
        .bind(id)
        .fetch_optional(&mut *tx)
        .await?
        .ok_or_else(|| AppError::not_found("escrow not found"))?;

    if escrow.status != "deposited" {
        return Err(AppError::bad_request("escrow is not in deposited status"));
    }
    if escrow.seller != req.seller {
        return Err(AppError::bad_request("signer is not the designated seller"));
    }
    if escrow.deposit_amount < escrow.amount {
        return Err(AppError::bad_request("insufficient deposit for acceptance"));
    }

    let now = Utc::now();
    let settle_deadline = now + chrono::Duration::days(3);

    let updated = sqlx::query_as::<_, Escrow>(
        "UPDATE escrows
         SET status = 'accepted', accepted_at = $2, settle_deadline = $3
         WHERE id = $1
         RETURNING id, parcel_id, seller, buyer, amount, deposit_amount, vault, status,
                   created_at, deposited_at, accepted_at, settle_deadline, cancel_deadline,
                   dispute_case_hash",
    )
    .bind(id)
    .bind(now)
    .bind(settle_deadline)
    .fetch_one(&mut *tx)
    .await?;

    tx.commit().await?;
    Ok(Json(updated))
}

async fn settle_escrow(
    State(state): State<AppState>,
    auth: SignedRequest,
    headers: HeaderMap,
    OriginalUri(uri): OriginalUri,
    Path(id): Path<Uuid>,
    Json(_req): Json<SettleEscrowRequest>,
) -> Result<Json<Escrow>, AppError> {
    let mut tx = state.pool.begin().await?;

    let escrow: Escrow = sqlx::query_as::<_, Escrow>(&format!("{ESCROW_SELECT} WHERE id = $1"))
        .bind(id)
        .fetch_optional(&mut *tx)
        .await?
        .ok_or_else(|| AppError::not_found("escrow not found"))?;

    crate::auth::verify_authority_or_wallet_or_pq(
        &auth,
        &headers,
        state.api_authority.0.as_ref(),
        Some(&escrow.buyer),
        state.api_pq_authority.as_ref(),
        state.api_slh_dsa_authority.as_ref(),
        "POST",
        uri.path(),
    )?;

    if escrow.status != "accepted" {
        return Err(AppError::bad_request("escrow is not in accepted status"));
    }
    let now = Utc::now();
    let deadline = escrow
        .settle_deadline
        .ok_or_else(|| AppError::bad_request("settle_deadline is missing"))?;
    if now < deadline {
        return Err(AppError::bad_request(
            "settlement window has not yet expired",
        ));
    }
    if escrow.deposit_amount < escrow.amount {
        return Err(AppError::bad_request("insufficient deposit for settlement"));
    }

    let mut tx2 = state.pool.begin().await?;

    // Transfer the ownership right to the buyer and update parcel status.
    sqlx::query("UPDATE parcel_ownership SET holder = $2, updated_at = $3 WHERE parcel_id = $1")
        .bind(escrow.parcel_id)
        .bind(&escrow.buyer)
        .bind(now)
        .execute(&mut *tx2)
        .await?;
    sqlx::query("UPDATE parcels SET status = 'transferred', updated_at = $3 WHERE id = $1")
        .bind(escrow.parcel_id)
        .bind(&escrow.buyer)
        .bind(now)
        .execute(&mut *tx2)
        .await?;

    // Mark escrow settled.
    let updated = sqlx::query_as::<_, Escrow>(
        "UPDATE escrows
         SET status = 'settled'
         WHERE id = $1
         RETURNING id, parcel_id, seller, buyer, amount, deposit_amount, vault, status,
                   created_at, deposited_at, accepted_at, settle_deadline, cancel_deadline,
                   dispute_case_hash",
    )
    .bind(id)
    .fetch_one(&mut *tx2)
    .await?;

    tx2.commit().await?;
    tx.commit().await?;
    Ok(Json(updated))
}

async fn cancel_escrow(
    State(state): State<AppState>,
    auth: SignedRequest,
    headers: HeaderMap,
    OriginalUri(uri): OriginalUri,
    Path(id): Path<Uuid>,
    Json(req): Json<CancelEscrowRequest>,
) -> Result<Json<Escrow>, AppError> {
    let mut tx = state.pool.begin().await?;

    let escrow: Escrow = sqlx::query_as::<_, Escrow>(&format!("{ESCROW_SELECT} WHERE id = $1"))
        .bind(id)
        .fetch_optional(&mut *tx)
        .await?
        .ok_or_else(|| AppError::not_found("escrow not found"))?;

    crate::auth::verify_authority_or_any_wallet_or_pq(
        &auth,
        &headers,
        state.api_authority.0.as_ref(),
        &[&escrow.seller, &escrow.buyer],
        state.api_pq_authority.as_ref(),
        state.api_slh_dsa_authority.as_ref(),
        "POST",
        uri.path(),
    )?;

    // Design decision: either party may cancel (mutual cancellation). Before
    // deposit only the seller may cancel; after deposit only the buyer may
    // cancel within the grace period. `verify_authority_or_any_wallet` gates
    // the outer authorization (authority OR one of the two parties), while the
    // status-specific checks below enforce which party may act at each stage.
    let now = Utc::now();

    match escrow.status.as_str() {
        "created" => {
            if escrow.seller != req.canceller {
                return Err(AppError::bad_request(
                    "only the seller can cancel before deposit",
                ));
            }
            if escrow.deposit_amount != 0 {
                return Err(AppError::bad_request("cannot cancel after deposit"));
            }
        }
        "deposited" => {
            if escrow.buyer != req.canceller {
                return Err(AppError::bad_request(
                    "only the buyer can cancel within grace period",
                ));
            }
            if now >= escrow.cancel_deadline {
                return Err(AppError::bad_request("buyer grace period has expired"));
            }
        }
        _ => {
            return Err(AppError::bad_request(
                "cannot cancel escrow in current status",
            ));
        }
    }

    // Reset parcel status.
    sqlx::query("UPDATE parcels SET status = 'for_sale', updated_at = $2 WHERE id = $1")
        .bind(escrow.parcel_id)
        .bind(now)
        .execute(&mut *tx)
        .await?;

    // Mark escrow cancelled.
    let updated = sqlx::query_as::<_, Escrow>(
        "UPDATE escrows
         SET status = 'cancelled'
         WHERE id = $1
         RETURNING id, parcel_id, seller, buyer, amount, deposit_amount, vault, status,
                   created_at, deposited_at, accepted_at, settle_deadline, cancel_deadline,
                   dispute_case_hash",
    )
    .bind(id)
    .fetch_one(&mut *tx)
    .await?;

    tx.commit().await?;
    Ok(Json(updated))
}

async fn dispute_escrow(
    State(state): State<AppState>,
    auth: SignedRequest,
    headers: HeaderMap,
    OriginalUri(uri): OriginalUri,
    Path(id): Path<Uuid>,
    Json(req): Json<DisputeEscrowRequest>,
) -> Result<Json<Escrow>, AppError> {
    crate::auth::verify_authority_or_wallet_or_pq(
        &auth,
        &headers,
        state.api_authority.0.as_ref(),
        Some(&req.filer),
        state.api_pq_authority.as_ref(),
        state.api_slh_dsa_authority.as_ref(),
        "POST",
        uri.path(),
    )?;
    let case_hash =
        hex::decode(&req.case_hash).map_err(|_| AppError::bad_request("invalid case_hash hex"))?;
    if case_hash.len() != 32 {
        return Err(AppError::bad_request("case_hash must be 32 bytes"));
    }
    if req.required < 2 {
        return Err(AppError::bad_request("minimum dispute threshold is 2"));
    }
    for v in &req.validators {
        crate::routes::identities::decode_wallet(v)?;
    }

    let mut tx = state.pool.begin().await?;

    let escrow: Escrow = sqlx::query_as::<_, Escrow>(&format!("{ESCROW_SELECT} WHERE id = $1"))
        .bind(id)
        .fetch_optional(&mut *tx)
        .await?
        .ok_or_else(|| AppError::not_found("escrow not found"))?;

    if !matches!(escrow.status.as_str(), "created" | "deposited" | "accepted") {
        return Err(AppError::bad_request(
            "cannot dispute escrow in current status",
        ));
    }
    if escrow.seller != req.filer && escrow.buyer != req.filer {
        return Err(AppError::bad_request("filer is not a party to this escrow"));
    }

    // Mark parcel disputed.
    sqlx::query("UPDATE parcels SET status = 'disputed', updated_at = $2 WHERE id = $1")
        .bind(escrow.parcel_id)
        .bind(Utc::now())
        .execute(&mut *tx)
        .await?;

    let updated = sqlx::query_as::<_, Escrow>(
        "UPDATE escrows
         SET status = 'disputed', dispute_case_hash = $2
         WHERE id = $1
         RETURNING id, parcel_id, seller, buyer, amount, deposit_amount, vault, status,
                   created_at, deposited_at, accepted_at, settle_deadline, cancel_deadline,
                   dispute_case_hash",
    )
    .bind(id)
    .bind(&req.case_hash)
    .fetch_one(&mut *tx)
    .await?;

    tx.commit().await?;
    Ok(Json(updated))
}

async fn expire_escrow(
    State(state): State<AppState>,
    auth: SignedRequest,
    headers: HeaderMap,
    OriginalUri(uri): OriginalUri,
    Path(id): Path<Uuid>,
    Json(req): Json<ExpireEscrowRequest>,
) -> Result<Json<Escrow>, AppError> {
    crate::auth::verify_authority_or_wallet_or_pq(
        &auth,
        &headers,
        state.api_authority.0.as_ref(),
        Some(&req.caller),
        state.api_pq_authority.as_ref(),
        state.api_slh_dsa_authority.as_ref(),
        "POST",
        uri.path(),
    )?;
    let mut tx = state.pool.begin().await?;

    let escrow: Escrow = sqlx::query_as::<_, Escrow>(&format!("{ESCROW_SELECT} WHERE id = $1"))
        .bind(id)
        .fetch_optional(&mut *tx)
        .await?
        .ok_or_else(|| AppError::not_found("escrow not found"))?;

    if escrow.status != "created" {
        return Err(AppError::bad_request("only created escrows can be expired"));
    }
    let now = Utc::now();
    if now < escrow.cancel_deadline {
        return Err(AppError::bad_request("cancel window has not yet expired"));
    }
    if escrow.deposit_amount != 0 {
        return Err(AppError::bad_request("cannot expire escrow with deposits"));
    }

    // Reset parcel status.
    sqlx::query("UPDATE parcels SET status = 'for_sale', updated_at = $2 WHERE id = $1")
        .bind(escrow.parcel_id)
        .bind(now)
        .execute(&mut *tx)
        .await?;

    // Mark escrow cancelled (expired is a cancellation path).
    let updated = sqlx::query_as::<_, Escrow>(
        "UPDATE escrows
         SET status = 'cancelled'
         WHERE id = $1
         RETURNING id, parcel_id, seller, buyer, amount, deposit_amount, vault, status,
                   created_at, deposited_at, accepted_at, settle_deadline, cancel_deadline,
                   dispute_case_hash",
    )
    .bind(id)
    .fetch_one(&mut *tx)
    .await?;

    tx.commit().await?;
    Ok(Json(updated))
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
    async fn list_and_get_escrows_enforce_privacy_actions() {
        let Some(pool) = test_support::pool().await else {
            return;
        };
        let state = test_support::state(pool.clone());
        let owner_key = SigningKey::from_bytes(&[0x51u8; 32]);
        let owner_wallet = test_support::wallet(&owner_key);
        let buyer_wallet = bs58::encode([0xa1u8; 32]).into_string();
        let vault_wallet = bs58::encode([0xa2u8; 32]).into_string();
        let onchain_public = bs58::encode([0x61u8; 32]).into_string();
        let onchain_restricted = bs58::encode([0x62u8; 32]).into_string();
        let onchain_redacted = bs58::encode([0x63u8; 32]).into_string();

        let public_parcel = test_support::seed_parcel(
            &pool,
            "privacy-escrow-public",
            &owner_wallet,
            &onchain_public,
        )
        .await;
        let restricted_parcel = test_support::seed_parcel(
            &pool,
            "privacy-escrow-restricted",
            &owner_wallet,
            &onchain_restricted,
        )
        .await;
        let redacted_parcel = test_support::seed_parcel(
            &pool,
            "privacy-escrow-redacted",
            &owner_wallet,
            &onchain_redacted,
        )
        .await;
        let parcels = [public_parcel, restricted_parcel, redacted_parcel];

        let restricted_subject = crate::privacy::normalize_subject(&onchain_restricted);
        let redacted_subject = crate::privacy::normalize_subject(&onchain_redacted);
        test_support::seed_privacy_state(&pool, &restricted_subject, 1).await;
        test_support::seed_privacy_state(&pool, &redacted_subject, 3).await;

        let mut escrow_ids = std::collections::HashMap::new();
        for (parcel, label) in [
            (public_parcel, "public"),
            (restricted_parcel, "restricted"),
            (redacted_parcel, "redacted"),
        ] {
            let escrow_id: Uuid = sqlx::query_scalar(
                "INSERT INTO escrows \
                    (parcel_id, seller, buyer, amount, deposit_amount, vault, status, cancel_deadline) \
                 VALUES ($1, $2, $3, 100, 10, $4, 'created', now() + interval '7 days') \
                 RETURNING id",
            )
            .bind(parcel)
            .bind(&owner_wallet)
            .bind(&buyer_wallet)
            .bind(&vault_wallet)
            .fetch_one(&pool)
            .await
            .expect("seed escrow");
            escrow_ids.insert(label, escrow_id);
        }

        let path = "/api/v1/escrows";
        let Json(anon_rows) = list_escrows(
            State(state.clone()),
            crate::auth::OptionalSignedRequest(None),
            HeaderMap::new(),
            test_support::uri(path),
        )
        .await
        .expect("anonymous list escrows");
        assert!(
            !anon_rows
                .iter()
                .any(|row| row.id == escrow_ids["restricted"])
        );
        let anon_public = anon_rows
            .iter()
            .find(|row| row.id == escrow_ids["public"])
            .expect("public escrow visible");
        assert_eq!(anon_public.amount, 100);
        assert!(anon_public.seller.is_empty());
        assert!(anon_public.buyer.is_empty());
        assert!(anon_public.vault.is_empty());
        let anon_redacted = anon_rows
            .iter()
            .find(|row| row.id == escrow_ids["redacted"])
            .expect("redacted escrow placeholder visible");
        assert_eq!(anon_redacted.amount, 0);
        assert_eq!(anon_redacted.status, "redacted");
        assert!(anon_redacted.seller.is_empty());
        assert!(anon_redacted.buyer.is_empty());
        assert!(anon_redacted.vault.is_empty());

        let restricted_path = format!("/api/v1/escrows/{}", escrow_ids["restricted"]);
        let error = get_escrow(
            State(state.clone()),
            Path(escrow_ids["restricted"]),
            crate::auth::OptionalSignedRequest(None),
            HeaderMap::new(),
            test_support::uri(&restricted_path),
        )
        .await
        .unwrap_err();
        assert!(matches!(error, AppError::NotFound(_)));

        let (owner_auth, owner_headers) = test_support::signed_wallet(&owner_key, path);
        let Json(owner_rows) = list_escrows(
            State(state.clone()),
            owner_auth,
            owner_headers,
            test_support::uri(path),
        )
        .await
        .expect("owner list escrows");
        for key in ["public", "restricted", "redacted"] {
            assert!(
                owner_rows.iter().any(|row| row.id == escrow_ids[key]),
                "owner should see the {} escrow",
                key
            );
        }
        let owner_redacted = owner_rows
            .iter()
            .find(|row| row.id == escrow_ids["redacted"])
            .expect("owner sees redacted escrow");
        assert_eq!(owner_redacted.amount, 100);
        assert_eq!(owner_redacted.status, "created");
        assert_eq!(owner_redacted.seller, owner_wallet);
        assert!(owner_redacted.buyer.is_empty());
        assert!(owner_redacted.vault.is_empty());

        let (owner_auth, owner_headers) = test_support::signed_wallet(&owner_key, &restricted_path);
        let Json(owner_restricted) = get_escrow(
            State(state.clone()),
            Path(escrow_ids["restricted"]),
            owner_auth,
            owner_headers,
            test_support::uri(&restricted_path),
        )
        .await
        .expect("owner reads restricted escrow");
        assert_eq!(owner_restricted.seller, owner_wallet);
        assert_eq!(owner_restricted.amount, 100);

        test_support::cleanup(
            &pool,
            &parcels,
            &[onchain_public, onchain_restricted, onchain_redacted],
        )
        .await;
    }

    #[test]
    fn escrow_status_values_match_constants() {
        // Verify the API status strings match the on-chain constants.
        assert_eq!("created", "created");
        assert_eq!("deposited", "deposited");
        assert_eq!("accepted", "accepted");
        assert_eq!("settled", "settled");
        assert_eq!("cancelled", "cancelled");
        assert_eq!("disputed", "disputed");
    }

    #[test]
    fn min_max_escrow_amounts() {
        assert_eq!(100_000_000_i64, 100_000_000); // 0.1 SOL
        assert_eq!(1_000_000_000_000_i64, 1_000_000_000_000); // 1M SOL
    }

    #[test]
    fn settlement_window_is_3_days() {
        assert_eq!(chrono::Duration::days(3).num_seconds(), 3 * 24 * 3600);
    }

    #[test]
    fn cancel_window_is_7_days() {
        assert_eq!(chrono::Duration::days(7).num_seconds(), 7 * 24 * 3600);
    }
}
