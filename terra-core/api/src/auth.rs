use crate::error::AppError;
use axum::extract::FromRequestParts;
use axum::http::request::Parts;
use axum::http::{HeaderMap, StatusCode};
use ed25519_dalek::{Signature, Verifier, VerifyingKey};
use std::collections::HashSet;
use std::convert::Infallible;
use std::sync::Mutex;
use terra_crypto::{
    MlDsa65Verifier, SlhDsaSha2_256sVerifier,
    algorithm::{AlgorithmId, AlgorithmRegistry},
    signature::SignatureScheme,
};

use base64::Engine as _;

/// Re-export of `axum::http::request::Parts` so route modules can name
/// the type without importing axum directly.
pub use axum::http::request::Parts as RequestParts;

/// Authority public key loaded from `API_AUTHORITY_PUBKEY` env var.
/// When `None`, privileged endpoints reject all requests (fail-closed).
#[derive(Clone)]
pub struct ApiAuthority(pub Option<VerifyingKey>);

/// Post-quantum authority key loaded from `API_PQ_AUTHORITY_PUBKEY` env var.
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

fn wallet_verifying_key(wallet_b58: &str) -> Result<VerifyingKey, AppError> {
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
    VerifyingKey::from_bytes(&arr).map_err(|_| AppError::bad_request("invalid Ed25519 public key"))
}

impl SignedRequest {
    /// Cryptographically verify the signature without consuming a replay slot.
    ///
    /// Middleware (e.g. privacy authorization) may need to inspect a signed
    /// request before the route handler performs the authoritative auth gate.
    /// If middleware registered the signature in the replay cache, the
    /// handler's own `verify`/`verify_wallet` call would reject a legitimate
    /// request as a replay. Middleware therefore uses the stateless checks;
    /// the route handler remains responsible for replay consumption.
    pub fn verify_stateless(
        &self,
        key: &VerifyingKey,
        method: &str,
        path: &str,
    ) -> Result<(), AppError> {
        let payload = format!(
            "{method}\n{path}\n{}\n{}",
            self.body_hash_hex, self.timestamp
        );
        key.verify(payload.as_bytes(), &self.signature)
            .map_err(|_| AppError::unauthorized("invalid signature"))
    }

    /// Verify the signature against the given authority key.
    /// On success, registers the signature in the replay cache so it cannot be reused.
    pub fn verify(&self, key: &VerifyingKey, method: &str, path: &str) -> Result<(), AppError> {
        self.verify_stateless(key, method, path)?;
        let now = chrono::Utc::now().timestamp();
        self.register_replay(now, self.timestamp)
    }

    /// Register this (signature, timestamp) pair in the replay cache.
    /// Called only after a successful signature verification, so junk
    /// signatures from unauthenticated callers can never fill the cache.
    /// Prunes by the **signed timestamp** (not wall-clock arrival) so that
    /// future-dated requests (signed at T+60) remain valid until T+120,
    /// rather than being prematurely evicted at T+70 which creates a replay hole.
    fn register_replay(&self, _now: i64, signed_ts: i64) -> Result<(), AppError> {
        let mut seen = REPLAY_SEEN.lock().unwrap();
        // Prune entries whose signed timestamp is older than now - 70,
        // rather than using wall-clock arrival time. This prevents the
        // ~50-second replay hole where a request signed at now+60
        // would be accepted but its cache entry pruned at now+70.
        seen.retain(|&(_, t)| signed_ts.saturating_sub(t) < 70);
        if seen.len() >= REPLAY_CACHE_CAP {
            return Err(AppError::too_many_requests("replay cache full"));
        }
        if !seen.insert((self.signature.to_bytes(), signed_ts)) {
            return Err(AppError::unauthorized("replay: signature already used"));
        }
        Ok(())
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
        let key = wallet_verifying_key(wallet_b58)?;
        self.verify(&key, method, path)
    }

