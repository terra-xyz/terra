//! RFC-015 — Spatial Component Package API (REQ-026).
//!
//! Endpoints:
//!   POST   /components          submit + conformance-validate a package
//!   GET    /components/{id}     retrieve a package by id
//!   GET    /components          list packages (filter by physical_entity_id)
//!   PUT    /components/{id}/artifact  store the package artifact bytes
//!   GET    /components/{id}/artifact  retrieve and verify the artifact bytes

use axum::body::Bytes;
use axum::extract::{Path, Query, State};
use axum::http::{HeaderMap, StatusCode, header};
use axum::response::Response;
use axum::routing::{get, post, put};
use axum::{Json, Router};
use serde::{Deserialize, Serialize};
use serde_json::Value;
use sha2::{Digest, Sha256};
use uuid::Uuid;

use crate::auth::{OptionalSignedRequest, SignedRequest, verify_pq_from_headers};
use crate::error::AppError;
use crate::privacy::{self, PrivacyState};
use crate::state::AppState;

use terra_geo::ContentAddress;
use terra_geo::component_package::{
    BoundingVolume, ComponentPackage, ProcessingManifest, assess_package_accuracy,
    package_content_digest, processing_manifest_digest, validate, validate_processing_manifest,
    validate_with_geometry,
};
use terra_geo::tolerance::predicate_allows_transition;

pub fn router() -> Router<AppState> {
    Router::new()
        .route("/", post(submit_component).get(list_components))
        .route(
            "/{id}/artifact",
            put(upload_component_artifact).get(get_component_artifact),
        )
        .route("/{id}/validation-state", post(update_validation_state))
        .route("/{id}", get(get_component))
}

// ---------------------------------------------------------------------------
// POST /api/v1/components
//
// Submit a Spatial Component Package. The package is conformance-validated
// (RFC-015 §4) before insert; invalid packages are rejected with 400.
// ---------------------------------------------------------------------------

#[derive(Debug, Serialize, sqlx::FromRow)]
pub struct ComponentRow {
    pub id: Uuid,
    pub component_id: String,
    pub component_version: String,
    pub physical_entity_id: String,
    pub component_type: String,
    pub validation_state: String,
    pub geometry_digest: String,
    pub digest_algorithm_version: String,
    pub source_artifact_digest: Option<String>,
    pub processing_manifest_digest: Option<String>,
    pub package_digest: Option<String>,
    pub processing_manifest: Option<serde_json::Value>,
    pub evidence_support_map: Option<serde_json::Value>,
    pub asset_kind: Option<String>,
    pub tolerance_profile_ref: Option<String>,
    pub crs: String,
    pub elevation_ref: String,
    pub vertical_units: String,
    pub bounding_volume: serde_json::Value,
    pub spatial_extent: serde_json::Value,
    pub resolution: f64,
    pub lod: i32,
    pub reconstruction_engine_id: String,
    pub reconstruction_engine_version: String,
    pub creation_timestamp: chrono::DateTime<chrono::Utc>,
    pub provenance_classification: String,
    pub privacy_classification: String,
    pub access_policy: serde_json::Value,
    pub version_lineage: serde_json::Value,
    /// Structured RFC-015 §4.1 accuracy assessment (resolution, relative,
    /// absolute, uncertainty, warnings). Policy input, not a protocol guarantee.
    pub accuracy_assessment: Option<serde_json::Value>,
    pub created_at: chrono::DateTime<chrono::Utc>,
}

#[derive(Debug, Deserialize)]
pub struct SubmitComponent {
    #[serde(flatten)]
    pub package: ComponentPackage,
    /// Optional GeoJSON geometry document. When provided, RFC-015 rule 1
    /// (digest integrity) is verified at submit time by recomputing the
    /// canonical terra-geom digest and comparing it to `geometry_digest`.
    /// When omitted, only structural rules 2–8 are checked (previous behavior).
    #[serde(default)]
    pub geometry: Option<String>,
    /// Optional processing manifest (RFC-015 §4.2). When supplied it is
    /// validated against the package and its canonical digest must match
    /// `processing_manifest_digest` (or is filled in when absent).
    #[serde(default)]
    pub processing_manifest: Option<ProcessingManifest>,
}

fn signed_wallet(headers: &HeaderMap) -> Option<&str> {
    headers
        .get("x-wallet")
        .and_then(|value| value.to_str().ok())
        .map(str::trim)
        .filter(|value| !value.is_empty())
}

pub async fn submit_component(
    State(state): State<AppState>,
    auth: SignedRequest,
    headers: HeaderMap,
    Json(input): Json<SubmitComponent>,
) -> Result<(axum::http::StatusCode, Json<ComponentRow>), AppError> {
    let pkg = &input.package;

    // Classical wallet/authority, ML-DSA-65, or SLH-DSA root-of-trust signature.
    // The browser client signs with the connected wallet and sends x-wallet.
    crate::auth::verify_authority_or_wallet_or_pq(
        &auth,
        &headers,
        state.api_authority.0.as_ref(),
        signed_wallet(&headers),
        state.api_pq_authority.as_ref(),
        state.api_slh_dsa_authority.as_ref(),
        "POST",
        "/api/v1/components",
    )?;

    // Reject application-layer provenance at the protocol boundary. RFC-015
    // §3 admits imported/observed/surveyed/reconstructed/inferred/
    // manually_corrected component packages; simulated/designed/proposed
    // content belongs in an app overlay, not in the component registry.
    // See docs/app-overlay-anchoring.md.
    const PROHIBITED_PROVENANCE: &[&str] = &[
        "simulated",
        "designed",
        "proposed",
        "speculative",
        "ai-generated-world",
        "ai_generated",
        "ai_generated_world",
    ];
    if PROHIBITED_PROVENANCE
        .iter()
        .any(|p| pkg.provenance_classification.eq_ignore_ascii_case(p))
    {
        return Err(AppError::bad_request(
            "provenance_classification declares application-layer simulated/\
             designed/proposed content. RFC-015 component packages describe \
             evidence-backed spatial components; publish creative content as \
             an app overlay (see docs/app-overlay-anchoring.md).",
        ));
    }

    let prepared = prepare_component_package(
        input.package.clone(),
        input.processing_manifest.clone(),
        input.geometry.as_deref(),
    )?;
    let row = insert_prepared_component(&state, &prepared).await?;

    Ok((axum::http::StatusCode::CREATED, Json(row)))
}

/// Validated + normalized package ready for persistence. Manifest digest and
/// accuracy assessment are derived server-side; the caller cannot supply an
/// arbitrary package digest.
pub struct PreparedComponent {
    pub package: ComponentPackage,
    pub manifest_json: Option<serde_json::Value>,
    pub accuracy_assessment_json: Option<serde_json::Value>,
}

pub fn prepare_component_package(
    mut pkg: ComponentPackage,
    processing_manifest: Option<ProcessingManifest>,
    geometry: Option<&str>,
) -> Result<PreparedComponent, AppError> {
    let manifest_json = if let Some(manifest) = processing_manifest {
        validate_processing_manifest(&manifest, &pkg)
            .map_err(|e| AppError::bad_request(e.to_string()))?;
        let computed = processing_manifest_digest(&manifest);
        if let Some(declared) = pkg.processing_manifest_digest.as_deref()
            && declared != computed
        {
            return Err(AppError::bad_request(
                "processing_manifest_digest does not match the canonical digest of processing_manifest",
            ));
        }
        pkg.processing_manifest_digest = Some(computed);
        Some(
            serde_json::to_value(&manifest)
                .map_err(|e| AppError::internal(format!("serialize processing manifest: {e}")))?,
        )
    } else {
        None
    };

    // RFC-015 §4 conformance. Rule 1 (digest integrity) is checked when the
    // caller submits the geometry document inline; otherwise only structural
    // rules 2–8 are validated (the digest can be verified later once the
    // geometry document is available).
    validate_with_geometry(&pkg, geometry).map_err(|e| AppError::bad_request(e.to_string()))?;
    validate(&pkg).map_err(|e| AppError::bad_request(e.to_string()))?;
    let accuracy_assessment =
        assess_package_accuracy(&pkg).map_err(|e| AppError::bad_request(e.to_string()))?;
    let accuracy_assessment_json = accuracy_assessment
        .as_ref()
        .map(serde_json::to_value)
        .transpose()
        .map_err(|e| AppError::internal(format!("serialize accuracy assessment: {e}")))?;

    Ok(PreparedComponent {
        package: pkg,
        manifest_json,
        accuracy_assessment_json,
    })
}

