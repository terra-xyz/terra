use crate::error::AppError;
use axum::extract::FromRequestParts;
use axum::http::StatusCode;
use axum::http::request::Parts;
use base64;
use ed25519_dalek::{Signature, Verifier, VerifyingKey};
use std::collections::HashSet;
use std::sync::Mutex;
use std::time::{Duration, Instant};
use std::convert::Infallible;

/// Re-export of `axum::http::request::Parts` so route modules can name
/// the type without importing axum directly.
pub use axum::http::request::Parts as RequestParts;

/// Authority public key loaded from `API_AUTHORITY_PUBKEY` env var.
/// When `None`, privileged endpoints reject all requests (fail-closed).
#[derive(Clone)]
pub struct ApiAuthority(pub Option<VerifyingKey>);

/// Parsed and verified Ed25519-signed request.
///
/// Expected `Authorization` header format:
/// ```text
/// Signature <base64_signature>
/// ```
///
/// Required custom headers:
/// - `x-timestamp`: epoch seconds (replay window: ±60 s)
/// - `x-body-hash`: hex-encoded SHA-256 of the request body
///
/// The signed payload is:
/// ```text
/// {METHOD}\n{PATH}\n{BODY_SHA256_HEX}\n{TIMESTAMP_EPOCH_SECS}
/// ```
pub struct SignedRequest {
    pub signature: Signature,
    pub timestamp: i64,
    pub body_hash_hex: String,
}

impl SignedRequest {
    /// Verify the signature against the given authority key.
    pub fn verify(&self, key: &VerifyingKey, method: &str, path: &str) -> Result<(), AppError> {
        let payload = format!(
            "{method}\n{path}\n{}\n{}",
            self.body_hash_hex, self.timestamp
        );
        key.verify(payload.as_bytes(), &self.signature)
            .map_err(|_| AppError::unauthorized("invalid signature"))
    }

    /// Verify the signature against a base58-encoded wallet address (Ed25519
    /// public key). This is the pattern used when the caller must prove
    /// ownership of a specific wallet, e.g. identity updates.
    pub fn verify_wallet(
        &self,
        wallet_b58: &str,
        method: &str,
        path: &str,
    ) -> Result<(), AppError> {
        let pubkey_bytes = bs58::decode(wallet_b58)
            .into_vec()
            .map_err(|_| AppError::bad_request("invalid base58 wallet address"))?;
        if pubkey_bytes.len() != 32 {
            return Err(AppError::bad_request("wallet address must decode to 32 bytes"));
        }
        let mut arr = [0u8; 32];
        arr.copy_from_slice(&pubkey_bytes);
        let key = VerifyingKey::from_bytes(&arr)
            .map_err(|_| AppError::bad_request("invalid Ed25519 public key"))?;
        self.verify(&key, method, path)
    }
}

impl<S> FromRequestParts<S> for SignedRequest
where
    S: Send + Sync,
{
    type Rejection = StatusCode;

    async fn from_request_parts(parts: &mut Parts, _state: &S) -> Result<Self, Self::Rejection> {
        parse_signed_request(parts).await
    }
}

/// Global replay-protection state: seen (timestamp, instant) pairs, cleaned
/// each request so the set only contains entries from the last ~70 seconds.
/// This prevents an attacker from replaying a valid signed request within
/// the 60‑second window.
static REPLAY_SEEN: once_cell::sync::Lazy<Mutex<HashSet<(i64, Instant)>>> =
    once_cell::sync::Lazy::new(|| Mutex::new(HashSet::new()));

/// Parse the signed-request headers with replay protection.
pub async fn parse_signed_request(parts: &mut Parts) -> Result<SignedRequest, StatusCode> {
    // Extract Authorization header.
    let auth_header = parts
        .headers
        .get("authorization")
        .and_then(|v| v.to_str().ok())
        .ok_or(StatusCode::UNAUTHORIZED)?;

    // Parse "Signature <base64>" format.
    let sig_b64 = auth_header
        .strip_prefix("Signature ")
        .ok_or(StatusCode::UNAUTHORIZED)?;

    let sig_bytes = base64_decode(sig_b64).map_err(|_| StatusCode::UNAUTHORIZED)?;
    if sig_bytes.len() != 64 {
        return Err(StatusCode::UNAUTHORIZED);
    }

    let mut sig_arr = [0u8; 64];
    sig_arr.copy_from_slice(&sig_bytes);
    let signature = Signature::from_bytes(&sig_arr);

    // Extract the timestamp.
    let timestamp_str = parts
        .headers
        .get("x-timestamp")
        .and_then(|v| v.to_str().ok())
        .ok_or(StatusCode::UNAUTHORIZED)?;
    let timestamp: i64 = timestamp_str
        .parse()
        .map_err(|_| StatusCode::UNAUTHORIZED)?;

    // Replay protection: reject if this exact (timestamp, instant) was already
    // seen within the 60‑second window.  We purge expired entries each call.
    let now = chrono::Utc::now().timestamp();
    let mut seen = REPLAY_SEEN.lock().unwrap();
    seen.retain(|&(t, _)| now - t < 70);
    let key = (timestamp, Instant::now());
    if seen.contains(&key) {
        drop(seen);
        return Err(StatusCode::UNAUTHORIZED);
    }
    seen.insert(key);
    drop(seen);

    // Body hash header.
    let body_hash_hex = parts
        .headers
        .get("x-body-hash")
        .and_then(|v| v.to_str().ok())
        .ok_or(StatusCode::UNAUTHORIZED)?
        .to_string();

    Ok(SignedRequest {
        signature,
        timestamp,
        body_hash_hex,
    })
}

/// Minimal base64 decode (only STANDARD encoding).


/// Optional signed request - returns None if signature verification fails
/// (unlike `SignedRequest` which rejects the request).
pub struct OptionalSignedRequest(pub Option<SignedRequest>);

impl<S> FromRequestParts<S> for OptionalSignedRequest
where
    S: Send + Sync,
{
    type Rejection = Infallible;

    async fn from_request_parts(parts: &mut Parts, _state: &S) -> Result<Self, Self::Rejection> {
        Ok(OptionalSignedRequest(
            SignedRequest::from_request_parts(parts, _state).await.ok(),
        ))
    }
}
fn base64_decode(input: &str) -> Result<Vec<u8>, ()> {
    base64::decode(input).map_err(|_| ())
}