//! Confidential envelope: `X25519MLKEM768` → HKDF-SHA256 → AES-256-GCM-SIV
//! (ADR-030 Phase 4, R-049).
//!
//! The hybrid KEM derives a 32-byte secret; this module expands it into an
//! AES-256-GCM-SIV key and nonce with domain separation and binds the envelope
//! algorithm + KEM ciphertext into the `info`. The associated data is
//! authenticated but not encrypted, so callers can bind a vault subject or
//! storage ref without exposing it.
//!
//! AES-256-GCM-SIV is used (instead of AES-256-GCM) because it is nonce-misuse
//! resistant: a catastrophic nonce repeat leaks far less than a stream-cipher
//! nonce repeat would. Fresh encapsulation already gives a fresh key, so this
//! is defence in depth.

use aes_gcm_siv::aead::{Aead, KeyInit, Payload};
use aes_gcm_siv::{Aes256GcmSiv, Nonce};
use serde::{Deserialize, Serialize};
use zeroize::Zeroize;

use crate::algorithm::AlgorithmId;
use crate::error::CryptoError;
use crate::hybrid::{
    X25519_MLKEM768_CIPHERTEXT_LEN, X25519_MLKEM768_SECRET_KEY_LEN, X25519MlKem768Kem,
};
use crate::kem::KeyEncapsulation;
use hkdf::Hkdf;
use sha2::Sha256;

/// AEAD algorithm registered for the confidential envelope.
pub const CONFIDENTIAL_ALGORITHM: AlgorithmId = AlgorithmId::X25519_MLKEM768;

/// Domain separator for the AEAD key/nonce expansion.
pub const CONFIDENTIAL_KEY_DOMAIN: &[u8] = b"terra.confidential.aes256gcmsiv.v1\0";

/// AES-256-GCM-SIV key length.
pub const CONFIDENTIAL_KEY_LEN: usize = 32;
/// AES-256-GCM-SIV nonce length.
pub const CONFIDENTIAL_NONCE_LEN: usize = 12;

/// Serialized confidential envelope.
///
/// Field names are stable so older wrappers keep deserializing; `algorithm_id`
/// is the registry id of the KEM+AEAD suite.
#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
pub struct ConfidentialEnvelope {
    /// Algorithm registry id (`8` = X25519MLKEM768 + AES-256-GCM-SIV).
    pub algorithm_id: u8,
    /// Hybrid KEM ciphertext (1120 bytes).
    pub kem_ciphertext: Vec<u8>,
    /// AES-256-GCM-SIV nonce (12 bytes).
    pub nonce: Vec<u8>,
    /// AEAD ciphertext (includes the 16-byte authentication tag).
    pub ciphertext: Vec<u8>,
}

fn derive_aead_key_and_nonce(
    shared_secret: &[u8],
    kem_ciphertext: &[u8],
) -> Result<([u8; CONFIDENTIAL_KEY_LEN], [u8; CONFIDENTIAL_NONCE_LEN]), CryptoError> {
    let mut info = Vec::with_capacity(CONFIDENTIAL_KEY_DOMAIN.len() + 1 + kem_ciphertext.len());
    info.extend_from_slice(CONFIDENTIAL_KEY_DOMAIN);
    info.push(CONFIDENTIAL_ALGORITHM.get());
    info.extend_from_slice(kem_ciphertext);

    let mut okm = [0u8; CONFIDENTIAL_KEY_LEN + CONFIDENTIAL_NONCE_LEN];
    let expanded = Hkdf::<Sha256>::new(None, shared_secret).expand(&info, &mut okm);
    if expanded.is_err() {
        okm.zeroize();
        return Err(CryptoError::KeyDerivationFailed);
    }

    let mut key = [0u8; CONFIDENTIAL_KEY_LEN];
    key.copy_from_slice(&okm[..CONFIDENTIAL_KEY_LEN]);
    let mut nonce = [0u8; CONFIDENTIAL_NONCE_LEN];
    nonce.copy_from_slice(&okm[CONFIDENTIAL_KEY_LEN..]);
    okm.zeroize();
    Ok((key, nonce))
}

/// Encrypt `plaintext` to a hybrid public key.
///
/// `randomness` must be 64 fresh CSPRNG bytes. `associated_data` is
/// authenticated but not encrypted.
pub fn seal(
    recipient_public_key: &[u8],
    randomness: &[u8],
    plaintext: &[u8],
    associated_data: &[u8],
) -> Result<ConfidentialEnvelope, CryptoError> {
    let (kem_ciphertext, mut shared_secret) =
        X25519MlKem768Kem.encapsulate(recipient_public_key, randomness)?;
    debug_assert_eq!(kem_ciphertext.len(), X25519_MLKEM768_CIPHERTEXT_LEN);

    let derived = derive_aead_key_and_nonce(&shared_secret, &kem_ciphertext);
    shared_secret.zeroize();
    let (mut key, nonce) = derived?;

    let cipher = match Aes256GcmSiv::new_from_slice(&key) {
        Ok(cipher) => cipher,
        Err(_) => {
            key.zeroize();
            return Err(CryptoError::KeyDerivationFailed);
        }
    };
    let encrypted = cipher.encrypt(
        Nonce::from_slice(&nonce),
        Payload {
            msg: plaintext,
            aad: associated_data,
        },
    );
    key.zeroize();
    let ciphertext = encrypted.map_err(|_| CryptoError::EnvelopeAuthenticationFailed)?;

    Ok(ConfidentialEnvelope {
        algorithm_id: CONFIDENTIAL_ALGORITHM.get(),
        kem_ciphertext,
        nonce: nonce.to_vec(),
        ciphertext,
    })
}

