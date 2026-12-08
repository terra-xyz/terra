//! Algorithm registry with explicit lifecycle states and downgrade guards.
//!
//! The registry is deliberately data, not policy-by-comment: an algorithm must
//! be present with a lifecycle status, a NIST security level and its encoded
//! lengths before any caller can use it. Unknown ids fail closed.

use std::fmt;

use crate::error::CryptoError;

/// Stable numeric identifier for a cryptographic algorithm.
///
/// The identifier is a newtype rather than a closed enum so that a future
/// algorithm can be parsed and rejected explicitly instead of failing to
/// deserialize. Values are frozen on the wire; reassigning one is a breaking
/// protocol change.
#[derive(Clone, Copy, Debug, PartialEq, Eq, PartialOrd, Ord, Hash)]
pub struct AlgorithmId(pub u8);

impl AlgorithmId {
    /// Legacy Ed25519 (verify-only; never permitted for new high-value records).
    pub const ED25519: Self = Self(0);
    /// ML-DSA-44 (NIST FIPS 204, category 2).
    pub const ML_DSA_44: Self = Self(1);
    /// ML-DSA-65 (NIST FIPS 204, category 3) — ordinary-operation floor.
    pub const ML_DSA_65: Self = Self(2);
    /// ML-DSA-87 (NIST FIPS 204, category 5) — identity/root operations.
    pub const ML_DSA_87: Self = Self(3);
    /// SLH-DSA-SHA2-128s (NIST FIPS 205, category 1).
    pub const SLH_DSA_SHA2_128S: Self = Self(4);
    /// SLH-DSA-SHA2-192s (NIST FIPS 205, category 3) — epoch checkpoints.
    pub const SLH_DSA_SHA2_192S: Self = Self(5);
    /// SLH-DSA-SHA2-256s (NIST FIPS 205, category 5).
    pub const SLH_DSA_SHA2_256S: Self = Self(6);
    /// Falcon-512 (NIST additional signer; not yet Terra's artifact format).
    pub const FALCON_512: Self = Self(7);
    /// Hybrid X25519 + ML-KEM-768 KEM suite (TLS-style confidentiality).
    pub const X25519_MLKEM768: Self = Self(8);
    /// ML-KEM-768 (FIPS 203, category 3).
    pub const ML_KEM_768: Self = Self(9);

    /// Raw wire value.
    pub const fn get(self) -> u8 {
        self.0
    }
}

impl fmt::Display for AlgorithmId {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        write!(f, "{}", self.0)
    }
}

/// What a primitive is for.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum AlgorithmClass {
    /// Digital signature (verify-only on the server side).
    Signature,
    /// Key encapsulation for hybrid confidential envelopes.
    KeyEncapsulation,
    /// Content-addressing / commitment hash.
    ContentHash,
}

/// Lifecycle state of an algorithm.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum AlgorithmStatus {
    /// Verifiable for historical records only; never valid for a new record.
    Legacy,
    /// Valid for new operations subject to the security floor.
    Active,
    /// Usable in tests/pilots only; rejected by default policy.
    Experimental,
    /// Still verifiable, but new use is discouraged and should be phased out.
    Deprecated,
    /// Rejected even for historical verification (e.g. a broken primitive).
    Disallowed,
}

/// Static metadata needed to size and gate an algorithm.
#[derive(Clone, Copy, Debug)]
pub struct AlgorithmDescriptor {
    /// Wire identifier.
    pub id: AlgorithmId,
    /// Human-readable name used in docs and errors.
    pub name: &'static str,
    /// Primitive class.
    pub class: AlgorithmClass,
    /// Lifecycle state.
    pub status: AlgorithmStatus,
    /// NIST category (1–5), or `None` for a non-NIST classical primitive.
    pub nist_level: Option<u8>,
    /// Encoded public-key length in bytes.
    pub public_key_len: Option<usize>,
    /// Encoded signature length in bytes (signature algorithms only).
    pub signature_len: Option<usize>,
    /// Encoded KEM ciphertext length in bytes (KEM algorithms only).
    pub ciphertext_len: Option<usize>,
}

