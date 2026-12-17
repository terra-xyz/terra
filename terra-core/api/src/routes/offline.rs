//! Offline-first sync/anchor queue (RFC-006 Rev. B §3.8).
//!
//! Clients sign bundles offline and later POST them here. The queue is
//! append-only: identical nonce replays are deduped, nonce content mismatches
//! and double-enrollment attempts (same domain+scope+nullifier bound to two
//! identities) are recorded as `conflict` for dispute resolution — never
//! silently overwritten.

use axum::extract::State;
use axum::routing::{get, post};
use axum::{Json, Router};
use serde::{Deserialize, Serialize};
use sha2::{Digest, Sha256};
use sqlx::Row;
use uuid::Uuid;

use crate::auth::SignedRequest;
use crate::error::AppError;
use crate::state::AppState;

pub fn router() -> Router<AppState> {
    Router::new()
        .route("/sync", post(sync_batch))
        .route("/sync/{wallet}", get(list_sync_items))
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SyncItemInput {
    pub kind: String,
    pub nonce_hex: String,
    #[serde(default)]
    pub device_counter: i64,
    pub timestamp: i64,
    pub payload: serde_json::Value,
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SyncBatchRequest {
    pub wallet: String,
    pub items: Vec<SyncItemInput>,
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct SyncItemResult {
    pub nonce_hex: String,
    pub kind: String,
    pub status: String,
    pub conflict_reason: Option<String>,
    pub bundle_hash: String,
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct SyncBatchResponse {
    pub accepted: Vec<SyncItemResult>,
    pub conflicts: Vec<SyncItemResult>,
}

pub async fn sync_batch(
    State(state): State<AppState>,
    signed: SignedRequest,
    Json(req): Json<SyncBatchRequest>,
) -> Result<Json<SyncBatchResponse>, AppError> {
    signed
        .verify_wallet(&req.wallet, "POST", "/api/v1/offline/sync")
        .map_err(|_| AppError::unauthorized("caller must sign the sync batch with the wallet"))?;
    if req.items.is_empty() || req.items.len() > 100 {
        return Err(AppError::bad_request("sync batch must contain 1-100 items"));
    }

    let mut accepted = Vec::new();
    let mut conflicts = Vec::new();
    for item in req.items {
        if !matches!(
            item.kind.as_str(),
            "personhood" | "evidence" | "endorsement"
        ) {
            return Err(AppError::bad_request("unsupported offline sync kind"));
        }
        if item.nonce_hex.len() < 8 || item.nonce_hex.len() > 128 {
            return Err(AppError::bad_request("invalid offline nonce"));
        }
        let payload_text = serde_json::to_string(&item.payload)
            .map_err(|_| AppError::bad_request("invalid sync payload"))?;
        let bundle_hash = hex::encode(Sha256::digest(
            format!(
                "{}:{}:{}:{}",
                req.wallet, item.kind, item.nonce_hex, payload_text
            )
            .as_bytes(),
        ));

        // Nonce content mismatch against an existing item -> conflict (append-only).
        let existing_hash: Option<String> = sqlx::query_scalar(
            "SELECT bundle_hash FROM offline_sync_queue \
             WHERE wallet = $1 AND kind = $2 AND nonce_hex = $3 LIMIT 1",
        )
        .bind(&req.wallet)
        .bind(&item.kind)
        .bind(&item.nonce_hex)
        .fetch_optional(&state.pool)
        .await?;

        if let Some(prev_hash) = existing_hash {
            if prev_hash != bundle_hash {
                let reason = "nonce content mismatch".to_string();
                let id = Uuid::new_v4();
                sqlx::query(
                    "INSERT INTO offline_sync_queue \
                     (id, wallet, kind, nonce_hex, device_counter, timestamp, payload, bundle_hash, status, conflict_reason) \
                     VALUES ($1, $2, $3, $4, $5, $6, $7::jsonb, $8, 'conflict', $9)",
                )
                .bind(id)
                .bind(&req.wallet)
                .bind(&item.kind)
                .bind(&item.nonce_hex)
                .bind(item.device_counter)
                .bind(item.timestamp)
                .bind(&payload_text)
                .bind(&bundle_hash)
                .bind(&reason)
                .execute(&state.pool)
                .await?;
                conflicts.push(SyncItemResult {
                    nonce_hex: item.nonce_hex,
                    kind: item.kind,
                    status: "conflict".into(),
                    conflict_reason: Some(reason),
                    bundle_hash,
                });
                continue;
            }
            accepted.push(SyncItemResult {
                nonce_hex: item.nonce_hex,
                kind: item.kind,
                status: "duplicate".into(),
                conflict_reason: None,
                bundle_hash,
            });
            continue;
        }

        // Double-enrollment detection for personhood payloads.
        let conflict_reason = if item.kind == "personhood" {
            let domain = item
                .payload
                .get("domainHex")
                .and_then(|v| v.as_str())
                .unwrap_or("");
            let scope = item
                .payload
                .get("scopeHex")
                .and_then(|v| v.as_str())
                .unwrap_or("");
            let nullifier = item
                .payload
                .get("nullifierHex")
                .and_then(|v| v.as_str())
                .unwrap_or("");
            let identity = item
                .payload
                .get("identity")
                .and_then(|v| v.as_str())
                .unwrap_or("");
            if !domain.is_empty()
                && !scope.is_empty()
                && !nullifier.is_empty()
                && !identity.is_empty()
            {
                let conflict: Option<String> = sqlx::query_scalar(
                    "SELECT payload->>'identity' FROM offline_sync_queue \
                     WHERE wallet = $1 AND kind = 'personhood' AND status <> 'conflict' \
                       AND payload->>'domainHex' = $2 AND payload->>'scopeHex' = $3 \
                       AND payload->>'nullifierHex' = $4 AND payload->>'identity' <> $5 LIMIT 1",
                )
                .bind(&req.wallet)
                .bind(domain)
                .bind(scope)
                .bind(nullifier)
                .bind(identity)
                .fetch_optional(&state.pool)
                .await?;
                conflict.map(|other| {
                    format!("double-enrollment: same scoped nullifier bound to {other}")
                })
            } else {
                None
            }
        } else {
            None
        };

        let status = if conflict_reason.is_some() {
            "conflict"
        } else {
            "pending"
        };
        let id = Uuid::new_v4();
        sqlx::query(
            "INSERT INTO offline_sync_queue \
             (id, wallet, kind, nonce_hex, device_counter, timestamp, payload, bundle_hash, status, conflict_reason) \
             VALUES ($1, $2, $3, $4, $5, $6, $7::jsonb, $8, $9, $10)",
        )
        .bind(id)
        .bind(&req.wallet)
        .bind(&item.kind)
        .bind(&item.nonce_hex)
        .bind(item.device_counter)
        .bind(item.timestamp)
        .bind(&payload_text)
        .bind(&bundle_hash)
        .bind(status)
        .bind(&conflict_reason)
        .execute(&state.pool)
        .await?;

        let result = SyncItemResult {
            nonce_hex: item.nonce_hex,
            kind: item.kind,
            status: status.to_string(),
            conflict_reason,
            bundle_hash,
        };
        if status == "conflict" {
            conflicts.push(result);
        } else {
            accepted.push(result);
        }
    }
    Ok(Json(SyncBatchResponse {
        accepted,
        conflicts,
    }))
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct SyncRow {
    pub id: String,
    pub wallet: String,
    pub kind: String,
    pub nonce_hex: String,
    pub device_counter: i64,
    pub timestamp: i64,
    pub status: String,
    pub conflict_reason: Option<String>,
    pub bundle_hash: String,
}

pub async fn list_sync_items(
    State(state): State<AppState>,
    axum::extract::Path(wallet): axum::extract::Path<String>,
) -> Result<Json<Vec<SyncRow>>, AppError> {
    let rows = sqlx::query(
        "SELECT id::text, wallet, kind, nonce_hex, device_counter, timestamp, status, \
                conflict_reason, bundle_hash \
         FROM offline_sync_queue WHERE wallet = $1 ORDER BY received_at ASC",
    )
    .bind(&wallet)
    .fetch_all(&state.pool)
    .await?;
    let out = rows
        .into_iter()
        .map(|row| SyncRow {
            id: row.get("id"),
            wallet: row.get("wallet"),
            kind: row.get("kind"),
            nonce_hex: row.get("nonce_hex"),
            device_counter: row.get("device_counter"),
            timestamp: row.get("timestamp"),
            status: row.get("status"),
            conflict_reason: row.get("conflict_reason"),
            bundle_hash: row.get("bundle_hash"),
        })
        .collect();
    Ok(Json(out))
}
