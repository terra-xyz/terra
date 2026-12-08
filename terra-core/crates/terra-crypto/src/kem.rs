//! Key-encapsulation trait for the confidentiality track.
//!
//! Confidentiality cannot be migrated retroactively: ciphertext captured today
//! under a classical key exchange is decryptable later if the exchange breaks.
//! ADR-030 therefore pulls the hybrid suite forward for vaults and private
//! evidence. This trait is the seam; [`crate::MlKem768Kem`] implements the
//! ML-KEM leg, while the X25519 hybrid composition is still pending.

use crate::algorithm::AlgorithmId;
use crate::error::CryptoError;

/// A key-encapsulation mechanism (KEM).
///
/// `encapsulate` takes explicit `randomness` rather than owning an RNG so the
/// surface stays deterministic and testable. Production implementations must
/// feed fresh CSPRNG bytes; a repeated `randomness` value is a catastrophic
/// caller error.
pub trait KeyEncapsulation {
    /// Registry identifier this KEM implements.
    fn algorithm(&self) -> AlgorithmId;

    /// Exact expected public-key length in bytes.
    fn public_key_len(&self) -> usize;

    /// Exact expected secret-key length in bytes.
    fn secret_key_len(&self) -> usize;

    /// Exact ciphertext length in bytes.
    fn ciphertext_len(&self) -> usize;

    /// Exact shared-secret length in bytes.
    fn shared_secret_len(&self) -> usize;

    /// Encapsulate to `public_key`, returning `(ciphertext, shared_secret)`.
    fn encapsulate(
        &self,
        public_key: &[u8],
        randomness: &[u8],
    ) -> Result<(Vec<u8>, Vec<u8>), CryptoError>;

    /// Recover the shared secret from `ciphertext` with `secret_key`.
    fn decapsulate(&self, secret_key: &[u8], ciphertext: &[u8]) -> Result<Vec<u8>, CryptoError>;
}
