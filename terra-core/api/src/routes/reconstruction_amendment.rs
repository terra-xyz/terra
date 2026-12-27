//! Reconstruction amendment routes (RFC-015 amendment, Chapter 11 §11.9/§11.10).
//!
//! CAD/BIM ingestion + scoped change sets + preserved conflicts,
//! uncertainty-to-capture tasking, and cost-aware compute-market records
//! (offers, tasks, quotes, receipts, processing-key dedup, incremental scope,
//! benchmarks). Mounted under `/api/v1/reconstruction`.

use std::collections::HashMap;

use axum::extract::{Path, Query, State};
use axum::http::{HeaderMap, StatusCode};
use axum::routing::{get, post};
use axum::{Json, Router};
use serde::{Deserialize, Serialize};
use serde_json::{Value, json};
use uuid::Uuid;

use crate::auth::SignedRequest;
use crate::error::AppError;
use crate::routes::components::{
    ComponentRow, insert_prepared_component, prepare_component_package, resolve_package_id,
};
use crate::state::AppState;

use terra_geo::cad_bim::{
    CadSourceSubmission, ChangeOutcome, ComponentChangeSet, apply_component_change_with_context,
    build_cad_package,
};
use terra_geo::capture_tasking::plan_capture_tasks;
use terra_geo::compute_market::{
    BenchmarkReport, ProviderOffer, ReconstructionTask, ResourceQuote, ResourceReceipt,
    ResourceUsage, TaskBudget, TaskRequirements, dedup_key, finalize_benchmark, finalize_receipt,
    incremental_scope, select_task_offer,
};

pub fn router() -> Router<AppState> {
    Router::new()
        // CAD/BIM ingestion + change sets + conflicts
        .route("/cad/submissions", post(submit_cad_source))
        .route("/cad/sources", get(list_cad_sources))
        .route(
            "/cad/change-sets",
            post(submit_change_set).get(list_change_sets),
        )
        .route("/cad/conflicts", get(list_conflicts))
        .route("/cad/conflicts/{id}/resolve", post(resolve_conflict))
        // Compute market
        .route("/compute/offers", post(create_offer).get(list_offers))
        .route("/compute/tasks", post(create_task).get(list_tasks))
        .route("/compute/tasks/{id}/select", post(select_offer_for_task))
        .route("/compute/quotes/{quote_id}/receipts", post(create_receipt))
        .route("/compute/dedup", post(dedup_lookup))
        .route("/compute/incremental", post(incremental_scope_route))
        .route(
            "/compute/benchmarks",
            post(create_benchmark).get(list_benchmarks),
        )
        // Uncertainty-to-capture tasking
        .route("/capture-tasks/plan", post(plan_capture_tasks_route))
        .route("/capture-tasks", get(list_capture_tasks))
}

fn actor(headers: &HeaderMap) -> String {
    headers
        .get("x-wallet")
        .and_then(|v| v.to_str().ok())
        .unwrap_or("authority")
        .to_string()
}

fn signed_wallet(headers: &HeaderMap) -> Option<&str> {
    headers
        .get("x-wallet")
        .and_then(|value| value.to_str().ok())
        .map(str::trim)
        .filter(|value| !value.is_empty())
}

fn verify_signed(
    state: &AppState,
    auth: &SignedRequest,
    headers: &HeaderMap,
    path: &str,
) -> Result<(), AppError> {
    crate::auth::verify_authority_or_wallet_or_pq(
        auth,
        headers,
        state.api_authority.0.as_ref(),
        signed_wallet(headers),
        state.api_pq_authority.as_ref(),
        state.api_slh_dsa_authority.as_ref(),
        "POST",
        path,
    )
}

// ---------------------------------------------------------------------------
// CAD/BIM ingestion
// ---------------------------------------------------------------------------

#[derive(Debug, Deserialize)]
pub struct CadSubmissionRequest {
    #[serde(flatten)]
    pub submission: CadSourceSubmission,
    pub component_id: String,
    pub physical_entity_id: String,
    /// Canonical GeoJSON geometry document produced by the adapter.
    pub geometry: String,
}

#[derive(Debug, Serialize, sqlx::FromRow)]
pub struct CadBimSourceRow {
    pub id: Uuid,
    pub component_package_id: Option<Uuid>,
    pub component_id: String,
    pub physical_entity_id: String,
    pub source_artifact_digest: String,
    pub source_format: String,
    pub source_schema_version: Option<String>,
    pub authoring_tool: String,
    pub authoring_tool_version: String,
    pub units: String,
    pub crs: String,
    pub vertical_ref: Option<String>,
    pub semantic_hierarchy: Value,
    pub semantic_relationships: Value,
    pub conversion_loss: Value,
    pub warnings: Value,
    pub dropped_properties: Value,
    pub author: Option<String>,
    pub adapter_id: String,
    pub adapter_version: String,
    pub conversion_settings: Value,
    pub global_transform: Option<Value>,
    pub base_package_version: Option<String>,
    pub previous_version_id: Option<String>,
    pub submitted_by: Option<String>,
    pub created_at: chrono::DateTime<chrono::Utc>,
}

const CAD_SOURCE_COLUMNS: &str = "id, component_package_id, component_id, \
    physical_entity_id, source_artifact_digest, source_format, source_schema_version, \
    authoring_tool, authoring_tool_version, units, crs, vertical_ref, \
    semantic_hierarchy, semantic_relationships, conversion_loss, warnings, \
    dropped_properties, author, adapter_id, adapter_version, conversion_settings, \
    global_transform, base_package_version, previous_version_id, submitted_by, created_at";

pub async fn submit_cad_source(
    State(state): State<AppState>,
    auth: SignedRequest,
    headers: HeaderMap,
    Json(input): Json<CadSubmissionRequest>,
) -> Result<(StatusCode, Json<(ComponentRow, CadBimSourceRow)>), AppError> {
    verify_signed(
        &state,
        &auth,
        &headers,
        "/api/v1/reconstruction/cad/submissions",
    )?;

    let normalized = input.submission.clone().normalized();
    let geometry_digest = terra_geo::geometry_digest_hex(&input.geometry)
        .map_err(|e| AppError::bad_request(format!("invalid canonical geometry: {e}")))?;
    let package = build_cad_package(
        &normalized,
        &input.geometry,
        geometry_digest,
        input.component_id.clone(),
        input.physical_entity_id.clone(),
    )
    .map_err(|e| AppError::bad_request(e.to_string()))?;

    // Design-only boilerplate: build_cad_package leaves validation_state pending
    // and never claims independent validation. Persist through the standard
    // package path so the content-addressed package_digest is computed once.
    let prepared = prepare_component_package(package, None, Some(&input.geometry))?;
    let package_row = insert_prepared_component(&state, &prepared).await?;

    let source_row = sqlx::query_as::<_, CadBimSourceRow>(&format!(
        "INSERT INTO cad_bim_sources (component_package_id, component_id, \
         physical_entity_id, source_artifact_digest, source_format, \
         source_schema_version, authoring_tool, authoring_tool_version, units, \
         crs, vertical_ref, semantic_hierarchy, semantic_relationships, \
         conversion_loss, warnings, dropped_properties, author, adapter_id, \
         adapter_version, conversion_settings, global_transform, \
         base_package_version, previous_version_id, submitted_by) \
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17,\
                 $18,$19,$20,$21,$22,$23,$24) \
         RETURNING {CAD_SOURCE_COLUMNS}"
    ))
    .bind(package_row.id)
    .bind(&input.component_id)
    .bind(&input.physical_entity_id)
    .bind(&normalized.source_artifact_digest)
    .bind(&normalized.source_format)
    .bind(&normalized.source_schema_version)
    .bind(&normalized.authoring_tool)
    .bind(&normalized.authoring_tool_version)
    .bind(&normalized.units)
    .bind(&normalized.crs)
    .bind(&normalized.vertical_ref)
    .bind(serde_json::to_value(&normalized.semantic_hierarchy).unwrap_or(json!([])))
    .bind(serde_json::to_value(&normalized.semantic_relationships).unwrap_or(json!([])))
    .bind(serde_json::to_value(&normalized.conversion_loss).unwrap_or(json!([])))
    .bind(serde_json::to_value(&normalized.warnings).unwrap_or(json!([])))
    .bind(serde_json::to_value(&normalized.dropped_properties).unwrap_or(json!([])))
    .bind(&normalized.author)
    .bind(&normalized.adapter_id)
    .bind(&normalized.adapter_version)
    .bind(&normalized.conversion_settings)
    .bind(
        normalized
            .global_transform
            .as_ref()
            .and_then(|t| serde_json::to_value(t).ok()),
    )
    .bind(&normalized.base_package_version)
    .bind(&normalized.previous_version_id)
    .bind(Some(actor(&headers)))
    .fetch_one(&state.pool)
    .await
    .map_err(|e| AppError::internal(format!("insert cad source failed: {e}")))?;

    Ok((StatusCode::CREATED, Json((package_row, source_row))))
}

#[derive(Debug, Deserialize)]
pub struct CadSourcesQuery {
    pub component_id: Option<String>,
}

pub async fn list_cad_sources(
    State(state): State<AppState>,
    Query(query): Query<CadSourcesQuery>,
) -> Result<Json<Vec<CadBimSourceRow>>, AppError> {
    let rows = match query.component_id {
        Some(component_id) => {
            sqlx::query_as::<_, CadBimSourceRow>(&format!(
                "SELECT {CAD_SOURCE_COLUMNS} FROM cad_bim_sources \
                 WHERE component_id = $1 ORDER BY created_at DESC LIMIT 100"
            ))
            .bind(component_id)
            .fetch_all(&state.pool)
            .await?
        }
        None => {
            sqlx::query_as::<_, CadBimSourceRow>(&format!(
                "SELECT {CAD_SOURCE_COLUMNS} FROM cad_bim_sources \
                 ORDER BY created_at DESC LIMIT 100"
            ))
            .fetch_all(&state.pool)
            .await?
        }
    };
    Ok(Json(rows))
}

#[derive(Debug, Deserialize)]
pub struct ChangeSetRequest {
    #[serde(flatten)]
    pub change_set: ComponentChangeSet,
    #[serde(default)]
    pub all_components: Vec<String>,
}

#[derive(Debug, Serialize)]
pub struct ChangeSetResponse {
    pub id: Uuid,
    pub outcome: String,
    pub affected_components: Vec<String>,
    pub unchanged_components: Vec<String>,
    pub resolved_version: Option<String>,
    pub current_base_version: String,
    pub conflict_id: Option<Uuid>,
    pub preserved_conflict: Option<Value>,
}

#[derive(Debug, Serialize, sqlx::FromRow)]
pub struct ChangeSetRow {
    pub id: Uuid,
    pub target_asset_id: String,
    pub base_package_version: String,
    pub added: Vec<String>,
    pub changed: Vec<String>,
    pub removed: Vec<String>,
    pub source_artifact_digest: String,
    pub author: Option<String>,
    pub authoring_tool: Option<String>,
    pub authoring_tool_version: Option<String>,
    pub affected_dependencies: Vec<String>,
    pub current_base_version: String,
    pub outcome: String,
    pub affected_components: Vec<String>,
    pub unchanged_components: Vec<String>,
    pub resolved_version: Option<String>,
    pub change_set: Value,
    pub preserved_conflict: Option<Value>,
    pub submitted_by: Option<String>,
    pub created_at: chrono::DateTime<chrono::Utc>,
}

