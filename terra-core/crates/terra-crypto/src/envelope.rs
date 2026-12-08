//! The `terra.manifest.pq.v2` envelope (ADR-030 candidate).
//!
//! # Wire format
//!
//! ```json
//! {
//!   "schema": "terra.manifest.pq.v2",
//!   "algorithm_id": 2,
//!   "keyset_epoch": 7,
//!   "keyset_root": "<64 hex chars>",
//!   "content_address": "sha256:<64 hex chars>",
//!   "payload_digest": "<96 hex chars>",
//!   "publisher_public_key": "<hex>",
//!   "signature": "<hex>"
//! }
//! ```
//!
//! `content_address` stays the existing SHA-256 content address so discovery,
//! storage keys and the `(content_address, publisher)` uniqueness rule in
//! migration `0044_signed_manifests.sql` continue to work. `payload_digest` is
//! SHA3-384 and appears only inside the signature input.
//!
//! # Signature input
//!
//! ```text
//! "terra.manifest.signature.pq.v2\0"
//!   || algorithm_id        (1 byte)
//!   || keyset_epoch        (8 bytes, little-endian)
//!   || keyset_root         (32 bytes)
//!   || SHA3-384(payload)   (48 bytes)
//! ```
//!
//! Binding the algorithm, epoch and keyset root into the signed bytes prevents
//! cross-algorithm confusion and replay of a signature under a newer keyset.

use serde::{Deserialize, Serialize};
use sha2::{Digest, Sha256};
use sha3::Sha3_384;

use crate::algorithm::{AlgorithmClass, AlgorithmId, AlgorithmRegistry, CryptoPolicy};
use crate::error::CryptoError;
use crate::keyset::{PqKeysetEntry, pq_keyset_root};
use crate::signature::SignatureScheme;

/// Schema tag carried by the v2 envelope.
pub const MANIFEST_PQ_V2_SCHEMA: &str = "terra.manifest.pq.v2";

/// Domain separator for the v2 signature input.
pub const MANIFEST_PQ_V2_SIGNATURE_DOMAIN: &[u8] = b"terra.manifest.signature.pq.v2\0";

/// Prefix retained from the v1 content address.
pub const MANIFEST_CONTENT_ADDRESS_PREFIX: &str = "sha256:";

/// Length of the SHA-256 content address in bytes.
pub const CONTENT_ADDRESS_LEN: usize = 32;

/// Length of the SHA3-384 payload digest in bytes.
pub const PAYLOAD_DIGEST_LEN: usize = 48;

/// SHA-256 content address of the canonical payload bytes.
///
/// This deliberately stays SHA-256: changing it would change every manifest
/// address and break existing discovery/storage keys.
pub fn payload_content_address(canonical_payload: &[u8]) -> [u8; CONTENT_ADDRESS_LEN] {
    Sha256::digest(canonical_payload).into()
}

/// SHA3-384 digest of the canonical payload bytes.
pub fn payload_digest_sha3_384(canonical_payload: &[u8]) -> [u8; PAYLOAD_DIGEST_LEN] {
    Sha3_384::digest(canonical_payload).into()
}

/// Build the exact bytes a v2 publisher signs.
pub fn manifest_signing_input_v2(
    algorithm: AlgorithmId,
    keyset_epoch: u64,
    keyset_root: &[u8; 32],
    payload_digest: &[u8; PAYLOAD_DIGEST_LEN],
) -> Vec<u8> {
    let mut out =
        Vec::with_capacity(MANIFEST_PQ_V2_SIGNATURE_DOMAIN.len() + 1 + 8 + 32 + PAYLOAD_DIGEST_LEN);
    out.extend_from_slice(MANIFEST_PQ_V2_SIGNATURE_DOMAIN);
    out.push(algorithm.get());
    out.extend_from_slice(&keyset_epoch.to_le_bytes());
    out.extend_from_slice(keyset_root);
    out.extend_from_slice(payload_digest);
    out
}

