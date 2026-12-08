use crate::error::AppError;
use axum::extract::FromRequestParts;
use axum::http::StatusCode;
use axum::http::request::Parts;
use ed25519_dalek::{Signature, Verifier, VerifyingKey};
use std::collections::HashSet;
use std::convert::Infallible;
use std::sync::Mutex;

use base64::Engine as _;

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
            return Err(AppError::bad_request(
                "wallet address must decode to 32 bytes",
            ));
        }
        let mut arr = [0u8; 32];
        arr.copy_from_slice(&pubkey_bytes);
        let key = VerifyingKey::from_bytes(&arr)
            .map_err(|_| AppError::bad_request("invalid Ed25519 public key"))?;
        self.verify(&key, method, path)
    }

    /// Accept a signature produced by either the configured API authority key
    /// or a specific authorised wallet (base58 Ed25519 public key).
    ///
    /// This is the fail-closed gate for mirror mutations that may legitimately
    /// originate from the trusted indexer/service account *or* from the
    /// on-chain holder/validator. When neither matches, the request is rejected.
    pub fn verify_authority_or_wallet(
        &self,
        authority: Option<&VerifyingKey>,
        wallet_b58: Option<&str>,
        method: &str,
        path: &str,
    ) -> Result<(), AppError> {
        match wallet_b58 {
            Some(wallet) => self.verify_authority_or_any_wallet(authority, &[wallet], method, path),
            None => self.verify_authority_or_any_wallet(authority, &[], method, path),
        }
    }

    /// Accept a signature produced by the configured API authority key or any
    /// one of the supplied base58 wallet addresses.
    pub fn verify_authority_or_any_wallet(
        &self,
        authority: Option<&VerifyingKey>,
        wallets: &[&str],
        method: &str,
        path: &str,
    ) -> Result<(), AppError> {
        if let Some(key) = authority
            && self.verify(key, method, path).is_ok()
        {
            return Ok(());
        }
        for wallet in wallets {
            if self.verify_wallet(wallet, method, path).is_ok() {
                return Ok(());
            }
        }
        Err(AppError::unauthorized(
            "signature does not match the API authority or an authorised wallet",
        ))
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

/// Key identifying one accepted signature inside the replay window.
type ReplayKey = ([u8; 64], i64);

/// Global replay-protection state: seen `(signature, timestamp)` pairs, pruned
/// on every request so the set only contains entries from the last ~70 seconds.
/// This prevents an attacker from replaying a valid signed request inside the
/// accepted clock window.
static REPLAY_SEEN: once_cell::sync::Lazy<Mutex<HashSet<ReplayKey>>> =
    once_cell::sync::Lazy::new(|| Mutex::new(HashSet::new()));

/// Maximum number of live replay entries kept in memory. Bounds worst-case
/// memory if an attacker floods the endpoint with well-formed headers.
const REPLAY_CACHE_CAP: usize = 65_536;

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

    // Enforce the documented ±60 s clock window. Without this, a captured
    // request with a far-future timestamp would remain replayable forever.
    let now = chrono::Utc::now().timestamp();
    if (now - timestamp).abs() > 60 {
        return Err(StatusCode::UNAUTHORIZED);
    }

    // Replay protection: reject a signature that has already been accepted
    // inside the window. The key must be stable across replays, so it is the
    // signature bytes plus the signed timestamp — never `Instant::now()`.
    let mut seen = REPLAY_SEEN.lock().unwrap();
    seen.retain(|&(_, t)| now - t < 70);
    if seen.len() >= REPLAY_CACHE_CAP {
        // Still full after pruning expired entries. Refuse rather than
        // clearing the set: clearing would let a flood of junk headers evict
        // a captured signature and open a replay window.
        return Err(StatusCode::TOO_MANY_REQUESTS);
    }
    if !seen.insert((sig_arr, timestamp)) {
        return Err(StatusCode::UNAUTHORIZED);
    }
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

/// Field-level disclosure helper: true when the signed request was produced by
/// the API authority or by the wallet whose field is being disclosed. Used by
/// list/get handlers to redact property-holder wallets for anonymous callers.
pub fn disclose_wallet(
    signed: &Option<SignedRequest>,
    authority: Option<&VerifyingKey>,
    wallet: &str,
    method: &str,
    path: &str,
) -> bool {
    let Some(req) = signed else {
        return false;
    };
    if let Some(key) = authority
        && req.verify(key, method, path).is_ok()
    {
        return true;
    }
    req.verify_wallet(wallet, method, path).is_ok()
}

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

/// Minimal base64 decode (only STANDARD encoding).
fn base64_decode(input: &str) -> Result<Vec<u8>, ()> {
    base64::engine::general_purpose::STANDARD
        .decode(input)
        .map_err(|_| ())
}
