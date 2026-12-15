//! Hybrid `X25519MLKEM768` KEM (ADR-030 Phase 4, R-049).
//!
//! Harvest-now-decrypt-later means ciphertext captured today under a purely
//! classical exchange can be read after a quantum break — no later signature
//! migration repairs it. This module composes a classical X25519 Diffie-Hellman
//! leg with the post-quantum ML-KEM-768 leg so confidentiality survives the
//! compromise of either primitive alone.
//!
//! Wire layout (frozen; internal Terra format):
//!
//! ```text
//! public key  = ML-KEM-768 ek (1184) ‖ X25519 public (32)      = 1216 bytes
//! ciphertext  = ML-KEM-768 ct (1088) ‖ X25519 ephemeral (32)   = 1120 bytes
//! secret key  = ML-KEM-768 seed (64) ‖ X25519 secret (32)      =   96 bytes
//! randomness  = ML-KEM encapsulation seed (32) ‖ X25519 scalar (32) = 64 bytes
//! ```
//!
//! The two shared secrets are concatenated and run through HKDF-SHA256 with a
//! domain-separated `info` that binds both public keys and the ML-KEM
//! ciphertext. A non-contributory X25519 exchange (low-order public key) is
//! rejected, and intermediate secrets are zeroized.

use hkdf::Hkdf;
use sha2::Sha256;
use x25519_dalek::{PublicKey as X25519PublicKey, StaticSecret as X25519StaticSecret};
use zeroize::Zeroize;

use crate::algorithm::AlgorithmId;
use crate::error::CryptoError;
use crate::kem::KeyEncapsulation;
use crate::suites::MlKem768Kem;

/// X25519 public key length in bytes.
pub const X25519_PUBLIC_KEY_LEN: usize = 32;
/// X25519 secret key length in bytes.
pub const X25519_SECRET_KEY_LEN: usize = 32;
/// ML-KEM-768 encapsulation (public) key length in bytes.
pub const ML_KEM_768_PUBLIC_KEY_LEN: usize = 1184;
/// ML-KEM-768 ciphertext length in bytes.
pub const ML_KEM_768_CIPHERTEXT_LEN: usize = 1088;
/// ML-KEM-768 decapsulation (seed) key length in bytes.
pub const ML_KEM_768_SECRET_KEY_LEN: usize = 64;
/// Combined hybrid public key length in bytes.
pub const X25519_MLKEM768_PUBLIC_KEY_LEN: usize = ML_KEM_768_PUBLIC_KEY_LEN + X25519_PUBLIC_KEY_LEN;
/// Combined hybrid ciphertext length in bytes.
pub const X25519_MLKEM768_CIPHERTEXT_LEN: usize = ML_KEM_768_CIPHERTEXT_LEN + X25519_PUBLIC_KEY_LEN;
/// Combined hybrid secret key length in bytes.
pub const X25519_MLKEM768_SECRET_KEY_LEN: usize = ML_KEM_768_SECRET_KEY_LEN + X25519_SECRET_KEY_LEN;
/// Required randomness length for encapsulation (ML-KEM seed + X25519 scalar).
pub const X25519_MLKEM768_RANDOMNESS_LEN: usize = 32 + X25519_SECRET_KEY_LEN;
/// Derived shared-secret length in bytes.
pub const X25519_MLKEM768_SHARED_SECRET_LEN: usize = 32;

/// Domain separator for the hybrid combiner (`X25519MLKEM768`).
pub const X25519_MLKEM768_COMBINE_DOMAIN: &[u8] = b"terra.x25519mlkem768.combine.v1\0";

/// Hybrid X25519 + ML-KEM-768 key encapsulation.
#[derive(Clone, Copy, Debug, Default)]
pub struct X25519MlKem768Kem;