/// A v2 signed manifest envelope.
///
/// The full PQ public key travels in the envelope (off-chain); on-chain state
/// only commits to it through `keyset_root`/`keyset_epoch`.
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct ManifestEnvelopeV2 {
    /// Signature algorithm used by the publisher.
    pub algorithm: AlgorithmId,
    /// Keyset rotation counter the signature was made under.
    pub keyset_epoch: u64,
    /// Merkle root over the publisher's multi-scheme keyset.
    pub keyset_root: [u8; 32],
    /// SHA-256 content address of the canonical payload.
    pub content_address: [u8; CONTENT_ADDRESS_LEN],
    /// SHA3-384 digest of the canonical payload.
    pub payload_digest: [u8; PAYLOAD_DIGEST_LEN],
    /// Full encoded publisher public key.
    pub publisher_public_key: Vec<u8>,
    /// Encoded signature.
    pub signature: Vec<u8>,
}

impl ManifestEnvelopeV2 {
    /// Assemble an envelope and compute both digests from the canonical payload.
    pub fn from_parts(
        algorithm: AlgorithmId,
        keyset_epoch: u64,
        keyset_root: [u8; 32],
        canonical_payload: &[u8],
        publisher_public_key: Vec<u8>,
        signature: Vec<u8>,
    ) -> Self {
        Self {
            algorithm,
            keyset_epoch,
            keyset_root,
            content_address: payload_content_address(canonical_payload),
            payload_digest: payload_digest_sha3_384(canonical_payload),
            publisher_public_key,
            signature,
        }
    }

    /// Exact bytes covered by the publisher signature.
    pub fn signing_input(&self) -> Vec<u8> {
        manifest_signing_input_v2(
            self.algorithm,
            self.keyset_epoch,
            &self.keyset_root,
            &self.payload_digest,
        )
    }

    /// Verify the envelope against the canonical payload bytes.
    ///
    /// The checks are ordered so that downgrade/algorithm errors surface before
    /// digest work, and digest errors before signature work.
    pub fn verify(
        &self,
        canonical_payload: &[u8],
        verifier: &dyn SignatureScheme,
        policy: &CryptoPolicy,
    ) -> Result<(), CryptoError> {
        if verifier.algorithm() != self.algorithm {
            return Err(CryptoError::AlgorithmMismatch {
                envelope: self.algorithm,
                verifier: verifier.algorithm(),
            });
        }

        AlgorithmRegistry::ensure_new_operation(self.algorithm, AlgorithmClass::Signature, policy)?;

        if payload_content_address(canonical_payload) != self.content_address {
            return Err(CryptoError::ContentAddressMismatch);
        }
        if payload_digest_sha3_384(canonical_payload) != self.payload_digest {
            return Err(CryptoError::PayloadDigestMismatch);
        }

        if self.publisher_public_key.len() != verifier.public_key_len() {
            return Err(CryptoError::InvalidPublicKeyLength {
                expected: verifier.public_key_len(),
                found: self.publisher_public_key.len(),
            });
        }
        if self.signature.len() != verifier.signature_len() {
            return Err(CryptoError::InvalidSignatureLength {
                expected: verifier.signature_len(),
                found: self.signature.len(),
            });
        }

        // ---- keyset-root ↔ public-key binding (Q-036) ----
        // For ordinary (single-key) publishers, keyset_root is the Merkle root
        // over a single leaf = pq_keyset_root(&[entry]). Verify that the
        // publisher_public_key commits to the same root; without this, an
        // attacker can present any key under any root.
        let entry = PqKeysetEntry {
            algorithm: self.algorithm,
            public_key: &self.publisher_public_key,
        };
        let expected_root = pq_keyset_root(std::slice::from_ref(&entry))
            .map_err(|_| CryptoError::KeysetRootMismatch)?;
        if expected_root != self.keyset_root {
            return Err(CryptoError::KeysetRootMismatch);
        }

        verifier.verify(
            &self.publisher_public_key,
            &self.signing_input(),
            &self.signature,
        )
    }

    /// Convert to the JSON wire representation.
    pub fn to_wire(&self) -> ManifestEnvelopeV2Wire {
        ManifestEnvelopeV2Wire {
            schema: MANIFEST_PQ_V2_SCHEMA.to_string(),
            algorithm_id: self.algorithm.get(),
            keyset_epoch: self.keyset_epoch,
            keyset_root: hex::encode(self.keyset_root),
            content_address: format!(
                "{MANIFEST_CONTENT_ADDRESS_PREFIX}{}",
                hex::encode(self.content_address)
            ),
            payload_digest: hex::encode(self.payload_digest),
            publisher_public_key: hex::encode(&self.publisher_public_key),
            signature: hex::encode(&self.signature),
        }
    }