/// The built-in algorithm registry.
pub struct AlgorithmRegistry;

impl AlgorithmRegistry {
    /// Frozen registry. Lengths are the encoded NIST values used for size
    /// budgeting; they are **not** a claim that Terra implements the primitive
    /// yet (see ADR-030).
    pub const STANDARD: &'static [AlgorithmDescriptor] = &[
        AlgorithmDescriptor {
            id: AlgorithmId::ED25519,
            name: "Ed25519",
            class: AlgorithmClass::Signature,
            status: AlgorithmStatus::Legacy,
            nist_level: None,
            public_key_len: Some(32),
            signature_len: Some(64),
            ciphertext_len: None,
        },
        AlgorithmDescriptor {
            id: AlgorithmId::ML_DSA_44,
            name: "ML-DSA-44",
            class: AlgorithmClass::Signature,
            status: AlgorithmStatus::Active,
            nist_level: Some(2),
            public_key_len: Some(1312),
            signature_len: Some(2420),
            ciphertext_len: None,
        },
        AlgorithmDescriptor {
            id: AlgorithmId::ML_DSA_65,
            name: "ML-DSA-65",
            class: AlgorithmClass::Signature,
            status: AlgorithmStatus::Active,
            nist_level: Some(3),
            public_key_len: Some(1952),
            signature_len: Some(3309),
            ciphertext_len: None,
        },
        AlgorithmDescriptor {
            id: AlgorithmId::ML_DSA_87,
            name: "ML-DSA-87",
            class: AlgorithmClass::Signature,
            status: AlgorithmStatus::Active,
            nist_level: Some(5),
            public_key_len: Some(2592),
            signature_len: Some(4627),
            ciphertext_len: None,
        },
        AlgorithmDescriptor {
            id: AlgorithmId::SLH_DSA_SHA2_128S,
            name: "SLH-DSA-SHA2-128s",
            class: AlgorithmClass::Signature,
            status: AlgorithmStatus::Active,
            nist_level: Some(1),
            public_key_len: Some(32),
            signature_len: Some(7856),
            ciphertext_len: None,
        },
        AlgorithmDescriptor {
            id: AlgorithmId::SLH_DSA_SHA2_192S,
            name: "SLH-DSA-SHA2-192s",
            class: AlgorithmClass::Signature,
            status: AlgorithmStatus::Active,
            nist_level: Some(3),
            public_key_len: Some(48),
            signature_len: Some(16224),
            ciphertext_len: None,
        },
        AlgorithmDescriptor {
            id: AlgorithmId::SLH_DSA_SHA2_256S,
            name: "SLH-DSA-SHA2-256s",
            class: AlgorithmClass::Signature,
            status: AlgorithmStatus::Active,
            nist_level: Some(5),
            public_key_len: Some(64),
            signature_len: Some(29792),
            ciphertext_len: None,
        },
        AlgorithmDescriptor {
            id: AlgorithmId::FALCON_512,
            name: "Falcon-512",
            class: AlgorithmClass::Signature,
            status: AlgorithmStatus::Experimental,
            nist_level: Some(1),
            public_key_len: Some(897),
            signature_len: Some(666),
            ciphertext_len: None,
        },
        AlgorithmDescriptor {
            id: AlgorithmId::X25519_MLKEM768,
            name: "X25519MLKEM768",
            class: AlgorithmClass::KeyEncapsulation,
            status: AlgorithmStatus::Active,
            nist_level: Some(3),
            public_key_len: Some(1216),
            signature_len: None,
            ciphertext_len: Some(1120),
        },
        AlgorithmDescriptor {
            id: AlgorithmId::ML_KEM_768,
            name: "ML-KEM-768",
            class: AlgorithmClass::KeyEncapsulation,
            status: AlgorithmStatus::Active,
            nist_level: Some(3),
            public_key_len: Some(1184),
            signature_len: None,
            ciphertext_len: Some(1088),
        },
    ];

    /// Look up a descriptor or fail closed.
    pub fn descriptor(id: AlgorithmId) -> Result<&'static AlgorithmDescriptor, CryptoError> {
        Self::STANDARD
            .iter()
            .find(|descriptor| descriptor.id == id)
            .ok_or(CryptoError::UnknownAlgorithm(id.get()))
    }

    /// Permit verification of an existing artifact.
    ///
    /// [`AlgorithmStatus::Legacy`], [`AlgorithmStatus::Active`] and
    /// [`AlgorithmStatus::Deprecated`] remain verifiable so historical records
    /// never become unreadable. [`AlgorithmStatus::Disallowed`] and
    /// [`AlgorithmStatus::Experimental`] are rejected.
    pub fn ensure_verification(
        id: AlgorithmId,
        class: AlgorithmClass,
    ) -> Result<&'static AlgorithmDescriptor, CryptoError> {
        let descriptor = Self::descriptor(id)?;
        if descriptor.class != class {
            return Err(CryptoError::AlgorithmClassMismatch {
                expected: class,
                found: descriptor.class,
            });
        }
        match descriptor.status {
            AlgorithmStatus::Disallowed | AlgorithmStatus::Experimental => {
                Err(CryptoError::AlgorithmNotPermitted {
                    algorithm: id,
                    status: descriptor.status,
                })
            }
            AlgorithmStatus::Legacy | AlgorithmStatus::Active | AlgorithmStatus::Deprecated => {
                Ok(descriptor)
            }
        }
    }

    /// Permit an algorithm for a **new** operation under `policy`.
    ///
    /// This is the downgrade guard: a legacy/experimental/deprecated/disallowed
    /// algorithm is refused even if it can still verify old artifacts, and a
    /// signature below the policy's NIST floor is refused.
    pub fn ensure_new_operation(
        id: AlgorithmId,
        class: AlgorithmClass,
        policy: &CryptoPolicy,
    ) -> Result<&'static AlgorithmDescriptor, CryptoError> {
        let descriptor = Self::descriptor(id)?;
        if descriptor.class != class {
            return Err(CryptoError::AlgorithmClassMismatch {
                expected: class,
                found: descriptor.class,
            });
        }

        match descriptor.status {
            AlgorithmStatus::Active => {}
            AlgorithmStatus::Legacy if policy.allow_legacy_for_new_operations => {}
            AlgorithmStatus::Legacy
            | AlgorithmStatus::Experimental
            | AlgorithmStatus::Deprecated
            | AlgorithmStatus::Disallowed => {
                return Err(CryptoError::AlgorithmNotPermitted {
                    algorithm: id,
                    status: descriptor.status,
                });
            }
        }

        if class == AlgorithmClass::Signature {
            let level = descriptor.nist_level.unwrap_or(0);
            if level < policy.minimum_signature_level {
                return Err(CryptoError::SecurityLevelTooLow {
                    algorithm: id,
                    level,
                    minimum: policy.minimum_signature_level,
                });
            }
        }

        Ok(descriptor)
    }
}

