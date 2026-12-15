use anchor_lang::prelude::*;

use crate::constants::*;
use crate::errors::IdentityError;
use crate::events::*;

/// Create an institutional identity. The authority wallet becomes the
/// sole member and the required_signatures threshold defaults to 1.
pub fn create_institutional_identity(
    ctx: Context<crate::CreateInstitutionalIdentity>,
    name: String,
    identity_hash: [u8; 32],
    required_signatures: u8,
) -> Result<()> {
    require!(!name.is_empty(), IdentityError::NotAuthorized);
    require!(
        !identity_hash.iter().all(|b| *b == 0),
        IdentityError::EmptyIdentityHash
    );
    // The creator is the sole member at creation, so only a 1-of-1
    // threshold is expressible; raise it with
    // `set_institutional_threshold` after adding members.
    require!(
        required_signatures == 1,
        IdentityError::InvalidInstitutionalThreshold
    );

    let now = Clock::get()?.unix_timestamp;
    let inst = &mut ctx.accounts.institutional_identity;
    inst.name = name;
    inst.identity_hash = identity_hash;
    inst.authority_wallet = ctx.accounts.authority.key();
    inst.members = [Pubkey::default(); MAX_VALIDATORS];
    inst.members[0] = ctx.accounts.authority.key();
    inst.member_count = 1;
    inst.required_signatures = required_signatures;
    inst.status = 0; // ACTIVE
    inst.created_at = now;
    inst.updated_at = now;

    emit!(InstitutionalIdentityCreated {
        institutional_identity: inst.key(),
        name: inst.name.clone(),
        authority_wallet: inst.authority_wallet,
        required_signatures: inst.required_signatures,
    });
    Ok(())
}

/// Add a member wallet to an institutional identity. Only the authority
/// wallet may add members. Fails if the member already exists or the
/// member set is full.
pub fn add_institutional_member(
    ctx: Context<crate::AddInstitutionalMember>,
    member: Pubkey,
) -> Result<()> {
    require!(member != Pubkey::default(), IdentityError::NotAuthorized);
    let inst = &ctx.accounts.institutional_identity;
    require!(inst.status == 0, IdentityError::InstitutionalNotActive);
    require!(
        ctx.accounts.authority.key() == inst.authority_wallet,
        IdentityError::NotInstitutionalAuthority
    );

    // Reject duplicates.
    for i in 0..inst.member_count as usize {
        if inst.members[i] == member {
            return Err(error!(IdentityError::AlreadySigned));
        }
    }
    require!(
        inst.member_count < MAX_VALIDATORS as u8,
        IdentityError::TooManyMembers
    );

    let inst = &mut ctx.accounts.institutional_identity;
    let idx = inst.member_count as usize;
    inst.members[idx] = member;
    inst.member_count += 1;
    inst.updated_at = Clock::get()?.unix_timestamp;

    // Clamp threshold to member count if it now exceeds it.
    if inst.required_signatures > inst.member_count {
        inst.required_signatures = inst.member_count;
    }

    emit!(InstitutionalMemberAdded {
        institutional_identity: inst.key(),
        member_wallet: member,
        added_by: ctx.accounts.authority.key(),
    });
    Ok(())
}

/// Remove a member wallet from an institutional identity. Only the
/// authority wallet may remove members. Cannot remove the last member.
pub fn remove_institutional_member(
    ctx: Context<crate::RemoveInstitutionalMember>,
    member: Pubkey,
) -> Result<()> {
    let inst = &ctx.accounts.institutional_identity;
    require!(
        ctx.accounts.authority.key() == inst.authority_wallet,
        IdentityError::NotInstitutionalAuthority
    );
    require!(inst.member_count > 1, IdentityError::NotAuthorized);

    // Find the member.
    let mut found = false;
    let mut found_idx = 0;
    for i in 0..inst.member_count as usize {
        if inst.members[i] == member {
            found = true;
            found_idx = i;
            break;
        }
    }
    require!(found, IdentityError::NotInstitutionalMember);

    let member_count = inst.member_count as usize;

    let inst = &mut ctx.accounts.institutional_identity;
    // Shift remaining members down.
    for i in found_idx..member_count - 1 {
        inst.members[i] = inst.members[i + 1];
    }
    inst.members[member_count - 1] = Pubkey::default();
    inst.member_count -= 1;
    inst.updated_at = Clock::get()?.unix_timestamp;

    // Clamp threshold to member count if it now exceeds it.
    if inst.required_signatures > inst.member_count {
        inst.required_signatures = inst.member_count;
    }

    emit!(InstitutionalMemberRemoved {
        institutional_identity: inst.key(),
        member_wallet: member,
        removed_by: ctx.accounts.authority.key(),
    });
    Ok(())
}