    /// Parse a wire envelope, rejecting a wrong schema or malformed hex.
    pub fn from_wire(wire: ManifestEnvelopeV2Wire) -> Result<Self, CryptoError> {
        if wire.schema != MANIFEST_PQ_V2_SCHEMA {
            return Err(CryptoError::UnsupportedSchema(wire.schema));
        }

        let content_hex = wire
            .content_address
            .strip_prefix(MANIFEST_CONTENT_ADDRESS_PREFIX)
            .ok_or_else(|| CryptoError::InvalidHex {
                field: "content_address",
                reason: format!("missing `{MANIFEST_CONTENT_ADDRESS_PREFIX}` prefix"),
            })?;

        Ok(Self {
            algorithm: AlgorithmId(wire.algorithm_id),
            keyset_epoch: wire.keyset_epoch,
            keyset_root: decode_exact::<32>("keyset_root", &wire.keyset_root)?,
            content_address: decode_exact::<CONTENT_ADDRESS_LEN>("content_address", content_hex)?,
            payload_digest: decode_exact::<PAYLOAD_DIGEST_LEN>(
                "payload_digest",
                &wire.payload_digest,
            )?,
            publisher_public_key: hex::decode(&wire.publisher_public_key).map_err(|error| {
                CryptoError::InvalidHex {
                    field: "publisher_public_key",
                    reason: error.to_string(),
                }
            })?,
            signature: hex::decode(&wire.signature).map_err(|error| CryptoError::InvalidHex {
                field: "signature",
                reason: error.to_string(),
            })?,
        })
    }

    /// Serialize the wire form to JSON.
    pub fn to_json(&self) -> Result<String, CryptoError> {
        serde_json::to_string(&self.to_wire()).map_err(|error| CryptoError::Json(error.to_string()))
    }

    /// Parse the JSON wire form.
    pub fn from_json(json: &str) -> Result<Self, CryptoError> {
        let wire: ManifestEnvelopeV2Wire =
            serde_json::from_str(json).map_err(|error| CryptoError::Json(error.to_string()))?;
        Self::from_wire(wire)
    }
}

/// JSON wire representation of [`ManifestEnvelopeV2`].
#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
pub struct ManifestEnvelopeV2Wire {
    /// Must equal [`MANIFEST_PQ_V2_SCHEMA`].
    pub schema: String,
    /// Numeric [`AlgorithmId`].
    pub algorithm_id: u8,
    /// Keyset rotation counter.
    pub keyset_epoch: u64,
    /// Hex-encoded 32-byte Merkle root.
    pub keyset_root: String,
    /// `sha256:`-prefixed hex content address.
    pub content_address: String,
    /// Hex-encoded 48-byte SHA3-384 digest.
    pub payload_digest: String,
    /// Hex-encoded publisher public key.
    pub publisher_public_key: String,
    /// Hex-encoded signature.
    pub signature: String,
}

fn decode_exact<const N: usize>(field: &'static str, value: &str) -> Result<[u8; N], CryptoError> {
    let bytes = hex::decode(value).map_err(|error| CryptoError::InvalidHex {
        field,
        reason: error.to_string(),
    })?;
    if bytes.len() != N {
        return Err(CryptoError::HexLength {
            field,
            expected: N,
            found: bytes.len(),
        });
    }
    let mut out = [0u8; N];
    out.copy_from_slice(&bytes);
    Ok(out)
}

#[cfg(test)]
mod tests {
    use sha3::{Digest, Sha3_256};

    use super::*;

    struct MockScheme {
        id: AlgorithmId,
        public_key_len: usize,
        signature_len: usize,
    }

    impl SignatureScheme for MockScheme {
        fn algorithm(&self) -> AlgorithmId {
            self.id
        }

        fn public_key_len(&self) -> usize {
            self.public_key_len
        }

        fn signature_len(&self) -> usize {
            self.signature_len
        }

        fn verify(
            &self,
            public_key: &[u8],
            message: &[u8],
            signature: &[u8],
        ) -> Result<(), CryptoError> {
            if signature == mock_sign(self, public_key, message) {
                Ok(())
            } else {
                Err(CryptoError::SignatureVerificationFailed)
            }
        }
    }