    /// Cryptographic wallet check that does not consume a replay slot.
    /// See [`SignedRequest::verify_stateless`].
    pub fn verify_wallet_stateless(
        &self,
        wallet_b58: &str,
        method: &str,
        path: &str,
    ) -> Result<(), AppError> {
        let key = wallet_verifying_key(wallet_b58)?;
        self.verify_stateless(&key, method, path)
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

/// Parsed and verified ML-DSA-65-signed request.
///
/// Expected `Authorization` header format:
/// ```text
/// PqSignature <base64_signature>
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
pub struct PqSignedRequest {
    pub signature: Vec<u8>,
    pub timestamp: i64,
    pub body_hash_hex: String,
}

impl PqSignedRequest {
    /// Verify the signature against a PQ authority verifier and the expected
    /// authority public key. On success, registers the signature in the replay
    /// cache so it cannot be reused.
    pub fn verify<V: SignatureScheme>(
        &self,
        verifier: &V,
        expected_pubkey: &[u8],
        method: &str,
        path: &str,
    ) -> Result<(), AppError> {
        self.verify_stateless(verifier, expected_pubkey, method, path)?;
        let now = chrono::Utc::now().timestamp();
        self.register_replay(now)
    }

    /// Cryptographic PQ verification without consuming a replay slot.
    /// Used by privacy middleware so the route handler's own auth gate can
    /// still consume the replay entry once.
    pub fn verify_stateless<V: SignatureScheme>(
        &self,
        verifier: &V,
        expected_pubkey: &[u8],
        method: &str,
        path: &str,
    ) -> Result<(), AppError> {
        let payload = format!(
            "{method}\n{path}\n{}\n{}",
            self.body_hash_hex, self.timestamp
        );
        verifier
            .verify(expected_pubkey, payload.as_bytes(), &self.signature)
            .map_err(|_| AppError::unauthorized("invalid PQ signature"))
    }

    fn register_replay(&self, now: i64) -> Result<(), AppError> {
        let mut seen = PQ_REPLAY_SEEN.lock().unwrap();
        seen.retain(|&(_, t)| now.saturating_sub(t) < 70);
        if seen.len() >= PQ_REPLAY_CACHE_CAP {
            return Err(AppError::too_many_requests("PQ replay cache full"));
        }
        if !seen.insert((self.signature.clone(), self.timestamp)) {
            return Err(AppError::unauthorized("PQ replay: signature already used"));
        }
        Ok(())
    }
}

/// Verify a PQ signed request against the ML-DSA-65 authority public key.
///
/// Returns `Ok(())` when the signature is valid and registered in the PQ
/// replay cache. Returns `Err` when the PQ authority is not configured or the
/// signature fails verification (fail-closed).
pub fn verify_pq_authority(
    req: &PqSignedRequest,
    pq_authority: Option<&Vec<u8>>,
    method: &str,
    path: &str,
) -> Result<(), AppError> {
    let Some(pubkey) = pq_authority else {
        return Err(AppError::unauthorized("PQ authority not configured"));
    };
    let verifier = MlDsa65Verifier;
    req.verify(&verifier, pubkey, method, path)
}

/// Stateless variant of [`verify_pq_authority`] (no replay registration).
pub fn verify_pq_authority_stateless(
    req: &PqSignedRequest,
    pq_authority: Option<&Vec<u8>>,
    method: &str,
    path: &str,
) -> Result<(), AppError> {
    let Some(pubkey) = pq_authority else {
        return Err(AppError::unauthorized("PQ authority not configured"));
    };
    let verifier = MlDsa65Verifier;
    req.verify_stateless(&verifier, pubkey, method, path)
}

fn parse_pq_headers(headers: &HeaderMap) -> Option<PqSignedRequest> {
    let sig_b64 = headers
        .get("authorization")
        .and_then(|v| v.to_str().ok())
        .and_then(|v| v.strip_prefix("PqSignature "))?;
    let sig_bytes = base64::engine::general_purpose::STANDARD
        .decode(sig_b64)
        .ok()?;
    let timestamp = headers
        .get("x-timestamp")
        .and_then(|v| v.to_str().ok())
        .and_then(|v| v.parse::<i64>().ok())?;
    let body_hash_hex = headers.get("x-body-hash").and_then(|v| v.to_str().ok())?;
    Some(PqSignedRequest {
        signature: sig_bytes,
        timestamp,
        body_hash_hex: body_hash_hex.to_string(),
    })
}

/// Parse PQ-signed headers (`Authorization: PqSignature <b64>`, `x-timestamp`,
/// `x-body-hash`) and verify against the ML-DSA-65 authority public key.
/// Returns `true` when the signature is valid and registered in the replay
/// cache; `false` when headers are missing, malformed, or verification fails.
pub fn verify_pq_from_headers(
    headers: &HeaderMap,
    pq_authority: Option<&Vec<u8>>,
    slh_dsa_authority: Option<&Vec<u8>>,
    method: &str,
    path: &str,
) -> bool {
    let Some(req) = parse_pq_headers(headers) else {
        return false;
    };
    // Try ML-DSA-65 first (cheaper, day-to-day PQ), then SLH-DSA as the
    // irreversible root-of-trust anchor for epoch checkpoints / keyset commits.
    verify_pq_authority(&req, pq_authority, method, path).is_ok()
        || verify_slh_dsa_authority(&req, slh_dsa_authority, method, path).is_ok()
}

/// Stateless PQ header verification (no replay registration), for middleware
/// that must inspect the caller before the route's authoritative auth gate.
pub fn verify_pq_from_headers_stateless(
    headers: &HeaderMap,
    pq_authority: Option<&Vec<u8>>,
    slh_dsa_authority: Option<&Vec<u8>>,
    method: &str,
    path: &str,
) -> bool {
    let Some(req) = parse_pq_headers(headers) else {
        return false;
    };
    verify_pq_authority_stateless(&req, pq_authority, method, path).is_ok()
        || verify_slh_dsa_authority_stateless(&req, slh_dsa_authority, method, path).is_ok()
}

/// Accept an Ed25519 authority/wallet signature **or** a post-quantum
/// ML-DSA-65 / SLH-DSA signature from the configured authority keys.
///
/// This is the shared gate for privileged mirror mutations: classical callers
/// keep working during migration, while PQ-only operators can already sign the
/// same request with ML-DSA-65 (day-to-day) or SLH-DSA-SHA2-256s (root of trust).
#[allow(clippy::too_many_arguments)]
pub fn verify_authority_or_wallet_or_pq(
    auth: &SignedRequest,
    headers: &HeaderMap,
    authority: Option<&ed25519_dalek::VerifyingKey>,
    wallet_b58: Option<&str>,
    pq_authority: Option<&Vec<u8>>,
    slh_dsa_authority: Option<&Vec<u8>>,
    method: &str,
    path: &str,
) -> Result<(), AppError> {
    if auth
        .verify_authority_or_wallet(authority, wallet_b58, method, path)
        .is_ok()
    {
        return Ok(());
    }
    if verify_pq_from_headers(headers, pq_authority, slh_dsa_authority, method, path) {
        return Ok(());
    }
    Err(AppError::unauthorized(
        "signature does not match the API authority, an authorised wallet, or the PQ authority",
    ))
}

/// Multi-wallet variant of [`verify_authority_or_wallet_or_pq`].
#[allow(clippy::too_many_arguments)]
pub fn verify_authority_or_any_wallet_or_pq(
    auth: &SignedRequest,
    headers: &HeaderMap,
    authority: Option<&ed25519_dalek::VerifyingKey>,
    wallets: &[&str],
    pq_authority: Option<&Vec<u8>>,
    slh_dsa_authority: Option<&Vec<u8>>,
    method: &str,
    path: &str,
) -> Result<(), AppError> {
    if auth
        .verify_authority_or_any_wallet(authority, wallets, method, path)
        .is_ok()
    {
        return Ok(());
    }
    if verify_pq_from_headers(headers, pq_authority, slh_dsa_authority, method, path) {
        return Ok(());
    }
    Err(AppError::unauthorized(
        "signature does not match the API authority, an authorised wallet, or the PQ authority",
    ))
}

/// Verify a PQ-signed request against the SLH-DSA-SHA2-256s root-of-trust key.
pub fn verify_slh_dsa_authority(
    req: &PqSignedRequest,
    slh_dsa_authority: Option<&Vec<u8>>,
    method: &str,
    path: &str,
) -> Result<(), AppError> {
    let Some(pubkey) = slh_dsa_authority else {
        return Err(AppError::unauthorized("SLH-DSA authority not configured"));
    };
    let verifier = SlhDsaSha2_256sVerifier;
    req.verify(&verifier, pubkey, method, path)
}

/// Stateless variant of [`verify_slh_dsa_authority`] (no replay registration).
pub fn verify_slh_dsa_authority_stateless(
    req: &PqSignedRequest,
    slh_dsa_authority: Option<&Vec<u8>>,
    method: &str,
    path: &str,
) -> Result<(), AppError> {
    let Some(pubkey) = slh_dsa_authority else {
        return Err(AppError::unauthorized("SLH-DSA authority not configured"));
    };
    let verifier = SlhDsaSha2_256sVerifier;
    req.verify_stateless(&verifier, pubkey, method, path)
}

impl<S> FromRequestParts<S> for PqSignedRequest
where
    S: Send + Sync,
{
    type Rejection = StatusCode;

    async fn from_request_parts(parts: &mut Parts, _state: &S) -> Result<Self, Self::Rejection> {
        parse_pq_signed_request(parts).await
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

/// PQ replay key: ML-DSA-65 signatures are variable-length, stored as Vec.
type PqReplayKey = (Vec<u8>, i64);

/// Global replay-protection state for PQ signed requests.
static PQ_REPLAY_SEEN: once_cell::sync::Lazy<Mutex<HashSet<PqReplayKey>>> =
    once_cell::sync::Lazy::new(|| Mutex::new(HashSet::new()));

/// Maximum number of live PQ replay entries kept in memory.
const PQ_REPLAY_CACHE_CAP: usize = 65_536;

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

    // Enforce the documented ±60 s clock window using overflow-safe comparison.
    // Without this, a captured request with a far-future timestamp would remain
    // replayable forever.
    let now = chrono::Utc::now().timestamp();
    let diff = if now >= timestamp {
        now - timestamp
    } else {
        timestamp - now
    };
    if diff > 60 {
        return Err(StatusCode::UNAUTHORIZED);
    }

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

/// Parse the PQ signed-request headers with replay protection.
///
/// Expects `Authorization: PqSignature <base64>`.
pub async fn parse_pq_signed_request(parts: &mut Parts) -> Result<PqSignedRequest, StatusCode> {
    let auth_header = parts
        .headers
        .get("authorization")
        .and_then(|v| v.to_str().ok())
        .ok_or(StatusCode::UNAUTHORIZED)?;

    let sig_b64 = auth_header
        .strip_prefix("PqSignature ")
        .ok_or(StatusCode::UNAUTHORIZED)?;

    let sig_bytes = base64_decode(sig_b64).map_err(|_| StatusCode::UNAUTHORIZED)?;
    if sig_bytes.len() != verifier_signature_len() {
        return Err(StatusCode::UNAUTHORIZED);
    }

    let timestamp_str = parts
        .headers
        .get("x-timestamp")
        .and_then(|v| v.to_str().ok())
        .ok_or(StatusCode::UNAUTHORIZED)?;
    let timestamp: i64 = timestamp_str
        .parse()
        .map_err(|_| StatusCode::UNAUTHORIZED)?;

    let now = chrono::Utc::now().timestamp();
    let diff = if now >= timestamp {
        now - timestamp
    } else {
        timestamp - now
    };
    if diff > 60 {
        return Err(StatusCode::UNAUTHORIZED);
    }

    let body_hash_hex = parts
        .headers
        .get("x-body-hash")
        .and_then(|v| v.to_str().ok())
        .ok_or(StatusCode::UNAUTHORIZED)?
        .to_string();

    Ok(PqSignedRequest {
        signature: sig_bytes,
        timestamp,
        body_hash_hex,
    })
}

/// Expected ML-DSA-65 signature length from the registry.
fn verifier_signature_len() -> usize {
    AlgorithmRegistry::descriptor(AlgorithmId::ML_DSA_65)
        .map(|d| d.signature_len.unwrap_or(0))
        .unwrap_or(3309)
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

#[cfg(test)]
mod tests {
    use super::*;
    use ed25519_dalek::{Signer, SigningKey};

    /// Serializes tests that touch the global replay cache so one test's
    /// `clear_cache()` cannot race another test's cache assertions.
    static CACHE_LOCK: std::sync::Mutex<()> = std::sync::Mutex::new(());

    fn lock_cache_tests() -> std::sync::MutexGuard<'static, ()> {
        CACHE_LOCK.lock().unwrap_or_else(|e| e.into_inner())
    }

    fn clear_cache() {
        REPLAY_SEEN.lock().unwrap().clear();
    }

    fn make_signed_request(
        key: &SigningKey,
        method: &str,
        path: &str,
        body_hash_hex: &str,
        timestamp: i64,
    ) -> SignedRequest {
        let payload = format!("{method}\n{path}\n{body_hash_hex}\n{timestamp}");
        SignedRequest {
            signature: key.sign(payload.as_bytes()),
            timestamp,
            body_hash_hex: body_hash_hex.to_string(),
        }
    }

    #[test]
    fn valid_signed_request_verifies() {
        let _guard = lock_cache_tests();
        clear_cache();
        let key = SigningKey::from_bytes(&[42u8; 32]);
        let verifying_key = key.verifying_key();
        let body_hash = hex::encode([1u8; 32]);
        let signed = make_signed_request(&key, "POST", "/api/v1/test", &body_hash, 1_800_000_000);
        assert!(
            signed
                .verify(&verifying_key, "POST", "/api/v1/test")
                .is_ok()
        );
    }

    #[test]
    fn modified_body_hash_invalidates_signature() {
        let _guard = lock_cache_tests();
        clear_cache();
        let key = SigningKey::from_bytes(&[43u8; 32]);
        let verifying_key = key.verifying_key();
        let hash_a = hex::encode([1u8; 32]);
        let hash_b = hex::encode([2u8; 32]);
        // Sign over hash_a, then swap the body_hash to hash_b — signature must fail.
        let payload_a = format!("POST\n/api/v1/test\n{hash_a}\n1800000001");
        let sig_over_a = key.sign(payload_a.as_bytes());
        let mismatched = SignedRequest {
            signature: sig_over_a,
            timestamp: 1_800_000_001,
            body_hash_hex: hash_b,
        };
        assert!(
            mismatched
                .verify(&verifying_key, "POST", "/api/v1/test")
                .is_err()
        );
        // A properly signed request for hash_a still verifies.
        let signed_a = make_signed_request(&key, "POST", "/api/v1/test", &hash_a, 1_800_000_001);
        assert!(
            signed_a
                .verify(&verifying_key, "POST", "/api/v1/test")
                .is_ok()
        );
    }

    #[test]
    fn modified_path_invalidates_signature() {
        let _guard = lock_cache_tests();
        clear_cache();
        let key = SigningKey::from_bytes(&[44u8; 32]);
        let verifying_key = key.verifying_key();
        let body_hash = hex::encode([3u8; 32]);
        let signed = make_signed_request(&key, "POST", "/api/v1/test", &body_hash, 1_800_000_002);

        assert!(
            signed
                .verify(&verifying_key, "POST", "/api/v1/other")
                .is_err()
        );
    }

    #[test]
    fn modified_method_invalidates_signature() {
        let _guard = lock_cache_tests();
        clear_cache();
        let key = SigningKey::from_bytes(&[45u8; 32]);
        let verifying_key = key.verifying_key();
        let body_hash = hex::encode([4u8; 32]);
        let signed = make_signed_request(&key, "GET", "/api/v1/test", &body_hash, 1_800_000_003);

        assert!(
            signed
                .verify(&verifying_key, "POST", "/api/v1/test")
                .is_err()
        );
    }

    #[test]
    fn replayed_request_is_rejected() {
        let _guard = lock_cache_tests();
        clear_cache();
        let key = SigningKey::from_bytes(&[46u8; 32]);
        let verifying_key = key.verifying_key();
        let body_hash = hex::encode([5u8; 32]);
        let signed = make_signed_request(&key, "POST", "/api/v1/test", &body_hash, 1_800_000_004);

        assert!(
            signed
                .verify(&verifying_key, "POST", "/api/v1/test")
                .is_ok()
        );
        assert!(
            signed
                .verify(&verifying_key, "POST", "/api/v1/test")
                .is_err()
        );
    }

    #[test]
    fn stateless_verification_preserves_replay_slot_for_handler() {
        let _guard = lock_cache_tests();
        clear_cache();
        let key = SigningKey::from_bytes(&[47u8; 32]);
        let verifying_key = key.verifying_key();
        let wallet = bs58::encode(verifying_key.as_bytes()).into_string();
        let body_hash = hex::encode([6u8; 32]);
        let signed = make_signed_request(
            &key,
            "GET",
            "/api/v1/documents/queue",
            &body_hash,
            1_800_000_005,
        );

        // Middleware-style checks must not consume the replay entry.
        assert!(
            signed
                .verify_stateless(&verifying_key, "GET", "/api/v1/documents/queue")
                .is_ok()
        );
        assert!(
            signed
                .verify_wallet_stateless(&wallet, "GET", "/api/v1/documents/queue")
                .is_ok()
        );

        // The route handler's authoritative check succeeds once; a repeat is
        // still rejected as a replay.
        assert!(
            signed
                .verify_wallet(&wallet, "GET", "/api/v1/documents/queue")
                .is_ok()
        );
        assert!(
            signed
                .verify_wallet(&wallet, "GET", "/api/v1/documents/queue")
                .is_err()
        );
    }
}
