//! RFC-016 Phase 3 — off-chain privacy enforcement.
//!
//! The on-chain `PrivacyState` account is the only source of a *protocol*
//! privacy decision. This module consumes the indexer's typed mirror and:
//!
//! * computes the effective state (protocol decision, expiry, or a recorded
//!   temporary local safety measure);
//! * answers access questions for public representations;
//! * redacts instead of leaking when the protocol says `REDACTED`;
//! * writes audit rows that contain hashes and reason codes, never raw
//!   personal data;
//! * lets the API add a time-boxed local measure without inventing a protocol
//!   decision. An API can never make a decision permanent.
//!
//! All reads fail open only to the default `PUBLIC` state when no record
//! exists. A record is never simulated locally: enforcement is based on data
//! mirrored from the chain or an explicitly recorded local measure.

use axum::http::{HeaderMap, HeaderValue, header};
use axum::response::Response;
use chrono::{DateTime, Utc};
use serde::{Deserialize, Serialize};
use serde_json::{Value, json};
use sha2::{Digest, Sha256};
use sqlx::PgPool;
use std::collections::HashMap;
use uuid::Uuid;

use crate::auth::{SignedRequest, verify_pq_from_headers};
use crate::error::AppError;
use crate::state::AppState;

/// A local safety measure can never outlive the on-chain emergency window.
pub const MAX_LOCAL_MEASURE_SECS: i64 = 7 * 24 * 3600;

/// RFC-016 §4.7 privacy states. Wire values match `security.rs`.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum PrivacyState {
    Public,
    Restricted,
    Private,
    Redacted,
    TemporarilyProtected,
    UnderReview,
    Withdrawn,
    Tombstoned,
    Restored,
}

impl PrivacyState {
    pub fn from_code(code: i16) -> Option<Self> {
        Some(match code {
            0 => Self::Public,
            1 => Self::Restricted,
            2 => Self::Private,
            3 => Self::Redacted,
            4 => Self::TemporarilyProtected,
            5 => Self::UnderReview,
            6 => Self::Withdrawn,
            7 => Self::Tombstoned,
            8 => Self::Restored,
            _ => return None,
        })
    }

    pub fn code(self) -> i16 {
        match self {
            Self::Public => 0,
            Self::Restricted => 1,
            Self::Private => 2,
            Self::Redacted => 3,
            Self::TemporarilyProtected => 4,
            Self::UnderReview => 5,
            Self::Withdrawn => 6,
            Self::Tombstoned => 7,
            Self::Restored => 8,
        }
    }

    pub fn as_str(self) -> &'static str {
        match self {
            Self::Public => "PUBLIC",
            Self::Restricted => "RESTRICTED",
            Self::Private => "PRIVATE",
            Self::Redacted => "REDACTED",
            Self::TemporarilyProtected => "TEMPORARILY_PROTECTED",
            Self::UnderReview => "UNDER_REVIEW",
            Self::Withdrawn => "WITHDRAWN_FROM_PUBLIC_ACCESS",
            Self::Tombstoned => "TOMBSTONED",
            Self::Restored => "RESTORED",
        }
    }

    /// Public representations may be served without an authenticated owner.
    pub fn is_public(self) -> bool {
        matches!(self, Self::Public | Self::Restored)
    }

    /// The content must be served as a redacted placeholder.
    pub fn redacts(self) -> bool {
        matches!(self, Self::Redacted)
    }

    /// The subject must not be discoverable through public list/search APIs.
    pub fn hides_from_public(self) -> bool {
        matches!(
            self,
            Self::Restricted
                | Self::Private
                | Self::TemporarilyProtected
                | Self::UnderReview
                | Self::Withdrawn
                | Self::Tombstoned
        )
    }

    /// Used to pick the most restrictive state when one resource is linked to
    /// several subjects (package id, component id, physical entity id).
    pub fn severity(self) -> u8 {
        match self {
            Self::Public | Self::Restored => 0,
            Self::Redacted => 1,
            Self::Restricted
            | Self::Private
            | Self::TemporarilyProtected
            | Self::UnderReview
            | Self::Withdrawn => 2,
            Self::Tombstoned => 3,
        }
    }
}

impl Serialize for PrivacyState {
    fn serialize<S: serde::Serializer>(&self, serializer: S) -> Result<S::Ok, S::Error> {
        serializer.serialize_str(self.as_str())
    }
}