pub async fn insert_prepared_component(
    state: &AppState,
    prepared: &PreparedComponent,
) -> Result<ComponentRow, AppError> {
    let pkg = &prepared.package;
    let package_digest = package_content_digest(pkg);
    let accuracy_input_json = pkg
        .accuracy_input
        .as_ref()
        .map(serde_json::to_value)
        .transpose()
        .map_err(|e| AppError::internal(format!("serialize accuracy input: {e}")))?;

    let row = sqlx::query_as::<_, ComponentRow>(
        r#"
        INSERT INTO component_packages (
            component_id, physical_entity_id, parent_id, component_type,
            geometry_artifact, format, format_version, geometry_digest,
            digest_algorithm_version, crs, elevation_ref, vertical_units,
            local_frame, global_transform, bounding_volume, spatial_extent,
            resolution, lod, source_evidence_refs,
            reconstruction_engine_id, reconstruction_engine_version,
            processing_configuration, creation_timestamp,
            resource_usage_receipt, accuracy, uncertainty, coverage,
            confidence, provenance_classification, dependencies, overlap_ids,
            privacy_classification, access_policy, validation_state,
            version_lineage, accuracy_assessment,
            evidence_support_map, source_artifact_digest,
            processing_manifest_digest, processing_manifest, package_digest,
            asset_kind, tolerance_profile_ref, accuracy_input
        )
        VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17,
                $18,$19,$20,$21,$22,$23,$24,$25,$26,$27,$28,$29,$30,$31,$32,
                $33,$34,$35,$36,$37,$38,$39,$40,$41,$42,$43,$44)
        RETURNING id, component_id, component_version, physical_entity_id,
                  component_type, validation_state, geometry_digest,
                  digest_algorithm_version, source_artifact_digest,
                  processing_manifest_digest, package_digest,
                  processing_manifest, evidence_support_map, asset_kind,
                  tolerance_profile_ref, crs, elevation_ref, vertical_units,
                  bounding_volume, spatial_extent, resolution, lod,
                  reconstruction_engine_id, reconstruction_engine_version,
                  creation_timestamp, provenance_classification,
                  privacy_classification, access_policy, version_lineage,
                  accuracy_assessment, created_at
        "#,
    )
    .bind(&pkg.component_id)
    .bind(&pkg.physical_entity_id)
    .bind(&pkg.parent_id)
    .bind(&pkg.component_type)
    .bind(&pkg.geometry_artifact)
    .bind(&pkg.format)
    .bind(&pkg.format_version)
    .bind(&pkg.geometry_digest)
    .bind(&pkg.digest_algorithm_version)
    .bind(&pkg.crs)
    .bind(&pkg.elevation_ref)
    .bind(&pkg.vertical_units)
    .bind(serde_json::to_value(&pkg.local_frame).unwrap_or(Value::Null))
    .bind(serde_json::to_value(&pkg.global_transform).unwrap_or(Value::Null))
    .bind(serde_json::to_value(&pkg.bounding_volume).unwrap_or(Value::Null))
    .bind(serde_json::to_value(&pkg.spatial_extent).unwrap_or(Value::Null))
    .bind(pkg.resolution)
    .bind(pkg.lod)
    .bind(&pkg.source_evidence_refs)
    .bind(&pkg.reconstruction_engine_id)
    .bind(&pkg.reconstruction_engine_version)
    .bind(serde_json::to_value(&pkg.processing_configuration).unwrap_or(Value::Null))
    .bind(
        pkg.creation_timestamp
            .parse::<chrono::DateTime<chrono::Utc>>()
            .map_err(|e| AppError::bad_request(format!("invalid creation_timestamp: {e}")))?,
    )
    .bind(serde_json::to_value(&pkg.resource_usage_receipt).unwrap_or(Value::Null))
    .bind(pkg.accuracy)
    .bind(pkg.uncertainty)
    .bind(serde_json::to_value(&pkg.coverage).unwrap_or(Value::Null))
    .bind(pkg.confidence)
    .bind(&pkg.provenance_classification)
    .bind(pkg.dependencies.as_deref().unwrap_or(&[]))
    .bind(pkg.overlap_ids.as_deref().unwrap_or(&[]))
    .bind(&pkg.privacy_classification)
    .bind(serde_json::to_value(&pkg.access_policy).unwrap_or(Value::Null))
    .bind("pending") // validation_state forced server-side; submitters cannot self-declare trust
    .bind(serde_json::to_value(&pkg.version_lineage).unwrap_or(Value::Null))
    .bind(&prepared.accuracy_assessment_json)
    .bind(&pkg.evidence_support_map)
    .bind(&pkg.source_artifact_digest)
    .bind(&pkg.processing_manifest_digest)
    .bind(&prepared.manifest_json)
    .bind(&package_digest)
    .bind(&pkg.asset_kind)
    .bind(&pkg.tolerance_profile_ref)
    .bind(&accuracy_input_json)
    .fetch_one(&state.pool)
    .await
    .map_err(|e| AppError::internal(format!("insert failed: {e}")))?;

    Ok(row)
}

// ---------------------------------------------------------------------------
// GET /api/v1/components/{id}
// ---------------------------------------------------------------------------

const SELECT_COMPONENT: &str = "SELECT id, component_id, component_version, \
    physical_entity_id, component_type, validation_state, geometry_digest, \
    digest_algorithm_version, source_artifact_digest, processing_manifest_digest, \
    package_digest, processing_manifest, evidence_support_map, asset_kind, \
    tolerance_profile_ref, crs, elevation_ref, vertical_units, \
    bounding_volume, spatial_extent, resolution, lod, \
    reconstruction_engine_id, reconstruction_engine_version, \
    creation_timestamp, provenance_classification, privacy_classification, \
    access_policy, version_lineage, accuracy_assessment, created_at \
    FROM component_packages WHERE id = $1";

pub async fn get_component(
    State(state): State<AppState>,
    Path(id): Path<String>,
    auth: OptionalSignedRequest,
    headers: axum::http::HeaderMap,
) -> Result<Json<ComponentRow>, AppError> {
    let package_id = resolve_package_id(&state, &id).await?;
    let row = fetch_component(&state, package_id).await?;
    let path = format!("/api/v1/components/{id}");

    // RFC-016 Phase 3: a finalized protocol privacy state always applies.
    let verdict = privacy::verdict_for(
        &state.pool,
        &[
            &package_id.to_string(),
            &row.component_id,
            &row.physical_entity_id,
        ],
    )
    .await?;
    match verdict.state {
        PrivacyState::Tombstoned => {
            return Err(AppError::not_found("component has been tombstoned"));
        }
        privacy_state if privacy_state.redacts() => {
            privacy::record_audit(
                &state.pool,
                &row.component_id,
                "public_read_redacted",
                "anonymous",
                None,
                None,
                None,
                serde_json::json!({ "route": "component" }),
            )
            .await?;
            return Ok(Json(redact_component(row)));
        }
        privacy_state if privacy_state.hides_from_public() => {
            // Owners may still read their protected content; the public may not.
            enforce_component_access(
                "private",
                &row.access_policy,
                auth.0.as_ref(),
                &headers,
                "GET",
                &path,
            )?;
        }
        _ => {}
    }

    enforce_component_access(
        &row.privacy_classification,
        &row.access_policy,
        auth.0.as_ref(),
        &headers,
        "GET",
        &path,
    )?;

    Ok(Json(row))
}

/// Return a placeholder that preserves the record's existence but never the
/// protected geometry or access policy.
fn redact_component(mut row: ComponentRow) -> ComponentRow {
    row.geometry_digest = "redacted".into();
    row.source_artifact_digest = None;
    row.processing_manifest_digest = None;
    row.package_digest = None;
    row.processing_manifest = None;
    row.evidence_support_map = None;
    row.asset_kind = None;
    row.tolerance_profile_ref = None;
    row.bounding_volume = serde_json::Value::Null;
    row.spatial_extent = serde_json::Value::Null;
    row.access_policy = serde_json::json!({ "redacted": true });
    row.version_lineage = serde_json::Value::Null;
    row.accuracy_assessment = None;
    row.privacy_classification = "redacted".into();
    row.physical_entity_id = "redacted".into();
    row
}

async fn fetch_component(state: &AppState, id: Uuid) -> Result<ComponentRow, AppError> {
    sqlx::query_as::<_, ComponentRow>(SELECT_COMPONENT)
        .bind(id)
        .fetch_optional(&state.pool)
        .await
        .map_err(|e| AppError::internal(format!("query failed: {e}")))?
        .ok_or_else(|| AppError::not_found(format!("component {id} not found")))
}

// ---------------------------------------------------------------------------
// POST /api/v1/components/{id}/validation-state
//
// Explicit, predicate-checked validation-state transition (RFC-015 amendment
// §10.3/§10.4). Illegal transitions, design-only claims, presentation-only
// assets, and unsupported independent-validation claims are rejected.
// ---------------------------------------------------------------------------

#[derive(Debug, Deserialize)]
pub struct ValidationStateChange {
    pub to_state: String,
    #[serde(default)]
    pub reason: Option<String>,
}

#[derive(Debug, sqlx::FromRow)]
struct StoredPackageContext {
    component_id: String,
    physical_entity_id: String,
    component_type: String,
    validation_state: String,
    geometry_digest: String,
    digest_algorithm_version: String,
    source_artifact_digest: Option<String>,
    processing_manifest_digest: Option<String>,
    evidence_support_map: Option<Value>,
    asset_kind: Option<String>,
    tolerance_profile_ref: Option<String>,
    accuracy_input: Option<Value>,
    processing_configuration: Option<Value>,
    crs: String,
    elevation_ref: String,
    vertical_units: String,
    bounding_volume: Value,
    spatial_extent: Value,
    resolution: f64,
    lod: i32,
    creation_timestamp: chrono::DateTime<chrono::Utc>,
    accuracy: Option<f64>,
    uncertainty: Option<f64>,
    coverage: Option<Value>,
    confidence: Option<f64>,
    provenance_classification: String,
    privacy_classification: String,
    access_policy: Value,
    version_lineage: Value,
}

