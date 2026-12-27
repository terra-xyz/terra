//! Global privacy enforcement middleware for Q-016.
//!
//! Wraps all `/api/v1` routes and enforces privacy state checks fail-closed
//! before reaching route handlers. Extracts likely subject identifiers from
//! path params (UUIDs, onchain pubkeys, identity hashes) and checks each
//! against the mirrored PrivacyState table.
//!
//! Returns:
//! - 404 NotFound when a subject is tombstoned/hidden from public and caller is not authorized
//! - 200 with redacted placeholder when subject is redacted and caller is not authorized
//! - Continues to handler when subject is public or caller is authorized
//!
//! The enforced verdict is stored in request extensions so handlers can
//! reuse it without re-querying.

use axum::body::Body;
use axum::extract::State;
use axum::http::{HeaderMap, Request, StatusCode, header};
use axum::middleware::Next;
use axum::response::Response;
use base64::Engine as _;
use serde_json::json;
use sha2::{Digest, Sha256};

use crate::auth::{SignedRequest, verify_pq_from_headers_stateless};
use crate::privacy::{self, CallerAuth};
use crate::state::AppState;

/// Request extension key for the enforced privacy verdict.
#[derive(Clone)]
#[allow(dead_code)]
pub struct EnforcedPrivacyVerdict(pub Option<privacy::PrivacyVerdict>);

/// Paths that should not be subject to privacy enforcement (management,
/// health, and metadata endpoints).
const EXEMPT_PREFIXES: &[&str] = &[
    "/api/v1/privacy",
    "/api/v1/health",
    "/api/v1/pq",
    "/api/v1/world-registry",
    "/api/v1/authority-registry",
];

/// Extract likely subject identifiers from common path patterns.
///
/// Handles:
/// - `/api/v1/parcels/{uuid}` → parcel UUID
/// - `/api/v1/identities/{hash}` → identity hash
/// - `/api/v1/components/{uuid}` → component UUID
/// - `/api/v1/evidence/{uuid}` → evidence UUID
/// - `/api/v1/vaults/{...}` → vault-related subjects
/// - `/api/v1/stories/{uuid}` → story UUID
/// - etc.
fn extract_subjects_from_path(path: &str) -> Vec<String> {
    let mut subjects: Vec<String> = Vec::new();
    let segments: Vec<&str> = path.split('/').collect();

    // Pattern: /api/v1/{resource}/{id}
    if segments.len() >= 5 && segments[1] == "api" && segments[2] == "v1" {
        let resource = segments[3];
        let id = segments[4];
        if id.is_empty() {
            return subjects;
        }
        match resource {
            "parcels"
            | "identities"
            | "components"
            | "evidence"
            | "vaults"
            | "stories"
            | "manifests"
            | "rights"
            | "escrows"
            | "disputes"
            | "assemblies"
            | "runtime"
            | "spatial"
            | "subdivision"
            | "fusion"
            | "pilot-zones"
            | "geo"
            | "reconstruction"
            | "recovery"
            | "credentials"
            | "offline"
            | "derived"
            | "activity"
            | "threshold-credentials"
            | "institutional"
            | "assets" => {
                subjects.push(id.to_string());
            }
            _ => {}
        }
    }

    subjects
}

/// Parse a `SignedRequest` from the Authorization + x-timestamp + x-body-hash headers.
/// Requires reading the request body to compute/verify the body hash.
fn parse_signed_request(
    headers: &HeaderMap,
    _method: &str,
    _path: &str,
    body_bytes: &[u8],
) -> Option<SignedRequest> {
    let auth_header = headers.get(header::AUTHORIZATION)?.to_str().ok()?;
    if !auth_header.starts_with("Signature ") {
        return None;
    }
    let sig_b64 = auth_header["Signature ".len()..].trim();
    let sig_bytes = base64::engine::general_purpose::STANDARD
        .decode(sig_b64)
        .ok()?;
    if sig_bytes.len() != 64 {
        return None;
    }
    let mut sig_array = [0u8; 64];
    sig_array.copy_from_slice(&sig_bytes);

    let timestamp = headers
        .get("x-timestamp")
        .and_then(|v| v.to_str().ok())
        .and_then(|v| v.parse::<i64>().ok())?;

    let body_hash_hex = format!("{:x}", Sha256::digest(body_bytes));

    Some(SignedRequest {
        signature: ed25519_dalek::Signature::from_bytes(&sig_array),
        timestamp,
        body_hash_hex,
    })
}