const CHANGE_SET_COLUMNS: &str = "id, target_asset_id, base_package_version, added, \
    changed, removed, source_artifact_digest, author, authoring_tool, \
    authoring_tool_version, affected_dependencies, current_base_version, outcome, \
    affected_components, unchanged_components, resolved_version, change_set, \
    preserved_conflict, submitted_by, created_at";

pub async fn submit_change_set(
    State(state): State<AppState>,
    auth: SignedRequest,
    headers: HeaderMap,
    Json(input): Json<ChangeSetRequest>,
) -> Result<(StatusCode, Json<ChangeSetResponse>), AppError> {
    verify_signed(
        &state,
        &auth,
        &headers,
        "/api/v1/reconstruction/cad/change-sets",
    )?;
    let change = input.change_set;
    if change.target_asset_id.trim().is_empty() {
        return Err(AppError::bad_request("target_asset_id is required"));
    }

    // Current base version comes from the stored target component (if present),
    // otherwise from the latest accepted change set for that target.
    let current_base_version: String = match sqlx::query_scalar::<_, String>(
        "SELECT component_version FROM component_packages WHERE component_id = $1 LIMIT 1",
    )
    .bind(&change.target_asset_id)
    .fetch_optional(&state.pool)
    .await?
    {
        Some(version) => version,
        None => sqlx::query_scalar::<_, String>(
            "SELECT resolved_version FROM component_change_sets \
             WHERE target_asset_id = $1 AND outcome = 'accepted' \
               AND resolved_version IS NOT NULL \
             ORDER BY created_at DESC LIMIT 1",
        )
        .bind(&change.target_asset_id)
        .fetch_optional(&state.pool)
        .await?
        .unwrap_or_else(|| "v1".to_string()),
    };

    let application =
        apply_component_change_with_context(&current_base_version, &input.all_components, &change);

    let outcome = match application.outcome {
        ChangeOutcome::Accepted => "accepted",
        ChangeOutcome::ConflictStaleBase => "conflict_stale_base",
        ChangeOutcome::InvalidChangeSet => {
            let reason = application
                .preserved_conflict
                .as_ref()
                .map(|c| c.reason.clone())
                .unwrap_or_else(|| "invalid change set".into());
            return Err(AppError::bad_request(format!(
                "invalid change set: {reason}"
            )));
        }
    };
    let preserved_value = application
        .preserved_conflict
        .as_ref()
        .map(serde_json::to_value)
        .transpose()
        .map_err(|e| AppError::internal(format!("serialize conflict: {e}")))?;

    let row: (Uuid,) = sqlx::query_as(
        "INSERT INTO component_change_sets (target_asset_id, base_package_version, \
         added, changed, removed, source_artifact_digest, author, authoring_tool, \
         authoring_tool_version, affected_dependencies, current_base_version, \
         outcome, affected_components, unchanged_components, resolved_version, \
         change_set, preserved_conflict, submitted_by) \
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17,$18) \
         RETURNING id",
    )
    .bind(&change.target_asset_id)
    .bind(&change.base_package_version)
    .bind(&change.added)
    .bind(&change.changed)
    .bind(&change.removed)
    .bind(&change.source_artifact_digest)
    .bind(&change.author)
    .bind(&change.authoring_tool)
    .bind(&change.authoring_tool_version)
    .bind(&change.affected_dependencies)
    .bind(&current_base_version)
    .bind(outcome)
    .bind(&application.affected_components)
    .bind(&application.unchanged_components)
    .bind(&application.resolved_version)
    .bind(serde_json::to_value(&change).unwrap_or(Value::Null))
    .bind(&preserved_value)
    .bind(Some(actor(&headers)))
    .fetch_one(&state.pool)
    .await
    .map_err(|e| AppError::internal(format!("insert change set failed: {e}")))?;

    let mut conflict_id = None;
    if let Some(conflict) = &application.preserved_conflict
        && outcome == "conflict_stale_base"
    {
        let cid: (Uuid,) = sqlx::query_as(
            "INSERT INTO component_conflicts (change_set_id, target_asset_id, \
             submitted_against, current_base_version, source_artifact_digest, \
             reason, change_set) VALUES ($1,$2,$3,$4,$5,$6,$7) RETURNING id",
        )
        .bind(row.0)
        .bind(&change.target_asset_id)
        .bind(&conflict.submitted_against)
        .bind(&conflict.current_base_version)
        .bind(&change.source_artifact_digest)
        .bind(&conflict.reason)
        .bind(serde_json::to_value(conflict).unwrap_or(Value::Null))
        .fetch_one(&state.pool)
        .await
        .map_err(|e| AppError::internal(format!("insert conflict failed: {e}")))?;
        conflict_id = Some(cid.0);
    }

    // On acceptance only the target component's version advances; unrelated
    // components are never modified (unchanged_components is explicit).
    if outcome == "accepted"
        && let Some(resolved_version) = &application.resolved_version
    {
        sqlx::query(
            "UPDATE component_packages SET component_version = $1 \
             WHERE component_id = $2",
        )
        .bind(resolved_version)
        .bind(&change.target_asset_id)
        .execute(&state.pool)
        .await
        .map_err(|e| AppError::internal(format!("update target version failed: {e}")))?;
    }

    Ok((
        StatusCode::CREATED,
        Json(ChangeSetResponse {
            id: row.0,
            outcome: outcome.to_string(),
            affected_components: application.affected_components,
            unchanged_components: application.unchanged_components,
            resolved_version: application.resolved_version,
            current_base_version,
            conflict_id,
            preserved_conflict: preserved_value,
        }),
    ))
}

#[derive(Debug, Deserialize)]
pub struct ChangeSetQuery {
    pub target_asset_id: Option<String>,
}

pub async fn list_change_sets(
    State(state): State<AppState>,
    Query(query): Query<ChangeSetQuery>,
) -> Result<Json<Vec<ChangeSetRow>>, AppError> {
    let rows = match query.target_asset_id {
        Some(target_asset_id) => {
            sqlx::query_as::<_, ChangeSetRow>(&format!(
                "SELECT {CHANGE_SET_COLUMNS} FROM component_change_sets \
                 WHERE target_asset_id = $1 ORDER BY created_at DESC LIMIT 100"
            ))
            .bind(target_asset_id)
            .fetch_all(&state.pool)
            .await?
        }
        None => {
            sqlx::query_as::<_, ChangeSetRow>(&format!(
                "SELECT {CHANGE_SET_COLUMNS} FROM component_change_sets \
                 ORDER BY created_at DESC LIMIT 100"
            ))
            .fetch_all(&state.pool)
            .await?
        }
    };
    Ok(Json(rows))
}

#[derive(Debug, Serialize, sqlx::FromRow)]
pub struct ConflictRow {
    pub id: Uuid,
    pub change_set_id: Option<Uuid>,
    pub target_asset_id: String,
    pub submitted_against: String,
    pub current_base_version: String,
    pub source_artifact_digest: String,
    pub reason: String,
    pub change_set: Value,
    pub status: String,
    pub resolved_version: Option<String>,
    pub resolved_by: Option<String>,
    pub created_at: chrono::DateTime<chrono::Utc>,
    pub resolved_at: Option<chrono::DateTime<chrono::Utc>>,
}

const CONFLICT_COLUMNS: &str = "id, change_set_id, target_asset_id, \
    submitted_against, current_base_version, source_artifact_digest, reason, \
    change_set, status, resolved_version, resolved_by, created_at, resolved_at";

#[derive(Debug, Deserialize)]
pub struct ConflictQuery {
    pub status: Option<String>,
    pub target_asset_id: Option<String>,
}

pub async fn list_conflicts(
    State(state): State<AppState>,
    Query(query): Query<ConflictQuery>,
) -> Result<Json<Vec<ConflictRow>>, AppError> {
    let status = query.status.unwrap_or_else(|| "open".to_string());
    let rows = match query.target_asset_id {
        Some(target) => {
            sqlx::query_as::<_, ConflictRow>(&format!(
                "SELECT {CONFLICT_COLUMNS} FROM component_conflicts \
                 WHERE status = $1 AND target_asset_id = $2 \
                 ORDER BY created_at DESC LIMIT 100"
            ))
            .bind(status)
            .bind(target)
            .fetch_all(&state.pool)
            .await?
        }
        None => {
            sqlx::query_as::<_, ConflictRow>(&format!(
                "SELECT {CONFLICT_COLUMNS} FROM component_conflicts \
                 WHERE status = $1 ORDER BY created_at DESC LIMIT 100"
            ))
            .bind(status)
            .fetch_all(&state.pool)
            .await?
        }
    };
    Ok(Json(rows))
}

#[derive(Debug, Deserialize)]
pub struct ResolveConflictRequest {
    #[serde(default)]
    pub status: Option<String>,
    #[serde(default)]
    pub resolved_version: Option<String>,
}

pub async fn resolve_conflict(
    State(state): State<AppState>,
    Path(id): Path<Uuid>,
    auth: SignedRequest,
    headers: HeaderMap,
    Json(input): Json<ResolveConflictRequest>,
) -> Result<Json<ConflictRow>, AppError> {
    verify_signed(
        &state,
        &auth,
        &headers,
        &format!("/api/v1/reconstruction/cad/conflicts/{id}/resolve"),
    )?;
    let status = input.status.unwrap_or_else(|| "resolved".to_string());
    if !matches!(status.as_str(), "resolved" | "dismissed") {
        return Err(AppError::bad_request(
            "conflict resolution status must be resolved or dismissed",
        ));
    }
    let row = sqlx::query_as::<_, ConflictRow>(&format!(
        "UPDATE component_conflicts SET status = $1, resolved_version = $2, \
         resolved_by = $3, resolved_at = now() WHERE id = $4 \
         RETURNING {CONFLICT_COLUMNS}"
    ))
    .bind(&status)
    .bind(&input.resolved_version)
    .bind(actor(&headers))
    .bind(id)
    .fetch_optional(&state.pool)
    .await
    .map_err(|e| AppError::internal(format!("resolve conflict failed: {e}")))?
    .ok_or_else(|| AppError::not_found("conflict not found"))?;
    Ok(Json(row))
}

// ---------------------------------------------------------------------------
// Compute market
// ---------------------------------------------------------------------------

#[derive(Debug, Serialize, sqlx::FromRow)]
pub struct ProviderOfferRow {
    pub id: Uuid,
    pub provider_id: String,
    pub capability_class: String,
    pub capability_classes: Vec<String>,
    pub accepted_task_profile: bool,
    pub privacy_ok: bool,
    pub acceptance_ok: bool,
    pub price: i64,
    pub expected_hours: f64,
    pub risk: f64,
    pub sponsored: bool,
    pub output_profiles: Vec<String>,
    pub privacy_classes: Vec<String>,
    pub data_residency: Option<String>,
    pub active: bool,
    pub created_at: chrono::DateTime<chrono::Utc>,
    pub updated_at: chrono::DateTime<chrono::Utc>,
}