/// Policy applied when validating a **new** operation.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub struct CryptoPolicy {
    /// Minimum NIST category for a new signature.
    pub minimum_signature_level: u8,
    /// Whether a [`AlgorithmStatus::Legacy`] scheme may create new records.
    pub allow_legacy_for_new_operations: bool,
}

impl CryptoPolicy {
    /// Native post-quantum first (ADR-030 Option A): ML-DSA-65 floor, no new
    /// classical signatures.
    pub const NATIVE_PQ_FIRST: Self = Self {
        minimum_signature_level: 3,
        allow_legacy_for_new_operations: false,
    };

    /// Historical replay only: everything that is still verifiable may be read,
    /// but callers must not use this policy to create records.
    pub const HISTORICAL_VERIFICATION: Self = Self {
        minimum_signature_level: 0,
        allow_legacy_for_new_operations: true,
    };
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn unknown_algorithm_fails_closed() {
        let err = AlgorithmRegistry::descriptor(AlgorithmId(200)).unwrap_err();
        assert_eq!(err, CryptoError::UnknownAlgorithm(200));
        assert!(
            AlgorithmRegistry::ensure_new_operation(
                AlgorithmId(200),
                AlgorithmClass::Signature,
                &CryptoPolicy::NATIVE_PQ_FIRST,
            )
            .is_err()
        );
    }

