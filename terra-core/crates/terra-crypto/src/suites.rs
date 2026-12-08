//! Concrete FIPS 204 / FIPS 203 implementations behind the trait surface.
//!
//! These adapters use the RustCrypto `ml-dsa` and `ml-kem` crates. They are
//! **verification / encapsulation only**: no signing key is created here, so the
//! API can never become a custodian (ADR-021). Signing remains a publisher-side
//! operation.
//!
//! Status: implemented and unit-tested, but **not wired** into the program, API
//! or stored records (ADR-030 is still a candidate). The ML-KEM adapter uses
//! deterministic encapsulation so it can be pinned against known-answer vectors;
//! production callers must pass fresh CSPRNG bytes as `randomness`.

use ml_dsa::KeyInit as _;
use ml_kem::kem::{Decapsulate as _, TryKeyInit as _};

use crate::algorithm::AlgorithmId;
use crate::error::CryptoError;
use crate::kem::KeyEncapsulation;
use crate::signature::SignatureScheme;

macro_rules! ml_dsa_verifier {
    ($name:ident, $param:ty, $id:expr, $public_key_len:expr, $signature_len:expr) => {
        /// ML-DSA verifier for the parameter set named by the implementing type.
        #[derive(Clone, Copy, Debug, Default)]
        pub struct $name;

        impl SignatureScheme for $name {
            fn algorithm(&self) -> AlgorithmId {
                $id
            }

            fn public_key_len(&self) -> usize {
                $public_key_len
            }

            fn signature_len(&self) -> usize {
                $signature_len
            }

            fn verify(
                &self,
                public_key: &[u8],
                message: &[u8],
                signature: &[u8],
            ) -> Result<(), CryptoError> {
                self.verify_with_context(public_key, message, &[], signature)
            }
        }

        impl $name {
            /// Verify a FIPS 204 signature with an explicit context string.
            ///
            /// [`SignatureScheme::verify`] is the empty-context convenience used by
            /// the Terra envelope; this method exists for interop and for pinning
            /// NIST ACVP vectors that carry a non-empty context.
            pub fn verify_with_context(
                &self,
                public_key: &[u8],
                message: &[u8],
                context: &[u8],
                signature: &[u8],
            ) -> Result<(), CryptoError> {
                let verifying_key = ml_dsa::VerifyingKey::<$param>::new_from_slice(public_key)
                    .map_err(|_| CryptoError::InvalidPublicKeyLength {
                        expected: $public_key_len,
                        found: public_key.len(),
                    })?;
                let signature = ml_dsa::Signature::<$param>::try_from(signature).map_err(|_| {
                    CryptoError::InvalidSignatureLength {
                        expected: $signature_len,
                        found: signature.len(),
                    }
                })?;

                verifying_key
                    .verify_with_context(message, context, &signature)
                    .then_some(())
                    .ok_or(CryptoError::SignatureVerificationFailed)
            }
        }
    };
}

ml_dsa_verifier!(
    MlDsa44Verifier,
    ml_dsa::MlDsa44,
    AlgorithmId::ML_DSA_44,
    1312,
    2420
);
ml_dsa_verifier!(
    MlDsa65Verifier,
    ml_dsa::MlDsa65,
    AlgorithmId::ML_DSA_65,
    1952,
    3309
);
ml_dsa_verifier!(
    MlDsa87Verifier,
    ml_dsa::MlDsa87,
    AlgorithmId::ML_DSA_87,
    2592,
    4627
);

/// ML-KEM-768 adapter (FIPS 203, NIST category 3).
#[derive(Clone, Copy, Debug, Default)]
pub struct MlKem768Kem;