impl StoredPackageContext {
    fn into_package(self) -> Result<ComponentPackage, AppError> {
        let bounding_volume: BoundingVolume = serde_json::from_value(self.bounding_volume)
            .map_err(|e| AppError::internal(format!("stored bounding_volume invalid: {e}")))?;
        let accuracy_input = self
            .accuracy_input
            .map(
                serde_json::from_value::<
                    terra_geo::reconstruction_accuracy::ReconstructionAccuracyInput,
                >,
            )
            .transpose()
            .map_err(|e| AppError::internal(format!("stored accuracy_input invalid: {e}")))?;
        Ok(ComponentPackage {
            component_id: self.component_id,
            physical_entity_id: self.physical_entity_id,
            parent_id: None,
            related_ids: None,
            component_type: self.component_type,
            geometry_artifact: String::new(),
            format: "application/geo+json".into(),
            format_version: "1.0".into(),
            geometry_digest: self.geometry_digest,
            digest_algorithm_version: self.digest_algorithm_version,
            crs: self.crs,
            elevation_ref: self.elevation_ref,
            vertical_units: self.vertical_units,
            local_frame: None,
            global_transform: None,
            bounding_volume,
            spatial_extent: self.spatial_extent,
            resolution: self.resolution,
            lod: self.lod,
            source_evidence_refs: vec![],
            reconstruction_engine_id: "stored".into(),
            reconstruction_engine_version: "stored".into(),
            processing_configuration: self.processing_configuration,
            creation_timestamp: self.creation_timestamp.to_rfc3339(),
            resource_usage_receipt: None,
            accuracy: self.accuracy,
            uncertainty: self.uncertainty,
            coverage: self.coverage,
            confidence: self.confidence,
            provenance_classification: self.provenance_classification,
            dependencies: None,
            overlap_ids: None,
            privacy_classification: self.privacy_classification,
            access_policy: self.access_policy,
            validation_state: self.validation_state,
            version_lineage: self.version_lineage,
            evidence_support_map: self.evidence_support_map,
            source_artifact_digest: self.source_artifact_digest,
            processing_manifest_digest: self.processing_manifest_digest,
            asset_kind: self.asset_kind,
            tolerance_profile_ref: self.tolerance_profile_ref,
            accuracy_input,
        })
    }
}

pub async fn update_validation_state(
    State(state): State<AppState>,
    Path(id): Path<String>,
    auth: SignedRequest,
    headers: HeaderMap,
    Json(input): Json<ValidationStateChange>,
) -> Result<Json<ComponentRow>, AppError> {
    let path = format!("/api/v1/components/{id}/validation-state");
    crate::auth::verify_authority_or_wallet_or_pq(
        &auth,
        &headers,
        state.api_authority.0.as_ref(),
        signed_wallet(&headers),
        state.api_pq_authority.as_ref(),
        state.api_slh_dsa_authority.as_ref(),
        "POST",
        &path,
    )?;

    let package_id = resolve_package_id(&state, &id).await?;
    let ctx = sqlx::query_as::<_, StoredPackageContext>(
        "SELECT component_id, physical_entity_id, component_type, validation_state, \
         geometry_digest, digest_algorithm_version, source_artifact_digest, \
         processing_manifest_digest, evidence_support_map, asset_kind, \
         tolerance_profile_ref, accuracy_input, processing_configuration, crs, \
         elevation_ref, vertical_units, bounding_volume, spatial_extent, \
         resolution, lod, creation_timestamp, accuracy, uncertainty, coverage, \
         confidence, provenance_classification, privacy_classification, \
         access_policy, version_lineage \
         FROM component_packages WHERE id = $1",
    )
    .bind(package_id)
    .fetch_optional(&state.pool)
    .await
    .map_err(|e| AppError::internal(format!("query failed: {e}")))?
    .ok_or_else(|| AppError::not_found(format!("component {id} not found")))?;
    let from_state = ctx.validation_state.clone();
    let pkg = ctx.into_package()?;
    let new_state = predicate_allows_transition(&pkg, &input.to_state)
        .map_err(|e| AppError::bad_request(e.to_string()))?;
    let new_state_str = new_state.as_str();

    let actor = headers
        .get("x-wallet")
        .and_then(|v| v.to_str().ok())
        .unwrap_or("authority")
        .to_string();
    let transition = serde_json::json!({
        "from": from_state,
        "to": new_state_str,
        "actor": actor,
        "reason": input.reason,
        "at": chrono::Utc::now().to_rfc3339(),
    });
    sqlx::query(
        "UPDATE component_packages SET validation_state = $1, \
         validation_state_history = validation_state_history || $2::jsonb WHERE id = $3",
    )
    .bind(new_state_str)
    .bind(serde_json::Value::Array(vec![transition]))
    .bind(package_id)
    .execute(&state.pool)
    .await
    .map_err(|e| AppError::internal(format!("update validation state failed: {e}")))?;
    sqlx::query(
        "INSERT INTO component_validation_transitions \
         (component_package_id, from_state, to_state, actor, reason) \
         VALUES ($1, $2, $3, $4, $5)",
    )
    .bind(package_id)
    .bind(&from_state)
    .bind(new_state_str)
    .bind(&actor)
    .bind(&input.reason)
    .execute(&state.pool)
    .await
    .map_err(|e| AppError::internal(format!("insert validation transition failed: {e}")))?;

    let row = fetch_component(&state, package_id).await?;
    Ok(Json(row))
}

// ---------------------------------------------------------------------------
// PUT /api/v1/components/{id}/artifact
//
// Store the package's bytes (mesh, point cloud, BIM footprint, …) under the
// SHA-256 of the raw content. A package's artifact is immutable: uploading the
// same bytes again is idempotent, a different artifact is a conflict.
// ---------------------------------------------------------------------------

const SELECT_ARTIFACT: &str = "SELECT component_package_id, content_address, \
    storage_ref, content_type, size_bytes \
    FROM component_artifacts WHERE component_package_id = $1";

#[derive(Debug, sqlx::FromRow)]
struct ComponentArtifactRecord {
    component_package_id: Uuid,
    content_address: String,
    storage_ref: String,
    content_type: String,
    size_bytes: i64,
}

#[derive(Debug, Serialize)]
pub struct ArtifactUploadResponse {
    pub component_package_id: Uuid,
    pub content_address: String,
    pub content_type: String,
    pub size_bytes: i64,
    pub created: bool,
}

fn artifact_response(record: ComponentArtifactRecord, created: bool) -> ArtifactUploadResponse {
    ArtifactUploadResponse {
        component_package_id: record.component_package_id,
        content_address: record.content_address,
        content_type: record.content_type,
        size_bytes: record.size_bytes,
        created,
    }
}

async fn fetch_artifact(
    state: &AppState,
    id: Uuid,
) -> Result<Option<ComponentArtifactRecord>, AppError> {
    sqlx::query_as::<_, ComponentArtifactRecord>(SELECT_ARTIFACT)
        .bind(id)
        .fetch_optional(&state.pool)
        .await
        .map_err(|e| AppError::internal(format!("query failed: {e}")))
}

/// Resolve a path identifier to a package UUID.
///
/// Accepts either the internal UUID or the human-readable `component_id`
/// (TRI v1 data-plane addressing). UUID-shaped identifiers always resolve as
/// UUIDs, so a component_id that looks like a UUID cannot shadow another
/// package.
pub(crate) async fn resolve_package_id(state: &AppState, id: &str) -> Result<Uuid, AppError> {
    if let Ok(uuid) = id.parse::<Uuid>() {
        return Ok(uuid);
    }

    let row: Option<(Uuid,)> =
        sqlx::query_as("SELECT id FROM component_packages WHERE component_id = $1")
            .bind(id)
            .fetch_optional(&state.pool)
            .await
            .map_err(|e| AppError::internal(format!("query failed: {e}")))?;
    if let Some((uuid,)) = row {
        return Ok(uuid);
    }

    // Content-addressed package digest alias (64-hex). The UUID remains a
    // human/application alias; package_digest is the stable content identity.
    if id.len() == 64 && id.bytes().all(|b| b.is_ascii_hexdigit()) {
        let row: Option<(Uuid,)> =
            sqlx::query_as("SELECT id FROM component_packages WHERE package_digest = $1")
                .bind(id)
                .fetch_optional(&state.pool)
                .await
                .map_err(|e| AppError::internal(format!("query failed: {e}")))?;
        if let Some((uuid,)) = row {
            return Ok(uuid);
        }
    }

    Err(AppError::not_found(format!("component {id} not found")))
}