impl<'de> Deserialize<'de> for PrivacyState {
    fn deserialize<D: serde::Deserializer<'de>>(deserializer: D) -> Result<Self, D::Error> {
        let value = String::deserialize(deserializer)?;
        let code = match value.to_ascii_uppercase().as_str() {
            "PUBLIC" => 0,
            "RESTRICTED" => 1,
            "PRIVATE" => 2,
            "REDACTED" => 3,
            "TEMPORARILY_PROTECTED" => 4,
            "UNDER_REVIEW" => 5,
            "WITHDRAWN_FROM_PUBLIC_ACCESS" | "WITHDRAWN" => 6,
            "TOMBSTONED" => 7,
            "RESTORED" => 8,
            _ => return Err(serde::de::Error::custom("unknown privacy state")),
        };
        Self::from_code(code).ok_or_else(|| serde::de::Error::custom("invalid privacy state"))
    }
}

/// Effective privacy decision for one subject.
#[derive(Clone, Debug, Serialize)]
pub struct EffectivePrivacy {
    pub subject: String,
    pub state: PrivacyState,
    pub version: i64,
    pub protocol_backed: bool,
    pub chain_verified: bool,
    pub expires_at: Option<DateTime<Utc>>,
    pub local_measure_id: Option<i64>,
    pub reason: String,
}

impl EffectivePrivacy {
    fn public(subject: impl Into<String>) -> Self {
        Self {
            subject: subject.into(),
            state: PrivacyState::Public,
            version: 0,
            protocol_backed: false,
            chain_verified: false,
            expires_at: None,
            local_measure_id: None,
            reason: "no privacy restriction recorded".into(),
        }
    }
}

/// Result of evaluating one or more linked subjects for a public read.
#[derive(Clone, Debug, Serialize)]
pub struct PrivacyVerdict {
    pub subject: String,
    pub state: PrivacyState,
    pub state_code: i16,
    pub version: i64,
    pub allowed: bool,
    pub redacted: bool,
    pub protocol_backed: bool,
    pub chain_verified: bool,
    pub expires_at: Option<DateTime<Utc>>,
    pub local_measure_id: Option<i64>,
    pub reason: String,
}

impl From<EffectivePrivacy> for PrivacyVerdict {
    fn from(value: EffectivePrivacy) -> Self {
        Self {
            subject: value.subject,
            state: value.state,
            state_code: value.state.code(),
            version: value.version,
            allowed: value.state.is_public(),
            redacted: value.state.redacts(),
            protocol_backed: value.protocol_backed,
            chain_verified: value.chain_verified,
            expires_at: value.expires_at,
            local_measure_id: value.local_measure_id,
            reason: value.reason,
        }
    }
}

/// Normalize a subject identifier. Subjects are opaque strings: a 32-byte
/// account pubkey hex, a package UUID, a component id, an evidence hash, etc.
pub fn normalize_subject(subject: &str) -> String {
    subject.trim().to_ascii_lowercase()
}

pub fn sha256_hex(bytes: &[u8]) -> String {
    hex::encode(Sha256::digest(bytes))
}

fn actor_hash(actor: Option<&str>) -> Option<String> {
    actor.map(|value| sha256_hex(value.as_bytes()))
}

#[derive(Debug, sqlx::FromRow)]
struct ProtocolRow {
    subject: String,
    version: i64,
    state: i16,
    expires_at: Option<DateTime<Utc>>,
    chain_verified: bool,
    restriction_request: Option<String>,
}

#[derive(Debug, sqlx::FromRow)]
struct LocalRow {
    id: i64,
    subject: String,
    state: i16,
    reason_code: String,
    expires_at: DateTime<Utc>,
}

