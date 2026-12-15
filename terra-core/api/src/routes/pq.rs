//! SLH-DSA root-of-trust API (RFC-016 Phase 3).
//!
//!   POST /pq/root/checkpoints         verify + store an SLH-DSA checkpoint
//!   GET  /pq/root/checkpoints         list checkpoints (newest epoch first)
//!   GET  /pq/root/checkpoints/latest  latest checkpoint summary
//!   GET  /pq/root/checkpoints/{id}    full checkpoint (includes signature)
//!   GET  /pq/root/status              configured root keys + latest summary
//!   POST /pq/root/keyset              compute the 32-byte PQ keyset root
//!   POST /pq/root/anchor-instruction   build the on-chain PqRootAnchor tx
//!
//! Checkpoints are authorized by the checkpoint body signature itself. No
//! Ed25519/PQ request header is accepted as a substitute for the SLH-DSA root
//! signature: the root key is the trust anchor.

use axum::extract::{Path, Query, State};
use axum::routing::{get, post};
use axum::{Json, Router};
use once_cell::sync::Lazy;
use serde::{Deserialize, Serialize};
use std::sync::Mutex;

use crate::error::AppError;
use crate::pq_root::{
    CheckpointRow, CheckpointSummary, KeysetEntryInput, KeysetRootResponse,
    RootCheckpointSubmission,
};
use crate::state::AppState;
use terra_crypto::{AlgorithmId, AlgorithmRegistry};

/// Global rate limit on checkpoint submission (expensive SLH-DSA verify).
static PQ_SUBMIT_TIMES: Lazy<Mutex<Vec<i64>>> = Lazy::new(|| Mutex::new(Vec::new()));

/// Maximum checkpoint submissions per 60-second window.
const PQ_SUBMIT_RATE_LIMIT_MAX: usize = 5;

fn rate_limit_allows(times: &mut Vec<i64>, now: i64) -> bool {
    times.retain(|&t| now - t < 60);
    if times.len() >= PQ_SUBMIT_RATE_LIMIT_MAX {
        return false;
    }
    times.push(now);
    true
}

fn check_pq_submit_rate_limit() -> bool {
    let now = chrono::Utc::now().timestamp();
    let mut times = PQ_SUBMIT_TIMES.lock().unwrap_or_else(|e| e.into_inner());
    rate_limit_allows(&mut times, now)
}

pub fn router() -> Router<AppState> {
    Router::new()
        .route("/root/checkpoints", post(submit).get(list))
        .route("/root/checkpoints/latest", get(latest))
        .route("/root/checkpoints/{id}", get(get_one))
        .route("/root/status", get(status))
        .route("/root/keyset", post(keyset_root))
        .route("/root/anchor-instruction", post(anchor_instruction))
}

#[derive(Debug, Serialize)]
pub struct SubmitResponse {
    pub accepted: bool,
    pub checkpoint: CheckpointSummary,
    /// The signed bytes digest; safe to publish and cheap to compare.
    pub message_digest: String,
}

async fn submit(
    State(state): State<AppState>,
    Json(submission): Json<RootCheckpointSubmission>,
) -> Result<(axum::http::StatusCode, Json<SubmitResponse>), AppError> {
    if !check_pq_submit_rate_limit() {
        return Err(AppError::too_many_requests(
            "checkpoint submission rate limit exceeded",
        ));
    }
    let checkpoint = crate::pq_root::submit_checkpoint(
        &state.pool,
        state.api_slh_dsa_authority.as_ref(),
        state.api_root_ml_dsa_authority.as_ref(),
        &submission,
    )
    .await?;
    let digest = checkpoint.message_digest.clone();
    Ok((
        axum::http::StatusCode::CREATED,
        Json(SubmitResponse {
            accepted: true,
            checkpoint,
            message_digest: digest,
        }),
    ))
}

#[derive(Debug, Deserialize)]
pub struct ListParams {
    #[serde(default = "default_limit")]
    pub limit: i64,
}

fn default_limit() -> i64 {
    50
}

async fn list(
    State(state): State<AppState>,
    Query(params): Query<ListParams>,
) -> Result<Json<Vec<CheckpointSummary>>, AppError> {
    Ok(Json(
        crate::pq_root::list_checkpoints(&state.pool, params.limit).await?,
    ))
}

async fn latest(
    State(state): State<AppState>,
) -> Result<Json<Option<CheckpointSummary>>, AppError> {
    Ok(Json(crate::pq_root::latest_checkpoint(&state.pool).await?))
}

async fn get_one(
    State(state): State<AppState>,
    Path(id): Path<i64>,
) -> Result<Json<CheckpointRow>, AppError> {
    crate::pq_root::get_checkpoint(&state.pool, id)
        .await?
        .map(Json)
        .ok_or_else(|| AppError::not_found("root-of-trust checkpoint not found"))
}

const WORLD_REGISTRY_PROGRAM_ID: &str = "GaEDbktvpZ3qiqp4PmFgHwDSa6JsFfVjXFqNb2nTbage";
const SYSTEM_PROGRAM_ID: &str = "11111111111111111111111111111111";