/// `PUT /api/v1/components/{id}/artifact` — raw body upload. The optional
/// `X-Content-SHA256` header lets the client declare the expected digest; a
/// mismatch is rejected before storage.
pub async fn upload_component_artifact(
    State(state): State<AppState>,
    Path(id): Path<String>,
    auth: SignedRequest,
    headers: HeaderMap,
    body: Bytes,
) -> Result<(StatusCode, Json<ArtifactUploadResponse>), AppError> {
    // The artifact endpoint is addressed by component_id (human-readable
    // identifier) or by the internal UUID, per the TRI v1 data-plane contract.
    let package_id = resolve_package_id(&state, &id).await?;
    let component = fetch_component(&state, package_id).await?;
    enforce_component_access(
        &component.privacy_classification,
        &component.access_policy,
        Some(&auth),
        &headers,
        "PUT",
        &format!("/api/v1/components/{id}/artifact"),
    )?;

    // Even for public components, artifact upload requires authentication.
    // enforce_component_access returns Ok(()) for public components without
    // checking the signature; verify it here so only authenticated callers
    // can upload artifact bytes.
    let key = state.api_authority.0.ok_or_else(|| {
        AppError::unauthorized("privileged endpoint: API_AUTHORITY_PUBKEY not configured")
    })?;
    let method = "PUT";
    let path = &format!("/api/v1/components/{id}/artifact");
    let ed25519_ok = auth.verify(&key, method, path).is_ok();
    let pq_ok = verify_pq_from_headers(
        &headers,
        state.api_pq_authority.as_ref(),
        state.api_slh_dsa_authority.as_ref(),
        method,
        path,
    );
    if !ed25519_ok && !pq_ok {
        return Err(AppError::unauthorized(
            "signature does not match the API authority, an authorised wallet, or the PQ authority",
        ));
    }

    // Verify the signed body hash matches the actual request body so that a
    // captured signature cannot be replayed with a swapped body.
    let mut hasher = Sha256::new();
    hasher.update(&body);
    let actual_hash = format!("{:x}", hasher.finalize());
    if auth.body_hash_hex != actual_hash {
        return Err(AppError::bad_request(
            "body hash does not match signed request",
        ));
    }

    if body.is_empty() {
        return Err(AppError::bad_request("empty artifact"));
    }

    // Note: `component.geometry_digest` is the canonical geometry digest
    // (terra-geom) of the geometry document, not a digest of these raw
    // artifact bytes (GLB, point cloud, …). RFC-015 rule 1 is therefore
    // checked where the geometry document is available
    // (`validate_with_geometry`), not here.
    let content_address = ContentAddress::of(&body).to_string();

    if let Some(declared) = headers
        .get("x-content-sha256")
        .and_then(|value| value.to_str().ok())
    {
        let declared = declared.trim();
        let normalized = if declared.starts_with("sha256:") {
            declared.to_string()
        } else {
            format!("sha256:{declared}")
        };
        let expected: ContentAddress = normalized
            .parse()
            .map_err(|e| AppError::bad_request(format!("invalid x-content-sha256: {e}")))?;
        if expected.to_string() != content_address {
            return Err(AppError::bad_request(
                "x-content-sha256 does not match the uploaded bytes",
            ));
        }
    }

    let content_type = headers
        .get(header::CONTENT_TYPE)
        .and_then(|value| value.to_str().ok())
        .unwrap_or("application/octet-stream")
        .to_string();

    let stored = state
        .storage
        .store_content_addressed(&content_type, &body)
        .await
        .map_err(|e| AppError::internal(format!("artifact storage error: {e}")))?;

    let inserted = sqlx::query_as::<_, ComponentArtifactRecord>(
        "INSERT INTO component_artifacts (component_package_id, content_address, \
         storage_ref, storage_backend, content_type, size_bytes) \
         VALUES ($1, $2, $3, $4, $5, $6) \
         ON CONFLICT (component_package_id) DO NOTHING \
         RETURNING component_package_id, content_address, storage_ref, \
         content_type, size_bytes",
    )
    .bind(package_id)
    .bind(&content_address)
    .bind(&stored.storage_ref)
    .bind(&stored.backend_name)
    .bind(&content_type)
    .bind(stored.size_bytes as i64)
    .fetch_optional(&state.pool)
    .await
    .map_err(|e| AppError::internal(format!("artifact insert failed: {e}")))?;

    match inserted {
        Some(record) => Ok((StatusCode::CREATED, Json(artifact_response(record, true)))),
        None => {
            let existing = fetch_artifact(&state, package_id).await?.ok_or_else(|| {
                AppError::internal("artifact insert conflicted but no row was found")
            })?;
            if existing.content_address != content_address {
                return Err(AppError::conflict(
                    "component already has a different artifact; packages are immutable",
                ));
            }
            Ok((StatusCode::OK, Json(artifact_response(existing, false))))
        }
    }
}

/// `GET /api/v1/components/{id}/artifact` — serve the bytes only after the
/// stored file re-hashes to its recorded content address.
///
/// `id` may be either the package UUID or the package's `component_id` text.
/// When a text `component_id` is supplied it is resolved to the package UUID
/// before fetching the artifact.
pub async fn get_component_artifact(
    State(state): State<AppState>,
    Path(id): Path<String>,
    auth: OptionalSignedRequest,
    headers: HeaderMap,
) -> Result<Response, AppError> {
    let package_id = resolve_package_id(&state, &id).await?;

    let component = fetch_component(&state, package_id).await?;
    let path = format!("/api/v1/components/{id}/artifact");
    let verdict = privacy::verdict_for(
        &state.pool,
        &[
            &package_id.to_string(),
            &component.component_id,
            &component.physical_entity_id,
        ],
    )
    .await?;
    match verdict.state {
        PrivacyState::Tombstoned => {
            return Err(AppError::not_found("component has been tombstoned"));
        }
        privacy_state if privacy_state.redacts() => {
            return Err(AppError::Forbidden(
                "component artifact has been redacted by a protocol privacy decision".into(),
            ));
        }
        privacy_state if privacy_state.hides_from_public() => {
            enforce_component_access(
                "private",
                &component.access_policy,
                auth.0.as_ref(),
                &headers,
                "GET",
                &path,
            )?;
        }
        _ => {}
    }
    enforce_component_access(
        &component.privacy_classification,
        &component.access_policy,
        auth.0.as_ref(),
        &headers,
        "GET",
        &path,
    )?;

    let artifact = fetch_artifact(&state, package_id)
        .await?
        .ok_or_else(|| AppError::not_found(format!("component {id} has no stored artifact")))?;

    let public_cache = component
        .privacy_classification
        .eq_ignore_ascii_case("public")
        && verdict.state.is_public();
    let etag = format!("\"{}\"", artifact.content_address);
    if public_cache
        && headers
            .get(header::IF_NONE_MATCH)
            .and_then(|value| value.to_str().ok())
            .is_some_and(|value| {
                value
                    .split(',')
                    .any(|candidate| candidate.trim() == etag || candidate.trim() == "*")
            })
    {
        let mut response = Response::new(axum::body::Body::empty());
        let headers_mut = response.headers_mut();
        headers_mut.insert(
            header::ETAG,
            etag.parse()
                .expect("content address is a valid header value"),
        );
        headers_mut.insert(
            header::CACHE_CONTROL,
            header::HeaderValue::from_static("public, max-age=0, must-revalidate"),
        );
        headers_mut.insert(
            "x-content-sha256",
            artifact
                .content_address
                .parse()
                .expect("content address is a valid header value"),
        );
        return Ok(response);
    }

    let bytes = state
        .storage
        .load(&artifact.storage_ref)
        .await
        .map_err(|e| AppError::internal(format!("artifact storage read error: {e}")))?
        .ok_or_else(|| AppError::not_found("artifact bytes are no longer stored"))?;

    let actual = ContentAddress::of(&bytes).to_string();
    if actual != artifact.content_address {
        return Err(AppError::internal(
            "stored artifact bytes do not match their content address",
        ));
    }

    let mut response = Response::new(axum::body::Body::from(bytes));
    let headers_mut = response.headers_mut();
    let content_type = artifact
        .content_type
        .parse()
        .unwrap_or_else(|_| header::HeaderValue::from_static("application/octet-stream"));
    headers_mut.insert(header::CONTENT_TYPE, content_type);
    headers_mut.insert(
        header::ETAG,
        format!("\"{}\"", artifact.content_address)
            .parse()
            .expect("content address is a valid header value"),
    );
    headers_mut.insert(
        "x-content-sha256",
        artifact
            .content_address
            .parse()
            .expect("content address is a valid header value"),
    );
    if public_cache {
        headers_mut.insert(
            header::CACHE_CONTROL,
            header::HeaderValue::from_static("public, max-age=0, must-revalidate"),
        );
    } else {
        headers_mut.insert(
            header::CACHE_CONTROL,
            header::HeaderValue::from_static("no-store"),
        );
    }
    Ok(response)
}

pub fn enforce_component_access(
    privacy_classification: &str,
    access_policy: &serde_json::Value,
    auth: Option<&SignedRequest>,
    headers: &axum::http::HeaderMap,
    method: &str,
    path: &str,
) -> Result<(), AppError> {
    if privacy_classification.eq_ignore_ascii_case("public") {
        return Ok(());
    }

    let wallet = headers
        .get("x-wallet")
        .and_then(|value| value.to_str().ok())
        .ok_or_else(|| AppError::unauthorized("x-wallet required for private component"))?;
    let auth = auth
        .ok_or_else(|| AppError::unauthorized("signed request required for private component"))?;
    auth.verify_wallet(wallet, method, path)?;

    if access_policy
        .get("owner_wallet")
        .and_then(|value| value.as_str())
        == Some(wallet)
    {
        return Ok(());
    }
    if access_policy
        .get("allowed_wallets")
        .and_then(|value| value.as_array())
        .is_some_and(|allowed| allowed.iter().any(|value| value.as_str() == Some(wallet)))
    {
        return Ok(());
    }

    Err(AppError::Forbidden(
        "wallet is not authorized to access private component".into(),
    ))
}

// ---------------------------------------------------------------------------
// GET /api/v1/components?physical_entity_id=...
// ---------------------------------------------------------------------------

#[derive(Debug, Deserialize)]
pub struct ListComponentsParams {
    pub physical_entity_id: Option<String>,
    #[serde(default = "default_limit")]
    pub limit: usize,
}