const OFFER_COLUMNS: &str = "id, provider_id, capability_class, capability_classes, \
    accepted_task_profile, privacy_ok, acceptance_ok, price, expected_hours, risk, \
    sponsored, output_profiles, privacy_classes, data_residency, active, created_at, \
    updated_at";

impl ProviderOfferRow {
    fn into_offer(self) -> ProviderOffer {
        ProviderOffer {
            provider_id: self.provider_id,
            capability_class: self.capability_class,
            accepted_task_profile: self.accepted_task_profile,
            privacy_ok: self.privacy_ok,
            acceptance_ok: self.acceptance_ok,
            price: self.price.max(0) as u64,
            expected_hours: self.expected_hours,
            risk: self.risk,
            sponsored: self.sponsored,
            capability_classes: self.capability_classes,
            output_profiles: self.output_profiles,
            privacy_classes: self.privacy_classes,
            data_residency: self.data_residency,
        }
    }
}

pub async fn create_offer(
    State(state): State<AppState>,
    auth: SignedRequest,
    headers: HeaderMap,
    Json(offer): Json<ProviderOffer>,
) -> Result<(StatusCode, Json<ProviderOfferRow>), AppError> {
    verify_signed(
        &state,
        &auth,
        &headers,
        "/api/v1/reconstruction/compute/offers",
    )?;
    if offer.provider_id.trim().is_empty() || offer.capability_class.trim().is_empty() {
        return Err(AppError::bad_request(
            "provider_id and capability_class are required",
        ));
    }
    if !offer.expected_hours.is_finite() || offer.expected_hours <= 0.0 {
        return Err(AppError::bad_request("expected_hours must be > 0"));
    }
    if !offer.risk.is_finite() || !(0.0..=1.0).contains(&offer.risk) {
        return Err(AppError::bad_request("risk must be within [0, 1]"));
    }
    let row = sqlx::query_as::<_, ProviderOfferRow>(&format!(
        "INSERT INTO compute_offers (provider_id, capability_class, \
         capability_classes, accepted_task_profile, privacy_ok, acceptance_ok, \
         price, expected_hours, risk, sponsored, output_profiles, privacy_classes, \
         data_residency) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13) \
         RETURNING {OFFER_COLUMNS}"
    ))
    .bind(&offer.provider_id)
    .bind(&offer.capability_class)
    .bind(&offer.capability_classes)
    .bind(offer.accepted_task_profile)
    .bind(offer.privacy_ok)
    .bind(offer.acceptance_ok)
    .bind(offer.price as i64)
    .bind(offer.expected_hours)
    .bind(offer.risk)
    .bind(offer.sponsored)
    .bind(&offer.output_profiles)
    .bind(&offer.privacy_classes)
    .bind(&offer.data_residency)
    .fetch_one(&state.pool)
    .await
    .map_err(|e| AppError::internal(format!("insert offer failed: {e}")))?;
    Ok((StatusCode::CREATED, Json(row)))
}

#[derive(Debug, Deserialize)]
pub struct OfferQuery {
    pub capability_class: Option<String>,
    pub active_only: Option<bool>,
}

pub async fn list_offers(
    State(state): State<AppState>,
    Query(query): Query<OfferQuery>,
) -> Result<Json<Vec<ProviderOfferRow>>, AppError> {
    let active_only = query.active_only.unwrap_or(true);
    let rows = match query.capability_class {
        Some(class) => {
            sqlx::query_as::<_, ProviderOfferRow>(&format!(
                "SELECT {OFFER_COLUMNS} FROM compute_offers \
                 WHERE capability_class = $1 AND (NOT $2 OR active) \
                 ORDER BY created_at DESC LIMIT 200"
            ))
            .bind(class)
            .bind(active_only)
            .fetch_all(&state.pool)
            .await?
        }
        None => {
            sqlx::query_as::<_, ProviderOfferRow>(&format!(
                "SELECT {OFFER_COLUMNS} FROM compute_offers \
                 WHERE (NOT $1 OR active) ORDER BY created_at DESC LIMIT 200"
            ))
            .bind(active_only)
            .fetch_all(&state.pool)
            .await?
        }
    };
    Ok(Json(rows))
}

#[derive(Debug, Serialize, sqlx::FromRow)]
pub struct TaskRow {
    pub task_id: String,
    pub requirements: Value,
    pub budget: Value,
    pub input_digests: Vec<String>,
    pub processing_manifest_digest: String,
    pub dependencies: Vec<String>,
    pub status: String,
    pub selection: Option<Value>,
    pub created_by: Option<String>,
    pub created_at: chrono::DateTime<chrono::Utc>,
    pub updated_at: chrono::DateTime<chrono::Utc>,
}

const TASK_COLUMNS: &str = "task_id, requirements, budget, input_digests, \
    processing_manifest_digest, dependencies, status, selection, created_by, \
    created_at, updated_at";

pub async fn create_task(
    State(state): State<AppState>,
    auth: SignedRequest,
    headers: HeaderMap,
    Json(mut task): Json<ReconstructionTask>,
) -> Result<(StatusCode, Json<TaskRow>), AppError> {
    verify_signed(
        &state,
        &auth,
        &headers,
        "/api/v1/reconstruction/compute/tasks",
    )?;
    if task.task_id.trim().is_empty() {
        task.task_id = Uuid::new_v4().to_string();
    }
    if task.processing_manifest_digest.trim().is_empty() {
        return Err(AppError::bad_request(
            "processing_manifest_digest is required",
        ));
    }
    if !task.budget.deadline_hours.is_finite() || task.budget.deadline_hours <= 0.0 {
        return Err(AppError::bad_request("deadline_hours must be > 0"));
    }
    if task.requirements.output_profile.trim().is_empty()
        || task.budget.min_quality.trim().is_empty()
    {
        return Err(AppError::bad_request(
            "requirements.output_profile and budget.min_quality are required",
        ));
    }
    let requirements = serde_json::to_value(&task.requirements)
        .map_err(|e| AppError::internal(format!("serialize requirements: {e}")))?;
    let budget = serde_json::to_value(&task.budget)
        .map_err(|e| AppError::internal(format!("serialize budget: {e}")))?;
    let row = sqlx::query_as::<_, TaskRow>(&format!(
        "INSERT INTO reconstruction_tasks (task_id, requirements, budget, \
         input_digests, processing_manifest_digest, dependencies, created_by) \
         VALUES ($1,$2,$3,$4,$5,$6,$7) RETURNING {TASK_COLUMNS}"
    ))
    .bind(&task.task_id)
    .bind(requirements)
    .bind(budget)
    .bind(&task.input_digests)
    .bind(&task.processing_manifest_digest)
    .bind(&task.dependencies)
    .bind(Some(actor(&headers)))
    .fetch_one(&state.pool)
    .await
    .map_err(|e| AppError::internal(format!("insert task failed: {e}")))?;
    Ok((StatusCode::CREATED, Json(row)))
}

#[derive(Debug, Deserialize)]
pub struct TaskQuery {
    pub status: Option<String>,
}

pub async fn list_tasks(
    State(state): State<AppState>,
    Query(query): Query<TaskQuery>,
) -> Result<Json<Vec<TaskRow>>, AppError> {
    let rows = match query.status {
        Some(status) => {
            sqlx::query_as::<_, TaskRow>(&format!(
                "SELECT {TASK_COLUMNS} FROM reconstruction_tasks \
                 WHERE status = $1 ORDER BY created_at DESC LIMIT 100"
            ))
            .bind(status)
            .fetch_all(&state.pool)
            .await?
        }
        None => {
            sqlx::query_as::<_, TaskRow>(&format!(
                "SELECT {TASK_COLUMNS} FROM reconstruction_tasks \
                 ORDER BY created_at DESC LIMIT 100"
            ))
            .fetch_all(&state.pool)
            .await?
        }
    };
    Ok(Json(rows))
}

#[derive(Debug, Serialize)]
pub struct SelectionResponse {
    /// `assigned` | `over_budget` | `no_eligible_offer`
    pub outcome: String,
    pub provider_id: Option<String>,
    pub quote: Option<ResourceQuote>,
}

pub async fn select_offer_for_task(
    State(state): State<AppState>,
    Path(id): Path<String>,
    auth: SignedRequest,
    headers: HeaderMap,
    Json(_): Json<Value>,
) -> Result<Json<SelectionResponse>, AppError> {
    verify_signed(
        &state,
        &auth,
        &headers,
        &format!("/api/v1/reconstruction/compute/tasks/{id}/select"),
    )?;
    let row = sqlx::query_as::<_, TaskRow>(&format!(
        "SELECT {TASK_COLUMNS} FROM reconstruction_tasks WHERE task_id = $1"
    ))
    .bind(&id)
    .fetch_optional(&state.pool)
    .await
    .map_err(|e| AppError::internal(format!("query task failed: {e}")))?
    .ok_or_else(|| AppError::not_found("task not found"))?;

    let requirements: TaskRequirements = serde_json::from_value(row.requirements.clone())
        .map_err(|e| AppError::internal(format!("stored task requirements invalid: {e}")))?;
    let budget: TaskBudget = serde_json::from_value(row.budget.clone())
        .map_err(|e| AppError::internal(format!("stored task budget invalid: {e}")))?;
    let task = ReconstructionTask {
        task_id: row.task_id.clone(),
        requirements,
        budget,
        input_digests: row.input_digests.clone(),
        processing_manifest_digest: row.processing_manifest_digest.clone(),
        dependencies: row.dependencies.clone(),
    };
    let offer_rows = sqlx::query_as::<_, ProviderOfferRow>(&format!(
        "SELECT {OFFER_COLUMNS} FROM compute_offers WHERE active ORDER BY created_at DESC"
    ))
    .fetch_all(&state.pool)
    .await?;
    let offers: Vec<ProviderOffer> = offer_rows
        .into_iter()
        .map(ProviderOfferRow::into_offer)
        .collect();
    let selection = select_task_offer(&task, &offers);
    let outcome = match &selection.outcome {
        terra_geo::compute_market::Outcome::Assigned(_) => "assigned",
        terra_geo::compute_market::Outcome::OverBudget => "over_budget",
        terra_geo::compute_market::Outcome::NoEligibleOffer => "no_eligible_offer",
    };
    let provider_id = match &selection.outcome {
        terra_geo::compute_market::Outcome::Assigned(provider) => Some(provider.clone()),
        _ => None,
    };

    if let Some(quote) = &selection.quote {
        sqlx::query(
            "INSERT INTO resource_quotes (quote_id, task_id, provider_id, \
             capability_class, quoted_cost, max_cost, expected_hours, risk, \
             output_profile, processing_manifest_digest, input_digests, \
             dependencies, sponsored) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13) \
             ON CONFLICT (quote_id) DO NOTHING",
        )
        .bind(&quote.quote_id)
        .bind(&quote.task_id)
        .bind(&quote.provider_id)
        .bind(&quote.capability_class)
        .bind(quote.quoted_cost as i64)
        .bind(quote.max_cost as i64)
        .bind(quote.expected_hours)
        .bind(quote.risk)
        .bind(&quote.output_profile)
        .bind(&quote.processing_manifest_digest)
        .bind(&quote.input_digests)
        .bind(&quote.dependencies)
        .bind(quote.sponsored)
        .execute(&state.pool)
        .await
        .map_err(|e| AppError::internal(format!("insert quote failed: {e}")))?;
    }

    let selection_value = serde_json::to_value(&selection)
        .map_err(|e| AppError::internal(format!("serialize selection: {e}")))?;
    let new_status = if provider_id.is_some() {
        "assigned"
    } else {
        row.status.as_str()
    };
    sqlx::query(
        "UPDATE reconstruction_tasks SET selection = $1, status = $2, \
         updated_at = now() WHERE task_id = $3",
    )
    .bind(selection_value)
    .bind(new_status)
    .bind(&id)
    .execute(&state.pool)
    .await
    .map_err(|e| AppError::internal(format!("update task selection failed: {e}")))?;

    Ok(Json(SelectionResponse {
        outcome: outcome.to_string(),
        provider_id,
        quote: selection.quote,
    }))
}

