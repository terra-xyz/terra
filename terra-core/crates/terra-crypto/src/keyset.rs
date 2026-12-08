//! Multi-scheme PQ keyset commitment.
//!
//! Solana's PQ Key Registry binds an account to a 32-byte Merkle root over PQ
//! keys, not to a fat key blob. Terra adopts the same pattern: on-chain state
//! carries `pq_keyset_root: [u8; 32]` plus `pq_keyset_epoch: u64`, while the
//! full public keys and rotation history live off-chain in signed manifests.
//!
//! Leaves are domain-separated and sorted, so the root is independent of the
//! order in which a client lists its schemes.

use sha3::{Digest, Sha3_256};

use crate::algorithm::AlgorithmId;
use crate::error::CryptoError;

/// Domain separator for a keyset leaf.
pub const PQ_KEYSET_LEAF_DOMAIN: &[u8] = b"terra.pq.keyset.leaf.v1\0";

/// Domain separator for an internal keyset node.
pub const PQ_KEYSET_NODE_DOMAIN: &[u8] = b"terra.pq.keyset.node.v1\0";

/// One `(scheme, public key)` pair in a keyset.
#[derive(Clone, Copy, Debug)]
pub struct PqKeysetEntry<'a> {
    /// Algorithm identifier from the registry.
    pub algorithm: AlgorithmId,
    /// Encoded public key bytes.
    pub public_key: &'a [u8],
}

/// The on-chain commitment shape proposed for `terra_identity::Identity`.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub struct PqKeysetCommitment {
    /// Merkle root over the multi-scheme keyset.
    pub root: [u8; 32],
    /// Monotonic rotation counter.
    pub epoch: u64,
}

/// Hash one keyset entry into a leaf.
pub fn keyset_leaf(entry: &PqKeysetEntry<'_>) -> [u8; 32] {
    let mut hasher = Sha3_256::new();
    hasher.update(PQ_KEYSET_LEAF_DOMAIN);
    hasher.update([entry.algorithm.get()]);
    hasher.update((entry.public_key.len() as u32).to_le_bytes());
    hasher.update(entry.public_key);
    hasher.finalize().into()
}

fn node_hash(left: &[u8; 32], right: &[u8; 32]) -> [u8; 32] {
    let mut hasher = Sha3_256::new();
    hasher.update(PQ_KEYSET_NODE_DOMAIN);
    hasher.update(left);
    hasher.update(right);
    hasher.finalize().into()
}

/// Compute the 32-byte Merkle root of a multi-scheme keyset.
///
/// Leaves are sorted and de-duplicated before tree construction. An unpaired
/// node is promoted unchanged to the next level.
pub fn pq_keyset_root(entries: &[PqKeysetEntry<'_>]) -> Result<[u8; 32], CryptoError> {
    if entries.is_empty() {
        return Err(CryptoError::EmptyKeyset);
    }

    let mut level: Vec<[u8; 32]> = entries.iter().map(keyset_leaf).collect();
    level.sort_unstable();
    level.dedup();

    while level.len() > 1 {
        let mut next = Vec::with_capacity(level.len().div_ceil(2));
        for pair in level.chunks(2) {
            if pair.len() == 2 {
                next.push(node_hash(&pair[0], &pair[1]));
            } else {
                next.push(pair[0]);
            }
        }
        level = next;
    }

    Ok(level[0])
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn empty_keyset_is_rejected() {
        assert_eq!(pq_keyset_root(&[]).unwrap_err(), CryptoError::EmptyKeyset);
    }

    #[test]
    fn root_is_order_independent_and_key_sensitive() {
        let ml_dsa = [1u8; 1952];
        let slh = [2u8; 48];

        let a = PqKeysetEntry {
            algorithm: AlgorithmId::ML_DSA_65,
            public_key: &ml_dsa,
        };
        let b = PqKeysetEntry {
            algorithm: AlgorithmId::SLH_DSA_SHA2_192S,
            public_key: &slh,
        };

        let root_ab = pq_keyset_root(&[a, b]).unwrap();
        let root_ba = pq_keyset_root(&[b, a]).unwrap();
        assert_eq!(root_ab, root_ba);

        let mut changed = slh;
        changed[0] ^= 0xff;
        let changed_b = PqKeysetEntry {
            algorithm: AlgorithmId::SLH_DSA_SHA2_192S,
            public_key: &changed,
        };
        assert_ne!(root_ab, pq_keyset_root(&[a, changed_b]).unwrap());
    }

    #[test]
    fn duplicate_entries_do_not_change_the_root() {
        let key = [3u8; 1952];
        let entry = PqKeysetEntry {
            algorithm: AlgorithmId::ML_DSA_65,
            public_key: &key,
        };
        assert_eq!(
            pq_keyset_root(&[entry]).unwrap(),
            pq_keyset_root(&[entry, entry]).unwrap()
        );
    }

    #[test]
    fn algorithm_id_is_bound_into_the_leaf() {
        let key = [4u8; 64];
        let a = PqKeysetEntry {
            algorithm: AlgorithmId::ML_DSA_65,
            public_key: &key,
        };
        let b = PqKeysetEntry {
            algorithm: AlgorithmId::ML_DSA_87,
            public_key: &key,
        };
        assert_ne!(keyset_leaf(&a), keyset_leaf(&b));
    }
}