/// Decrypt a confidential envelope with the recipient's 96-byte hybrid secret
/// key. Fails closed on any malformed field, algorithm mismatch, or
/// authentication failure.
pub fn open(
    secret_key: &[u8],
    envelope: &ConfidentialEnvelope,
    associated_data: &[u8],
) -> Result<Vec<u8>, CryptoError> {
    if envelope.algorithm_id != CONFIDENTIAL_ALGORITHM.get() {
        return Err(CryptoError::UnsupportedEnvelopeAlgorithm(
            envelope.algorithm_id,
        ));
    }
    if secret_key.len() != X25519_MLKEM768_SECRET_KEY_LEN {
        return Err(CryptoError::InvalidSecretKeyLength {
            expected: X25519_MLKEM768_SECRET_KEY_LEN,
            found: secret_key.len(),
        });
    }
    if envelope.nonce.len() != CONFIDENTIAL_NONCE_LEN {
        return Err(CryptoError::InvalidNonceLength {
            expected: CONFIDENTIAL_NONCE_LEN,
            found: envelope.nonce.len(),
        });
    }

    let mut shared_secret = X25519MlKem768Kem.decapsulate(secret_key, &envelope.kem_ciphertext)?;
    let derived = derive_aead_key_and_nonce(&shared_secret, &envelope.kem_ciphertext);
    shared_secret.zeroize();
    let (mut key, _) = derived?;

    let cipher = match Aes256GcmSiv::new_from_slice(&key) {
        Ok(cipher) => cipher,
        Err(_) => {
            key.zeroize();
            return Err(CryptoError::KeyDerivationFailed);
        }
    };
    let decrypted = cipher.decrypt(
        Nonce::from_slice(&envelope.nonce),
        Payload {
            msg: &envelope.ciphertext,
            aad: associated_data,
        },
    );
    key.zeroize();
    let plaintext = decrypted.map_err(|_| CryptoError::EnvelopeAuthenticationFailed)?;
    Ok(plaintext)
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::hybrid::{
        ML_KEM_768_SECRET_KEY_LEN, X25519_MLKEM768_RANDOMNESS_LEN,
        x25519_mlkem768_keypair_from_seed,
    };

    fn keypair() -> (
        [u8; crate::hybrid::X25519_MLKEM768_PUBLIC_KEY_LEN],
        [u8; X25519_MLKEM768_SECRET_KEY_LEN],
    ) {
        x25519_mlkem768_keypair_from_seed(
            &[31u8; ML_KEM_768_SECRET_KEY_LEN],
            &[32u8; crate::hybrid::X25519_SECRET_KEY_LEN],
        )
    }

    #[test]
    fn seal_open_round_trip_binds_associated_data() {
        let (public_key, secret_key) = keypair();
        let envelope = seal(
            &public_key,
            &[5u8; X25519_MLKEM768_RANDOMNESS_LEN],
            b"private evidence bytes",
            b"vault:subject",
        )
        .expect("seal");
        assert_eq!(envelope.algorithm_id, AlgorithmId::X25519_MLKEM768.get());
        assert_eq!(envelope.nonce.len(), CONFIDENTIAL_NONCE_LEN);

        let plaintext = open(&secret_key, &envelope, b"vault:subject").expect("open");
        assert_eq!(plaintext, b"private evidence bytes");

        assert_eq!(
            open(&secret_key, &envelope, b"wrong:subject").unwrap_err(),
            CryptoError::EnvelopeAuthenticationFailed
        );
    }

    #[test]
    fn tampered_ciphertext_and_wrong_key_fail_closed() {
        let (public_key, secret_key) = keypair();
        let mut envelope = seal(
            &public_key,
            &[6u8; X25519_MLKEM768_RANDOMNESS_LEN],
            b"payload",
            b"",
        )
        .expect("seal");

        let mut tampered = envelope.clone();
        tampered.ciphertext[0] ^= 0xff;
        assert_eq!(
            open(&secret_key, &tampered, b"").unwrap_err(),
            CryptoError::EnvelopeAuthenticationFailed
        );

        let (_, other_secret) = x25519_mlkem768_keypair_from_seed(
            &[41u8; ML_KEM_768_SECRET_KEY_LEN],
            &[42u8; crate::hybrid::X25519_SECRET_KEY_LEN],
        );
        assert_eq!(
            open(&other_secret, &envelope, b"").unwrap_err(),
            CryptoError::EnvelopeAuthenticationFailed
        );

        envelope.algorithm_id = AlgorithmId::ML_KEM_768.get();
        assert_eq!(
            open(&secret_key, &envelope, b"").unwrap_err(),
            CryptoError::UnsupportedEnvelopeAlgorithm(AlgorithmId::ML_KEM_768.get())
        );
    }

    #[test]
    fn malformed_nonce_fails_closed() {
        let (public_key, secret_key) = keypair();
        let mut envelope = seal(
            &public_key,
            &[7u8; X25519_MLKEM768_RANDOMNESS_LEN],
            b"payload",
            b"",
        )
        .expect("seal");
        envelope.nonce.pop();
        assert!(matches!(
            open(&secret_key, &envelope, b""),
            Err(CryptoError::InvalidNonceLength { .. })
        ));
    }
}