/// Compute the effective state for every supplied subject (missing subjects
/// stay absent and are treated as `PUBLIC` by callers).
pub async fn effective_many(
    pool: &PgPool,
    subjects: &[String],
) -> Result<HashMap<String, EffectivePrivacy>, AppError> {
    if subjects.is_empty() {
        return Ok(HashMap::new());
    }
    let normalized: Vec<String> = subjects.iter().map(|s| normalize_subject(s)).collect();

    let protocol: Vec<ProtocolRow> = sqlx::query_as(
        "SELECT DISTINCT ON (subject) subject, version, state, expires_at, \
                chain_verified, restriction_request \
         FROM privacy_states \
         WHERE subject = ANY($1) \
         ORDER BY subject, version DESC",
    )
    .bind(&normalized)
    .fetch_all(pool)
    .await?;

    let local: Vec<LocalRow> = sqlx::query_as(
        "SELECT id, subject, state, reason_code, expires_at \
         FROM privacy_local_measures \
         WHERE subject = ANY($1) AND lifted_at IS NULL AND expires_at > now() \
         ORDER BY created_at DESC",
    )
    .bind(&normalized)
    .fetch_all(pool)
    .await?;

    let now = Utc::now();
    let mut out: HashMap<String, EffectivePrivacy> = HashMap::new();

    for row in protocol {
        let mut state = PrivacyState::from_code(row.state)
            .ok_or_else(|| AppError::internal("invalid privacy state in mirror"))?;
        let expired = row.expires_at.is_some_and(|expires| expires <= now);
        if expired {
            state = PrivacyState::Public;
        }
        out.insert(
            row.subject.clone(),
            EffectivePrivacy {
                subject: row.subject,
                state,
                version: row.version,
                protocol_backed: true,
                chain_verified: row.chain_verified,
                expires_at: row.expires_at,
                local_measure_id: None,
                reason: if expired {
                    "protocol restriction expired".into()
                } else if let Some(request) = row.restriction_request {
                    format!("protocol decision ({request})")
                } else {
                    "protocol privacy decision".into()
                },
            },
        );
    }

    for row in local {
        let Some(state) = PrivacyState::from_code(row.state) else {
            continue;
        };
        // A recorded local measure may protect a subject whose protocol state
        // is PUBLIC/RESTORED, but it can never weaken an already restrictive
        // protocol decision. Local measures expire by construction.
        let should_apply = match out.get(&row.subject) {
            None => true,
            Some(existing) => {
                existing.state.is_public() || state.severity() > existing.state.severity()
            }
        };
        if !should_apply {
            continue;
        }
        out.insert(
            row.subject.clone(),
            EffectivePrivacy {
                subject: row.subject,
                state,
                version: 0,
                protocol_backed: false,
                chain_verified: false,
                expires_at: Some(row.expires_at),
                local_measure_id: Some(row.id),
                reason: format!("temporary local safety measure ({})", row.reason_code),
            },
        );
    }

    Ok(out)
}

/// Effective state for one subject (defaults to `PUBLIC`).
pub async fn effective(pool: &PgPool, subject: &str) -> Result<EffectivePrivacy, AppError> {
    let key = normalize_subject(subject);
    let mut map = effective_many(pool, std::slice::from_ref(&key)).await?;
    Ok(map
        .remove(&key)
        .unwrap_or_else(|| EffectivePrivacy::public(key)))
}

/// Access decision for a public resource after merging linked subjects.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum PublicReadAction {
    Allow,
    Redact,
    NotFound,
}

/// Map an effective privacy state to a public-read action. Tombstoned records
/// disappear; redacted rows return a placeholder to anonymous callers;
/// restricted/private rows disappear unless the caller is an authorised owner
/// or authority.
pub fn public_read_action(state: PrivacyState, authorized: bool) -> PublicReadAction {
    if authorized {
        return PublicReadAction::Allow;
    }
    match state {
        PrivacyState::Tombstoned => PublicReadAction::NotFound,
        state if state.redacts() => PublicReadAction::Redact,
        state if state.hides_from_public() => PublicReadAction::NotFound,
        _ => PublicReadAction::Allow,
    }
}

pub async fn public_read_action_for(
    pool: &PgPool,
    subjects: &[&str],
    authorized: bool,
) -> Result<PublicReadAction, AppError> {
    let verdict = verdict_for(pool, subjects).await?;
    Ok(public_read_action(verdict.state, authorized))
}

/// Verified caller identity for owner-aware privacy checks. The signed request
/// is validated once per request (authority, wallet header, or PQ headers).
#[derive(Debug, Clone, Default)]
pub struct CallerAuth {
    pub authority: bool,
    pub wallet: Option<String>,
}

impl CallerAuth {
    pub fn owns(&self, owner: Option<&str>) -> bool {
        if self.authority {
            return true;
        }
        match (self.wallet.as_deref(), owner) {
            (Some(caller), Some(owner)) => caller.eq_ignore_ascii_case(owner),
            _ => false,
        }
    }
}