/// ML-KEM-768 encapsulation (public) key length.
const ML_KEM_768_PUBLIC_KEY_LEN: usize = 1184;
/// ML-KEM-768 decapsulation (seed) key length.
const ML_KEM_768_SECRET_KEY_LEN: usize = 64;
/// ML-KEM-768 expanded decapsulation key length (`dk = 768·k + 96`).
const ML_KEM_768_EXPANDED_SECRET_KEY_LEN: usize = 2400;
/// ML-KEM-768 ciphertext length.
const ML_KEM_768_CIPHERTEXT_LEN: usize = 1088;
/// ML-KEM-768 shared-secret length.
const ML_KEM_768_SHARED_SECRET_LEN: usize = 32;
/// FIPS 203 encapsulation randomness length.
const ML_KEM_768_RANDOMNESS_LEN: usize = 32;

impl KeyEncapsulation for MlKem768Kem {
    fn algorithm(&self) -> AlgorithmId {
        AlgorithmId::ML_KEM_768
    }

    fn public_key_len(&self) -> usize {
        ML_KEM_768_PUBLIC_KEY_LEN
    }

    fn secret_key_len(&self) -> usize {
        ML_KEM_768_SECRET_KEY_LEN
    }

    fn ciphertext_len(&self) -> usize {
        ML_KEM_768_CIPHERTEXT_LEN
    }

    fn shared_secret_len(&self) -> usize {
        ML_KEM_768_SHARED_SECRET_LEN
    }

    fn encapsulate(
        &self,
        public_key: &[u8],
        randomness: &[u8],
    ) -> Result<(Vec<u8>, Vec<u8>), CryptoError> {
        let encapsulation_key = ml_kem::EncapsulationKey::<ml_kem::MlKem768>::new_from_slice(
            public_key,
        )
        .map_err(|_| CryptoError::InvalidPublicKeyLength {
            expected: ML_KEM_768_PUBLIC_KEY_LEN,
            found: public_key.len(),
        })?;
        let randomness = ml_kem::B32::try_from(randomness).map_err(|_| {
            CryptoError::InvalidRandomnessLength {
                expected: ML_KEM_768_RANDOMNESS_LEN,
                found: randomness.len(),
            }
        })?;

        let (ciphertext, shared_secret) = encapsulation_key.encapsulate_deterministic(&randomness);
        let ciphertext_bytes: &[u8] = ciphertext.as_ref();
        let shared_secret_bytes: &[u8] = shared_secret.as_ref();
        Ok((ciphertext_bytes.to_vec(), shared_secret_bytes.to_vec()))
    }

    #[allow(deprecated)] // FIPS 203 expanded dk is required for NIST ACVP interop.
    fn decapsulate(&self, secret_key: &[u8], ciphertext: &[u8]) -> Result<Vec<u8>, CryptoError> {
        use ml_kem::ExpandedKeyEncoding as _;

        let seed = ml_kem::Seed::try_from(secret_key);
        let decapsulation_key = match secret_key.len() {
            ML_KEM_768_SECRET_KEY_LEN => ml_kem::DecapsulationKey::<ml_kem::MlKem768>::from_seed(
                seed.expect("length checked"),
            ),
            ML_KEM_768_EXPANDED_SECRET_KEY_LEN => {
                let expanded = ml_kem::ml_kem_768::ExpandedDecapsulationKey::try_from(secret_key)
                    .map_err(|_| CryptoError::InvalidDecapsulationKey)?;
                ml_kem::DecapsulationKey::<ml_kem::MlKem768>::from_expanded_bytes(&expanded)
                    .map_err(|_| CryptoError::InvalidDecapsulationKey)?
            }
            found => {
                return Err(CryptoError::InvalidSecretKeyLength {
                    expected: ML_KEM_768_SECRET_KEY_LEN,
                    found,
                });
            }
        };
        let ciphertext = ml_kem::kem::Ciphertext::<ml_kem::MlKem768>::try_from(ciphertext)
            .map_err(|_| CryptoError::InvalidCiphertextLength {
                expected: ML_KEM_768_CIPHERTEXT_LEN,
                found: ciphertext.len(),
            })?;

        let shared_secret = decapsulation_key.decapsulate(&ciphertext);
        let shared_secret_bytes: &[u8] = shared_secret.as_ref();
        Ok(shared_secret_bytes.to_vec())
    }
}

