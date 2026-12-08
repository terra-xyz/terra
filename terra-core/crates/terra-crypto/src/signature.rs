//! Verify-only signature trait.
//!
//! Terra's API must never hold a signing key (ADR-021). This trait therefore
//! exposes verification only: publishers sign off-chain with keys they custody,
//! and the server-side surface can check the result.

use crate::algorithm::AlgorithmId;
use crate::error::CryptoError;

/// A digital-signature verifier.
///
/// Implementations must:
///
/// - fail closed on malformed keys/signatures (never panic on untrusted input);
/// - report the exact encoded lengths they expect, so callers can reject
///   oversized payloads before doing expensive work;
/// - return [`CryptoError::SignatureVerificationFailed`] for a well-formed but
///   invalid signature.
pub trait SignatureScheme {
    /// Registry identifier this verifier implements.
    fn algorithm(&self) -> AlgorithmId;

    /// Exact expected public-key length in bytes.
    fn public_key_len(&self) -> usize;

    /// Exact expected signature length in bytes.
    fn signature_len(&self) -> usize;

    /// Verify `signature` over `message` with `public_key`.
    fn verify(
        &self,
        public_key: &[u8],
        message: &[u8],
        signature: &[u8],
    ) -> Result<(), CryptoError>;
}