pub fn caller_auth(
    state: &AppState,
    auth: Option<&SignedRequest>,
    headers: &HeaderMap,
    method: &str,
    path: &str,
) -> CallerAuth {
    if let Some(auth) = auth {
        if auth
            .verify_authority_or_wallet(state.api_authority.0.as_ref(), None, method, path)
            .is_ok()
        {
            return CallerAuth {
                authority: true,
                wallet: None,
            };
        }
        if let Some(wallet) = headers
            .get("x-wallet")
            .and_then(|value| value.to_str().ok())
            && auth.verify_wallet(wallet, method, path).is_ok()
        {
            return CallerAuth {
                authority: false,
                wallet: Some(wallet.to_string()),
            };
        }
    }
    if verify_pq_from_headers(
        headers,
        state.api_pq_authority.as_ref(),
        state.api_slh_dsa_authority.as_ref(),
        method,
        path,
    ) {
        return CallerAuth {
            authority: true,
            wallet: None,
        };
    }
    CallerAuth::default()
}

/// Evaluate several linked subjects and return the most restrictive verdict.
pub async fn verdict_for(pool: &PgPool, subjects: &[&str]) -> Result<PrivacyVerdict, AppError> {
    let keys: Vec<String> = subjects
        .iter()
        .map(|s| normalize_subject(s))
        .filter(|s| !s.is_empty())
        .collect();
    if keys.is_empty() {
        return Ok(EffectivePrivacy::public("").into());
    }
    let map = effective_many(pool, &keys).await?;
    let mut chosen: Option<EffectivePrivacy> = None;
    for key in &keys {
        let entry = map
            .get(key)
            .cloned()
            .unwrap_or_else(|| EffectivePrivacy::public(key));
        if chosen
            .as_ref()
            .is_none_or(|current| entry.state.severity() > current.state.severity())
        {
            chosen = Some(entry);
        }
    }
    Ok(chosen.expect("at least one key").into())
}

#[derive(Debug, Deserialize)]
pub struct CreateLocalMeasure {
    pub subject: String,
    #[serde(default = "default_ttl")]
    pub ttl_seconds: i64,
    pub reason_code: String,
    #[serde(default)]
    pub reason: Option<String>,
}

fn default_ttl() -> i64 {
    24 * 3600
}

#[derive(Debug, Serialize, sqlx::FromRow)]
pub struct LocalMeasureRow {
    pub id: i64,
    pub subject: String,
    pub state: i16,
    pub reason_code: String,
    pub actor_kind: String,
    pub expires_at: DateTime<Utc>,
    pub created_at: DateTime<Utc>,
}

/// Create a recorded, expiring local safety measure. This is the only
/// temporary exception the API is allowed to make (RFC-016 §10 Phase 3).
pub async fn create_local_measure(
    pool: &PgPool,
    input: &CreateLocalMeasure,
    actor: Option<&str>,
) -> Result<LocalMeasureRow, AppError> {
    let subject = normalize_subject(&input.subject);
    if subject.is_empty() {
        return Err(AppError::bad_request("subject is required"));
    }
    if input.reason_code.trim().is_empty() {
        return Err(AppError::bad_request("reason_code is required"));
    }
    if input.reason_code.len() > 64 {
        return Err(AppError::bad_request("reason_code must be <= 64 bytes"));
    }
    if input.ttl_seconds <= 0 || input.ttl_seconds > MAX_LOCAL_MEASURE_SECS {
        return Err(AppError::bad_request(format!(
            "ttl_seconds must be between 1 and {MAX_LOCAL_MEASURE_SECS}"
        )));
    }

    let reason_hash = input
        .reason
        .as_deref()
        .map(|reason| sha256_hex(reason.as_bytes()))
        .unwrap_or_else(|| sha256_hex(input.reason_code.as_bytes()));

    let row = sqlx::query_as::<_, LocalMeasureRow>(
        "INSERT INTO privacy_local_measures \
             (subject, state, reason_code, reason_hash, actor_kind, actor_hash, expires_at) \
         VALUES ($1, 1, $2, $3, 'authority', $4, now() + ($5 || ' seconds')::interval) \
         RETURNING id, subject, state, reason_code, actor_kind, expires_at, created_at",
    )
    .bind(&subject)
    .bind(input.reason_code.trim())
    .bind(&reason_hash)
    .bind(actor_hash(actor))
    .bind(input.ttl_seconds.to_string())
    .fetch_one(pool)
    .await?;

    record_audit(
        pool,
        &subject,
        "local_measure_created",
        "api_authority",
        actor,
        Some(input.reason_code.trim()),
        Some(&reason_hash),
        serde_json::json!({ "measure_id": row.id, "ttl_seconds": input.ttl_seconds }),
    )
    .await?;
    notify_state_change(
        pool,
        &subject,
        None,
        row.state,
        "local_measure_created",
        json!({ "measure_id": row.id, "ttl_seconds": input.ttl_seconds }),
    )
    .await?;
    Ok(row)
}