/// Build `CallerAuth` from request headers, attempting signature verification
/// against the API authority when an Authorization header is present.
#[allow(clippy::collapsible_if)]
fn build_caller_auth(
    state: &AppState,
    headers: &HeaderMap,
    method: &str,
    path: &str,
    body_bytes: &[u8],
) -> CallerAuth {
    // Verify cryptographically WITHOUT consuming replay slots: the route
    // handler performs the authoritative `verify`/`verify_wallet` gate and
    // must still see the signature as fresh. Registering replay here caused
    // every signed Ed25519/PQ request to be rejected as a replay downstream.
    // Try PQ headers first (authority)
    if verify_pq_from_headers_stateless(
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

    // Try signed request (authority or wallet)
    if let Some(signed) = parse_signed_request(headers, method, path, body_bytes) {
        if let Some(authority_key) = state.api_authority.0.as_ref() {
            if signed.verify_stateless(authority_key, method, path).is_ok() {
                return CallerAuth {
                    authority: true,
                    wallet: None,
                };
            }
        }

        if let Some(wallet) = headers
            .get("x-wallet")
            .and_then(|v| v.to_str().ok())
            .map(str::trim)
            .filter(|w| !w.is_empty())
        {
            if signed.verify_wallet_stateless(wallet, method, path).is_ok() {
                return CallerAuth {
                    authority: false,
                    wallet: Some(wallet.to_string()),
                };
            }
        }
    }

    // Fallback: wallet header without signature (self-declared, used for ownership matching)
    if let Some(wallet) = headers
        .get("x-wallet")
        .and_then(|v| v.to_str().ok())
        .map(str::trim)
        .filter(|w| !w.is_empty())
    {
        return CallerAuth {
            authority: false,
            wallet: Some(wallet.to_string()),
        };
    }

    CallerAuth::default()
}

/// Global privacy enforcement middleware (Q-016).
///
/// Extracts subject identifiers from the request path, checks each against
/// the mirrored PrivacyState table, and enforces fail-closed access:
/// - NotFound for tombstoned/hidden subjects without authorization
/// - Redacted placeholder for redacted subjects without authorization
/// - Pass-through for public subjects or authorized callers
pub async fn enforce_privacy(
    State(state): State<AppState>,
    request: Request<Body>,
    next: Next,
) -> Response {
    let (mut parts, body) = request.into_parts();

    // Read body for signature verification (reconstructed below)
    let body_bytes = match axum::body::to_bytes(body, usize::MAX).await {
        Ok(b) => b.to_vec(),
        Err(_) => {
            return Response::builder()
                .status(StatusCode::BAD_REQUEST)
                .body(Body::empty())
                .unwrap();
        }
    };

    let path = parts.uri.path().to_string();
    let method = parts.method.to_string();

    // Skip exempt paths
    if EXEMPT_PREFIXES
        .iter()
        .any(|prefix| path.starts_with(*prefix))
    {
        let req = Request::from_parts(parts, Body::from(body_bytes));
        return next.run(req).await;
    }

    // Skip non-API paths
    if !path.starts_with("/api/v1") {
        let req = Request::from_parts(parts, Body::from(body_bytes));
        return next.run(req).await;
    }

    // Build caller auth from headers + body
    let auth = build_caller_auth(&state, &parts.headers, &method, &path, &body_bytes);

    // Extract subjects from path
    let subjects = extract_subjects_from_path(&path);

    if subjects.is_empty() {
        // No recognizable subject — pass through with default privacy
        let req = Request::from_parts(parts, Body::from(body_bytes));
        return next.run(req).await;
    }

    // Check privacy state for all subjects (fail-closed on error)
    let subject_refs: Vec<&str> = subjects.iter().map(|s| s.as_str()).collect();
    let verdict = match privacy::verdict_for(&state.pool, &subject_refs).await {
        Ok(v) => v,
        Err(_) => {
            return Response::builder()
                .status(StatusCode::INTERNAL_SERVER_ERROR)
                .body(Body::empty())
                .unwrap();
        }
    };

    let authorized = auth.owns_any(subjects.iter().map(|s| Some(s.as_str())));
    let action = privacy::public_read_action(verdict.state, authorized);

    match action {
        privacy::PublicReadAction::Allow => {
            // Store verdict in extensions for handlers to reuse
            parts
                .extensions
                .insert(EnforcedPrivacyVerdict(Some(verdict)));
            let req = Request::from_parts(parts, Body::from(body_bytes));
            next.run(req).await
        }
        privacy::PublicReadAction::Redact => {
            let body_json = serde_json::to_string(&json!({
                "error": "redacted",
                "message": "content has been redacted by a protocol privacy decision",
                "subjects": subjects,
            }))
            .unwrap_or_default();
            Response::builder()
                .status(StatusCode::OK)
                .header(header::CONTENT_TYPE, "application/json")
                .body(Body::from(body_json))
                .unwrap()
        }
        privacy::PublicReadAction::NotFound => Response::builder()
            .status(StatusCode::NOT_FOUND)
            .body(Body::empty())
            .unwrap(),
    }
}