    /// Toy deterministic "signature" used only to exercise the envelope driver.
    /// It is not a cryptographic signature and is never compiled outside tests.
    fn mock_sign(scheme: &MockScheme, public_key: &[u8], message: &[u8]) -> Vec<u8> {
        let mut hasher = Sha3_256::new();
        hasher.update(b"terra.crypto.test.mock.v1\0");
        hasher.update(public_key);
        hasher.update(message);
        let digest = hasher.finalize();
        (0..scheme.signature_len)
            .map(|index| digest[index % digest.len()])
            .collect()
    }

    fn scheme_ml_dsa_65() -> MockScheme {
        MockScheme {
            id: AlgorithmId::ML_DSA_65,
            public_key_len: 1952,
            signature_len: 3309,
        }
    }

    fn signed_envelope() -> (ManifestEnvelopeV2, Vec<u8>, MockScheme) {
        let payload = b"canonical manifest payload".to_vec();
        let scheme = scheme_ml_dsa_65();
        let public_key = vec![7u8; scheme.public_key_len];
        // Compute keyset_root from the public key so the binding check passes.
        let entry = PqKeysetEntry {
            algorithm: scheme.id,
            public_key: public_key.as_slice(),
        };
        let keyset_root = pq_keyset_root(std::slice::from_ref(&entry)).unwrap();

        let mut envelope = ManifestEnvelopeV2::from_parts(
            scheme.id,
            7,
            keyset_root,
            &payload,
            public_key.clone(),
            Vec::new(),
        );
        envelope.signature = mock_sign(&scheme, &public_key, &envelope.signing_input());
        (envelope, payload, scheme)
    }

    #[test]
    fn valid_envelope_verifies() {
        let (envelope, payload, scheme) = signed_envelope();
        envelope
            .verify(&payload, &scheme, &CryptoPolicy::NATIVE_PQ_FIRST)
            .expect("valid envelope");
    }

    #[test]
    fn content_address_and_digest_are_distinct_lengths() {
        let payload = b"payload";
        assert_eq!(payload_content_address(payload).len(), 32);
        assert_eq!(payload_digest_sha3_384(payload).len(), 48);
    }

    #[test]
    fn tampered_payload_is_rejected_by_content_address() {
        let (envelope, mut payload, scheme) = signed_envelope();
        payload[0] ^= 0xff;
        assert_eq!(
            envelope
                .verify(&payload, &scheme, &CryptoPolicy::NATIVE_PQ_FIRST)
                .unwrap_err(),
            CryptoError::ContentAddressMismatch
        );
    }

    #[test]
    fn tampered_payload_digest_is_rejected() {
        let (mut envelope, payload, scheme) = signed_envelope();
        envelope.payload_digest[0] ^= 0xff;
        assert_eq!(
            envelope
                .verify(&payload, &scheme, &CryptoPolicy::NATIVE_PQ_FIRST)
                .unwrap_err(),
            CryptoError::PayloadDigestMismatch
        );
    }

    #[test]
    fn signature_binds_keyset_epoch_and_root() {
        let (mut envelope, payload, scheme) = signed_envelope();
        envelope.keyset_epoch += 1;
        assert_eq!(
            envelope
                .verify(&payload, &scheme, &CryptoPolicy::NATIVE_PQ_FIRST)
                .unwrap_err(),
            CryptoError::SignatureVerificationFailed
        );

        let (mut envelope, payload, scheme) = signed_envelope();
        envelope.keyset_root[0] ^= 0xff;
        assert_eq!(
            envelope
                .verify(&payload, &scheme, &CryptoPolicy::NATIVE_PQ_FIRST)
                .unwrap_err(),
            CryptoError::KeysetRootMismatch
        );
    }

    #[test]
    fn verifier_algorithm_must_match_envelope() {
        let (envelope, payload, _) = signed_envelope();
        let other = MockScheme {
            id: AlgorithmId::ML_DSA_87,
            public_key_len: 2592,
            signature_len: 4627,
        };
        assert_eq!(
            envelope
                .verify(&payload, &other, &CryptoPolicy::NATIVE_PQ_FIRST)
                .unwrap_err(),
            CryptoError::AlgorithmMismatch {
                envelope: AlgorithmId::ML_DSA_65,
                verifier: AlgorithmId::ML_DSA_87,
            }
        );
    }