pub async fn lift_local_measure(
    pool: &PgPool,
    id: i64,
    actor: Option<&str>,
) -> Result<(), AppError> {
    let row: Option<(String, i16)> = sqlx::query_as(
        "UPDATE privacy_local_measures SET lifted_at = now() \
         WHERE id = $1 AND lifted_at IS NULL RETURNING subject, state",
    )
    .bind(id)
    .fetch_optional(pool)
    .await?;
    let Some((subject, previous_state)) = row else {
        return Err(AppError::not_found("active local measure not found"));
    };
    record_audit(
        pool,
        &subject,
        "local_measure_lifted",
        "api_authority",
        actor,
        None,
        None,
        serde_json::json!({ "measure_id": id }),
    )
    .await?;
    let effective = effective(pool, &subject).await?;
    notify_state_change(
        pool,
        &subject,
        Some(previous_state),
        effective.state.code(),
        "local_measure_lifted",
        json!({ "measure_id": id }),
    )
    .await?;
    Ok(())
}

/// Append a privacy audit event. Raw labels are hashed; only the short reason
/// code and non-sensitive metadata are stored.
#[allow(clippy::too_many_arguments)]
pub async fn record_audit(
    pool: &PgPool,
    subject: &str,
    action: &str,
    actor_kind: &str,
    actor: Option<&str>,
    reason_code: Option<&str>,
    reason_hash: Option<&str>,
    detail: serde_json::Value,
) -> Result<(), AppError> {
    let subject_hash = sha256_hex(normalize_subject(subject).as_bytes());
    sqlx::query(
        "INSERT INTO privacy_audit_log \
             (subject_hash, action, actor_kind, actor_hash, reason_code, reason_hash, detail) \
         VALUES ($1, $2, $3, $4, $5, $6, $7)",
    )
    .bind(&subject_hash)
    .bind(action)
    .bind(actor_kind)
    .bind(actor_hash(actor))
    .bind(reason_code)
    .bind(reason_hash)
    .bind(detail)
    .execute(pool)
    .await?;
    Ok(())
}

#[derive(Debug, Serialize, sqlx::FromRow)]
pub struct PrivacyStateRow {
    pub subject: String,
    pub version: i64,
    pub state: i16,
    pub remedy: Option<i16>,
    pub restriction_request: Option<String>,
    pub expires_at: Option<DateTime<Utc>>,
    pub protocol_updated_at: Option<DateTime<Utc>>,
    pub chain_verified: bool,
    pub source_pubkey: Option<String>,
    pub observed_at: DateTime<Utc>,
}

/// List mirrored protocol states (latest version per subject).
pub async fn list_states(
    pool: &PgPool,
    limit: i64,
    only_non_public: bool,
) -> Result<Vec<PrivacyStateRow>, AppError> {
    let rows = sqlx::query_as::<_, PrivacyStateRow>(
        "SELECT DISTINCT ON (subject) subject, version, state, remedy, \
                restriction_request, expires_at, protocol_updated_at, \
                chain_verified, source_pubkey, observed_at \
         FROM privacy_states \
         WHERE ($2 = FALSE OR state NOT IN (0, 8)) \
         ORDER BY subject, version DESC \
         LIMIT $1",
    )
    .bind(limit.clamp(1, 500))
    .bind(only_non_public)
    .fetch_all(pool)
    .await?;
    Ok(rows)
}

/// Version history for one subject, newest first (public read model).
pub async fn versions(
    pool: &PgPool,
    subject: &str,
    limit: i64,
) -> Result<Vec<PrivacyStateRow>, AppError> {
    let rows = sqlx::query_as::<_, PrivacyStateRow>(
        "SELECT subject, version, state, remedy, restriction_request, expires_at, \
                protocol_updated_at, chain_verified, source_pubkey, observed_at \
         FROM privacy_states WHERE subject = $1 \
         ORDER BY version DESC LIMIT $2",
    )
    .bind(normalize_subject(subject))
    .bind(limit.clamp(1, 100))
    .fetch_all(pool)
    .await?;
    Ok(rows)
}

#[derive(Debug, Serialize, sqlx::FromRow)]
pub struct PrivacyAuditRow {
    pub subject_hash: String,
    pub action: String,
    pub actor_kind: String,
    pub actor_hash: Option<String>,
    pub reason_code: Option<String>,
    pub created_at: DateTime<Utc>,
}

