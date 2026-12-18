use anchor_lang::prelude::*;

use crate::constants::{MAX_IDENTITY_WALLETS, wallet_role};
use crate::errors::IdentityError;
use crate::events::*;

/// Add a delegated wallet to an identity. Only the identity's primary admin
/// may add bindings. The primary admin binding is created by `bind_identity`
/// and cannot be re-created or escalated here.
pub fn add_identity_wallet(
    ctx: Context<crate::AddIdentityWallet>,
    wallet: Pubkey,
    role: u8,
    expires_at: i64,
) -> Result<()> {
    require!(wallet != Pubkey::default(), IdentityError::NotAuthorized);
    require!(
        (wallet_role::OPERATOR..=wallet_role::MAX).contains(&role),
        IdentityError::InvalidWalletRole
    );

    let now = Clock::get()?.unix_timestamp;
    let identity_key = ctx.accounts.identity.key();
    require!(
        ctx.accounts.authority.key() == ctx.accounts.identity.primary_admin,
        IdentityError::NotAuthorized
    );
    require!(
        expires_at == 0 || expires_at > now,
        IdentityError::WalletBindingExpired
    );

    let binding = &mut ctx.accounts.binding;
    if binding.identity != Pubkey::default() && binding.revoked_at == 0 {
        return Err(error!(IdentityError::WalletAlreadyBound));
    }
    // A revoked binding can be reactivated, but it still consumes an active
    // slot in the cap because revocation released its old slot.
    require!(
        ctx.accounts.identity.wallet_count < MAX_IDENTITY_WALLETS,
        IdentityError::TooManyIdentityWallets
    );

    binding.identity = identity_key;
    binding.admin = ctx.accounts.identity.primary_admin;
    binding.wallet = wallet;
    binding.role = role;
    binding.added_at = now;
    binding.expires_at = expires_at;
    binding.revoked_at = 0;

    let identity = &mut ctx.accounts.identity;
    identity.wallet_count = identity.wallet_count.saturating_add(1);
    identity.updated_at = now;

    emit!(IdentityWalletAdded {
        identity: identity_key,
        wallet,
        role,
        expires_at,
        added_by: ctx.accounts.authority.key(),
    });
    Ok(())
}

/// Revoke a delegated wallet. The primary admin binding cannot be revoked
/// directly: rotate the identity's primary admin through succession or
/// guardianship so recovery remains possible.
pub fn revoke_identity_wallet(
    ctx: Context<crate::RevokeIdentityWallet>,
    wallet: Pubkey,
) -> Result<()> {
    let now = Clock::get()?.unix_timestamp;
    let identity_key = ctx.accounts.identity.key();
    require!(
        ctx.accounts.authority.key() == ctx.accounts.identity.primary_admin,
        IdentityError::NotAuthorized
    );
    require!(
        wallet != ctx.accounts.identity.primary_admin,
        IdentityError::CannotRevokePrimaryAdmin
    );

    let binding = &mut ctx.accounts.binding;
    require!(
        binding.identity == identity_key && binding.wallet == wallet,
        IdentityError::WalletNotBound
    );
    require!(binding.revoked_at == 0, IdentityError::WalletBindingRevoked);
    binding.revoked_at = now;

    let identity = &mut ctx.accounts.identity;
    identity.wallet_count = identity.wallet_count.saturating_sub(1);
    identity.updated_at = now;

    emit!(IdentityWalletRevoked {
        identity: identity_key,
        wallet,
        revoked_by: ctx.accounts.authority.key(),
        revoked_at: now,
    });
    Ok(())
}