#[derive(Debug, Deserialize)]
pub struct ReceiptRequest {
    pub actual_cost: u64,
    pub output_digests: Vec<String>,
    pub validation_status: String,
    #[serde(default)]
    pub usage: ResourceUsage,
}

#[derive(Debug, Serialize, sqlx::FromRow)]
pub struct ReceiptRow {
    pub id: Uuid,
    pub quote_id: String,
    pub task_id: String,
    pub provider_id: String,
    pub quoted_cost: i64,
    pub actual_cost: i64,
    pub cpu_time: Option<f64>,
    pub gpu_time: Option<f64>,
    pub npu_time: Option<f64>,
    pub memory_peak: Option<f64>,
    pub storage: Option<f64>,
    pub network: Option<f64>,
    pub completed_stages: Vec<String>,
    pub output_digests: Vec<String>,
    pub processing_manifest_digest: String,
    pub input_digests: Vec<String>,
    pub validation_status: String,
    pub created_at: chrono::DateTime<chrono::Utc>,
}

const QUOTE_COLUMNS: &str = "quote_id, task_id, provider_id, capability_class, \
    quoted_cost, max_cost, expected_hours, risk, output_profile, \
    processing_manifest_digest, input_digests, dependencies, sponsored";

#[derive(Debug, sqlx::FromRow)]
struct QuoteRow {
    quote_id: String,
    task_id: String,
    provider_id: String,
    capability_class: String,
    quoted_cost: i64,
    max_cost: i64,
    expected_hours: f64,
    risk: f64,
    output_profile: String,
    processing_manifest_digest: String,
    input_digests: Vec<String>,
    dependencies: Vec<String>,
    sponsored: bool,
}

impl QuoteRow {
    fn into_quote(self) -> ResourceQuote {
        ResourceQuote {
            quote_id: self.quote_id,
            task_id: self.task_id,
            provider_id: self.provider_id,
            capability_class: self.capability_class,
            quoted_cost: self.quoted_cost.max(0) as u64,
            max_cost: self.max_cost.max(0) as u64,
            expected_hours: self.expected_hours,
            risk: self.risk,
            output_profile: self.output_profile,
            processing_manifest_digest: self.processing_manifest_digest,
            input_digests: self.input_digests,
            dependencies: self.dependencies,
            sponsored: self.sponsored,
        }
    }
}

pub async fn create_receipt(
    State(state): State<AppState>,
    Path(quote_id): Path<String>,
    auth: SignedRequest,
    headers: HeaderMap,
    Json(input): Json<ReceiptRequest>,
) -> Result<(StatusCode, Json<ReceiptRow>), AppError> {
    verify_signed(
        &state,
        &auth,
        &headers,
        &format!("/api/v1/reconstruction/compute/quotes/{quote_id}/receipts"),
    )?;
    let quote_row = sqlx::query_as::<_, QuoteRow>(&format!(
        "SELECT {QUOTE_COLUMNS} FROM resource_quotes WHERE quote_id = $1"
    ))
    .bind(&quote_id)
    .fetch_optional(&state.pool)
    .await
    .map_err(|e| AppError::internal(format!("query quote failed: {e}")))?
    .ok_or_else(|| AppError::not_found("quote not found"))?;
    let quote = quote_row.into_quote();
    let receipt: ResourceReceipt = finalize_receipt(
        &quote,
        input.actual_cost,
        input.output_digests,
        &input.validation_status,
        input.usage,
    )
    .map_err(AppError::bad_request)?;

    let row = sqlx::query_as::<_, ReceiptRow>(
        "INSERT INTO resource_receipts (quote_id, task_id, provider_id, \
         quoted_cost, actual_cost, cpu_time, gpu_time, npu_time, memory_peak, \
         storage, network, completed_stages, output_digests, \
         processing_manifest_digest, input_digests, validation_status) \
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16) \
         RETURNING id, quote_id, task_id, provider_id, quoted_cost, actual_cost, \
         cpu_time, gpu_time, npu_time, memory_peak, storage, network, \
         completed_stages, output_digests, processing_manifest_digest, \
         input_digests, validation_status, created_at",
    )
    .bind(&receipt.quote_id)
    .bind(&receipt.task_id)
    .bind(&receipt.provider_id)
    .bind(receipt.quoted_cost as i64)
    .bind(receipt.actual_cost as i64)
    .bind(receipt.cpu_time)
    .bind(receipt.gpu_time)
    .bind(receipt.npu_time)
    .bind(receipt.memory_peak)
    .bind(receipt.storage)
    .bind(receipt.network)
    .bind(&receipt.completed_stages)
    .bind(&receipt.output_digests)
    .bind(&receipt.processing_manifest_digest)
    .bind(&receipt.input_digests)
    .bind(&receipt.validation_status)
    .fetch_one(&state.pool)
    .await
    .map_err(|e| AppError::internal(format!("insert receipt failed: {e}")))?;
    Ok((StatusCode::CREATED, Json(row)))
}

#[derive(Debug, Deserialize)]
pub struct DedupRequest {
    pub input_digests: Vec<String>,
    pub processing_manifest_digest: String,
    #[serde(default)]
    pub dependencies: Vec<String>,
    pub output_digest: String,
}

#[derive(Debug, Serialize)]
pub struct DedupResponse {
    pub processing_key: String,
    pub output_digest: String,
    pub reused: bool,
}

pub async fn dedup_lookup(
    State(state): State<AppState>,
    auth: SignedRequest,
    headers: HeaderMap,
    Json(input): Json<DedupRequest>,
) -> Result<Json<DedupResponse>, AppError> {
    verify_signed(
        &state,
        &auth,
        &headers,
        "/api/v1/reconstruction/compute/dedup",
    )?;
    if input.processing_manifest_digest.trim().is_empty() || input.output_digest.trim().is_empty() {
        return Err(AppError::bad_request(
            "processing_manifest_digest and output_digest are required",
        ));
    }
    let key = dedup_key(
        &input.input_digests,
        &input.processing_manifest_digest,
        &input.dependencies,
    );
    let existing: Option<(String,)> =
        sqlx::query_as("SELECT output_digest FROM reconstruction_dedup WHERE processing_key = $1")
            .bind(&key)
            .fetch_optional(&state.pool)
            .await
            .map_err(|e| AppError::internal(format!("dedup lookup failed: {e}")))?;
    if let Some((output_digest,)) = existing {
        sqlx::query(
            "UPDATE reconstruction_dedup SET last_reused_at = now() WHERE processing_key = $1",
        )
        .bind(&key)
        .execute(&state.pool)
        .await
        .map_err(|e| AppError::internal(format!("dedup touch failed: {e}")))?;
        return Ok(Json(DedupResponse {
            processing_key: key,
            output_digest,
            reused: true,
        }));
    }

    let inserted = sqlx::query(
        "INSERT INTO reconstruction_dedup (processing_key, input_digests, \
         processing_manifest_digest, dependencies, output_digest) \
         VALUES ($1,$2,$3,$4,$5) ON CONFLICT (processing_key) DO NOTHING",
    )
    .bind(&key)
    .bind(&input.input_digests)
    .bind(&input.processing_manifest_digest)
    .bind(&input.dependencies)
    .bind(&input.output_digest)
    .execute(&state.pool)
    .await
    .map_err(|e| AppError::internal(format!("dedup insert failed: {e}")))?;
    if inserted.rows_affected() == 1 {
        return Ok(Json(DedupResponse {
            processing_key: key,
            output_digest: input.output_digest,
            reused: false,
        }));
    }
    let (output_digest,): (String,) =
        sqlx::query_as("SELECT output_digest FROM reconstruction_dedup WHERE processing_key = $1")
            .bind(&key)
            .fetch_one(&state.pool)
            .await
            .map_err(|e| AppError::internal(format!("dedup race fetch failed: {e}")))?;
    Ok(Json(DedupResponse {
        processing_key: key,
        output_digest,
        reused: true,
    }))
}

#[derive(Debug, Deserialize)]
pub struct IncrementalRequest {
    pub changed: Vec<String>,
    #[serde(default)]
    pub dependencies: HashMap<String, Vec<String>>,
    pub all_components: Vec<String>,
}

#[derive(Debug, Serialize)]
pub struct IncrementalResponse {
    pub recompute: Vec<String>,
    pub unaffected: Vec<String>,
}

pub async fn incremental_scope_route(
    State(state): State<AppState>,
    auth: SignedRequest,
    headers: HeaderMap,
    Json(input): Json<IncrementalRequest>,
) -> Result<Json<IncrementalResponse>, AppError> {
    verify_signed(
        &state,
        &auth,
        &headers,
        "/api/v1/reconstruction/compute/incremental",
    )?;
    let recompute = incremental_scope(&input.changed, &input.dependencies, &input.all_components);
    let unaffected: Vec<String> = input
        .all_components
        .iter()
        .filter(|component| !recompute.contains(component))
        .cloned()
        .collect();
    Ok(Json(IncrementalResponse {
        recompute,
        unaffected,
    }))
}

#[derive(Debug, Deserialize)]
pub struct BenchmarkRequest {
    #[serde(flatten)]
    pub report: BenchmarkReport,
    #[serde(default)]
    pub provider_id: Option<String>,
}

#[derive(Debug, Serialize)]
pub struct BenchmarkResponse {
    pub id: Uuid,
    pub provider_id: Option<String>,
    pub report: BenchmarkReport,
    pub created_at: chrono::DateTime<chrono::Utc>,
}