/// SLH-DSA-SHA2-256s verifier (FIPS 205, NIST category 5).
///
/// This is the hash-based leg of Option B at the root of trust. Verification is
/// expensive and signatures are large (29,792 bytes), so it is intentionally
/// restricted to the two irreversible root keys rather than ordinary
/// operations.
#[derive(Clone, Copy, Debug, Default)]
pub struct SlhDsaSha2_256sVerifier;

/// SLH-DSA-SHA2-256s verifying (public) key length.
const SLH_DSA_SHA2_256S_PUBLIC_KEY_LEN: usize = 64;
/// SLH-DSA-SHA2-256s signature length.
const SLH_DSA_SHA2_256S_SIGNATURE_LEN: usize = 29792;

impl SignatureScheme for SlhDsaSha2_256sVerifier {
    fn algorithm(&self) -> AlgorithmId {
        AlgorithmId::SLH_DSA_SHA2_256S
    }

    fn public_key_len(&self) -> usize {
        SLH_DSA_SHA2_256S_PUBLIC_KEY_LEN
    }

    fn signature_len(&self) -> usize {
        SLH_DSA_SHA2_256S_SIGNATURE_LEN
    }

    fn verify(
        &self,
        public_key: &[u8],
        message: &[u8],
        signature: &[u8],
    ) -> Result<(), CryptoError> {
        self.verify_with_context(public_key, message, &[], signature)
    }
}

impl SlhDsaSha2_256sVerifier {
    /// Verify a FIPS 205 external-interface signature with an explicit context
    /// string. [`SignatureScheme::verify`] is the empty-context convenience.
    pub fn verify_with_context(
        &self,
        public_key: &[u8],
        message: &[u8],
        context: &[u8],
        signature: &[u8],
    ) -> Result<(), CryptoError> {
        let verifying_key = slh_dsa::VerifyingKey::<slh_dsa::Sha2_256s>::try_from(public_key)
            .map_err(|_| CryptoError::InvalidPublicKeyLength {
                expected: SLH_DSA_SHA2_256S_PUBLIC_KEY_LEN,
                found: public_key.len(),
            })?;
        let signature =
            slh_dsa::Signature::<slh_dsa::Sha2_256s>::try_from(signature).map_err(|_| {
                CryptoError::InvalidSignatureLength {
                    expected: SLH_DSA_SHA2_256S_SIGNATURE_LEN,
                    found: signature.len(),
                }
            })?;

        verifying_key
            .try_verify_with_context(message, context, &signature)
            .map_err(|_| CryptoError::SignatureVerificationFailed)
    }
}

#[cfg(test)]
mod tests {
    use ml_dsa::{Keypair as _, Signer as _};
    use ml_kem::kem::KeyExport as _;

    use super::*;

    fn ml_dsa_seed(fill: u8) -> ml_dsa::Seed {
        ml_dsa::Seed::try_from(&[fill; 32][..]).expect("32-byte seed")
    }

    #[test]
    fn ml_dsa_65_roundtrip_and_rejection() {
        let signing_key = ml_dsa::SigningKey::<ml_dsa::MlDsa65>::from_seed(&ml_dsa_seed(7));
        let public_key = signing_key.verifying_key().encode();
        let message = b"terra.manifest.pq.v2 test";
        let signature = signing_key.sign(message).encode();
        let verifier = MlDsa65Verifier;

        verifier
            .verify(public_key.as_ref(), message, signature.as_ref())
            .expect("valid signature");

        assert_eq!(
            verifier
                .verify(public_key.as_ref(), b"tampered", signature.as_ref())
                .unwrap_err(),
            CryptoError::SignatureVerificationFailed
        );
        let signature_bytes: &[u8] = signature.as_ref();
        assert!(matches!(
            verifier
                .verify(public_key.as_ref(), message, &signature_bytes[..10])
                .unwrap_err(),
            CryptoError::InvalidSignatureLength { .. }
        ));
        assert!(matches!(
            verifier
                .verify(&[0u8; 10], message, signature.as_ref())
                .unwrap_err(),
            CryptoError::InvalidPublicKeyLength { .. }
        ));
    }