pub async fn list_audit(
    pool: &PgPool,
    subject: Option<&str>,
    limit: i64,
) -> Result<Vec<PrivacyAuditRow>, AppError> {
    let subject_hash = subject.map(|s| sha256_hex(normalize_subject(s).as_bytes()));
    let rows = sqlx::query_as::<_, PrivacyAuditRow>(
        "SELECT subject_hash, action, actor_kind, actor_hash, reason_code, created_at \
         FROM privacy_audit_log \
         WHERE ($1::text IS NULL OR subject_hash = $1) \
         ORDER BY created_at DESC LIMIT $2",
    )
    .bind(subject_hash)
    .bind(limit.clamp(1, 500))
    .fetch_all(pool)
    .await?;
    Ok(rows)
}

// ---------------------------------------------------------------------------
// Privacy cache invalidation + provider notification queue (RFC-016 A35/A36)
// ---------------------------------------------------------------------------

/// Default privacy-safe cache policy: API responses are `no-store` unless a
/// route explicitly chose a narrower policy (for example a public immutable
/// content-addressed artifact). This is applied globally in `main.rs`.
pub fn apply_default_privacy_cache_headers(path: &str, headers: &mut HeaderMap) {
    if path.starts_with("/api/v1") && !headers.contains_key(header::CACHE_CONTROL) {
        headers.insert(header::CACHE_CONTROL, HeaderValue::from_static("no-store"));
        headers.insert(
            "x-privacy-cache-policy",
            HeaderValue::from_static("default-no-store"),
        );
    }
}

/// Axum middleware wrapper around `apply_default_privacy_cache_headers`.
pub async fn enforce_privacy_cache_headers(
    request: axum::extract::Request,
    next: axum::middleware::Next,
) -> Response {
    let path = request.uri().path().to_string();
    let mut response = next.run(request).await;
    apply_default_privacy_cache_headers(&path, response.headers_mut());
    response
}

/// Map a privacy state transition to the provider action to enqueue.
pub fn notification_action(
    previous: Option<PrivacyState>,
    current: PrivacyState,
) -> Option<&'static str> {
    match current {
        PrivacyState::Redacted => Some("redact"),
        PrivacyState::Tombstoned => Some("tombstone"),
        state if state.hides_from_public() => Some("restrict"),
        state if state.is_public() => match previous {
            Some(prev) if !prev.is_public() => Some("restore"),
            _ => None,
        },
        _ => None,
    }
}

/// Bump the subject's cache epoch, enqueue a per-provider notification (or a
/// broadcast row with NULL provider when none are registered), and record an
/// audit event. Returns the number of notification rows created.
pub async fn notify_state_change(
    pool: &PgPool,
    subject: &str,
    previous_code: Option<i16>,
    state_code: i16,
    event_kind: &str,
    detail: Value,
) -> Result<usize, AppError> {
    let subject = normalize_subject(subject);
    if subject.is_empty() {
        return Ok(0);
    }
    let current = PrivacyState::from_code(state_code)
        .ok_or_else(|| AppError::internal("invalid privacy state code"))?;
    let previous = match previous_code {
        Some(code) => PrivacyState::from_code(code),
        None => None,
    };
    let Some(action) = notification_action(previous, current) else {
        return Ok(0);
    };
    let subject_hash = sha256_hex(subject.as_bytes());
    let epoch: i64 = sqlx::query_scalar(
        "INSERT INTO privacy_cache_epochs (subject, epoch, updated_at) \
         VALUES ($1, 1, now()) \
         ON CONFLICT (subject) DO UPDATE \
             SET epoch = privacy_cache_epochs.epoch + 1, updated_at = now() \
         RETURNING epoch",
    )
    .bind(&subject)
    .fetch_one(pool)
    .await?;

    let providers: Vec<Uuid> =
        sqlx::query_scalar("SELECT id FROM storage_providers WHERE is_active = TRUE")
            .fetch_all(pool)
            .await?;
    let targets: Vec<Option<Uuid>> = if providers.is_empty() {
        vec![None]
    } else {
        providers.into_iter().map(Some).collect()
    };
    let mut created = 0usize;
    for provider_id in targets {
        sqlx::query(
            "INSERT INTO privacy_provider_notifications \
                (provider_id, subject, subject_hash, event_kind, action, state, \
                 previous_state, cache_epoch, detail) \
             VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9)",
        )
        .bind(provider_id)
        .bind(&subject)
        .bind(&subject_hash)
        .bind(event_kind)
        .bind(action)
        .bind(state_code)
        .bind(previous_code)
        .bind(epoch)
        .bind(&detail)
        .execute(pool)
        .await?;
        created += 1;
    }
    record_audit(
        pool,
        &subject,
        "provider_notifications_enqueued",
        "system",
        None,
        Some(event_kind),
        None,
        json!({
            "action": action,
            "state": current.as_str(),
            "cache_epoch": epoch,
            "notifications": created,
        }),
    )
    .await?;
    Ok(created)
}