pub async fn create_benchmark(
    State(state): State<AppState>,
    auth: SignedRequest,
    headers: HeaderMap,
    Json(input): Json<BenchmarkRequest>,
) -> Result<(StatusCode, Json<BenchmarkResponse>), AppError> {
    verify_signed(
        &state,
        &auth,
        &headers,
        "/api/v1/reconstruction/compute/benchmarks",
    )?;
    if input.report.dataset.trim().is_empty()
        || input.report.engine.trim().is_empty()
        || input.report.engine_version.trim().is_empty()
        || input.report.hardware_class.trim().is_empty()
    {
        return Err(AppError::bad_request(
            "dataset, engine, engine_version and hardware_class are required",
        ));
    }
    let finalized = finalize_benchmark(input.report);
    let report_value = serde_json::to_value(&finalized)
        .map_err(|e| AppError::internal(format!("serialize benchmark: {e}")))?;
    let inserted: (Uuid, chrono::DateTime<chrono::Utc>) = sqlx::query_as(
        "INSERT INTO processing_benchmarks (dataset, engine, engine_version, \
         hardware_class, provider_id, provider_price, total_cost, accepted, \
         cost_per_accepted, validation_status, output_profile, quality_metrics, \
         report) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13) \
         RETURNING id, created_at",
    )
    .bind(&finalized.dataset)
    .bind(&finalized.engine)
    .bind(&finalized.engine_version)
    .bind(&finalized.hardware_class)
    .bind(&input.provider_id)
    .bind(finalized.provider_price as i64)
    .bind(finalized.total_cost as i64)
    .bind(finalized.accepted)
    .bind(finalized.cost_per_accepted.map(|v| v as i64))
    .bind(&finalized.validation_status)
    .bind(&finalized.output_profile)
    .bind(&finalized.quality_metrics)
    .bind(report_value)
    .fetch_one(&state.pool)
    .await
    .map_err(|e| AppError::internal(format!("insert benchmark failed: {e}")))?;
    Ok((
        StatusCode::CREATED,
        Json(BenchmarkResponse {
            id: inserted.0,
            provider_id: input.provider_id,
            report: finalized,
            created_at: inserted.1,
        }),
    ))
}

#[derive(Debug, Deserialize)]
pub struct BenchmarkQuery {
    pub engine: Option<String>,
    pub hardware_class: Option<String>,
}

#[derive(Debug, sqlx::FromRow)]
struct BenchmarkRow {
    id: Uuid,
    provider_id: Option<String>,
    report: Value,
    created_at: chrono::DateTime<chrono::Utc>,
}

pub async fn list_benchmarks(
    State(state): State<AppState>,
    Query(query): Query<BenchmarkQuery>,
) -> Result<Json<Vec<BenchmarkResponse>>, AppError> {
    let rows = match (&query.engine, &query.hardware_class) {
        (Some(engine), Some(hardware)) => {
            sqlx::query_as::<_, BenchmarkRow>(
                "SELECT id, provider_id, report, created_at FROM processing_benchmarks \
                 WHERE engine = $1 AND hardware_class = $2 ORDER BY created_at DESC LIMIT 100",
            )
            .bind(engine)
            .bind(hardware)
            .fetch_all(&state.pool)
            .await?
        }
        (Some(engine), None) => {
            sqlx::query_as::<_, BenchmarkRow>(
                "SELECT id, provider_id, report, created_at FROM processing_benchmarks \
                 WHERE engine = $1 ORDER BY created_at DESC LIMIT 100",
            )
            .bind(engine)
            .fetch_all(&state.pool)
            .await?
        }
        (None, Some(hardware)) => {
            sqlx::query_as::<_, BenchmarkRow>(
                "SELECT id, provider_id, report, created_at FROM processing_benchmarks \
                 WHERE hardware_class = $1 ORDER BY created_at DESC LIMIT 100",
            )
            .bind(hardware)
            .fetch_all(&state.pool)
            .await?
        }
        (None, None) => {
            sqlx::query_as::<_, BenchmarkRow>(
                "SELECT id, provider_id, report, created_at FROM processing_benchmarks \
                 ORDER BY created_at DESC LIMIT 100",
            )
            .fetch_all(&state.pool)
            .await?
        }
    };
    let mut out = Vec::with_capacity(rows.len());
    for row in rows {
        let report: BenchmarkReport = serde_json::from_value(row.report)
            .map_err(|e| AppError::internal(format!("stored benchmark report invalid: {e}")))?;
        out.push(BenchmarkResponse {
            id: row.id,
            provider_id: row.provider_id,
            report,
            created_at: row.created_at,
        });
    }
    Ok(Json(out))
}

// ---------------------------------------------------------------------------
// Capture tasking
// ---------------------------------------------------------------------------

#[derive(Debug, Deserialize)]
pub struct PlanCaptureTasksRequest {
    #[serde(default)]
    pub support_map: Option<Value>,
    #[serde(default)]
    pub source_package_id: Option<String>,
    #[serde(default)]
    pub source_component_id: Option<String>,
    pub tolerance_profile_ref: String,
}

#[derive(Debug, Serialize, sqlx::FromRow)]
pub struct CaptureTaskRow {
    pub id: Uuid,
    pub task_id: String,
    pub source_package_id: Option<Uuid>,
    pub source_component_id: Option<String>,
    pub region_id: String,
    pub priority: i16,
    pub reason: String,
    pub current_status: String,
    pub current_provenance: String,
    pub target_profile: String,
    pub required_uncertainty_m: Option<f64>,
    pub recommended_actions: Value,
    pub acceptance_criteria: Value,
    pub status: String,
    pub created_by: Option<String>,
    pub created_at: chrono::DateTime<chrono::Utc>,
    pub updated_at: chrono::DateTime<chrono::Utc>,
}

const CAPTURE_TASK_COLUMNS: &str = "id, task_id, source_package_id, \
    source_component_id, region_id, priority, reason, current_status, \
    current_provenance, target_profile, required_uncertainty_m, \
    recommended_actions, acceptance_criteria, status, created_by, created_at, \
    updated_at";

pub async fn plan_capture_tasks_route(
    State(state): State<AppState>,
    auth: SignedRequest,
    headers: HeaderMap,
    Json(input): Json<PlanCaptureTasksRequest>,
) -> Result<(StatusCode, Json<Vec<CaptureTaskRow>>), AppError> {
    verify_signed(
        &state,
        &auth,
        &headers,
        "/api/v1/reconstruction/capture-tasks/plan",
    )?;

    let mut source_package_id: Option<Uuid> = None;
    let mut source_component_id = input.source_component_id.clone();
    let support_map = match input.support_map {
        Some(map) => map,
        None => {
            let Some(package_ref) = input.source_package_id.as_deref() else {
                return Err(AppError::bad_request(
                    "support_map or source_package_id is required",
                ));
            };
            let package_id = resolve_package_id(&state, package_ref).await?;
            let row: (Option<Value>, String) = sqlx::query_as(
                "SELECT evidence_support_map, component_id FROM component_packages WHERE id = $1",
            )
            .bind(package_id)
            .fetch_one(&state.pool)
            .await
            .map_err(|e| AppError::internal(format!("query source package failed: {e}")))?;
            source_package_id = Some(package_id);
            if source_component_id.is_none() {
                source_component_id = Some(row.1);
            }
            row.0.ok_or_else(|| {
                AppError::bad_request("source package has no evidence_support_map")
            })?
        }
    };

    let tasks = plan_capture_tasks(&support_map, &input.tolerance_profile_ref)
        .map_err(AppError::bad_request)?;
    let actor_id = actor(&headers);
    let mut rows = Vec::with_capacity(tasks.len());
    for task in tasks {
        let row = sqlx::query_as::<_, CaptureTaskRow>(&format!(
            "INSERT INTO reconstruction_capture_tasks (task_id, source_package_id, \
             source_component_id, region_id, priority, reason, current_status, \
             current_provenance, target_profile, required_uncertainty_m, \
             recommended_actions, acceptance_criteria, created_by) \
             VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13) \
             ON CONFLICT (task_id) DO UPDATE SET reason = EXCLUDED.reason, \
             current_status = EXCLUDED.current_status, \
             current_provenance = EXCLUDED.current_provenance, \
             target_profile = EXCLUDED.target_profile, \
             required_uncertainty_m = EXCLUDED.required_uncertainty_m, \
             recommended_actions = EXCLUDED.recommended_actions, \
             acceptance_criteria = EXCLUDED.acceptance_criteria, \
             updated_at = now() \
             RETURNING {CAPTURE_TASK_COLUMNS}"
        ))
        .bind(&task.task_id)
        .bind(source_package_id)
        .bind(&source_component_id)
        .bind(&task.region_id)
        .bind(task.priority as i16)
        .bind(&task.reason)
        .bind(&task.current_status)
        .bind(&task.current_provenance)
        .bind(&task.target_profile)
        .bind(task.required_uncertainty_m)
        .bind(serde_json::to_value(&task.recommended_actions).unwrap_or(json!([])))
        .bind(serde_json::to_value(&task.acceptance_criteria).unwrap_or(json!([])))
        .bind(Some(actor_id.clone()))
        .fetch_one(&state.pool)
        .await
        .map_err(|e| AppError::internal(format!("insert capture task failed: {e}")))?;
        rows.push(row);
    }
    Ok((StatusCode::CREATED, Json(rows)))
}

#[derive(Debug, Deserialize)]
pub struct CaptureTaskQuery {
    pub status: Option<String>,
    pub source_component_id: Option<String>,
}