fn combine(
    ml_kem_shared: &[u8],
    x25519_shared: &[u8],
    ml_kem_ciphertext: &[u8],
    x25519_ephemeral_public: &[u8],
    ml_kem_public: &[u8],
    x25519_recipient_public: &[u8],
) -> Result<[u8; X25519_MLKEM768_SHARED_SECRET_LEN], CryptoError> {
    let mut ikm = Vec::with_capacity(ml_kem_shared.len() + x25519_shared.len());
    ikm.extend_from_slice(ml_kem_shared);
    ikm.extend_from_slice(x25519_shared);

    let mut info = Vec::with_capacity(
        X25519_MLKEM768_COMBINE_DOMAIN.len()
            + ml_kem_ciphertext.len()
            + x25519_ephemeral_public.len()
            + ml_kem_public.len()
            + x25519_recipient_public.len(),
    );
    info.extend_from_slice(X25519_MLKEM768_COMBINE_DOMAIN);
    info.extend_from_slice(ml_kem_ciphertext);
    info.extend_from_slice(x25519_ephemeral_public);
    info.extend_from_slice(ml_kem_public);
    info.extend_from_slice(x25519_recipient_public);

    let mut okm = [0u8; X25519_MLKEM768_SHARED_SECRET_LEN];
    let expanded = Hkdf::<Sha256>::new(None, &ikm).expand(&info, &mut okm);
    ikm.zeroize();
    expanded.map_err(|_| CryptoError::KeyDerivationFailed)?;
    Ok(okm)
}

impl KeyEncapsulation for X25519MlKem768Kem {
    fn algorithm(&self) -> AlgorithmId {
        AlgorithmId::X25519_MLKEM768
    }

    fn public_key_len(&self) -> usize {
        X25519_MLKEM768_PUBLIC_KEY_LEN
    }

    fn secret_key_len(&self) -> usize {
        X25519_MLKEM768_SECRET_KEY_LEN
    }

    fn ciphertext_len(&self) -> usize {
        X25519_MLKEM768_CIPHERTEXT_LEN
    }

    fn shared_secret_len(&self) -> usize {
        X25519_MLKEM768_SHARED_SECRET_LEN
    }

    fn encapsulate(
        &self,
        public_key: &[u8],
        randomness: &[u8],
    ) -> Result<(Vec<u8>, Vec<u8>), CryptoError> {
        if public_key.len() != X25519_MLKEM768_PUBLIC_KEY_LEN {
            return Err(CryptoError::InvalidPublicKeyLength {
                expected: X25519_MLKEM768_PUBLIC_KEY_LEN,
                found: public_key.len(),
            });
        }
        if randomness.len() != X25519_MLKEM768_RANDOMNESS_LEN {
            return Err(CryptoError::InvalidRandomnessLength {
                expected: X25519_MLKEM768_RANDOMNESS_LEN,
                found: randomness.len(),
            });
        }

        let (ml_kem_public, x25519_public) = public_key.split_at(ML_KEM_768_PUBLIC_KEY_LEN);
        let (ml_kem_randomness, x25519_randomness) =
            randomness.split_at(X25519_MLKEM768_RANDOMNESS_LEN - X25519_SECRET_KEY_LEN);

        // ML-KEM leg (deterministic encapsulation; caller supplies fresh CSPRNG).
        let (ml_kem_ciphertext, mut ml_kem_shared) =
            MlKem768Kem.encapsulate(ml_kem_public, ml_kem_randomness)?;

        // X25519 leg: an ephemeral scalar negotiated against the recipient key.
        let mut ephemeral_scalar: [u8; X25519_SECRET_KEY_LEN] = x25519_randomness
            .try_into()
            .expect("X25519 randomness length checked");
        let ephemeral_secret = X25519StaticSecret::from(ephemeral_scalar);
        ephemeral_scalar.zeroize();
        let ephemeral_public = X25519PublicKey::from(&ephemeral_secret);
        let recipient_public = X25519PublicKey::from(
            <[u8; X25519_PUBLIC_KEY_LEN]>::try_from(x25519_public)
                .expect("X25519 public key length checked"),
        );
        let x25519_shared = ephemeral_secret.diffie_hellman(&recipient_public);
        if !x25519_shared.was_contributory() {
            return Err(CryptoError::NonContributoryKeyExchange);
        }

        let shared = combine(
            &ml_kem_shared,
            x25519_shared.as_bytes(),
            &ml_kem_ciphertext,
            ephemeral_public.as_bytes(),
            ml_kem_public,
            x25519_public,
        )?;
        ml_kem_shared.zeroize();

        let mut ciphertext = Vec::with_capacity(X25519_MLKEM768_CIPHERTEXT_LEN);
        ciphertext.extend_from_slice(&ml_kem_ciphertext);
        ciphertext.extend_from_slice(ephemeral_public.as_bytes());
        Ok((ciphertext, shared.to_vec()))
    }