    #[test]
    fn native_pq_first_accepts_ml_dsa_65_and_rejects_legacy() {
        assert!(
            AlgorithmRegistry::ensure_new_operation(
                AlgorithmId::ML_DSA_65,
                AlgorithmClass::Signature,
                &CryptoPolicy::NATIVE_PQ_FIRST,
            )
            .is_ok()
        );

        let err = AlgorithmRegistry::ensure_new_operation(
            AlgorithmId::ED25519,
            AlgorithmClass::Signature,
            &CryptoPolicy::NATIVE_PQ_FIRST,
        )
        .unwrap_err();
        assert!(matches!(
            err,
            CryptoError::AlgorithmNotPermitted {
                algorithm: AlgorithmId(0),
                status: AlgorithmStatus::Legacy
            }
        ));
    }

    #[test]
    fn security_floor_rejects_below_level_three() {
        let err = AlgorithmRegistry::ensure_new_operation(
            AlgorithmId::ML_DSA_44,
            AlgorithmClass::Signature,
            &CryptoPolicy::NATIVE_PQ_FIRST,
        )
        .unwrap_err();
        assert_eq!(
            err,
            CryptoError::SecurityLevelTooLow {
                algorithm: AlgorithmId::ML_DSA_44,
                level: 2,
                minimum: 3,
            }
        );

        assert!(
            AlgorithmRegistry::ensure_new_operation(
                AlgorithmId::SLH_DSA_SHA2_192S,
                AlgorithmClass::Signature,
                &CryptoPolicy::NATIVE_PQ_FIRST,
            )
            .is_ok()
        );
    }

    #[test]
    fn historical_policy_keeps_legacy_verifiable_but_not_disallowed() {
        assert!(
            AlgorithmRegistry::ensure_verification(
                AlgorithmId::ED25519,
                AlgorithmClass::Signature,
            )
            .is_ok()
        );
        // Experimental is never trusted, even when reading.
        assert!(
            AlgorithmRegistry::ensure_verification(
                AlgorithmId::FALCON_512,
                AlgorithmClass::Signature,
            )
            .is_err()
        );
    }

    #[test]
    fn class_mismatch_is_rejected() {
        let err = AlgorithmRegistry::ensure_new_operation(
            AlgorithmId::X25519_MLKEM768,
            AlgorithmClass::Signature,
            &CryptoPolicy::NATIVE_PQ_FIRST,
        )
        .unwrap_err();
        assert_eq!(
            err,
            CryptoError::AlgorithmClassMismatch {
                expected: AlgorithmClass::Signature,
                found: AlgorithmClass::KeyEncapsulation,
            }
        );
    }

    #[test]
    fn descriptors_carry_nist_lengths() {
        let ml_dsa_65 = AlgorithmRegistry::descriptor(AlgorithmId::ML_DSA_65).expect("registered");
        assert_eq!(ml_dsa_65.public_key_len, Some(1952));
        assert_eq!(ml_dsa_65.signature_len, Some(3309));

        let slh_192 =
            AlgorithmRegistry::descriptor(AlgorithmId::SLH_DSA_SHA2_192S).expect("registered");
        assert_eq!(slh_192.signature_len, Some(16224));
    }
}
