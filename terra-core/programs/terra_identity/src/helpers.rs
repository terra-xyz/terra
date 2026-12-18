use super::constants::*;
use crate::errors::IdentityError;
use crate::state::{Identity, IdentityWalletBinding};
use anchor_lang::prelude::require;
use anchor_lang::prelude::{AccountDeserialize, AccountInfo, Pubkey};

/// Returns true for the two guardianship succession kinds (3, 4).
pub fn is_guardianship_kind(kind: u8) -> bool {
    kind == succession_kind::GUARDIANSHIP || kind == succession_kind::COURT_APPOINTED_GUARDIAN
}

/// Normalize a requested grace period for a guardianship kind.
/// 0 => default 180d; otherwise must be >= 90d, clamped to the global max.
pub fn normalize_guardianship_grace(grace_secs: i64) -> i64 {
    if grace_secs == 0 {
        DEFAULT_GUARDIANSHIP_GRACE_SECS
    } else {
        grace_secs.clamp(MIN_GUARDIANSHIP_GRACE_SECS, MAX_SUCCESSION_GRACE_SECS)
    }
}

/// Validate the endorsement threshold for a guardianship request.
pub fn validate_guardianship_threshold(required_validations: u8, declared: usize) -> bool {
    (required_validations as usize) >= MIN_GUARDIANSHIP_VALIDATIONS as usize
        && (required_validations as usize) <= declared
}

/// Returns `Ok(unique_count)` if every non-default pubkey in `validators`
/// appears exactly once; otherwise `Err` with the index of the first
/// duplicate found.
///
/// Default (zero) pubkeys are padding and may repeat freely.
pub fn count_unique_validators(validators: &[Pubkey]) -> Result<usize, usize> {
    let mut unique: Vec<Pubkey> = Vec::with_capacity(validators.len());
    for (i, &v) in validators.iter().enumerate() {
        if v == Pubkey::default() {
            continue;
        }
        if unique.contains(&v) {
            return Err(i);
        }
        unique.push(v);
    }
    Ok(unique.len())
}

/// Returns true when `signer` may act for `identity` at `min_role` or higher.
///
/// The primary admin always qualifies. Delegated wallets must pass a live
/// `IdentityWalletBinding` in `remaining_accounts`; the binding must be owned
/// by this program, match the identity and signer, be unexpired and unrevoked.
/// A `PRIMARY_ADMIN`-role binding only counts while its wallet is the current
/// `primary_admin`, so a stale binding cannot outlive succession or
/// guardianship.
pub fn is_identity_authority(
    identity_key: &Pubkey,
    identity: &Identity,
    signer: &Pubkey,
    min_role: u8,
    remaining_accounts: &[AccountInfo],
    now: i64,
) -> bool {
    if *signer == identity.primary_admin {
        return true;
    }
    for info in remaining_accounts {
        if info.owner != &crate::ID {
            continue;
        }
        let Ok(data) = info.try_borrow_data() else {
            continue;
        };
        let mut slice: &[u8] = &data;
        let Ok(binding) = IdentityWalletBinding::try_deserialize(&mut slice) else {
            continue;
        };
        if binding.identity != *identity_key
            || binding.admin != identity.primary_admin
            || binding.wallet != *signer
            || binding.revoked_at != 0
            || (binding.expires_at != 0 && binding.expires_at <= now)
            || binding.role > min_role
        {
            continue;
        }
        return true;
    }
    false
}

/// Fail-closed wrapper around [`is_identity_authority`].
pub fn require_identity_authority(
    identity_key: &Pubkey,
    identity: &Identity,
    signer: &Pubkey,
    min_role: u8,
    remaining_accounts: &[AccountInfo],
    now: i64,
) -> anchor_lang::prelude::Result<()> {
    require!(
        is_identity_authority(
            identity_key,
            identity,
            signer,
            min_role,
            remaining_accounts,
            now
        ),
        IdentityError::NotAuthorized
    );
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn unique_validators_counts_distinct() {
        let a = Pubkey::new_unique();
        let b = Pubkey::new_unique();
        assert_eq!(count_unique_validators(&[a, b]).unwrap(), 2);
    }

    #[test]
    fn default_padding_ignored() {
        let a = Pubkey::new_unique();
        let defaults = [Pubkey::default(); 6];
        let mut set = vec![a];
        set.extend_from_slice(&defaults);
        assert_eq!(count_unique_validators(&set).unwrap(), 1);
    }

    #[test]
    fn duplicate_rejected_with_index() {
        let a = Pubkey::new_unique();
        let b = Pubkey::new_unique();
        // a at 0, b at 1, a again at 2 → duplicate at index 2
        assert_eq!(count_unique_validators(&[a, b, a]), Err(2));
    }

    #[test]
    fn all_defaults_is_zero_unique() {
        assert_eq!(count_unique_validators(&[Pubkey::default(); 8]).unwrap(), 0);
    }

    #[test]
    fn consecutive_duplicates_rejected() {
        let a = Pubkey::new_unique();
        assert_eq!(count_unique_validators(&[a, a]), Err(1));
    }
}