    #[test]
    fn ml_dsa_87_roundtrip() {
        let signing_key = ml_dsa::SigningKey::<ml_dsa::MlDsa87>::from_seed(&ml_dsa_seed(9));
        let public_key = signing_key.verifying_key().encode();
        let signature = signing_key.sign(b"root key").encode();
        MlDsa87Verifier
            .verify(public_key.as_ref(), b"root key", signature.as_ref())
            .expect("valid ML-DSA-87 signature");
    }

    #[test]
    fn ml_kem_768_is_deterministic_and_decapsulates() {
        let secret_key = [3u8; 64];
        let seed = ml_kem::Seed::try_from(&secret_key[..]).expect("64-byte seed");
        let decapsulation_key = ml_kem::DecapsulationKey::<ml_kem::MlKem768>::from_seed(seed);
        let public_key = decapsulation_key.encapsulation_key().to_bytes();

        let kem = MlKem768Kem;
        let randomness = [9u8; 32];
        let (ciphertext, shared_secret) = kem
            .encapsulate(public_key.as_ref(), &randomness)
            .expect("encapsulate");
        assert_eq!(ciphertext.len(), ML_KEM_768_CIPHERTEXT_LEN);
        assert_eq!(shared_secret.len(), ML_KEM_768_SHARED_SECRET_LEN);

        let recovered = kem
            .decapsulate(&secret_key, &ciphertext)
            .expect("decapsulate");
        assert_eq!(shared_secret, recovered);

        // Deterministic encapsulation is byte-for-byte reproducible for KATs.
        let (again_ciphertext, again_secret) = kem
            .encapsulate(public_key.as_ref(), &randomness)
            .expect("encapsulate");
        assert_eq!(ciphertext, again_ciphertext);
        assert_eq!(shared_secret, again_secret);
    }

    #[test]
    fn ml_kem_768_rejects_wrong_lengths_and_tampered_ciphertext() {
        let secret_key = [4u8; 64];
        let seed = ml_kem::Seed::try_from(&secret_key[..]).expect("64-byte seed");
        let decapsulation_key = ml_kem::DecapsulationKey::<ml_kem::MlKem768>::from_seed(seed);
        let public_key = decapsulation_key.encapsulation_key().to_bytes();
        let kem = MlKem768Kem;

        assert!(matches!(
            kem.encapsulate(&[0u8; 5], &[9u8; 32]).unwrap_err(),
            CryptoError::InvalidPublicKeyLength { .. }
        ));
        assert!(matches!(
            kem.encapsulate(public_key.as_ref(), &[9u8; 5]).unwrap_err(),
            CryptoError::InvalidRandomnessLength { .. }
        ));
        assert!(matches!(
            kem.decapsulate(&[0u8; 5], &[0u8; 1088]).unwrap_err(),
            CryptoError::InvalidSecretKeyLength { .. }
        ));

        let (ciphertext, shared_secret) = kem
            .encapsulate(public_key.as_ref(), &[9u8; 32])
            .expect("encapsulate");
        let mut tampered = ciphertext.clone();
        tampered[0] ^= 0xff;
        let rejected = kem
            .decapsulate(&secret_key, &tampered)
            .expect("implicit rejection still returns a key");
        assert_ne!(shared_secret, rejected);
    }

    #[test]
    fn slh_dsa_sha2_256s_rejects_wrong_lengths() {
        let verifier = SlhDsaSha2_256sVerifier;

        assert!(matches!(
            verifier.verify(&[0u8; 10], b"msg", &[0u8; 10]).unwrap_err(),
            CryptoError::InvalidPublicKeyLength { .. }
        ));

        let public_key = [0u8; SLH_DSA_SHA2_256S_PUBLIC_KEY_LEN];
        assert!(matches!(
            verifier
                .verify(&public_key, b"msg", &[0u8; 10])
                .unwrap_err(),
            CryptoError::InvalidSignatureLength { .. }
        ));
    }
}