/// Current cache epoch for an opaque subject (0 when never changed).
pub async fn cache_epoch(pool: &PgPool, subject: &str) -> Result<i64, AppError> {
    let subject = normalize_subject(subject);
    let epoch: Option<i64> =
        sqlx::query_scalar("SELECT epoch FROM privacy_cache_epochs WHERE subject = $1")
            .bind(&subject)
            .fetch_optional(pool)
            .await?;
    Ok(epoch.unwrap_or(0))
}

#[derive(Debug, Serialize, sqlx::FromRow)]
pub struct PrivacyNotificationRow {
    pub id: i64,
    pub provider_id: Option<Uuid>,
    pub subject: String,
    pub subject_hash: String,
    pub event_kind: String,
    pub action: String,
    pub state: i16,
    pub previous_state: Option<i16>,
    pub cache_epoch: i64,
    pub detail: Value,
    pub created_at: DateTime<Utc>,
    pub acknowledged_at: Option<DateTime<Utc>>,
}

/// List provider notification rows (newest last). `provider_id = None` lists
/// all rows for authority/operator inspection.
pub async fn list_notifications(
    pool: &PgPool,
    provider_id: Option<Uuid>,
    pending_only: bool,
    limit: i64,
) -> Result<Vec<PrivacyNotificationRow>, AppError> {
    let rows = sqlx::query_as::<_, PrivacyNotificationRow>(
        "SELECT id, provider_id, subject, subject_hash, event_kind, action, state, \
                previous_state, cache_epoch, detail, created_at, acknowledged_at \
         FROM privacy_provider_notifications \
         WHERE ($1::uuid IS NULL OR provider_id = $1) \
           AND ($2 = FALSE OR acknowledged_at IS NULL) \
         ORDER BY created_at ASC, id ASC LIMIT $3",
    )
    .bind(provider_id)
    .bind(pending_only)
    .bind(limit.clamp(1, 500))
    .fetch_all(pool)
    .await?;
    Ok(rows)
}