pub async fn list_capture_tasks(
    State(state): State<AppState>,
    Query(query): Query<CaptureTaskQuery>,
) -> Result<Json<Vec<CaptureTaskRow>>, AppError> {
    let status = query.status.unwrap_or_else(|| "open".to_string());
    let rows = match query.source_component_id {
        Some(component_id) => {
            sqlx::query_as::<_, CaptureTaskRow>(&format!(
                "SELECT {CAPTURE_TASK_COLUMNS} FROM reconstruction_capture_tasks \
                 WHERE status = $1 AND source_component_id = $2 \
                 ORDER BY priority ASC, region_id ASC LIMIT 200"
            ))
            .bind(status)
            .bind(component_id)
            .fetch_all(&state.pool)
            .await?
        }
        None => {
            sqlx::query_as::<_, CaptureTaskRow>(&format!(
                "SELECT {CAPTURE_TASK_COLUMNS} FROM reconstruction_capture_tasks \
                 WHERE status = $1 ORDER BY priority ASC, region_id ASC LIMIT 200"
            ))
            .bind(status)
            .fetch_all(&state.pool)
            .await?
        }
    };
    Ok(Json(rows))
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::auth::ApiAuthority;
    use crate::routes::components::{
        SubmitComponent, ValidationStateChange, submit_component, update_validation_state,
    };
    use ed25519_dalek::{Signer, SigningKey};
    use std::collections::HashMap;
    use std::sync::atomic::{AtomicI64, Ordering};
    use terra_geo::cad_bim::{CadSourceSubmission, ComponentChangeSet};
    use terra_geo::component_package::{BoundingVolume, ComponentPackage};
    use terra_geo::compute_market::{
        BenchmarkReport, ProviderOffer, ReconstructionTask, ResourceUsage, TaskBudget,
        TaskRequirements,
    };

    const GEOM: &str = r#"{
        "crs": "EPSG:4326",
        "elevation_ref": "EGM2008",
        "vertical_units": "m",
        "precision": 7,
        "type": "Polygon",
        "coordinates": [[[8.5,47.4,400.0],[8.6,47.4,401.0],[8.6,47.5,402.0],[8.5,47.5,401.0],[8.5,47.4,400.0]]]
    }"#;

    async fn test_db() -> Option<(sqlx::PgPool, AppState, SigningKey)> {
        let Ok(database_url) = std::env::var("DATABASE_URL") else {
            eprintln!("skipping DB-backed reconstruction amendment test: DATABASE_URL is not set");
            return None;
        };
        let pool = sqlx::PgPool::connect(&database_url)
            .await
            .expect("connect test database");
        let mut state = crate::routes::test_support::state(pool.clone());
        let key = SigningKey::from_bytes(&[23u8; 32]);
        state.api_authority = ApiAuthority(Some(key.verifying_key()));
        Some((pool, state, key))
    }

    fn signed(key: &SigningKey, method: &str, path: &str) -> SignedRequest {
        static OFFSET: AtomicI64 = AtomicI64::new(0);
        let timestamp = chrono::Utc::now().timestamp() + OFFSET.fetch_add(1, Ordering::Relaxed);
        let digest = hex::encode([0x7cu8; 32]);
        let payload = format!("{method}\n{path}\n{digest}\n{timestamp}");
        SignedRequest {
            signature: key.sign(payload.as_bytes()),
            timestamp,
            body_hash_hex: digest,
        }
    }

    fn cad_submission(source_artifact_digest: String) -> CadSourceSubmission {
        CadSourceSubmission {
            source_artifact_digest,
            source_format: "application/ifc".into(),
            authoring_tool: "Blender".into(),
            authoring_tool_version: "4.2".into(),
            units: "m".into(),
            crs: "EPSG:4326".into(),
            semantic_hierarchy: vec!["site".into(), "building".into(), "facade".into()],
            conversion_loss: vec!["unsupported-entity:IfcBuildingElementProxy".into()],
            author: Some("contributor-1".into()),
            source_schema_version: Some("IFC4".into()),
            adapter_id: "ifc-adapter".into(),
            adapter_version: "0.1.0".into(),
            conversion_settings: json!({"units": "m", "axis": "ENU"}),
            warnings: vec!["dropped:IfcSpaceBoundary".into()],
            dropped_properties: vec!["Pset_CustomProperty".into()],
            semantic_relationships: vec![],
            vertical_ref: Some("EGM2008".into()),
            global_transform: None,
            component_type: Some("facade".into()),
            base_package_version: None,
            previous_version_id: None,
        }
    }

    fn standard_package(component_id: &str, region_id: &str) -> ComponentPackage {
        ComponentPackage {
            component_id: component_id.into(),
            physical_entity_id: "parcel-capture-1".into(),
            parent_id: None,
            related_ids: None,
            component_type: "roof".into(),
            geometry_artifact: "https://example.test/roof.geojson".into(),
            format: "application/geo+json".into(),
            format_version: "1.0".into(),
            geometry_digest: terra_geo::geometry_digest_hex(GEOM).expect("geometry digest"),
            digest_algorithm_version: "terra-geom".into(),
            crs: "EPSG:4326".into(),
            elevation_ref: "EGM2008".into(),
            vertical_units: "m".into(),
            local_frame: None,
            global_transform: None,
            bounding_volume: BoundingVolume {
                min: vec![8.4, 47.3, 399.0],
                max: vec![8.7, 47.6, 403.0],
            },
            spatial_extent: serde_json::from_str(GEOM).expect("geometry json"),
            resolution: 0.02,
            lod: 0,
            source_evidence_refs: vec!["ev-1".into()],
            reconstruction_engine_id: "colmap".into(),
            reconstruction_engine_version: "3.9".into(),
            processing_configuration: None,
            creation_timestamp: "2026-12-27T00:00:00Z".into(),
            resource_usage_receipt: None,
            accuracy: None,
            uncertainty: Some(1.2),
            coverage: None,
            confidence: Some(0.9),
            provenance_classification: "reconstructed".into(),
            dependencies: None,
            overlap_ids: None,
            privacy_classification: "public".into(),
            access_policy: json!({ "read": "public" }),
            validation_state: "pending".into(),
            version_lineage: json!({}),
            evidence_support_map: Some(json!({
                "regions": [{
                    "region_id": region_id,
                    "component_type": "roof",
                    "provenance_class": "reconstructed",
                    "source_evidence_ids": ["ev-1"],
                    "uncertainty": {
                        "method": "photogrammetry-rms",
                        "status": "estimated",
                        "value": 1.2,
                        "units": "m"
                    }
                }]
            })),
            source_artifact_digest: None,
            processing_manifest_digest: None,
            asset_kind: Some("canonical_measurement".into()),
            tolerance_profile_ref: Some("measurement/standard-v1".into()),
            accuracy_input: None,
        }
    }

    #[tokio::test]
    async fn cad_bim_ingestion_change_sets_and_conflicts() {
        let Some((pool, state, key)) = test_db().await else {
            return;
        };
        let suffix = Uuid::new_v4().to_string();
        let comp_a = format!("cad-a-{suffix}");
        let comp_b = format!("cad-b-{suffix}");

        let digest_a = terra_geo::cad_bim::source_digest(&format!("IFC-A-{suffix}"));
        let (status, Json((pkg_a, source_a))) = submit_cad_source(
            State(state.clone()),
            signed(&key, "POST", "/api/v1/reconstruction/cad/submissions"),
            HeaderMap::new(),
            Json(CadSubmissionRequest {
                submission: cad_submission(digest_a.clone()),
                component_id: comp_a.clone(),
                physical_entity_id: "parcel-cad-1".into(),
                geometry: GEOM.to_string(),
            }),
        )
        .await
        .expect("submit CAD source A");
        assert_eq!(status, StatusCode::CREATED);
        assert_eq!(pkg_a.component_id, comp_a);
        assert_eq!(pkg_a.component_version, "v1");
        assert_eq!(pkg_a.provenance_classification, "human_authored");
        assert_eq!(pkg_a.validation_state, "pending");
        assert_eq!(
            pkg_a.tolerance_profile_ref.as_deref(),
            Some("design-only/v1")
        );
        assert_eq!(
            pkg_a.source_artifact_digest.as_deref(),
            Some(digest_a.as_str())
        );
        assert!(pkg_a.processing_manifest_digest.is_some());
        assert!(pkg_a.package_digest.is_some());
        assert_eq!(source_a.component_id, comp_a);
        assert_eq!(source_a.authoring_tool, "Blender");
        assert_eq!(source_a.authoring_tool_version, "4.2");
        assert_eq!(source_a.units, "m");
        assert!(
            source_a
                .conversion_loss
                .to_string()
                .contains("unsupported-entity")
        );

        let digest_b = terra_geo::cad_bim::source_digest(&format!("IFC-B-{suffix}"));
        let (status, Json((pkg_b, _))) = submit_cad_source(
            State(state.clone()),
            signed(&key, "POST", "/api/v1/reconstruction/cad/submissions"),
            HeaderMap::new(),
            Json(CadSubmissionRequest {
                submission: cad_submission(digest_b),
                component_id: comp_b.clone(),
                physical_entity_id: "parcel-cad-2".into(),
                geometry: GEOM.to_string(),
            }),
        )
        .await
        .expect("submit CAD source B");
        assert_eq!(status, StatusCode::CREATED);
        assert_eq!(pkg_b.component_version, "v1");

        // Design-only geometry cannot be promoted to technically_valid.
        let validation_path = format!("/api/v1/components/{comp_a}/validation-state");
        let err = update_validation_state(
            State(state.clone()),
            Path(comp_a.clone()),
            signed(&key, "POST", &validation_path),
            HeaderMap::new(),
            Json(ValidationStateChange {
                to_state: "technically_valid".into(),
                reason: None,
            }),
        )
        .await
        .expect_err("design-only cannot claim technical validation");
        assert!(matches!(err, AppError::BadRequest(_)));

        // Accepted scoped change set: only the added component is affected.
        let all_components = vec![
            comp_a.clone(),
            comp_b.clone(),
            "unrelated-component".to_string(),
        ];
        let (status, Json(accepted)) = submit_change_set(
            State(state.clone()),
            signed(&key, "POST", "/api/v1/reconstruction/cad/change-sets"),
            HeaderMap::new(),
            Json(ChangeSetRequest {
                change_set: ComponentChangeSet {
                    target_asset_id: comp_a.clone(),
                    base_package_version: "v1".into(),
                    added: vec!["new-wing".into()],
                    changed: vec![],
                    removed: vec![],
                    source_artifact_digest: terra_geo::cad_bim::source_digest(&format!(
                        "IFC-A-REV-{suffix}"
                    )),
                    author: Some("author-1".into()),
                    authoring_tool: Some("Blender".into()),
                    authoring_tool_version: Some("4.2".into()),
                    affected_dependencies: vec![],
                },
                all_components: all_components.clone(),
            }),
        )
        .await
        .expect("accepted change set");
        assert_eq!(status, StatusCode::CREATED);
        assert_eq!(accepted.outcome, "accepted");
        assert_eq!(accepted.affected_components, vec!["new-wing"]);
        assert!(accepted.unchanged_components.contains(&comp_a));
        assert!(accepted.unchanged_components.contains(&comp_b));
        assert!(
            accepted
                .unchanged_components
                .contains(&"unrelated-component".into())
        );
        assert!(accepted.conflict_id.is_none());
        let resolved_version = accepted.resolved_version.clone().expect("resolved version");

        let version_a: String =
            sqlx::query_scalar("SELECT component_version FROM component_packages WHERE id = $1")
                .bind(pkg_a.id)
                .fetch_one(&pool)
                .await
                .unwrap();
        assert_eq!(version_a, resolved_version);
        let version_b: String =
            sqlx::query_scalar("SELECT component_version FROM component_packages WHERE id = $1")
                .bind(pkg_b.id)
                .fetch_one(&pool)
                .await
                .unwrap();
        assert_eq!(version_b, "v1", "unrelated component must not be modified");

        // Stale base preserves competing change as a conflict, no silent apply.
        let (status, Json(conflicted)) = submit_change_set(
            State(state.clone()),
            signed(&key, "POST", "/api/v1/reconstruction/cad/change-sets"),
            HeaderMap::new(),
            Json(ChangeSetRequest {
                change_set: ComponentChangeSet {
                    target_asset_id: comp_a.clone(),
                    base_package_version: "v1".into(),
                    added: vec![],
                    changed: vec!["other-wing".into()],
                    removed: vec![],
                    source_artifact_digest: terra_geo::cad_bim::source_digest(&format!(
                        "IFC-A-STALE-{suffix}"
                    )),
                    author: Some("author-2".into()),
                    authoring_tool: Some("Revit".into()),
                    authoring_tool_version: Some("2025".into()),
                    affected_dependencies: vec![],
                },
                all_components: all_components.clone(),
            }),
        )
        .await
        .expect("stale change set");
        assert_eq!(status, StatusCode::CREATED);
        assert_eq!(conflicted.outcome, "conflict_stale_base");
        assert!(conflicted.affected_components.is_empty());
        assert_eq!(conflicted.current_base_version, resolved_version);
        let conflict_id = conflicted.conflict_id.expect("preserved conflict id");
        assert!(conflicted.preserved_conflict.is_some());

        let version_after: String =
            sqlx::query_scalar("SELECT component_version FROM component_packages WHERE id = $1")
                .bind(pkg_a.id)
                .fetch_one(&pool)
                .await
                .unwrap();
        assert_eq!(version_after, resolved_version);

        let Json(conflicts) = list_conflicts(
            State(state.clone()),
            Query(ConflictQuery {
                status: Some("open".into()),
                target_asset_id: Some(comp_a.clone()),
            }),
        )
        .await
        .unwrap();
        assert!(
            conflicts
                .iter()
                .any(|c| c.id == conflict_id && c.status == "open")
        );

        let Json(resolved) = resolve_conflict(
            State(state.clone()),
            Path(conflict_id),
            signed(
                &key,
                "POST",
                &format!("/api/v1/reconstruction/cad/conflicts/{conflict_id}/resolve"),
            ),
            HeaderMap::new(),
            Json(ResolveConflictRequest {
                status: Some("resolved".into()),
                resolved_version: Some("v2-manual".into()),
            }),
        )
        .await
        .expect("resolve conflict");
        assert_eq!(resolved.status, "resolved");
        assert_eq!(resolved.resolved_version.as_deref(), Some("v2-manual"));
        assert!(resolved.resolved_by.is_some());

        let Json(sources) = list_cad_sources(
            State(state.clone()),
            Query(CadSourcesQuery {
                component_id: Some(comp_a.clone()),
            }),
        )
        .await
        .unwrap();
        assert!(sources.iter().any(|s| s.component_id == comp_a));
        assert!(sources.iter().all(|s| s.component_id == comp_a));

        let ids = vec![comp_a, comp_b];
        sqlx::query("DELETE FROM component_conflicts WHERE target_asset_id = ANY($1)")
            .bind(&ids)
            .execute(&pool)
            .await
            .unwrap();
        sqlx::query("DELETE FROM component_change_sets WHERE target_asset_id = ANY($1)")
            .bind(&ids)
            .execute(&pool)
            .await
            .unwrap();
        sqlx::query("DELETE FROM cad_bim_sources WHERE component_id = ANY($1)")
            .bind(&ids)
            .execute(&pool)
            .await
            .unwrap();
        sqlx::query("DELETE FROM component_packages WHERE id = ANY($1)")
            .bind(vec![pkg_a.id, pkg_b.id])
            .execute(&pool)
            .await
            .unwrap();
    }

    #[tokio::test]
    async fn compute_market_offers_selection_receipts_dedup_benchmarks() {
        let Some((pool, state, key)) = test_db().await else {
            return;
        };
        let suffix = Uuid::new_v4().to_string();
        let offer_path = "/api/v1/reconstruction/compute/offers";

        let offer_private_ok = format!("prov-private-ok-{suffix}");
        let offer_private_expensive = format!("prov-private-exp-{suffix}");
        let offer_cheap_phone = format!("prov-cheap-phone-{suffix}");
        let offer_empty_privacy = format!("prov-empty-privacy-{suffix}");

        let offers = vec![
            ProviderOffer {
                provider_id: offer_private_ok.clone(),
                capability_class: "gpu".into(),
                accepted_task_profile: true,
                privacy_ok: true,
                acceptance_ok: true,
                price: 500,
                expected_hours: 1.0,
                risk: 0.05,
                sponsored: false,
                capability_classes: vec!["gpu".into()],
                output_profiles: vec!["standard".into()],
                privacy_classes: vec!["private".into()],
                data_residency: None,
            },
            ProviderOffer {
                provider_id: offer_private_expensive.clone(),
                capability_class: "gpu".into(),
                accepted_task_profile: true,
                privacy_ok: true,
                acceptance_ok: true,
                price: 900,
                expected_hours: 0.5,
                risk: 0.2,
                sponsored: false,
                capability_classes: vec!["gpu".into()],
                output_profiles: vec!["standard".into()],
                privacy_classes: vec!["private".into()],
                data_residency: None,
            },
            ProviderOffer {
                provider_id: offer_cheap_phone.clone(),
                capability_class: "phone".into(),
                accepted_task_profile: true,
                privacy_ok: true,
                acceptance_ok: true,
                price: 50,
                expected_hours: 2.0,
                risk: 0.0,
                sponsored: false,
                capability_classes: vec!["phone".into()],
                output_profiles: vec!["minimum".into()],
                privacy_classes: vec!["private".into()],
                data_residency: None,
            },
            ProviderOffer {
                provider_id: offer_empty_privacy.clone(),
                capability_class: "gpu".into(),
                accepted_task_profile: true,
                privacy_ok: true,
                acceptance_ok: true,
                price: 100,
                expected_hours: 1.0,
                risk: 0.0,
                sponsored: false,
                capability_classes: vec!["gpu".into()],
                output_profiles: vec!["standard".into()],
                privacy_classes: vec![],
                data_residency: None,
            },
        ];
        for offer in offers {
            let (status, Json(row)) = create_offer(
                State(state.clone()),
                signed(&key, "POST", offer_path),
                HeaderMap::new(),
                Json(offer),
            )
            .await
            .expect("create offer");
            assert_eq!(status, StatusCode::CREATED);
            assert!(!row.provider_id.is_empty());
        }

        let make_task = |task_id: String, max_cost: u64, capability: &str| ReconstructionTask {
            task_id,
            requirements: TaskRequirements {
                capability_classes: vec![capability.into()],
                privacy_requirement: "private".into(),
                output_profile: "standard".into(),
            },
            budget: TaskBudget {
                max_cost,
                deadline_hours: 2.0,
                min_quality: "standard".into(),
            },
            input_digests: vec!["a".repeat(64)],
            processing_manifest_digest: "b".repeat(64),
            dependencies: vec!["dep-1".into()],
        };

        let task_id = format!("task-{suffix}");
        let (status, Json(task_row)) = create_task(
            State(state.clone()),
            signed(&key, "POST", "/api/v1/reconstruction/compute/tasks"),
            HeaderMap::new(),
            Json(make_task(task_id.clone(), 1000, "gpu")),
        )
        .await
        .expect("create task");
        assert_eq!(status, StatusCode::CREATED);
        assert_eq!(task_row.task_id, task_id);

        let select_path = format!("/api/v1/reconstruction/compute/tasks/{task_id}/select");
        let Json(selection) = select_offer_for_task(
            State(state.clone()),
            Path(task_id.clone()),
            signed(&key, "POST", &select_path),
            HeaderMap::new(),
            Json(json!({})),
        )
        .await
        .expect("select offer");
        assert_eq!(selection.outcome, "assigned");
        assert_eq!(
            selection.provider_id.as_deref(),
            Some(offer_private_ok.as_str())
        );
        let quote = selection.quote.expect("assigned quote");
        assert_eq!(quote.task_id, task_id);
        assert_eq!(quote.provider_id, offer_private_ok);
        assert_eq!(quote.quoted_cost, 500);
        assert_eq!(quote.max_cost, 1000);
        assert_eq!(quote.output_profile, "standard");
        assert_eq!(quote.processing_manifest_digest, "b".repeat(64));
        assert_eq!(quote.input_digests, vec!["a".repeat(64)]);
        assert_eq!(quote.dependencies, vec!["dep-1".to_string()]);
        assert_eq!(quote.quote_id.len(), 64);

        // Over-budget eligible offers are deferred, not silently downgraded.
        let over_task = format!("task-over-{suffix}");
        let _ = create_task(
            State(state.clone()),
            signed(&key, "POST", "/api/v1/reconstruction/compute/tasks"),
            HeaderMap::new(),
            Json(make_task(over_task.clone(), 100, "gpu")),
        )
        .await
        .unwrap();
        let Json(over) = select_offer_for_task(
            State(state.clone()),
            Path(over_task.clone()),
            signed(
                &key,
                "POST",
                &format!("/api/v1/reconstruction/compute/tasks/{over_task}/select"),
            ),
            HeaderMap::new(),
            Json(json!({})),
        )
        .await
        .unwrap();
        assert_eq!(over.outcome, "over_budget");
        assert!(over.quote.is_none());

        // Unsupported capability class has no eligible offer.
        let nooffer_task = format!("task-none-{suffix}");
        let _ = create_task(
            State(state.clone()),
            signed(&key, "POST", "/api/v1/reconstruction/compute/tasks"),
            HeaderMap::new(),
            Json(make_task(nooffer_task.clone(), 1000, "npu")),
        )
        .await
        .unwrap();
        let Json(no_offer) = select_offer_for_task(
            State(state.clone()),
            Path(nooffer_task.clone()),
            signed(
                &key,
                "POST",
                &format!("/api/v1/reconstruction/compute/tasks/{nooffer_task}/select"),
            ),
            HeaderMap::new(),
            Json(json!({})),
        )
        .await
        .unwrap();
        assert_eq!(no_offer.outcome, "no_eligible_offer");
        assert!(no_offer.quote.is_none());

        // Receipt linked to quote/task/manifest/input/output digests.
        let receipt_path = format!(
            "/api/v1/reconstruction/compute/quotes/{}/receipts",
            quote.quote_id
        );
        let (status, Json(receipt)) = create_receipt(
            State(state.clone()),
            Path(quote.quote_id.clone()),
            signed(&key, "POST", &receipt_path),
            HeaderMap::new(),
            Json(ReceiptRequest {
                actual_cost: 500,
                output_digests: vec!["c".repeat(64)],
                validation_status: "pending".into(),
                usage: ResourceUsage {
                    cpu_time: Some(12.5),
                    gpu_time: Some(3.0),
                    completed_stages: vec!["sfm".into()],
                    ..Default::default()
                },
            }),
        )
        .await
        .expect("create receipt");
        assert_eq!(status, StatusCode::CREATED);
        assert_eq!(receipt.quote_id, quote.quote_id);
        assert_eq!(receipt.task_id, task_id);
        assert_eq!(receipt.provider_id, offer_private_ok);
        assert_eq!(receipt.quoted_cost, 500);
        assert_eq!(receipt.actual_cost, 500);
        assert_eq!(receipt.processing_manifest_digest, "b".repeat(64));
        assert_eq!(receipt.input_digests, vec!["a".repeat(64)]);
        assert_eq!(receipt.output_digests, vec!["c".repeat(64)]);
        assert_eq!(receipt.validation_status, "pending");
        assert_eq!(receipt.gpu_time, Some(3.0));
        assert_eq!(receipt.completed_stages, vec!["sfm".to_string()]);

        let over_receipt = create_receipt(
            State(state.clone()),
            Path(quote.quote_id.clone()),
            signed(&key, "POST", &receipt_path),
            HeaderMap::new(),
            Json(ReceiptRequest {
                actual_cost: 5000,
                output_digests: vec!["c".repeat(64)],
                validation_status: "pending".into(),
                usage: ResourceUsage::default(),
            }),
        )
        .await
        .expect_err("actual cost above budget must be rejected");
        assert!(matches!(over_receipt, AppError::BadRequest(_)));

        // Processing-key dedup returns the existing validated output digest.
        let dedup_path = "/api/v1/reconstruction/compute/dedup";
        let dedup_req = |output_digest: String| DedupRequest {
            input_digests: vec![format!("input-{suffix}")],
            processing_manifest_digest: "d".repeat(64),
            dependencies: vec!["dep-1".into()],
            output_digest,
        };
        let Json(first_dedup) = dedup_lookup(
            State(state.clone()),
            signed(&key, "POST", dedup_path),
            HeaderMap::new(),
            Json(dedup_req("e".repeat(64))),
        )
        .await
        .unwrap();
        assert!(!first_dedup.reused);
        assert_eq!(first_dedup.output_digest, "e".repeat(64));
        let Json(second_dedup) = dedup_lookup(
            State(state.clone()),
            signed(&key, "POST", dedup_path),
            HeaderMap::new(),
            Json(dedup_req("f".repeat(64))),
        )
        .await
        .unwrap();
        assert!(second_dedup.reused);
        assert_eq!(second_dedup.processing_key, first_dedup.processing_key);
        assert_eq!(second_dedup.output_digest, "e".repeat(64));

        // Dependency-aware incremental recompute leaves unrelated outputs alone.
        let deps = HashMap::from([
            ("walls".to_string(), vec!["roof".to_string()]),
            ("house".to_string(), vec!["walls".to_string()]),
            ("garden".to_string(), vec!["path".to_string()]),
        ]);
        let Json(incremental) = incremental_scope_route(
            State(state.clone()),
            signed(&key, "POST", "/api/v1/reconstruction/compute/incremental"),
            HeaderMap::new(),
            Json(IncrementalRequest {
                changed: vec!["roof".into()],
                dependencies: deps,
                all_components: vec![
                    "roof".into(),
                    "walls".into(),
                    "house".into(),
                    "garden".into(),
                    "path".into(),
                ],
            }),
        )
        .await
        .unwrap();
        assert_eq!(incremental.recompute, vec!["roof", "walls", "house"]);
        assert_eq!(incremental.unaffected, vec!["garden", "path"]);

        // Benchmark cost per ACCEPTED result only.
        let benchmark_path = "/api/v1/reconstruction/compute/benchmarks";
        let (status, Json(bench)) = create_benchmark(
            State(state.clone()),
            signed(&key, "POST", benchmark_path),
            HeaderMap::new(),
            Json(BenchmarkRequest {
                report: BenchmarkReport {
                    dataset: format!("dataset-{suffix}"),
                    engine: "colmap".into(),
                    engine_version: "3.9".into(),
                    hardware_class: "gpu".into(),
                    provider_price: 100,
                    accepted: true,
                    quality_metrics: json!({"rmse_m": 0.03}),
                    storage_cost: 10,
                    transfer_cost: 5,
                    validation_status: "technically_valid".into(),
                    output_profile: "standard".into(),
                    ..Default::default()
                },
                provider_id: Some(offer_private_ok.clone()),
            }),
        )
        .await
        .expect("create benchmark");
        assert_eq!(status, StatusCode::CREATED);
        assert!(bench.report.accepted);
        assert_eq!(bench.report.total_cost, 115);
        assert_eq!(bench.report.cost_per_accepted, Some(115));

        let (_, Json(rejected_bench)) = create_benchmark(
            State(state.clone()),
            signed(&key, "POST", benchmark_path),
            HeaderMap::new(),
            Json(BenchmarkRequest {
                report: BenchmarkReport {
                    dataset: format!("dataset-rejected-{suffix}"),
                    engine: "colmap".into(),
                    engine_version: "3.9".into(),
                    hardware_class: "gpu".into(),
                    provider_price: 100,
                    accepted: true,
                    validation_status: "rejected".into(),
                    output_profile: "standard".into(),
                    ..Default::default()
                },
                provider_id: Some(offer_private_ok.clone()),
            }),
        )
        .await
        .unwrap();
        assert!(!rejected_bench.report.accepted);
        assert_eq!(rejected_bench.report.cost_per_accepted, None);

        let Json(benchmarks) = list_benchmarks(
            State(state.clone()),
            Query(BenchmarkQuery {
                engine: Some("colmap".into()),
                hardware_class: Some("gpu".into()),
            }),
        )
        .await
        .unwrap();
        assert!(benchmarks.iter().any(|b| b.id == bench.id));

        let task_ids = vec![task_id, over_task, nooffer_task];
        let provider_ids = vec![
            offer_private_ok,
            offer_private_expensive,
            offer_cheap_phone,
            offer_empty_privacy,
        ];
        sqlx::query("DELETE FROM resource_receipts WHERE quote_id = $1")
            .bind(&quote.quote_id)
            .execute(&pool)
            .await
            .unwrap();
        sqlx::query("DELETE FROM resource_quotes WHERE quote_id = $1")
            .bind(&quote.quote_id)
            .execute(&pool)
            .await
            .unwrap();
        sqlx::query("DELETE FROM reconstruction_tasks WHERE task_id = ANY($1)")
            .bind(&task_ids)
            .execute(&pool)
            .await
            .unwrap();
        sqlx::query("DELETE FROM compute_offers WHERE provider_id = ANY($1)")
            .bind(&provider_ids)
            .execute(&pool)
            .await
            .unwrap();
        sqlx::query("DELETE FROM reconstruction_dedup WHERE processing_key = $1")
            .bind(&first_dedup.processing_key)
            .execute(&pool)
            .await
            .unwrap();
        sqlx::query("DELETE FROM processing_benchmarks WHERE id = ANY($1)")
            .bind(vec![bench.id, rejected_bench.id])
            .execute(&pool)
            .await
            .unwrap();
    }

    #[tokio::test]
    async fn wallet_signed_amendment_request_is_accepted() {
        let Some((pool, state, _authority_key)) = test_db().await else {
            return;
        };
        let wallet_key = SigningKey::from_bytes(&[24u8; 32]);
        let wallet = bs58::encode(wallet_key.verifying_key().as_bytes()).into_string();
        let mut headers = HeaderMap::new();
        headers.insert("x-wallet", wallet.parse().unwrap());
        let provider_id = format!("prov-wallet-{}", Uuid::new_v4());
        let (status, Json(row)) = create_offer(
            State(state.clone()),
            signed(&wallet_key, "POST", "/api/v1/reconstruction/compute/offers"),
            headers,
            Json(ProviderOffer {
                provider_id: provider_id.clone(),
                capability_class: "gpu".into(),
                accepted_task_profile: true,
                privacy_ok: true,
                acceptance_ok: true,
                price: 500,
                expected_hours: 1.0,
                risk: 0.05,
                sponsored: false,
                capability_classes: vec!["gpu".into()],
                output_profiles: vec!["standard".into()],
                privacy_classes: vec!["private".into()],
                data_residency: None,
            }),
        )
        .await
        .expect("wallet-signed offer accepted");
        assert_eq!(status, StatusCode::CREATED);
        assert_eq!(row.provider_id, provider_id);
        sqlx::query("DELETE FROM compute_offers WHERE provider_id = $1")
            .bind(&provider_id)
            .execute(&pool)
            .await
            .unwrap();
    }

    #[tokio::test]
    async fn capture_tasking_from_stored_package_and_inline_map() {
        let Some((pool, state, key)) = test_db().await else {
            return;
        };
        let suffix = Uuid::new_v4().to_string();
        let component_id = format!("capture-comp-{suffix}");
        let region_id = format!("roof-{suffix}");
        let package = standard_package(&component_id, &region_id);
        let (status, Json(row)) = submit_component(
            State(state.clone()),
            signed(&key, "POST", "/api/v1/components"),
            HeaderMap::new(),
            Json(SubmitComponent {
                package,
                geometry: Some(GEOM.to_string()),
                processing_manifest: None,
            }),
        )
        .await
        .expect("submit standard package");
        assert_eq!(status, StatusCode::CREATED);

        let (status, Json(planned)) = plan_capture_tasks_route(
            State(state.clone()),
            signed(&key, "POST", "/api/v1/reconstruction/capture-tasks/plan"),
            HeaderMap::new(),
            Json(PlanCaptureTasksRequest {
                support_map: None,
                source_package_id: Some(component_id.clone()),
                source_component_id: None,
                tolerance_profile_ref: "measurement/standard-v1".into(),
            }),
        )
        .await
        .expect("plan capture tasks from stored package");
        assert_eq!(status, StatusCode::CREATED);
        assert_eq!(planned.len(), 1);
        let task = &planned[0];
        assert_eq!(task.region_id, region_id);
        assert_eq!(task.priority, 2);
        assert_eq!(task.source_package_id, Some(row.id));
        assert_eq!(
            task.source_component_id.as_deref(),
            Some(component_id.as_str())
        );
        assert_eq!(task.required_uncertainty_m, Some(0.5));
        assert!(!task.recommended_actions.as_array().unwrap().is_empty());
        assert!(!task.acceptance_criteria.as_array().unwrap().is_empty());
        assert!(task.reason.contains("exceeds profile limit"));

        let Json(listed) = list_capture_tasks(
            State(state.clone()),
            Query(CaptureTaskQuery {
                status: None,
                source_component_id: Some(component_id.clone()),
            }),
        )
        .await
        .unwrap();
        assert!(listed.iter().any(|t| t.task_id == task.task_id));

        // Inline map: model-reported confidence is a physical gap requiring
        // survey capture, highest priority.
        let facade_region = format!("facade-{suffix}");
        let (_, Json(inline_tasks)) = plan_capture_tasks_route(
            State(state.clone()),
            signed(&key, "POST", "/api/v1/reconstruction/capture-tasks/plan"),
            HeaderMap::new(),
            Json(PlanCaptureTasksRequest {
                support_map: Some(json!({
                    "regions": [{
                        "region_id": facade_region,
                        "component_type": "facade",
                        "provenance_class": "reconstructed",
                        "source_evidence_ids": ["ev-1"],
                        "uncertainty": {
                            "method": "model_confidence",
                            "status": "model_reported",
                            "value": 0.01,
                            "units": "m",
                            "source": "model"
                        }
                    }]
                })),
                source_package_id: None,
                source_component_id: None,
                tolerance_profile_ref: "measurement/survey-v1".into(),
            }),
        )
        .await
        .expect("plan inline capture tasks");
        assert_eq!(inline_tasks.len(), 1);
        assert_eq!(inline_tasks[0].priority, 1);
        assert!(inline_tasks[0].reason.contains("model_reported"));
        assert_eq!(inline_tasks[0].required_uncertainty_m, Some(0.05));

        let missing = plan_capture_tasks_route(
            State(state.clone()),
            signed(&key, "POST", "/api/v1/reconstruction/capture-tasks/plan"),
            HeaderMap::new(),
            Json(PlanCaptureTasksRequest {
                support_map: None,
                source_package_id: None,
                source_component_id: None,
                tolerance_profile_ref: "measurement/standard-v1".into(),
            }),
        )
        .await
        .expect_err("support map or source package required");
        assert!(matches!(missing, AppError::BadRequest(_)));

        let task_ids = vec![task.task_id.clone(), inline_tasks[0].task_id.clone()];
        sqlx::query("DELETE FROM reconstruction_capture_tasks WHERE task_id = ANY($1)")
            .bind(&task_ids)
            .execute(&pool)
            .await
            .unwrap();
        sqlx::query("DELETE FROM component_packages WHERE id = $1")
            .bind(row.id)
            .execute(&pool)
            .await
            .unwrap();
    }
}
