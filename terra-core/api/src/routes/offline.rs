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

#[derive(Debug, Deserialize, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct SyncItemInput {
    pub kind: String,
    pub nonce_hex: String,
    #[serde(default)]
    pub device_counter: i64,
    pub timestamp: i64,
    pub payload: serde_json::Value,
}

#[derive(Debug, Deserialize, Serialize)]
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
                     WHERE kind = 'personhood' AND status <> 'conflict' \
                       AND payload->>'domainHex' = $1 AND payload->>'scopeHex' = $2 \
                       AND payload->>'nullifierHex' = $3 AND payload->>'identity' <> $4 \
                     ORDER BY received_at ASC LIMIT 1",
                )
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
    pub payload: serde_json::Value,
    pub status: String,
    pub conflict_reason: Option<String>,
    pub bundle_hash: String,
}

pub async fn list_sync_items(
    State(state): State<AppState>,
    axum::extract::Path(wallet): axum::extract::Path<String>,
) -> Result<Json<Vec<SyncRow>>, AppError> {
    let rows = sqlx::query(
        "SELECT id::text, wallet, kind, nonce_hex, device_counter, timestamp, payload, status, \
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
            payload: row.get("payload"),
            status: row.get("status"),
            conflict_reason: row.get("conflict_reason"),
            bundle_hash: row.get("bundle_hash"),
        })
        .collect();
    Ok(Json(out))
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::auth::ApiAuthority;
    use crate::storage::StorageBackend;
    use ed25519_dalek::{Signer, SigningKey};
    use serde_json::json;
    use std::sync::Arc;

    fn signed_request(key: &SigningKey, timestamp: i64, batch: &SyncBatchRequest) -> SignedRequest {
        let digest = hex::encode(Sha256::digest(
            serde_json::to_string(batch).unwrap().as_bytes(),
        ));
        let payload = format!("POST\n/api/v1/offline/sync\n{digest}\n{timestamp}");
        SignedRequest {
            signature: key.sign(payload.as_bytes()),
            timestamp,
            body_hash_hex: digest,
        }
    }

    fn sync_item(nonce: &str, identity: &str, scope: &str, nullifier: &str) -> SyncItemInput {
        SyncItemInput {
            kind: "personhood".into(),
            nonce_hex: nonce.into(),
            device_counter: 1,
            timestamp: 1_800_000_000,
            payload: json!({
                "identity": identity,
                "domainHex": "aa",
                "scopeHex": scope,
                "nullifierHex": nullifier,
            }),
        }
    }

    #[tokio::test]
    async fn offline_sync_queue_dedupes_and_flags_conflicts_without_overwrite() {
        let Ok(database_url) = std::env::var("DATABASE_URL") else {
            eprintln!("skipping DB-backed offline sync test: DATABASE_URL is not set");
            return;
        };
        let pool = crate::db::connect(&database_url)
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
                root: std::path::PathBuf::from("/tmp/terra-test-offline"),
            }),
            zk: None,
        };

        let key = SigningKey::from_bytes(&[91u8; 32]);
        let wallet = bs58::encode(key.verifying_key().as_bytes()).into_string();
        sqlx::query("DELETE FROM offline_sync_queue WHERE wallet = $1")
            .bind(&wallet)
            .execute(&pool)
            .await
            .expect("clean wallet queue");

        let base = chrono::Utc::now().timestamp();
        let nonce_a = format!("aa{}", Uuid::new_v4().simple());
        let nonce_b = format!("bb{}", Uuid::new_v4().simple());
        let item_a = sync_item(&nonce_a, "identityA", "scope1", "nullifier1");

        // First batch is queued as pending.
        let batch_a = SyncBatchRequest {
            wallet: wallet.clone(),
            items: vec![item_a],
        };
        let Json(first) = sync_batch(
            State(state.clone()),
            signed_request(&key, base, &batch_a),
            Json(batch_a),
        )
        .await
        .expect("first sync batch");
        assert_eq!(first.accepted.len(), 1);
        assert_eq!(first.accepted[0].status, "pending");
        assert!(first.conflicts.is_empty());

        // Identical replay is accepted as duplicate (replay-protected signature
        // still needs a fresh timestamp).
        let batch_dup = SyncBatchRequest {
            wallet: wallet.clone(),
            items: vec![sync_item(&nonce_a, "identityA", "scope1", "nullifier1")],
        };
        let Json(dup) = sync_batch(
            State(state.clone()),
            signed_request(&key, base + 1, &batch_dup),
            Json(batch_dup),
        )
        .await
        .expect("duplicate sync batch");
        assert_eq!(dup.accepted[0].status, "duplicate");
        assert!(dup.conflicts.is_empty());

        // Same nonce with different content is flagged as conflict and kept.
        let conflict_batch = SyncBatchRequest {
            wallet: wallet.clone(),
            items: vec![sync_item(&nonce_a, "identityA", "scope2", "nullifier1")],
        };
        let Json(nonce_conflict) = sync_batch(
            State(state.clone()),
            signed_request(&key, base + 2, &conflict_batch),
            Json(conflict_batch),
        )
        .await
        .expect("nonce conflict batch");
        assert_eq!(nonce_conflict.accepted.len(), 0);
        assert_eq!(nonce_conflict.conflicts.len(), 1);
        assert_eq!(nonce_conflict.conflicts[0].status, "conflict");

        // Same (domain, scope, nullifier) bound to another identity is flagged.
        let double_batch = SyncBatchRequest {
            wallet: wallet.clone(),
            items: vec![sync_item(&nonce_b, "identityB", "scope1", "nullifier1")],
        };
        let Json(double_conflict) = sync_batch(
            State(state.clone()),
            signed_request(&key, base + 3, &double_batch),
            Json(double_batch),
        )
        .await
        .expect("double-enrollment batch");
        assert_eq!(double_conflict.accepted.len(), 0);
        assert_eq!(double_conflict.conflicts.len(), 1);
        assert!(
            double_conflict.conflicts[0]
                .conflict_reason
                .as_deref()
                .unwrap_or("")
                .contains("double-enrollment")
        );

        // Cross-wallet double-enrollment is also detected (a different wallet
        // cannot bind the same scoped nullifier to another identity).
        let key_b = SigningKey::from_bytes(&[93u8; 32]);
        let wallet_b = bs58::encode(key_b.verifying_key().as_bytes()).into_string();
        sqlx::query("DELETE FROM offline_sync_queue WHERE wallet = $1")
            .bind(&wallet_b)
            .execute(&pool)
            .await
            .expect("clean second wallet queue");
        let nonce_cross = format!("dd{}", Uuid::new_v4().simple());
        let cross_batch = SyncBatchRequest {
            wallet: wallet_b.clone(),
            items: vec![sync_item(&nonce_cross, "identityB", "scope1", "nullifier1")],
        };
        let Json(cross_conflict) = sync_batch(
            State(state.clone()),
            signed_request(&key_b, base + 3, &cross_batch),
            Json(cross_batch),
        )
        .await
        .expect("cross-wallet double-enrollment batch");
        assert_eq!(cross_conflict.accepted.len(), 0);
        assert_eq!(cross_conflict.conflicts.len(), 1);
        assert!(
            cross_conflict.conflicts[0]
                .conflict_reason
                .as_deref()
                .unwrap_or("")
                .contains("double-enrollment")
        );
        let Json(rows_b) =
            list_sync_items(State(state.clone()), axum::extract::Path(wallet_b.clone()))
                .await
                .expect("list second wallet rows");
        assert_eq!(rows_b.len(), 1);
        assert_eq!(rows_b[0].status, "conflict");
        assert_eq!(rows_b[0].payload["identity"], "identityB");

        // A different scope isolates the same nullifier for identity B.
        let nonce_c = format!("cc{}", Uuid::new_v4().simple());
        let isolated_batch = SyncBatchRequest {
            wallet: wallet.clone(),
            items: vec![sync_item(&nonce_c, "identityB", "scope2", "nullifier1")],
        };
        let Json(isolated) = sync_batch(
            State(state.clone()),
            signed_request(&key, base + 4, &isolated_batch),
            Json(isolated_batch),
        )
        .await
        .expect("isolated scope batch");
        assert_eq!(isolated.accepted.len(), 1);
        assert_eq!(isolated.accepted[0].status, "pending");

        // Wrong signer for the claimed wallet is rejected.
        let other = SigningKey::from_bytes(&[92u8; 32]);
        let bad_batch = SyncBatchRequest {
            wallet: wallet.clone(),
            items: vec![sync_item(&nonce_a, "identityA", "scope1", "nullifier1")],
        };
        let unauthorized = sync_batch(
            State(state.clone()),
            signed_request(&other, base + 5, &bad_batch),
            Json(bad_batch),
        )
        .await;
        assert!(
            unauthorized.is_err(),
            "non-wallet signature must be rejected"
        );

        // Append-only: all four rows remain (pending, conflict, conflict, pending).
        let Json(rows) = list_sync_items(State(state), axum::extract::Path(wallet.clone()))
            .await
            .expect("list sync rows");
        assert_eq!(rows.len(), 4);
        assert_eq!(rows.iter().filter(|r| r.status == "pending").count(), 2);
        assert_eq!(rows.iter().filter(|r| r.status == "conflict").count(), 2);
        assert!(rows.iter().any(|r| r.nonce_hex == nonce_a
            && r.conflict_reason.as_deref() == Some("nonce content mismatch")));
        assert!(rows.iter().any(|r| {
            r.nonce_hex == nonce_b
                && r.conflict_reason
                    .as_deref()
                    .unwrap_or("")
                    .contains("double-enrollment")
        }));

        sqlx::query("DELETE FROM offline_sync_queue WHERE wallet = $1")
            .bind(&wallet)
            .execute(&pool)
            .await
            .expect("cleanup wallet queue");
        sqlx::query("DELETE FROM offline_sync_queue WHERE wallet = $1")
            .bind(&wallet_b)
            .execute(&pool)
            .await
            .expect("cleanup second wallet queue");
    }
}