/// Acknowledge one pending notification. `provider_id = Some(id)` constrains
/// the update to that provider (provider-facing route); `None` lets the API
/// authority acknowledge any row.
pub async fn acknowledge_notification(
    pool: &PgPool,
    id: i64,
    provider_id: Option<Uuid>,
    actor: Option<&str>,
) -> Result<PrivacyNotificationRow, AppError> {
    let row = sqlx::query_as::<_, PrivacyNotificationRow>(
        "UPDATE privacy_provider_notifications \
         SET acknowledged_at = now(), acknowledged_by_hash = $3 \
         WHERE id = $1 AND ($2::uuid IS NULL OR provider_id = $2) \
           AND acknowledged_at IS NULL \
         RETURNING id, provider_id, subject, subject_hash, event_kind, action, state, \
                   previous_state, cache_epoch, detail, created_at, acknowledged_at",
    )
    .bind(id)
    .bind(provider_id)
    .bind(actor_hash(actor))
    .fetch_optional(pool)
    .await?;
    let Some(row) = row else {
        return Err(AppError::not_found(
            "pending privacy notification not found",
        ));
    };
    record_audit(
        pool,
        &row.subject,
        "provider_notification_acknowledged",
        "provider_or_authority",
        actor,
        None,
        None,
        json!({ "notification_id": row.id, "provider_id": row.provider_id }),
    )
    .await?;
    Ok(row)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn codes_round_trip_for_every_state() {
        for code in 0..=8 {
            let state = PrivacyState::from_code(code).expect("known state");
            assert_eq!(state.code(), code);
            assert_eq!(
                state.as_str(),
                PrivacyState::from_code(code).unwrap().as_str()
            );
        }
        assert!(PrivacyState::from_code(9).is_none());
    }

    #[test]
    fn severity_orders_public_redacted_restricted_tombstoned() {
        assert!(PrivacyState::Public.severity() < PrivacyState::Redacted.severity());
        assert!(PrivacyState::Redacted.severity() < PrivacyState::Restricted.severity());
        assert!(PrivacyState::Private.severity() < PrivacyState::Tombstoned.severity());
    }

    #[test]
    fn only_public_and_restored_are_public() {
        assert!(PrivacyState::Public.is_public());
        assert!(PrivacyState::Restored.is_public());
        for state in [
            PrivacyState::Restricted,
            PrivacyState::Private,
            PrivacyState::Redacted,
            PrivacyState::TemporarilyProtected,
            PrivacyState::UnderReview,
            PrivacyState::Withdrawn,
            PrivacyState::Tombstoned,
        ] {
            assert!(!state.is_public(), "{state:?} must not be public");
        }
    }

    #[test]
    fn redaction_is_distinct_from_blocking() {
        assert!(PrivacyState::Redacted.redacts());
        assert!(!PrivacyState::Redacted.hides_from_public());
        assert!(PrivacyState::Private.hides_from_public());
        assert!(!PrivacyState::Private.redacts());
    }

    #[test]
    fn subject_normalization_is_stable() {
        assert_eq!(normalize_subject("  ABCdef  "), "abcdef");
        assert_eq!(sha256_hex(b"abc").len(), 64);
    }

    #[test]
    fn verdict_defaults_to_public_when_no_record() {
        let verdict: PrivacyVerdict = EffectivePrivacy::public("subject").into();
        assert!(verdict.allowed);
        assert!(!verdict.redacted);
        assert_eq!(verdict.state_code, 0);
    }
    #[test]
    fn notification_action_maps_state_transitions() {
        assert_eq!(
            notification_action(None, PrivacyState::Redacted),
            Some("redact")
        );
        assert_eq!(
            notification_action(Some(PrivacyState::Public), PrivacyState::Tombstoned),
            Some("tombstone")
        );
        assert_eq!(
            notification_action(Some(PrivacyState::Public), PrivacyState::Private),
            Some("restrict")
        );
        assert_eq!(
            notification_action(Some(PrivacyState::Private), PrivacyState::Public),
            Some("restore")
        );
        assert_eq!(
            notification_action(Some(PrivacyState::Public), PrivacyState::Public),
            None
        );
        assert_eq!(
            notification_action(Some(PrivacyState::Restricted), PrivacyState::Restricted),
            Some("restrict")
        );
    }

    #[test]
    fn default_privacy_cache_headers_cover_api_paths_without_overriding_explicit_policy() {
        let mut headers = HeaderMap::new();
        apply_default_privacy_cache_headers("/api/v1/components/abc", &mut headers);
        assert_eq!(
            headers
                .get(header::CACHE_CONTROL)
                .and_then(|v| v.to_str().ok()),
            Some("no-store")
        );
        assert_eq!(
            headers
                .get("x-privacy-cache-policy")
                .and_then(|v| v.to_str().ok()),
            Some("default-no-store")
        );

        let mut explicit = HeaderMap::new();
        explicit.insert(
            header::CACHE_CONTROL,
            HeaderValue::from_static("public, max-age=0, must-revalidate"),
        );
        apply_default_privacy_cache_headers("/api/v1/components/abc/artifact", &mut explicit);
        assert_eq!(
            explicit
                .get(header::CACHE_CONTROL)
                .and_then(|v| v.to_str().ok()),
            Some("public, max-age=0, must-revalidate")
        );

        let mut health = HeaderMap::new();
        apply_default_privacy_cache_headers("/health", &mut health);
        assert!(!health.contains_key(header::CACHE_CONTROL));
    }
    #[test]
    fn public_read_action_handles_tombstone_redaction_and_restriction() {
        assert_eq!(
            public_read_action(PrivacyState::Public, false),
            PublicReadAction::Allow
        );
        assert_eq!(
            public_read_action(PrivacyState::Tombstoned, false),
            PublicReadAction::NotFound
        );
        assert_eq!(
            public_read_action(PrivacyState::Redacted, false),
            PublicReadAction::Redact
        );
        assert_eq!(
            public_read_action(PrivacyState::Private, false),
            PublicReadAction::NotFound
        );
        assert_eq!(
            public_read_action(PrivacyState::Private, true),
            PublicReadAction::Allow
        );
        assert_eq!(
            public_read_action(PrivacyState::Redacted, true),
            PublicReadAction::Allow
        );
    }
}