/// Authority-only: change how many distinct member signatures an
/// institutional action requires. The threshold must stay between 1 and the
/// current member count so an action can always be completed.
pub fn set_institutional_threshold(
    ctx: Context<crate::SetInstitutionalThreshold>,
    required_signatures: u8,
) -> Result<()> {
    let inst = &ctx.accounts.institutional_identity;
    require!(
        ctx.accounts.authority.key() == inst.authority_wallet,
        IdentityError::NotInstitutionalAuthority
    );
    require!(inst.status == 0, IdentityError::InstitutionalNotActive);
    require!(
        required_signatures >= 1 && required_signatures <= inst.member_count,
        IdentityError::InvalidInstitutionalThreshold
    );

    let inst = &mut ctx.accounts.institutional_identity;
    let previous = inst.required_signatures;
    inst.required_signatures = required_signatures;
    inst.updated_at = Clock::get()?.unix_timestamp;

    emit!(InstitutionalThresholdUpdated {
        institutional_identity: inst.key(),
        previous,
        required_signatures,
        updated_by: ctx.accounts.authority.key(),
    });
    Ok(())
}

/// Record an institutional member's signature on a specific action hash.
/// Once `required_signatures` distinct members have signed, the
/// institutional action is considered authorized.
pub fn institutional_sign(
    ctx: Context<crate::InstitutionalSign>,
    action_hash: [u8; 32],
) -> Result<()> {
    require!(
        !action_hash.iter().all(|b| *b == 0),
        IdentityError::EmptyIdentityHash
    );
    let inst = &ctx.accounts.institutional_identity;
    require!(inst.status == 0, IdentityError::InstitutionalNotActive);

    // Verify the signer is a member.
    let signer = ctx.accounts.member.key();
    let mut is_member = false;
    for i in 0..inst.member_count as usize {
        if inst.members[i] == signer {
            is_member = true;
            break;
        }
    }
    require!(is_member, IdentityError::NotInstitutionalMember);

    let sig = &mut ctx.accounts.institutional_signature;

    // Check for duplicate signature by this member on this action.
    for i in 0..sig.signer_count as usize {
        if sig.signer_wallets[i] == signer {
            return Err(error!(IdentityError::AlreadySigned));
        }
    }
    require!(
        sig.signer_count < MAX_VALIDATORS as u8,
        IdentityError::TooManyMembers
    );

    // Bind the record to its identity and action. The PDA derivation proves
    // both, but recording them makes the account self-describing and lets
    // the verify path reject a mismatched record.
    if sig.signer_count == 0 {
        sig.institutional_identity = inst.key();
        sig.action_hash = action_hash;
    } else {
        require!(
            sig.institutional_identity == inst.key() && sig.action_hash == action_hash,
            IdentityError::InvalidInstitutionalSignature
        );
    }

    // Record this member's signature.
    let idx = sig.signer_count as usize;
    sig.signer_wallets[idx] = signer;
    sig.signer_count += 1;
    sig.signed_at = Clock::get()?.unix_timestamp;

    emit!(InstitutionalSigned {
        institutional_identity: inst.key(),
        member_wallet: signer,
        action_hash,
        signatures_count: sig.signer_count,
        required: inst.required_signatures,
    });
    Ok(())
}

/// Suspend an institutional identity. Only the authority wallet may
/// suspend. A suspended identity cannot sign new actions.
pub fn suspend_institutional_identity(
    ctx: Context<crate::SuspendInstitutionalIdentity>,
) -> Result<()> {
    let inst = &mut ctx.accounts.institutional_identity;
    require!(
        ctx.accounts.authority.key() == inst.authority_wallet,
        IdentityError::NotInstitutionalAuthority
    );
    require!(inst.status == 0, IdentityError::InstitutionalNotActive);
    inst.status = 1; // SUSPENDED
    inst.updated_at = Clock::get()?.unix_timestamp;

    emit!(InstitutionalIdentitySuspended {
        institutional_identity: inst.key(),
        suspended_by: ctx.accounts.authority.key(),
    });
    Ok(())
}

/// Revoke an institutional identity. Only the authority wallet may
/// revoke. A revoked identity can never sign again.
pub fn revoke_institutional_identity(
    ctx: Context<crate::RevokeInstitutionalIdentity>,
) -> Result<()> {
    let inst = &mut ctx.accounts.institutional_identity;
    require!(
        ctx.accounts.authority.key() == inst.authority_wallet,
        IdentityError::NotInstitutionalAuthority
    );
    inst.status = 2; // REVOKED
    inst.updated_at = Clock::get()?.unix_timestamp;

    emit!(InstitutionalIdentityRevoked {
        institutional_identity: inst.key(),
        revoked_by: ctx.accounts.authority.key(),
    });
    Ok(())
}

/// Verify that an institutional action has met its signature threshold.
/// Returns Ok(()) when `signer_count >= required_signatures`.
pub fn verify_institutional_signature(
    ctx: Context<crate::VerifyInstitutionalSignature>,
    action_hash: [u8; 32],
) -> Result<()> {
    let inst = &ctx.accounts.institutional_identity;
    require!(inst.status == 0, IdentityError::InstitutionalNotActive);
    let sig = &ctx.accounts.institutional_signature;
    require!(
        sig.institutional_identity == inst.key() && sig.action_hash == action_hash,
        IdentityError::InvalidInstitutionalSignature
    );
    require!(
        sig.signer_count >= inst.required_signatures,
        IdentityError::InsufficientInstitutionalSignatures
    );
    Ok(())
}
