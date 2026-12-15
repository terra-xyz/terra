//! Candidate post-quantum crypto-agility surface (ADR-030).
//!
//! This crate is intentionally **not wired into the running program or API yet**.
//! It defines the trait surface, algorithm registry, keyset commitment helper,
//! and the `terra.manifest.pq.v2` envelope driver proposed in ADR-030. The
//! existing `terra.manifest/v1` Ed25519 path in `terra-geo` stays untouched and
//! authoritative for stored records.
//!
//! Design rules encoded here:
//!
//! - New operations use NIST post-quantum algorithms ([`CryptoPolicy::NATIVE_PQ_FIRST`]).
//! - Classical records remain verifiable for historical replay
//!   ([`CryptoPolicy::HISTORICAL_VERIFICATION`]).
//! - The algorithm registry fails closed on unknown ids and on downgrades.
//! - The content address stays SHA-256; SHA3-384 appears only in the signature
//!   digest so the existing discovery/addressing scheme is not broken.
//! - On-chain state stores a 32-byte keyset commitment plus an epoch, never a
//!   full PQ public key.
//! - No signing key ever lives in this crate or in the API (ADR-021); the
//!   [`SignatureScheme`] surface can only verify.

#![forbid(unsafe_code)]

pub mod algorithm;
pub mod confidential;
pub mod envelope;
pub mod error;
pub mod hybrid;
pub mod kem;
pub mod keyset;
pub mod signature;
pub mod suites;

pub use algorithm::{
    AlgorithmClass, AlgorithmDescriptor, AlgorithmId, AlgorithmRegistry, AlgorithmStatus,
    CryptoPolicy,
};
pub use confidential::{
    CONFIDENTIAL_ALGORITHM, CONFIDENTIAL_KEY_DOMAIN, CONFIDENTIAL_KEY_LEN, CONFIDENTIAL_NONCE_LEN,
    ConfidentialEnvelope, open as open_confidential, seal as seal_confidential,
};
pub use envelope::{
    CONTENT_ADDRESS_LEN, MANIFEST_CONTENT_ADDRESS_PREFIX, MANIFEST_PQ_V2_SCHEMA,
    MANIFEST_PQ_V2_SIGNATURE_DOMAIN, ManifestEnvelopeV2, ManifestEnvelopeV2Wire,
    PAYLOAD_DIGEST_LEN, manifest_signing_input_v2, payload_content_address,
    payload_digest_sha3_384,
};
pub use error::CryptoError;
pub use hybrid::{
    ML_KEM_768_CIPHERTEXT_LEN, ML_KEM_768_PUBLIC_KEY_LEN, ML_KEM_768_SECRET_KEY_LEN,
    X25519_MLKEM768_CIPHERTEXT_LEN, X25519_MLKEM768_COMBINE_DOMAIN, X25519_MLKEM768_PUBLIC_KEY_LEN,
    X25519_MLKEM768_RANDOMNESS_LEN, X25519_MLKEM768_SECRET_KEY_LEN,
    X25519_MLKEM768_SHARED_SECRET_LEN, X25519_PUBLIC_KEY_LEN, X25519_SECRET_KEY_LEN,
    X25519MlKem768Kem, x25519_mlkem768_keypair_from_seed,
};
pub use kem::KeyEncapsulation;
pub use keyset::{
    PQ_KEYSET_LEAF_DOMAIN, PQ_KEYSET_NODE_DOMAIN, PqKeysetCommitment, PqKeysetEntry, keyset_leaf,
    pq_keyset_root,
};
pub use signature::SignatureScheme;
pub use suites::{
    MlDsa44Verifier, MlDsa65Verifier, MlDsa87Verifier, MlKem768Kem, SlhDsaSha2_256sVerifier,
};
