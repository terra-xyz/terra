//! Fail-closed error surface shared by the trait drivers.

use crate::algorithm::{AlgorithmClass, AlgorithmId, AlgorithmStatus};

/// Errors returned by the `terra-crypto` surface.
///
/// Every variant is a rejection. There is no "best effort" path: unknown
/// algorithms, malformed lengths, digest mismatches and failed signatures are
/// all fatal to the operation that hit them.
#[derive(Debug, Clone, PartialEq, Eq, thiserror::Error)]
pub enum CryptoError {
    #[error("unknown algorithm id {0}")]
    UnknownAlgorithm(u8),

    #[error("algorithm {algorithm:?} is not permitted in status {status:?}")]
    AlgorithmNotPermitted {
        algorithm: AlgorithmId,
        status: AlgorithmStatus,
    },

    #[error("algorithm {algorithm:?} has NIST level {level}, below the required minimum {minimum}")]
    SecurityLevelTooLow {
        algorithm: AlgorithmId,
        level: u8,
        minimum: u8,
    },

    #[error("algorithm class mismatch: expected {expected:?}, found {found:?}")]
    AlgorithmClassMismatch {
        expected: AlgorithmClass,
        found: AlgorithmClass,
    },

    #[error(
        "signature verifier algorithm {verifier:?} does not match envelope algorithm {envelope:?}"
    )]
    AlgorithmMismatch {
        envelope: AlgorithmId,
        verifier: AlgorithmId,
    },

    #[error("keyset must contain at least one entry")]
    EmptyKeyset,

    #[error("invalid public key length: expected {expected}, found {found}")]
    InvalidPublicKeyLength { expected: usize, found: usize },

    #[error("invalid signature length: expected {expected}, found {found}")]
    InvalidSignatureLength { expected: usize, found: usize },

    #[error("invalid secret key length: expected {expected}, found {found}")]
    InvalidSecretKeyLength { expected: usize, found: usize },

    #[error("decapsulation key failed validation")]
    InvalidDecapsulationKey,

    #[error("non-contributory key exchange (low-order or identity point)")]
    NonContributoryKeyExchange,

    #[error("key derivation failed")]
    KeyDerivationFailed,

    #[error("unsupported confidential-envelope algorithm id {0}")]
    UnsupportedEnvelopeAlgorithm(u8),

    #[error("confidential envelope authentication failed")]
    EnvelopeAuthenticationFailed,

    #[error("invalid randomness length: expected {expected}, found {found}")]
    InvalidRandomnessLength { expected: usize, found: usize },

    #[error("invalid ciphertext length: expected {expected}, found {found}")]
    InvalidCiphertextLength { expected: usize, found: usize },

    #[error("invalid nonce length: expected {expected}, found {found}")]
    InvalidNonceLength { expected: usize, found: usize },

    #[error("content address mismatch (SHA-256 of the canonical payload changed)")]
    ContentAddressMismatch,

    #[error("payload digest mismatch (SHA3-384 of the canonical payload changed)")]
    PayloadDigestMismatch,

    #[error("unsupported envelope schema `{0}` (expected `terra.manifest.pq.v2`)")]
    UnsupportedSchema(String),

    #[error("signature verification failed")]
    SignatureVerificationFailed,

    #[error("invalid hex for {field}: {reason}")]
    InvalidHex { field: &'static str, reason: String },

    #[error("hex length for {field}: expected {expected} bytes, found {found}")]
    HexLength {
        field: &'static str,
        expected: usize,
        found: usize,
    },

    #[error("keyset root does not match publisher public key")]
    KeysetRootMismatch,

    #[error("JSON error: {0}")]
    Json(String),

    #[error("signing failed")]
    SigningFailed,
}