fn default_limit() -> usize {
    50
}

const LIST_COMPONENTS: &str = "SELECT id, component_id, component_version, \
    physical_entity_id, component_type, validation_state, geometry_digest, \
    digest_algorithm_version, source_artifact_digest, processing_manifest_digest, \
    package_digest, processing_manifest, evidence_support_map, asset_kind, \
    tolerance_profile_ref, crs, elevation_ref, vertical_units, \
    bounding_volume, spatial_extent, resolution, lod, \
    reconstruction_engine_id, reconstruction_engine_version, \
    creation_timestamp, provenance_classification, privacy_classification, \
    access_policy, version_lineage, accuracy_assessment, created_at \
    FROM component_packages";

pub async fn list_components(
    State(state): State<AppState>,
    Query(params): Query<ListComponentsParams>,
    auth: OptionalSignedRequest,
    headers: axum::http::HeaderMap,
) -> Result<Json<Vec<ComponentRow>>, AppError> {
    let limit = params.limit.min(500);
    let rows: Vec<ComponentRow> = match &params.physical_entity_id {
        Some(peid) => sqlx::query_as::<_, ComponentRow>(
            format!(
                "{LIST_COMPONENTS} WHERE physical_entity_id = $1 ORDER BY created_at DESC LIMIT $2"
            )
            .as_str(),
        )
        .bind(peid)
        .bind(limit as i64)
        .fetch_all(&state.pool)
        .await
        .map_err(|e| AppError::internal(format!("query failed: {e}")))?,
        None => sqlx::query_as::<_, ComponentRow>(
            format!("{LIST_COMPONENTS} ORDER BY created_at DESC LIMIT $1").as_str(),
        )
        .bind(limit as i64)
        .fetch_all(&state.pool)
        .await
        .map_err(|e| AppError::internal(format!("query failed: {e}")))?,
    };

    let wallet = headers
        .get("x-wallet")
        .and_then(|value| value.to_str().ok());
    let signed = auth.0.as_ref();
    let candidate_keys: Vec<String> = rows
        .iter()
        .flat_map(|row| {
            [
                row.id.to_string(),
                row.component_id.clone(),
                row.physical_entity_id.clone(),
            ]
        })
        .collect();
    let privacy_map = privacy::effective_many(&state.pool, &candidate_keys).await?;

    let rows = rows
        .into_iter()
        .filter_map(|row| {
            let privacy_state = [
                row.id.to_string(),
                row.component_id.clone(),
                row.physical_entity_id.clone(),
            ]
            .iter()
            .filter_map(|key| privacy_map.get(&privacy::normalize_subject(key)))
            .map(|entry| entry.state)
            .max_by_key(|state| state.severity())
            .unwrap_or(PrivacyState::Public);

            if privacy_state == PrivacyState::Tombstoned {
                return None;
            }
            if privacy_state.redacts() {
                return Some(redact_component(row));
            }

            let public = row.privacy_classification.eq_ignore_ascii_case("public");
            if public && !privacy_state.hides_from_public() {
                return Some(row);
            }
            let wallet = wallet?;
            let signed = signed?;
            (signed
                .verify_wallet(wallet, "GET", "/api/v1/components")
                .is_ok()
                && wallet_authorized(&row.access_policy, wallet))
            .then_some(row)
        })
        .collect();

    Ok(Json(rows))
}