    fn decapsulate(&self, secret_key: &[u8], ciphertext: &[u8]) -> Result<Vec<u8>, CryptoError> {
        if secret_key.len() != X25519_MLKEM768_SECRET_KEY_LEN {
            return Err(CryptoError::InvalidSecretKeyLength {
                expected: X25519_MLKEM768_SECRET_KEY_LEN,
                found: secret_key.len(),
            });
        }
        if ciphertext.len() != X25519_MLKEM768_CIPHERTEXT_LEN {
            return Err(CryptoError::InvalidCiphertextLength {
                expected: X25519_MLKEM768_CIPHERTEXT_LEN,
                found: ciphertext.len(),
            });
        }

        let (ml_kem_seed, x25519_secret) = secret_key.split_at(ML_KEM_768_SECRET_KEY_LEN);
        let (ml_kem_ciphertext, ephemeral_public) = ciphertext.split_at(ML_KEM_768_CIPHERTEXT_LEN);

        // Recover the ML-KEM public key to bind it into the KDF `info`.
        use ml_kem::KeyExport as _;
        let mut ml_kem_seed_array: [u8; ML_KEM_768_SECRET_KEY_LEN] =
            ml_kem_seed.try_into().expect("ML-KEM seed length checked");
        let ml_kem_decapsulation_key = ml_kem::DecapsulationKey::<ml_kem::MlKem768>::from_seed(
            ml_kem::Seed::try_from(&ml_kem_seed_array[..]).expect("64-byte seed"),
        );
        ml_kem_seed_array.zeroize();
        let ml_kem_public = ml_kem_decapsulation_key.encapsulation_key().to_bytes();

        let mut ml_kem_shared = MlKem768Kem.decapsulate(ml_kem_seed, ml_kem_ciphertext)?;

        let recipient_secret = X25519StaticSecret::from(
            <[u8; X25519_SECRET_KEY_LEN]>::try_from(x25519_secret)
                .expect("X25519 secret length checked"),
        );
        let recipient_public = X25519PublicKey::from(&recipient_secret);
        let ephemeral_public = X25519PublicKey::from(
            <[u8; X25519_PUBLIC_KEY_LEN]>::try_from(ephemeral_public)
                .expect("X25519 ephemeral public length checked"),
        );
        let x25519_shared = recipient_secret.diffie_hellman(&ephemeral_public);
        if !x25519_shared.was_contributory() {
            return Err(CryptoError::NonContributoryKeyExchange);
        }

        let shared = combine(
            &ml_kem_shared,
            x25519_shared.as_bytes(),
            ml_kem_ciphertext,
            ephemeral_public.as_bytes(),
            ml_kem_public.as_ref(),
            recipient_public.as_bytes(),
        )?;
        ml_kem_shared.zeroize();
        Ok(shared.to_vec())
    }
}

/// Derive a hybrid keypair from a 96-byte secret key.
///
/// Returns `(public_key, secret_key)` where the public key is the 1216-byte
/// hybrid form accepted by [`X25519MlKem768Kem`]. This is a recipient-side
/// helper for tests and custody tooling; the API never holds these secrets.
pub fn x25519_mlkem768_keypair_from_seed(
    ml_kem_seed: &[u8; ML_KEM_768_SECRET_KEY_LEN],
    x25519_secret: &[u8; X25519_SECRET_KEY_LEN],
) -> (
    [u8; X25519_MLKEM768_PUBLIC_KEY_LEN],
    [u8; X25519_MLKEM768_SECRET_KEY_LEN],
) {
    use ml_kem::KeyExport as _;
    let decapsulation_key = ml_kem::DecapsulationKey::<ml_kem::MlKem768>::from_seed(
        ml_kem::Seed::try_from(&ml_kem_seed[..]).expect("64-byte seed"),
    );
    let ml_kem_public = decapsulation_key.encapsulation_key().to_bytes();

    let recipient_secret = X25519StaticSecret::from(*x25519_secret);
    let recipient_public = X25519PublicKey::from(&recipient_secret);

    let mut public_key = [0u8; X25519_MLKEM768_PUBLIC_KEY_LEN];
    public_key[..ML_KEM_768_PUBLIC_KEY_LEN].copy_from_slice(ml_kem_public.as_ref());
    public_key[ML_KEM_768_PUBLIC_KEY_LEN..].copy_from_slice(recipient_public.as_bytes());

    let mut secret_key = [0u8; X25519_MLKEM768_SECRET_KEY_LEN];
    secret_key[..ML_KEM_768_SECRET_KEY_LEN].copy_from_slice(ml_kem_seed);
    secret_key[ML_KEM_768_SECRET_KEY_LEN..].copy_from_slice(x25519_secret);

    (public_key, secret_key)
}

#[cfg(test)]
mod tests {
    use super::*;

