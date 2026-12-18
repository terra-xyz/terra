use anchor_lang::prelude::*;

use crate::constants::PQ_ROTATION_DELAY_SECS;
use crate::errors::IdentityError;
use crate::events::*;
use crate::state::Identity;

/// Request a timelocked PQ keyset rotation (ADR-030 Phase 2).
///
/// Only the identity primary admin may request. The new root must be non-zero and
/// differ from the committed root, and `new_epoch` must be exactly the
/// current epoch + 1. The `PqRotation` PDA records `effective_at = now +
/// PQ_ROTATION_DELAY_SECS`; `apply_pq_rotation` is rejected before then,
/// and primary-admin/recovery may cancel in the window (compromised-key defence).
pub fn request_pq_rotation(
    ctx: Context<crate::RequestPqRotation>,
    new_root: [u8; 32],
    new_epoch: u64,
) -> Result<()> {
    require!(
        !new_root.iter().all(|b| *b == 0),
        IdentityError::PqKeysetRootInvalid
    );

    let identity = &ctx.accounts.identity;
    require!(
        ctx.accounts.primary_admin.key() == identity.primary_admin,
        IdentityError::NotAuthorized
    );
    require!(
        new_root != identity.pq_keyset_root,
        IdentityError::PqRotationRootUnchanged
    );
    require!(
        new_epoch == identity.pq_keyset_epoch + 1,
        IdentityError::PqRotationEpochMismatch
    );

    let now = Clock::get()?.unix_timestamp;
    let rotation = &mut ctx.accounts.pq_rotation;
    rotation.identity = identity.key();
    rotation.new_root = new_root;
    rotation.new_epoch = new_epoch;
    rotation.requested_at = now;
    rotation.effective_at = now + PQ_ROTATION_DELAY_SECS;
    rotation.requested_by = ctx.accounts.primary_admin.key();

    emit!(PqRotationRequested {
        identity: identity.key(),
        new_root,
        new_epoch,
        effective_at: rotation.effective_at,
        requested_by: rotation.requested_by,
    });
    Ok(())
}

/// Cancel a pending PQ rotation. Owner or recovery authority; the
/// `close = authority` constraint refunds the PDA rent to the signer.
pub fn cancel_pq_rotation(ctx: Context<crate::CancelPqRotation>) -> Result<()> {
    let authority = ctx.accounts.authority.key();
    let identity = &ctx.accounts.identity;
    require!(
        authority == identity.primary_admin || authority == identity.recovery,
        IdentityError::NotAuthorized
    );

    emit!(PqRotationCancelled {
        identity: identity.key(),
        cancelled_by: authority,
    });
    Ok(())
}

/// Apply a matured PQ rotation. Callable by anyone once `effective_at`
/// has passed; the caller receives the closed PDA's rent refund.
pub fn apply_pq_rotation(ctx: Context<crate::ApplyPqRotation>) -> Result<()> {
    let now = Clock::get()?.unix_timestamp;
    let rotation = &ctx.accounts.pq_rotation;
    require!(
        now >= rotation.effective_at,
        IdentityError::PqRotationNotReady
    );

    let identity = &mut ctx.accounts.identity;
    identity.pq_keyset_root = rotation.new_root;
    identity.pq_keyset_epoch = rotation.new_epoch;
    identity.updated_at = now;

    emit!(PqRotationApplied {
        identity: identity.key(),
        keyset_root: rotation.new_root,
        keyset_epoch: rotation.new_epoch,
        applied_by: ctx.accounts.caller.key(),
    });
    Ok(())
}

/// Migrate a pre-PQ `Identity` account (163 B) to the current layout
/// (204 B): realloc + zero the appended bytes + top up rent from the primary admin.
///
/// The account is loaded unchecked and parsed manually because Anchor's
/// `Account<Identity>` deserialization would reject the shorter legacy
/// data before the handler runs. The legacy prefix layout is unchanged
/// (fields were only appended), so discriminator + primary-admin checks against
/// the raw bytes are sound. Idempotent: already-migrated accounts no-op.
pub fn migrate_identity_pq(
    ctx: Context<crate::MigrateIdentityPq>,
    _identity_hash: [u8; 32],
) -> Result<()> {
    let info = ctx.accounts.identity.to_account_info();
    let primary_admin = ctx.accounts.primary_admin.key();

    let old_len = info.data_len();
    let new_len = 8 + Identity::INIT_SPACE;
    require!(old_len <= new_len, IdentityError::PqKeysetRootInvalid);

    {
        let data = info.try_borrow_data()?;
        require!(
            data.len() >= 8 + 32 + 32,
            IdentityError::PqKeysetRootInvalid
        );
        require!(
            &data[..8] == Identity::DISCRIMINATOR,
            IdentityError::PqKeysetRootInvalid
        );
        // primary_admin sits at offset 8 (discriminator) + 32 (identity_hash).
        let stored_owner = Pubkey::new_from_array(
            data[40..72]
                .try_into()
                .map_err(|_| error!(IdentityError::PqKeysetRootInvalid))?,
        );
        require!(stored_owner == primary_admin, IdentityError::NotAuthorized);
    }

    if new_len > old_len {
        // Top up rent first via system transfer CPI (a program may not
        // debit lamports directly from a system-owned account).
        let required = Rent::get()?.minimum_balance(new_len);
        let current = info.lamports();
        if required > current {
            let diff = required - current;
            require!(
                ctx.accounts.primary_admin.lamports() >= diff,
                IdentityError::NotAuthorized
            );
            let transfer = anchor_lang::solana_program::system_instruction::transfer(
                &primary_admin,
                info.key,
                diff,
            );
            anchor_lang::solana_program::program::invoke(
                &transfer,
                &[
                    ctx.accounts.primary_admin.to_account_info(),
                    info.clone(),
                    ctx.accounts.system_program.to_account_info(),
                ],
            )?;
        }

        info.resize(new_len)?;
        let mut data = info.try_borrow_mut_data()?;
        for byte in data[old_len..].iter_mut() {
            *byte = 0;
        }
        drop(data);
    }
    Ok(())
}