#[derive(Debug, Deserialize)]
pub struct AnchorInstructionRequest {
    /// Base58 `WorldRegistry` admin wallet that will sign the publication.
    pub admin: String,
}

#[derive(Debug, Serialize)]
pub struct AnchorInstructionResponse {
    pub program_id: String,
    pub instruction: String,
    pub accounts: AnchorInstructionAccounts,
    pub args: AnchorInstructionArgs,
    pub anchored_epoch: i64,
    pub anchored_root: String,
    pub note: String,
}

#[derive(Debug, Serialize)]
pub struct AnchorInstructionAccounts {
    pub pq_root_anchor: String,
    pub world_registry: String,
    pub admin: String,
    pub system_program: String,
}

#[derive(Debug, Serialize)]
pub struct AnchorInstructionArgs {
    pub keyset_epoch: u64,
    pub keyset_root: [u8; 32],
}

/// Build the unsigned `publish_pq_root_anchor` instruction for the latest
/// verified Option B checkpoint. Deterministic and side-effect free; the
/// admin's transaction signature is what actually publishes it.
async fn anchor_instruction(
    State(state): State<AppState>,
    Json(payload): Json<AnchorInstructionRequest>,
) -> Result<Json<AnchorInstructionResponse>, AppError> {
    let admin_bytes = bs58::decode(&payload.admin)
        .into_vec()
        .map_err(|_| AppError::bad_request("admin must be a base58 pubkey"))?;
    if admin_bytes.len() != 32 {
        return Err(AppError::bad_request("admin must be 32 bytes"));
    }
    let latest = crate::pq_root::latest_checkpoint(&state.pool)
        .await?
        .ok_or_else(|| AppError::not_found("no root-of-trust checkpoint has been stored"))?;
    if !latest.dual_signed {
        return Err(AppError::conflict(
            "latest checkpoint is not dual-signed (ML-DSA-87 + SLH-DSA); \
             publish it only after the Option B ceremony",
        ));
    }
    let root_bytes = hex::decode(&latest.keyset_root)
        .map_err(|_| AppError::internal("stored keyset root is not hex"))?;
    let mut keyset_root = [0u8; 32];
    if root_bytes.len() != 32 {
        return Err(AppError::internal("stored keyset root is not 32 bytes"));
    }
    keyset_root.copy_from_slice(&root_bytes);
    let keyset_epoch = u64::try_from(latest.keyset_epoch)
        .map_err(|_| AppError::internal("stored epoch is negative"))?;

    let program = WORLD_REGISTRY_PROGRAM_ID
        .parse::<solana_sdk::pubkey::Pubkey>()
        .map_err(|_| AppError::internal("registry program id is invalid"))?;
    let (anchor_pda, _) =
        solana_sdk::pubkey::Pubkey::find_program_address(&[b"pq_root_anchor"], &program);
    let (world_pda, _) =
        solana_sdk::pubkey::Pubkey::find_program_address(&[b"world_registry"], &program);

    Ok(Json(AnchorInstructionResponse {
        program_id: WORLD_REGISTRY_PROGRAM_ID.to_string(),
        instruction: "publish_pq_root_anchor".to_string(),
        accounts: AnchorInstructionAccounts {
            pq_root_anchor: anchor_pda.to_string(),
            world_registry: world_pda.to_string(),
            admin: payload.admin,
            system_program: SYSTEM_PROGRAM_ID.to_string(),
        },
        args: AnchorInstructionArgs {
            keyset_epoch,
            keyset_root,
        },
        anchored_epoch: latest.keyset_epoch,
        anchored_root: latest.keyset_root,
        note: "Publishing is admin-only and requires keyset_epoch to increase; only the 32-byte root and epoch go on chain.".to_string(),
    }))
}

#[derive(Debug, Serialize)]
pub struct PqStatus {
    /// SLH-DSA-SHA2-256s authority configured.
    pub configured: bool,
    /// ML-DSA-87 authority configured; when set, dual signatures are required.
    pub ml_dsa_configured: bool,
    /// True once at least one dual-signed checkpoint is stored.
    pub dual_signed_available: bool,
    pub algorithm: &'static str,
    pub algorithm_id: u8,
    pub nist_level: Option<u8>,
    pub public_key_bytes: Option<usize>,
    pub signature_bytes: Option<usize>,
    pub checkpoint_count: i64,
    pub latest: Option<CheckpointSummary>,
    pub note: &'static str,
}