    fn hex_key_material() -> (
        [u8; X25519_MLKEM768_PUBLIC_KEY_LEN],
        [u8; X25519_MLKEM768_SECRET_KEY_LEN],
    ) {
        let ml_kem_seed = [7u8; ML_KEM_768_SECRET_KEY_LEN];
        let x25519_secret = [9u8; X25519_SECRET_KEY_LEN];
        x25519_mlkem768_keypair_from_seed(&ml_kem_seed, &x25519_secret)
    }

    #[test]
    fn lengths_match_the_algorithm_registry() {
        let kem = X25519MlKem768Kem;
        let descriptor =
            crate::AlgorithmRegistry::descriptor(AlgorithmId::X25519_MLKEM768).expect("registered");
        assert_eq!(descriptor.public_key_len, Some(kem.public_key_len()));
        assert_eq!(descriptor.ciphertext_len, Some(kem.ciphertext_len()));
    }

    #[test]
    fn hybrid_round_trip_and_tamper_rejection() {
        let (public_key, secret_key) = hex_key_material();
        let kem = X25519MlKem768Kem;
        let randomness = [11u8; X25519_MLKEM768_RANDOMNESS_LEN];

        let (ciphertext, sender_secret) = kem
            .encapsulate(&public_key, &randomness)
            .expect("encapsulate");
        assert_eq!(ciphertext.len(), X25519_MLKEM768_CIPHERTEXT_LEN);
        let recipient_secret = kem
            .decapsulate(&secret_key, &ciphertext)
            .expect("decapsulate");
        assert_eq!(sender_secret, recipient_secret);

        // Any single-byte change must change the derived secret (implicit
        // rejection in ML-KEM plus a separate X25519 leg).
        let mut tampered = ciphertext.clone();
        tampered[0] ^= 0xff;
        let tampered_secret = kem
            .decapsulate(&secret_key, &tampered)
            .expect("ML-KEM implicit rejection still returns a secret");
        assert_ne!(recipient_secret, tampered_secret);

        let mut tampered_ephemeral = ciphertext;
        let last = tampered_ephemeral.len() - 1;
        tampered_ephemeral[last] ^= 0xff;
        let ephemeral_secret = kem
            .decapsulate(&secret_key, &tampered_ephemeral)
            .expect("valid X25519 point");
        assert_ne!(recipient_secret, ephemeral_secret);
    }

    #[test]
    fn wrong_secret_key_derives_a_different_secret() {
        let (public_key, _) = hex_key_material();
        let (_, other_secret) = x25519_mlkem768_keypair_from_seed(
            &[21u8; ML_KEM_768_SECRET_KEY_LEN],
            &[22u8; X25519_SECRET_KEY_LEN],
        );
        let kem = X25519MlKem768Kem;
        let (ciphertext, sender_secret) = kem
            .encapsulate(&public_key, &[3u8; X25519_MLKEM768_RANDOMNESS_LEN])
            .expect("encapsulate");
        let other = kem
            .decapsulate(&other_secret, &ciphertext)
            .expect("decapsulate");
        assert_ne!(sender_secret, other);
    }

    #[test]
    fn non_contributory_x25519_public_key_is_rejected() {
        // An all-zero X25519 public key is the identity point.
        let (mut public_key, _) = hex_key_material();
        for byte in &mut public_key[ML_KEM_768_PUBLIC_KEY_LEN..] {
            *byte = 0;
        }
        let err = X25519MlKem768Kem
            .encapsulate(&public_key, &[1u8; X25519_MLKEM768_RANDOMNESS_LEN])
            .unwrap_err();
        assert_eq!(err, CryptoError::NonContributoryKeyExchange);
    }

    #[test]
    fn malformed_lengths_fail_closed() {
        let kem = X25519MlKem768Kem;
        assert!(matches!(
            kem.encapsulate(&[0u8; 10], &[0u8; 64]),
            Err(CryptoError::InvalidPublicKeyLength { .. })
        ));
        assert!(matches!(
            kem.encapsulate(&[0u8; 1216], &[0u8; 10]),
            Err(CryptoError::InvalidRandomnessLength { .. })
        ));
        assert!(matches!(
            kem.decapsulate(&[0u8; 10], &[0u8; 1120]),
            Err(CryptoError::InvalidSecretKeyLength { .. })
        ));
        assert!(matches!(
            kem.decapsulate(&[0u8; 96], &[0u8; 10]),
            Err(CryptoError::InvalidCiphertextLength { .. })
        ));
    }
}