fn wallet_authorized(access_policy: &serde_json::Value, wallet: &str) -> bool {
    access_policy
        .get("owner_wallet")
        .and_then(|value| value.as_str())
        == Some(wallet)
        || access_policy
            .get("allowed_wallets")
            .and_then(|value| value.as_array())
            .is_some_and(|allowed| allowed.iter().any(|value| value.as_str() == Some(wallet)))
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::auth::ApiAuthority;
    use crate::storage::StorageBackend;
    use ed25519_dalek::{Signer, SigningKey, VerifyingKey};
    use std::sync::Arc;
    use terra_geo::component_package::BoundingVolume;

    fn base_package() -> ComponentPackage {
        ComponentPackage {
            component_id: "comp-001".into(),
            physical_entity_id: "parcel-001".into(),
            parent_id: None,
            related_ids: None,
            component_type: "roof".into(),
            geometry_artifact: "https://storage.example.com/roof.glb".into(),
            format: "model/gltf-binary".into(),
            format_version: "2.0".into(),
            geometry_digest: "c086375a396fbdb68d5c636c95267bf4f5a504ebe9426cadd3e4b766520737ce"
                .into(),
            digest_algorithm_version: "terra-geom".into(),
            crs: "EPSG:4326".into(),
            elevation_ref: "EGM2008".into(),
            vertical_units: "m".into(),
            local_frame: None,
            global_transform: None,
            bounding_volume: BoundingVolume {
                min: vec![8.5, 47.4, 390.0],
                max: vec![8.6, 47.5, 410.0],
            },
            spatial_extent: serde_json::json!({
                "type": "Polygon",
                "coordinates": [[
                    [8.5, 47.4, 400.0],
                    [8.6, 47.4, 401.0],
                    [8.6, 47.5, 402.0],
                    [8.5, 47.5, 401.0],
                    [8.5, 47.4, 400.0],
                ]]
            }),
            resolution: 0.1,
            lod: 2,
            source_evidence_refs: vec!["capture-001".into()],
            reconstruction_engine_id: "photogrammetry-engine".into(),
            reconstruction_engine_version: "1.2.0".into(),
            processing_configuration: None,
            creation_timestamp: "2026-11-02T20:00:00Z".into(),
            resource_usage_receipt: None,
            accuracy: None,
            uncertainty: Some(0.1),
            coverage: None,
            confidence: Some(0.95),
            provenance_classification: "reconstructed".into(),
            dependencies: None,
            overlap_ids: None,
            privacy_classification: "public".into(),
            access_policy: serde_json::json!({ "read": "public" }),
            validation_state: "pending".into(),
            version_lineage: serde_json::json!({ "previous_version_id": null }),
            evidence_support_map: None,
            source_artifact_digest: None,
            processing_manifest_digest: None,
            asset_kind: None,
            tolerance_profile_ref: None,
            accuracy_input: None,
        }
    }

    /// Create a `SignedRequest` for an artifact upload at `id` covering the
    /// exact body bytes (the upload handler verifies the body hash).
    fn signed_upload_request(id: &str, body: &[u8]) -> SignedRequest {
        // A repeated (signature, timestamp) pair is rejected by the replay
        // cache, so every call gets a distinct timestamp. The offset stays
        // inside the ±60 s acceptance window for the handful of calls a test
        // makes.
        static OFFSET: std::sync::atomic::AtomicI64 = std::sync::atomic::AtomicI64::new(0);
        let key = SigningKey::from_bytes(&[13u8; 32]);
        let body_hash_hex = format!("{:x}", Sha256::digest(body));
        let timestamp = chrono::Utc::now().timestamp()
            + OFFSET.fetch_add(1, std::sync::atomic::Ordering::Relaxed);
        let payload =
            format!("PUT\n/api/v1/components/{id}/artifact\n{body_hash_hex}\n{timestamp}");
        SignedRequest {
            signature: key.sign(payload.as_bytes()),
            timestamp,
            body_hash_hex,
        }
    }

    /// Create a properly signed `SignedRequest` for `submit_component`.
    /// The signature covers `POST\n/api/v1/components\n{body_hash}\n{timestamp}`
    /// so that `auth.verify` succeeds against the matching authority key.
    fn signed_submit_request(pkg: &ComponentPackage) -> SignedRequest {
        let signing_key = SigningKey::from_bytes(&[13u8; 32]);
        let verify_key = VerifyingKey::from(&signing_key);
        let _ = verify_key; // used by test state's ApiAuthority(Some(...))

        let pkg_json = serde_json::to_string(pkg).unwrap();
        let body_hash = format!("{:x}", Sha256::digest(pkg_json.as_bytes()));
        let timestamp = chrono::Utc::now().timestamp();
        let payload = format!("POST\n/api/v1/components\n{body_hash}\n{timestamp}");
        let signature = signing_key.sign(payload.as_bytes());

        SignedRequest {
            signature,
            timestamp,
            body_hash_hex: body_hash,
        }
    }

    fn artifact_headers(content_type: &str) -> HeaderMap {
        let mut headers = HeaderMap::new();
        headers.insert(
            header::CONTENT_TYPE,
            content_type.parse().expect("valid content type"),
        );
        headers
    }

    #[tokio::test]
    async fn wallet_signed_component_submission_is_accepted() {
        use ed25519_dalek::Signer;

        let Ok(database_url) = std::env::var("DATABASE_URL") else {
            eprintln!("skipping DB-backed wallet component test: DATABASE_URL is not set");
            return;
        };
        let pool = sqlx::PgPool::connect(&database_url)
            .await
            .expect("connect test database");
        let dir = tempfile::tempdir().expect("temp storage dir");
        let state = AppState {
            pool: pool.clone(),
            geo: None,
            api_authority: ApiAuthority(Some(VerifyingKey::from(&SigningKey::from_bytes(
                &[13u8; 32],
            )))),
            api_pq_authority: None,
            api_slh_dsa_authority: None,
            api_root_ml_dsa_authority: None,
            vrf_oracle_pubkey: None,
            storage: Arc::new(StorageBackend::Local {
                root: dir.path().to_path_buf(),
            }),
            zk: None,
        };
        let wallet_key = SigningKey::from_bytes(&[14u8; 32]);
        let wallet = bs58::encode(wallet_key.verifying_key().as_bytes()).into_string();
        let mut pkg = base_package();
        pkg.component_id = format!("comp-wallet-{}", Uuid::new_v4());
        let expected_component_id = pkg.component_id.clone();
        let body_hash = "a".repeat(64);
        let timestamp = chrono::Utc::now().timestamp();
        let payload = format!("POST\n/api/v1/components\n{body_hash}\n{timestamp}");
        let auth = SignedRequest {
            signature: wallet_key.sign(payload.as_bytes()),
            timestamp,
            body_hash_hex: body_hash,
        };
        let mut headers = HeaderMap::new();
        headers.insert("x-wallet", wallet.parse().unwrap());
        let (status, Json(row)) = submit_component(
            State(state.clone()),
            auth,
            headers,
            Json(SubmitComponent {
                package: pkg,
                geometry: None,
                processing_manifest: None,
            }),
        )
        .await
        .expect("wallet-signed component submission");
        assert_eq!(status, StatusCode::CREATED);
        assert_eq!(row.component_id, expected_component_id);
        sqlx::query("DELETE FROM component_packages WHERE id = $1")
            .bind(row.id)
            .execute(&pool)
            .await
            .expect("clean up wallet component");
    }

    #[tokio::test]
    async fn artifact_upload_and_retrieval_roundtrip() {
        let Ok(database_url) = std::env::var("DATABASE_URL") else {
            eprintln!("skipping DB-backed component artifact test: DATABASE_URL is not set");
            return;
        };
        let pool = sqlx::PgPool::connect(&database_url)
            .await
            .expect("connect test database");
        let dir = tempfile::tempdir().expect("temp storage dir");
        let state = AppState {
            pool: pool.clone(),
            geo: None,
            api_authority: ApiAuthority(Some(VerifyingKey::from(&SigningKey::from_bytes(
                &[13u8; 32],
            )))),
            api_pq_authority: None,
            api_slh_dsa_authority: None,
            api_root_ml_dsa_authority: None,
            vrf_oracle_pubkey: None,
            storage: Arc::new(StorageBackend::Local {
                root: dir.path().to_path_buf(),
            }),
            zk: None,
        };

        let mut pkg = base_package();
        pkg.component_id = format!("comp-artifact-{}", Uuid::new_v4());
        let (status, Json(row)) = submit_component(
            State(state.clone()),
            signed_submit_request(&pkg),
            HeaderMap::new(),
            Json(SubmitComponent {
                package: pkg,
                geometry: None,
                processing_manifest: None,
            }),
        )
        .await
        .unwrap();
        assert_eq!(status, StatusCode::CREATED);

        let bytes = Bytes::from_static(b"glTF artifact bytes");
        let expected = ContentAddress::of(&bytes).to_string();
        let upload_id = row.id.to_string();
        let (status, Json(first)) = upload_component_artifact(
            State(state.clone()),
            Path(upload_id.clone()),
            signed_upload_request(&upload_id, &bytes),
            artifact_headers("model/gltf-binary"),
            bytes.clone(),
        )
        .await
        .unwrap();
        assert_eq!(status, StatusCode::CREATED);
        assert!(first.created);
        assert_eq!(first.content_address, expected);

        let (status, Json(second)) = upload_component_artifact(
            State(state.clone()),
            Path(upload_id.clone()),
            signed_upload_request(&upload_id, &bytes),
            artifact_headers("model/gltf-binary"),
            bytes.clone(),
        )
        .await
        .unwrap();
        assert_eq!(status, StatusCode::OK);
        assert!(!second.created);

        let response = get_component_artifact(
            State(state.clone()),
            Path(row.id.to_string()),
            OptionalSignedRequest(None),
            HeaderMap::new(),
        )
        .await
        .unwrap();
        assert_eq!(
            response.headers().get(header::CONTENT_TYPE).unwrap(),
            "model/gltf-binary"
        );
        assert_eq!(
            response
                .headers()
                .get("x-content-sha256")
                .unwrap()
                .to_str()
                .unwrap(),
            expected
        );
        let body = axum::body::to_bytes(response.into_body(), 1024)
            .await
            .unwrap();
        assert_eq!(body.as_ref(), bytes.as_ref());

        let different = Bytes::from_static(b"different artifact");
        let err = upload_component_artifact(
            State(state.clone()),
            Path(upload_id.clone()),
            signed_upload_request(&upload_id, &different),
            artifact_headers("model/gltf-binary"),
            different,
        )
        .await
        .unwrap_err();
        assert!(matches!(err, AppError::Conflict(_)));

        sqlx::query("DELETE FROM component_packages WHERE id = $1")
            .bind(row.id)
            .execute(&pool)
            .await
            .expect("clean up test component");
    }

    #[tokio::test]
    async fn artifact_upload_rejects_declared_digest_mismatch() {
        let Ok(database_url) = std::env::var("DATABASE_URL") else {
            eprintln!("skipping DB-backed artifact digest test: DATABASE_URL is not set");
            return;
        };
        let pool = sqlx::PgPool::connect(&database_url)
            .await
            .expect("connect test database");
        let dir = tempfile::tempdir().expect("temp storage dir");
        let state = AppState {
            pool: pool.clone(),
            geo: None,
            api_authority: ApiAuthority(Some(VerifyingKey::from(&SigningKey::from_bytes(
                &[13u8; 32],
            )))),
            api_pq_authority: None,
            api_slh_dsa_authority: None,
            api_root_ml_dsa_authority: None,
            vrf_oracle_pubkey: None,
            storage: Arc::new(StorageBackend::Local {
                root: dir.path().to_path_buf(),
            }),
            zk: None,
        };

        let mut pkg = base_package();
        pkg.component_id = format!("comp-artifact-{}", Uuid::new_v4());
        let (_, Json(row)) = submit_component(
            State(state.clone()),
            signed_submit_request(&pkg),
            HeaderMap::new(),
            Json(SubmitComponent {
                package: pkg,
                geometry: None,
                processing_manifest: None,
            }),
        )
        .await
        .unwrap();

        let mut headers = artifact_headers("model/gltf-binary");
        headers.insert(
            "x-content-sha256",
            ContentAddress::of(b"something else")
                .to_string()
                .parse()
                .unwrap(),
        );
        let upload_id = row.id.to_string();
        let body = Bytes::from_static(b"actual artifact");
        let err = upload_component_artifact(
            State(state.clone()),
            Path(upload_id.clone()),
            signed_upload_request(&upload_id, &body),
            headers,
            body,
        )
        .await
        .unwrap_err();
        assert!(matches!(err, AppError::BadRequest(_)));

        sqlx::query("DELETE FROM component_packages WHERE id = $1")
            .bind(row.id)
            .execute(&pool)
            .await
            .expect("clean up test component");
    }

    #[tokio::test]
    async fn artifact_retrieval_by_component_id_text() {
        let Ok(database_url) = std::env::var("DATABASE_URL") else {
            eprintln!("skipping DB-backed artifact retrieval test: DATABASE_URL is not set");
            return;
        };
        let pool = sqlx::PgPool::connect(&database_url)
            .await
            .expect("connect test database");
        let dir = tempfile::tempdir().expect("temp storage dir");
        let state = AppState {
            pool: pool.clone(),
            geo: None,
            api_authority: ApiAuthority(Some(VerifyingKey::from(&SigningKey::from_bytes(
                &[13u8; 32],
            )))),
            api_pq_authority: None,
            api_slh_dsa_authority: None,
            api_root_ml_dsa_authority: None,
            vrf_oracle_pubkey: None,
            storage: Arc::new(StorageBackend::Local {
                root: dir.path().to_path_buf(),
            }),
            zk: None,
        };

        let mut pkg = base_package();
        pkg.component_id = format!("comp-artifact-id-text-{}", Uuid::new_v4());
        let pkg_component_id = pkg.component_id.clone();
        let (_, Json(row)) = submit_component(
            State(state.clone()),
            signed_submit_request(&pkg),
            HeaderMap::new(),
            Json(SubmitComponent {
                package: pkg,
                geometry: None,
                processing_manifest: None,
            }),
        )
        .await
        .unwrap();
        assert_eq!(row.component_id, pkg_component_id);

        let bytes = Bytes::from_static(b"glTF artifact bytes");
        let _content_address = ContentAddress::of(&bytes).to_string();
        // Upload by component_id TEXT as well, so both directions of the
        // data-plane address contract are exercised.
        let _ = upload_component_artifact(
            State(state.clone()),
            Path(pkg_component_id.clone()),
            signed_upload_request(&pkg_component_id, &bytes),
            artifact_headers("model/gltf-binary"),
            bytes.clone(),
        )
        .await
        .unwrap();

        // Retrieve by component_id TEXT (not UUID) — the frontend path.
        let response = get_component_artifact(
            State(state.clone()),
            Path(row.component_id.clone()),
            OptionalSignedRequest(None),
            HeaderMap::new(),
        )
        .await
        .unwrap();
        assert_eq!(
            response.headers().get(header::CONTENT_TYPE).unwrap(),
            "model/gltf-binary"
        );
        let body = axum::body::to_bytes(response.into_body(), 1024)
            .await
            .unwrap();
        assert_eq!(body.as_ref(), bytes.as_ref());

        sqlx::query("DELETE FROM component_packages WHERE id = $1")
            .bind(row.id)
            .execute(&pool)
            .await
            .expect("clean up test component");
    }

    #[tokio::test]
    async fn submit_component_rejects_simulated_provenance() {
        let Ok(database_url) = std::env::var("DATABASE_URL") else {
            eprintln!("skipping DB-backed provenance test: DATABASE_URL is not set");
            return;
        };
        let pool = sqlx::PgPool::connect(&database_url)
            .await
            .expect("connect test database");
        let dir = tempfile::tempdir().expect("temp storage dir");
        let state = AppState {
            pool: pool.clone(),
            geo: None,
            api_authority: ApiAuthority(Some(VerifyingKey::from(&SigningKey::from_bytes(
                &[13u8; 32],
            )))),
            api_pq_authority: None,
            api_slh_dsa_authority: None,
            api_root_ml_dsa_authority: None,
            vrf_oracle_pubkey: None,
            storage: Arc::new(StorageBackend::Local {
                root: dir.path().to_path_buf(),
            }),
            zk: None,
        };

        let mut pkg = base_package();
        pkg.component_id = format!("comp-provenance-{}", Uuid::new_v4());
        pkg.provenance_classification = "simulated".into();
        let pkg_component_id = pkg.component_id.clone();

        let result = submit_component(
            State(state.clone()),
            signed_submit_request(&pkg),
            HeaderMap::new(),
            Json(SubmitComponent {
                package: pkg,
                geometry: None,
                processing_manifest: None,
            }),
        )
        .await;

        assert!(result.is_err());
        match result.err().unwrap() {
            AppError::BadRequest(msg) => {
                assert!(msg.contains("simulated"));
                assert!(msg.contains("app-overlay-anchoring.md"));
            }
            other => panic!("expected BadRequest, got {:?}", other),
        }

        sqlx::query("DELETE FROM component_packages WHERE component_id LIKE $1")
            .bind(&pkg_component_id)
            .execute(&pool)
            .await
            .expect("clean up test component");
    }

    #[tokio::test]
    async fn submit_component_verifies_geometry_digest_match() {
        let Ok(database_url) = std::env::var("DATABASE_URL") else {
            eprintln!("skipping DB-backed geometry digest test: DATABASE_URL is not set");
            return;
        };
        let pool = sqlx::PgPool::connect(&database_url)
            .await
            .expect("connect test database");
        let dir = tempfile::tempdir().expect("temp storage dir");
        let state = AppState {
            pool: pool.clone(),
            geo: None,
            api_authority: ApiAuthority(Some(VerifyingKey::from(&SigningKey::from_bytes(
                &[13u8; 32],
            )))),
            api_pq_authority: None,
            api_slh_dsa_authority: None,
            api_root_ml_dsa_authority: None,
            vrf_oracle_pubkey: None,
            storage: Arc::new(StorageBackend::Local {
                root: dir.path().to_path_buf(),
            }),
            zk: None,
        };

        let mut pkg = base_package();
        pkg.component_id = format!("comp-digest-match-{}", Uuid::new_v4());
        // This GeoJSON matches pkg.geometry_digest ("c086375a…37ce").
        pkg.geometry_artifact = "https://storage.example.com/roof.geojson".into();
        let geometry = serde_json::json!({
            "crs": "EPSG:4326",
            "elevation_ref": "EGM2008",
            "vertical_units": "m",
            "precision": 3,
            "type": "Point",
            "coordinates": [8.5, 47.4, 400]
        });

        let result = submit_component(
            State(state.clone()),
            signed_submit_request(&pkg),
            HeaderMap::new(),
            Json(SubmitComponent {
                package: pkg,
                geometry: Some(geometry.to_string()),
                processing_manifest: None,
            }),
        )
        .await;

        assert!(
            result.is_ok(),
            "matching geometry digest should be accepted"
        );
        let (_status, Json(row)) = result.unwrap();
        assert_eq!(
            row.geometry_digest,
            "c086375a396fbdb68d5c636c95267bf4f5a504ebe9426cadd3e4b766520737ce"
        );

        sqlx::query("DELETE FROM component_packages WHERE id = $1")
            .bind(row.id)
            .execute(&pool)
            .await
            .expect("clean up test component");
    }

    #[tokio::test]
    async fn submit_component_rejects_geometry_digest_mismatch() {
        let Ok(database_url) = std::env::var("DATABASE_URL") else {
            eprintln!("skipping DB-backed geometry digest mismatch test: DATABASE_URL is not set");
            return;
        };
        let pool = sqlx::PgPool::connect(&database_url)
            .await
            .expect("connect test database");
        let dir = tempfile::tempdir().expect("temp storage dir");
        let state = AppState {
            pool: pool.clone(),
            geo: None,
            api_authority: ApiAuthority(Some(VerifyingKey::from(&SigningKey::from_bytes(
                &[13u8; 32],
            )))),
            api_pq_authority: None,
            api_slh_dsa_authority: None,
            api_root_ml_dsa_authority: None,
            vrf_oracle_pubkey: None,
            storage: Arc::new(StorageBackend::Local {
                root: dir.path().to_path_buf(),
            }),
            zk: None,
        };

        let mut pkg = base_package();
        pkg.component_id = format!("comp-digest-mismatch-{}", Uuid::new_v4());
        // This GeoJSON has all required fields but different coordinates, so
        // its canonical digest won't match pkg.geometry_digest.
        let geometry = serde_json::json!({
            "crs": "EPSG:4326",
            "elevation_ref": "EGM2008",
            "vertical_units": "m",
            "precision": 3,
            "type": "Point",
            "coordinates": [9.9, 9.9, 999.0]
        });

        let result = submit_component(
            State(state.clone()),
            signed_submit_request(&pkg),
            HeaderMap::new(),
            Json(SubmitComponent {
                package: pkg,
                geometry: Some(geometry.to_string()),
                processing_manifest: None,
            }),
        )
        .await;

        assert!(
            result.is_err(),
            "mismatching geometry digest should be rejected"
        );
        match result.err().unwrap() {
            AppError::BadRequest(msg) => {
                assert!(
                    msg.contains("digest integrity"),
                    "unexpected message: {msg}"
                );
            }
            other => panic!("expected BadRequest, got {:?}", other),
        }
    }
    #[tokio::test]
    async fn submit_component_persists_accuracy_assessment_and_rejects_unsupported_claim() {
        let Ok(database_url) = std::env::var("DATABASE_URL") else {
            eprintln!("skipping DB-backed accuracy test: DATABASE_URL is not set");
            return;
        };
        let pool = sqlx::PgPool::connect(&database_url)
            .await
            .expect("connect test database");
        let dir = tempfile::tempdir().expect("temp storage dir");
        let state = AppState {
            pool: pool.clone(),
            geo: None,
            api_authority: ApiAuthority(Some(VerifyingKey::from(&SigningKey::from_bytes(
                &[13u8; 32],
            )))),
            api_pq_authority: None,
            api_slh_dsa_authority: None,
            api_root_ml_dsa_authority: None,
            vrf_oracle_pubkey: None,
            storage: Arc::new(StorageBackend::Local {
                root: dir.path().to_path_buf(),
            }),
            zk: None,
        };

        let mut pkg = base_package();
        pkg.component_id = format!("comp-accuracy-{}", Uuid::new_v4());
        pkg.accuracy_input = Some(
            terra_geo::reconstruction_accuracy::ReconstructionAccuracyInput {
                resolution_m: pkg.resolution,
                capture_method:
                    terra_geo::reconstruction_accuracy::ReconstructionCaptureMethod::Drone,
                camera_calibrated: Some(true),
                crs: Some("EPSG:4326".into()),
                elevation_reference: Some("EGM2008".into()),
                processing_quality: Some(
                    terra_geo::reconstruction_accuracy::ProcessingQuality::High,
                ),
                control_points: Some(vec![
                    terra_geo::reconstruction_accuracy::ReconstructionControlPoint {
                        id: "gcp-1".into(),
                        point_type: terra_geo::reconstruction_accuracy::ControlPointType::Survey,
                        x: Some(0.1),
                        y: Some(0.1),
                        residual_m: None,
                    },
                    terra_geo::reconstruction_accuracy::ReconstructionControlPoint {
                        id: "gcp-2".into(),
                        point_type: terra_geo::reconstruction_accuracy::ControlPointType::Survey,
                        x: Some(0.9),
                        y: Some(0.1),
                        residual_m: None,
                    },
                    terra_geo::reconstruction_accuracy::ReconstructionControlPoint {
                        id: "gcp-3".into(),
                        point_type: terra_geo::reconstruction_accuracy::ControlPointType::Survey,
                        x: Some(0.5),
                        y: Some(0.9),
                        residual_m: None,
                    },
                ]),
                independent_checkpoints: Some(vec![
                    terra_geo::reconstruction_accuracy::IndependentCheckpoint {
                        id: "cp-1".into(),
                        residual_m: 0.02,
                    },
                    terra_geo::reconstruction_accuracy::IndependentCheckpoint {
                        id: "cp-2".into(),
                        residual_m: 0.03,
                    },
                ]),
                relative_accuracy_m: Some(0.02),
                uncertainty_m: Some(0.03),
                claimed_absolute_accuracy_m: None,
            },
        );
        pkg.accuracy = Some(0.05);

        let (status, Json(row)) = submit_component(
            State(state.clone()),
            signed_submit_request(&pkg),
            HeaderMap::new(),
            Json(SubmitComponent {
                package: pkg.clone(),
                geometry: None,
                processing_manifest: None,
            }),
        )
        .await
        .unwrap();
        assert_eq!(status, StatusCode::CREATED);
        let assessment = row.accuracy_assessment.expect("assessment persisted");
        assert_eq!(assessment["absolute"]["grade"], "centimeter");
        assert_eq!(assessment["resolution"]["value_m"], 0.1);

        let mut unsupported = pkg.clone();
        unsupported.component_id = format!("comp-accuracy-claim-{}", Uuid::new_v4());
        unsupported
            .accuracy_input
            .as_mut()
            .unwrap()
            .independent_checkpoints = None;
        unsupported.accuracy = Some(0.02);
        let err = submit_component(
            State(state.clone()),
            signed_submit_request(&unsupported),
            HeaderMap::new(),
            Json(SubmitComponent {
                package: unsupported,
                geometry: None,
                processing_manifest: None,
            }),
        )
        .await
        .unwrap_err();
        assert!(matches!(err, AppError::BadRequest(_)));

        sqlx::query("DELETE FROM component_packages WHERE id = $1")
            .bind(row.id)
            .execute(&pool)
            .await
            .expect("clean up test component");
    }

    fn signed_post_path(path: &str) -> SignedRequest {
        static OFFSET: std::sync::atomic::AtomicI64 = std::sync::atomic::AtomicI64::new(0);
        let key = SigningKey::from_bytes(&[13u8; 32]);
        let digest = hex::encode([0x5au8; 32]);
        let timestamp = chrono::Utc::now().timestamp()
            + OFFSET.fetch_add(1, std::sync::atomic::Ordering::Relaxed);
        let payload = format!("POST\n{path}\n{digest}\n{timestamp}");
        SignedRequest {
            signature: key.sign(payload.as_bytes()),
            timestamp,
            body_hash_hex: digest,
        }
    }

    #[tokio::test]
    async fn amendment_fields_digest_alias_and_validation_transitions() {
        let Ok(database_url) = std::env::var("DATABASE_URL") else {
            eprintln!("skipping DB-backed component amendment test: DATABASE_URL is not set");
            return;
        };
        let pool = sqlx::PgPool::connect(&database_url)
            .await
            .expect("connect test database");
        let dir = tempfile::tempdir().expect("temp storage dir");
        let state = AppState {
            pool: pool.clone(),
            geo: None,
            api_authority: ApiAuthority(Some(VerifyingKey::from(&SigningKey::from_bytes(
                &[13u8; 32],
            )))),
            api_pq_authority: None,
            api_slh_dsa_authority: None,
            api_root_ml_dsa_authority: None,
            vrf_oracle_pubkey: None,
            storage: Arc::new(StorageBackend::Local {
                root: dir.path().to_path_buf(),
            }),
            zk: None,
        };

        let mut pkg = base_package();
        let component_id = format!("comp-amendment-{}", Uuid::new_v4());
        pkg.component_id = component_id.clone();
        pkg.provenance_classification = "surveyed".into();
        pkg.asset_kind = Some("canonical_measurement".into());
        pkg.tolerance_profile_ref = Some("measurement/standard-v1".into());
        pkg.source_artifact_digest = Some("c".repeat(64));
        pkg.evidence_support_map = Some(serde_json::json!({
            "regions": [{
                "region_id": "roof-plane-1",
                "component_type": "roof",
                "provenance_class": "surveyed",
                "source_evidence_ids": ["capture-001"],
                "uncertainty": {
                    "method": "gnss-rtk-checkpoints",
                    "status": "measured",
                    "value": 0.05,
                    "units": "m"
                }
            }]
        }));
        let manifest = terra_geo::component_package::ProcessingManifest {
            input_evidence_ids: vec!["capture-001".into()],
            input_digests: vec!["a".repeat(64)],
            engine_id: "photogrammetry-engine".into(),
            software_version: "1.2.0".into(),
            processing_mode: "deterministic".into(),
            output_artifact_digest: "b".repeat(64),
            canonical_geometry_digest: pkg.geometry_digest.clone(),
            quality_uncertainty_report: serde_json::json!({
                "status": "estimated",
                "method": "control-point-rms",
                "value": 0.05,
                "units": "m"
            }),
            ..Default::default()
        };
        let expected_manifest_digest =
            terra_geo::component_package::processing_manifest_digest(&manifest);

        let (status, Json(row)) = submit_component(
            State(state.clone()),
            signed_submit_request(&pkg),
            HeaderMap::new(),
            Json(SubmitComponent {
                package: pkg.clone(),
                geometry: None,
                processing_manifest: Some(manifest.clone()),
            }),
        )
        .await
        .expect("submit amended package");
        assert_eq!(status, StatusCode::CREATED);
        assert_eq!(row.component_version, "v1");
        assert_eq!(
            row.processing_manifest_digest.as_deref(),
            Some(expected_manifest_digest.as_str())
        );
        assert!(row.processing_manifest.is_some());
        assert_eq!(
            row.source_artifact_digest.as_deref(),
            Some("c".repeat(64).as_str())
        );
        assert_eq!(row.asset_kind.as_deref(), Some("canonical_measurement"));
        assert_eq!(
            row.tolerance_profile_ref.as_deref(),
            Some("measurement/standard-v1")
        );
        assert!(row.evidence_support_map.is_some());
        let package_digest = row
            .package_digest
            .clone()
            .expect("server-computed package digest");
        assert_eq!(package_digest.len(), 64);
        let mut prepared_pkg = pkg.clone();
        prepared_pkg.processing_manifest_digest = Some(expected_manifest_digest.clone());
        assert_eq!(
            package_digest,
            terra_geo::component_package::package_content_digest(&prepared_pkg)
        );

        // Alias resolution: UUID alias, component_id and package digest all
        // resolve to the same stored package.
        assert_eq!(
            resolve_package_id(&state, &component_id).await.unwrap(),
            row.id
        );
        assert_eq!(
            resolve_package_id(&state, &row.id.to_string())
                .await
                .unwrap(),
            row.id
        );
        assert_eq!(
            resolve_package_id(&state, &package_digest).await.unwrap(),
            row.id
        );
        assert!(matches!(
            resolve_package_id(&state, &"f".repeat(64)).await,
            Err(AppError::NotFound(_))
        ));

        // Manifest digest mismatch is rejected.
        let mut mismatch = pkg.clone();
        mismatch.component_id = format!("comp-amendment-mismatch-{}", Uuid::new_v4());
        mismatch.processing_manifest_digest = Some("d".repeat(64));
        let err = submit_component(
            State(state.clone()),
            signed_submit_request(&mismatch),
            HeaderMap::new(),
            Json(SubmitComponent {
                package: mismatch,
                geometry: None,
                processing_manifest: Some(manifest.clone()),
            }),
        )
        .await
        .expect_err("mismatched manifest digest must be rejected");
        assert!(matches!(err, AppError::BadRequest(_)));

        // Transition pending -> technically_valid is predicate-checked.
        let path = format!("/api/v1/components/{component_id}/validation-state");
        let Json(technically_valid) = update_validation_state(
            State(state.clone()),
            Path(component_id.clone()),
            signed_post_path(&path),
            HeaderMap::new(),
            Json(ValidationStateChange {
                to_state: "technically_valid".into(),
                reason: Some("conformance + support map checked".into()),
            }),
        )
        .await
        .expect("valid transition");
        assert_eq!(technically_valid.validation_state, "technically_valid");

        // Independent validity requires accuracy_input with independently
        // validated checkpoints; no silent promotion.
        let err = update_validation_state(
            State(state.clone()),
            Path(component_id.clone()),
            signed_post_path(&path),
            HeaderMap::new(),
            Json(ValidationStateChange {
                to_state: "independently_valid".into(),
                reason: None,
            }),
        )
        .await
        .expect_err("unvalidated independent transition must fail");
        assert!(matches!(err, AppError::BadRequest(_)));

        let Json(rejected) = update_validation_state(
            State(state.clone()),
            Path(component_id.clone()),
            signed_post_path(&path),
            HeaderMap::new(),
            Json(ValidationStateChange {
                to_state: "rejected".into(),
                reason: Some("evidence withdrawn".into()),
            }),
        )
        .await
        .expect("reject transition");
        assert_eq!(rejected.validation_state, "rejected");

        // Rejected is terminal.
        let err = update_validation_state(
            State(state.clone()),
            Path(component_id.clone()),
            signed_post_path(&path),
            HeaderMap::new(),
            Json(ValidationStateChange {
                to_state: "technically_valid".into(),
                reason: None,
            }),
        )
        .await
        .expect_err("rejected is terminal");
        assert!(matches!(err, AppError::BadRequest(_)));

        let transitions: Vec<(String, String)> = sqlx::query_as(
            "SELECT from_state, to_state FROM component_validation_transitions \
             WHERE component_package_id = $1 ORDER BY created_at ASC",
        )
        .bind(row.id)
        .fetch_all(&pool)
        .await
        .expect("query transitions");
        assert_eq!(
            transitions,
            vec![
                ("pending".to_string(), "technically_valid".to_string()),
                ("technically_valid".to_string(), "rejected".to_string()),
            ]
        );

        sqlx::query("DELETE FROM component_packages WHERE id = $1")
            .bind(row.id)
            .execute(&pool)
            .await
            .expect("clean up test component");
    }
}