async fn status(State(state): State<AppState>) -> Result<Json<PqStatus>, AppError> {
    let descriptor = AlgorithmRegistry::descriptor(AlgorithmId::SLH_DSA_SHA2_256S)
        .map_err(|_| AppError::internal("SLH-DSA-SHA2-256S missing from algorithm registry"))?;
    let checkpoint_count: i64 = sqlx::query_scalar("SELECT COUNT(*) FROM pq_root_checkpoints")
        .fetch_one(&state.pool)
        .await?;
    let latest = crate::pq_root::latest_checkpoint(&state.pool).await?;
    let dual_signed_available: bool =
        sqlx::query_scalar("SELECT EXISTS (SELECT 1 FROM pq_root_checkpoints WHERE dual_signed)")
            .fetch_one(&state.pool)
            .await?;
    Ok(Json(PqStatus {
        configured: state.api_slh_dsa_authority.is_some(),
        ml_dsa_configured: state.api_root_ml_dsa_authority.is_some(),
        dual_signed_available,
        algorithm: descriptor.name,
        algorithm_id: descriptor.id.get(),
        nist_level: descriptor.nist_level,
        public_key_bytes: descriptor.public_key_len,
        signature_bytes: descriptor.signature_len,
        checkpoint_count,
        latest,
        note: "ADR-030 Option B: checkpoints verify under SLH-DSA-SHA2-256s; when API_ROOT_ML_DSA_AUTHORITY_PUBKEY is set they must also verify under ML-DSA-87. Only the 32-byte keyset root and message digest need to be published.",
    }))
}

async fn keyset_root(
    Json(entries): Json<Vec<KeysetEntryInput>>,
) -> Result<Json<KeysetRootResponse>, AppError> {
    Ok(Json(crate::pq_root::compute_keyset_root(&entries)?))
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::sync::Arc;

    fn test_state(pool: sqlx::PgPool) -> AppState {
        use crate::auth::ApiAuthority;
        use crate::storage::StorageBackend;
        AppState {
            pool,
            geo: None,
            api_authority: ApiAuthority(None),
            api_pq_authority: None,
            api_slh_dsa_authority: None,
            api_root_ml_dsa_authority: None,
            vrf_oracle_pubkey: None,
            storage: Arc::new(StorageBackend::Local {
                root: std::env::temp_dir().join(format!("terra-pq-{}", uuid::Uuid::new_v4())),
            }),
            zk: None,
        }
    }

    #[tokio::test]
    async fn anchor_instruction_builds_pdas_from_dual_signed_checkpoint() {
        let Ok(database_url) = std::env::var("DATABASE_URL") else {
            eprintln!("skipping DB-backed anchor test: DATABASE_URL is not set");
            return;
        };
        let pool = sqlx::PgPool::connect(&database_url)
            .await
            .expect("connect test database");
        let mut state = test_state(pool.clone());
        state.api_slh_dsa_authority = Some(vec![0u8; 64]);
        state.api_root_ml_dsa_authority = Some(vec![0u8; 2592]);

        let root = [0x33u8; 32];
        let epoch: i64 = 7;
        let digest = hex::encode([0x44u8; 32]);
        sqlx::query(
            "INSERT INTO pq_root_checkpoints
                (keyset_root, keyset_epoch, authorizes, payload, message_digest,
                 signature, public_key, ml_dsa_signature, ml_dsa_public_key,
                 dual_signed, algorithm, issued_at)
             VALUES ($1, $2, 'privacy_state_epoch', '{}', $3, '00', '00', '00', '00',
                     TRUE, 'dual', now())",
        )
        .bind(hex::encode(root))
        .bind(epoch)
        .bind(&digest)
        .execute(&pool)
        .await
        .expect("seed dual-signed checkpoint");

        let admin = bs58::encode([0x55u8; 32]).into_string();
        let Json(response) = anchor_instruction(
            State(state),
            Json(AnchorInstructionRequest {
                admin: admin.clone(),
            }),
        )
        .await
        .expect("build anchor instruction");
        assert_eq!(response.instruction, "publish_pq_root_anchor");
        assert_eq!(response.args.keyset_epoch, 7);
        assert_eq!(response.args.keyset_root, root);
        assert_eq!(response.anchored_root, hex::encode(root));
        assert_eq!(
            response.accounts.pq_root_anchor,
            solana_sdk::pubkey::Pubkey::find_program_address(
                &[b"pq_root_anchor"],
                &WORLD_REGISTRY_PROGRAM_ID.parse().unwrap()
            )
            .0
            .to_string()
        );

        // A single-signed checkpoint cannot be anchored as Option B.
        sqlx::query("UPDATE pq_root_checkpoints SET dual_signed = FALSE WHERE message_digest = $1")
            .bind(&digest)
            .execute(&pool)
            .await
            .expect("flip dual flag");
        let error = anchor_instruction(
            State(test_state(pool.clone())),
            Json(AnchorInstructionRequest { admin }),
        )
        .await
        .unwrap_err();
        assert!(matches!(error, AppError::Conflict(_)));

        sqlx::query("DELETE FROM pq_root_checkpoints WHERE message_digest = $1")
            .bind(&digest)
            .execute(&pool)
            .await
            .expect("clean up checkpoint");
    }

    #[test]
    fn pq_submit_rate_limit_allows_max_then_blocks_until_window_expires() {
        let mut times = Vec::new();
        for _ in 0..PQ_SUBMIT_RATE_LIMIT_MAX {
            assert!(rate_limit_allows(&mut times, 1_000));
        }
        assert!(!rate_limit_allows(&mut times, 1_000));
        assert!(!rate_limit_allows(&mut times, 1_059));
        assert!(rate_limit_allows(&mut times, 1_060));
    }
}
