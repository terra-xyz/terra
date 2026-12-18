use anchor_lang::prelude::*;

use crate::constants::wallet_role;
use crate::errors::IdentityError;
use crate::events::*;

/// Bind a person (identified by a hashed credential) to a primary admin
/// wallet. The signer becomes the identity's root authority and receives the
/// first `IdentityWalletBinding`; further wallets are added later without
/// fragmenting the identity.
pub fn bind_identity(
    ctx: Context<crate::BindIdentity>,
    identity_hash: [u8; 32],
    recovery: Pubkey,
) -> Result<()> {
    require!(
        !identity_hash.iter().all(|b| *b == 0),
        IdentityError::EmptyIdentityHash
    );
    require!(recovery != Pubkey::default(), IdentityError::EmptyRecovery);

    let now = Clock::get()?.unix_timestamp;
    let identity = &mut ctx.accounts.identity;
    identity.identity_hash = identity_hash;
    identity.primary_admin = ctx.accounts.primary_admin.key();
    identity.recovery = recovery;
    identity.parcel_count = 0;
    identity.created_at = now;
    identity.updated_at = now;
    identity.pending_revocation = false;
    identity.pending_new_admin = Pubkey::default();
    identity.revoke_after = 0;
    identity.pq_keyset_root = [0; 32];
    identity.pq_keyset_epoch = 0;
    identity.wallet_count = 1;

    let binding = &mut ctx.accounts.primary_binding;
    binding.identity = identity.key();
    binding.admin = identity.primary_admin;
    binding.wallet = ctx.accounts.primary_admin.key();
    binding.role = wallet_role::PRIMARY_ADMIN;
    binding.added_at = now;
    binding.expires_at = 0;
    binding.revoked_at = 0;

    emit!(IdentityBound {
        identity: identity.key(),
        identity_hash,
        primary_admin: identity.primary_admin,
        recovery,
    });
    Ok(())
}