    #[test]
    fn legacy_ed25519_is_rejected_for_new_operations() {
        let payload = b"payload".to_vec();
        let scheme = MockScheme {
            id: AlgorithmId::ED25519,
            public_key_len: 32,
            signature_len: 64,
        };
        let public_key = vec![1u8; 32];
        let mut envelope = ManifestEnvelopeV2::from_parts(
            scheme.id,
            0,
            [0u8; 32],
            &payload,
            public_key.clone(),
            Vec::new(),
        );
        envelope.signature = mock_sign(&scheme, &public_key, &envelope.signing_input());

        assert!(matches!(
            envelope
                .verify(&payload, &scheme, &CryptoPolicy::NATIVE_PQ_FIRST)
                .unwrap_err(),
            CryptoError::AlgorithmNotPermitted {
                algorithm: AlgorithmId(0),
                ..
            }
        ));
    }

    #[test]
    fn below_floor_algorithm_is_rejected() {
        let payload = b"payload".to_vec();
        let scheme = MockScheme {
            id: AlgorithmId::ML_DSA_44,
            public_key_len: 1312,
            signature_len: 2420,
        };
        let public_key = vec![2u8; 1312];
        let mut envelope = ManifestEnvelopeV2::from_parts(
            scheme.id,
            1,
            [0u8; 32],
            &payload,
            public_key.clone(),
            Vec::new(),
        );
        envelope.signature = mock_sign(&scheme, &public_key, &envelope.signing_input());

        assert_eq!(
            envelope
                .verify(&payload, &scheme, &CryptoPolicy::NATIVE_PQ_FIRST)
                .unwrap_err(),
            CryptoError::SecurityLevelTooLow {
                algorithm: AlgorithmId::ML_DSA_44,
                level: 2,
                minimum: 3,
            }
        );
    }

    #[test]
    fn wrong_lengths_are_rejected_before_verification() {
        let (mut envelope, payload, scheme) = signed_envelope();
        envelope.signature.pop();
        assert!(matches!(
            envelope
                .verify(&payload, &scheme, &CryptoPolicy::NATIVE_PQ_FIRST)
                .unwrap_err(),
            CryptoError::InvalidSignatureLength { .. }
        ));

        let (mut envelope, payload, scheme) = signed_envelope();
        envelope.publisher_public_key.pop();
        assert!(matches!(
            envelope
                .verify(&payload, &scheme, &CryptoPolicy::NATIVE_PQ_FIRST)
                .unwrap_err(),
            CryptoError::InvalidPublicKeyLength { .. }
        ));
    }

    #[test]
    fn wire_json_roundtrip() {
        let (envelope, _, _) = signed_envelope();
        let json = envelope.to_json().expect("serialize");
        let parsed = ManifestEnvelopeV2::from_json(&json).expect("parse");
        assert_eq!(parsed, envelope);
        assert!(json.contains("\"schema\":\"terra.manifest.pq.v2\""));
        assert!(json.contains("\"content_address\":\"sha256:"));
    }

    #[test]
    fn wrong_schema_is_rejected() {
        let (envelope, _, _) = signed_envelope();
        let mut wire = envelope.to_wire();
        wire.schema = "terra.manifest.pq.v1".to_string();
        assert_eq!(
            ManifestEnvelopeV2::from_wire(wire).unwrap_err(),
            CryptoError::UnsupportedSchema("terra.manifest.pq.v1".to_string())
        );
    }

    #[test]
    fn signing_input_is_domain_separated_and_field_bound() {
        let base = manifest_signing_input_v2(AlgorithmId::ML_DSA_65, 1, &[1u8; 32], &[2u8; 48]);
        assert!(base.starts_with(MANIFEST_PQ_V2_SIGNATURE_DOMAIN));

        let different_algorithm =
            manifest_signing_input_v2(AlgorithmId::ML_DSA_87, 1, &[1u8; 32], &[2u8; 48]);
        let different_epoch =
            manifest_signing_input_v2(AlgorithmId::ML_DSA_65, 2, &[1u8; 32], &[2u8; 48]);
        let different_root =
            manifest_signing_input_v2(AlgorithmId::ML_DSA_65, 1, &[3u8; 32], &[2u8; 48]);
        let different_digest =
            manifest_signing_input_v2(AlgorithmId::ML_DSA_65, 1, &[1u8; 32], &[4u8; 48]);

        for other in [
            different_algorithm,
            different_epoch,
            different_root,
            different_digest,
        ] {
            assert_ne!(base, other);
        }
    }
}
