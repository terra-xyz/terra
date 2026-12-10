use anchor_lang::prelude::*;

use crate::errors::IdentityError;
use crate::events::*;

/// Rotate the post-quantum keyset commitment on an Identity account.
///
/// Only the owner or recovery authority may rotate. The new keyset root must
/// be non-zero. The epoch is incremented on every rotation so that stale
/// commitments can be rejected off-chain.
pub fn pq_keyset_rotate(
    ctx: Context<crate::PqRotateKeyset>,
    new_keyset_root: [u8; 32],
) -> Result<()> {
    require!(
        !new_keyset_root.iter().all(|b| *b == 0),
        IdentityError::PqKeysetRootInvalid
    );

    let authority = ctx.accounts.authority.key();
    let identity = &ctx.accounts.identity;
    require!(
        authority == identity.owner || authority == identity.recovery,
        IdentityError::NotAuthorized
    );

    let identity = &mut ctx.accounts.identity;
    identity.pq_keyset_root = new_keyset_root;
    identity.pq_keyset_epoch = identity
        .pq_keyset_epoch
        .checked_add(1)
        .ok_or(IdentityError::PqKeysetRootInvalid)?;
    identity.updated_at = Clock::get()?.unix_timestamp;

    emit!(PqKeysetRotated {
        identity: identity.key(),
        keyset_root: new_keyset_root,
        keyset_epoch: identity.pq_keyset_epoch,
        rotated_by: authority,
    });
    Ok(())
}
