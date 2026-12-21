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
    let member_count = inst.member_count as usize;
    if inst.members[..member_count].contains(&member) {
        return Err(error!(IdentityError::AlreadySigned));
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
    let member_count = inst.member_count as usize;
    let Some(found_idx) = inst.members[..member_count]
        .iter()
        .position(|m| *m == member)
    else {
        return Err(error!(IdentityError::NotInstitutionalMember));
    };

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
    record_institutional_signature(
        &ctx.accounts.institutional_identity,
        &mut ctx.accounts.institutional_signature,
        ctx.accounts.member.key(),
        action_hash,
    )
}

/// PQ-aware institutional signing path. Refuses new attestations from a
/// suspended member PQ key while leaving historical signatures verifiable.
pub fn institutional_sign_checked(
    ctx: Context<crate::InstitutionalSignChecked>,
    action_hash: [u8; 32],
) -> Result<()> {
    let member_key = &ctx.accounts.member_pq_key;
    let inst = &ctx.accounts.institutional_identity;
    require!(
        member_key.institutional_identity == inst.key()
            && member_key.member_wallet == ctx.accounts.member.key(),
        IdentityError::InvalidInstitutionalSignature
    );
    require!(
        member_key.status == member_pq_status::ACTIVE,
        IdentityError::MemberPqKeySuspended
    );
    record_institutional_signature(
        inst,
        &mut ctx.accounts.institutional_signature,
        ctx.accounts.member.key(),
        action_hash,
    )
}

fn record_institutional_signature(
    inst: &Account<crate::state::InstitutionalIdentity>,
    sig: &mut Account<crate::state::InstitutionalSignature>,
    signer: Pubkey,
    action_hash: [u8; 32],
) -> Result<()> {
    require!(
        !action_hash.iter().all(|b| *b == 0),
        IdentityError::EmptyIdentityHash
    );
    require!(inst.status == 0, IdentityError::InstitutionalNotActive);

    // Verify the signer is a member.
    let member_count = inst.member_count as usize;
    require!(
        inst.members[..member_count].contains(&signer),
        IdentityError::NotInstitutionalMember
    );

    // Check for duplicate signature by this member on this action.
    let signer_count = sig.signer_count as usize;
    require!(
        !sig.signer_wallets[..signer_count].contains(&signer),
        IdentityError::AlreadySigned
    );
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
    let idx = signer_count;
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

fn require_member_of_institution(
    inst: &Account<crate::state::InstitutionalIdentity>,
    member: Pubkey,
) -> Result<()> {
    let member_count = inst.member_count as usize;
    require!(
        inst.members[..member_count].contains(&member),
        IdentityError::NotInstitutionalMember
    );
    Ok(())
}

fn validate_pq_algorithm(algorithm_id: u8) -> Result<()> {
    // 1 = ML-DSA-44, 2 = ML-DSA-65, 3 = ML-DSA-87.
    require!(
        (1..=3).contains(&algorithm_id),
        IdentityError::InvalidMemberPqAlgorithm
    );
    Ok(())
}

fn validate_member_pq_reason(reason_code: u8) -> Result<()> {
    require!(
        reason_code <= member_pq_reason::MAX,
        IdentityError::InvalidMemberPqReasonCode
    );
    Ok(())
}

fn is_zero32(value: &[u8; 32]) -> bool {
    value.iter().all(|b| *b == 0)
}

/// Register a member's initial PQ public key commitment (Q-039).
///
/// Idempotent when the same `(algorithm_id, key_hash)` is re-registered.
/// A different key returns `MemberPqKeyAlreadyRegistered`; rotation to a
/// different key must go through the two-party timelocked flow.
pub fn register_member_pq_key(
    ctx: Context<crate::RegisterMemberPqKey>,
    algorithm_id: u8,
    key_hash: [u8; 32],
) -> Result<()> {
    require!(!is_zero32(&key_hash), IdentityError::InvalidMemberPqKeyHash);
    validate_pq_algorithm(algorithm_id)?;

    let inst = &ctx.accounts.institutional_identity;
    require!(inst.status == 0, IdentityError::InstitutionalNotActive);
    let member = ctx.accounts.member.key();
    require_member_of_institution(inst, member)?;

    let now = Clock::get()?.unix_timestamp;
    let member_pq_key = &mut ctx.accounts.member_pq_key;

    if member_pq_key.key_version == 0 {
        member_pq_key.institutional_identity = inst.key();
        member_pq_key.member_wallet = member;
        member_pq_key.algorithm_id = algorithm_id;
        member_pq_key.key_hash = key_hash;
        member_pq_key.key_version = 1;
        member_pq_key.status = member_pq_status::ACTIVE;
        member_pq_key.pending_rotation = [0u8; 32];
        member_pq_key.suspended_at = 0;
        member_pq_key.created_at = now;
        member_pq_key.updated_at = now;
        emit!(MemberPqKeyRegistered {
            institutional_identity: inst.key(),
            member_wallet: member,
            algorithm_id,
            key_hash,
            key_version: 1,
        });
        return Ok(());
    }

    // Existing registration: must belong to this identity/member.
    require!(
        member_pq_key.institutional_identity == inst.key() && member_pq_key.member_wallet == member,
        IdentityError::InvalidInstitutionalSignature
    );
    if member_pq_key.algorithm_id == algorithm_id && member_pq_key.key_hash == key_hash {
        // Idempotent re-register: no mutation, same event for observers.
        emit!(MemberPqKeyRegistered {
            institutional_identity: inst.key(),
            member_wallet: member,
            algorithm_id,
            key_hash,
            key_version: member_pq_key.key_version,
        });
        return Ok(());
    }
    Err(error!(IdentityError::MemberPqKeyAlreadyRegistered))
}

/// Institution authority initiates a two-party timelocked member PQ rotation.
/// The active key is untouched until the member co-signs and 72 h pass.
pub fn rotate_member_pq_key(
    ctx: Context<crate::RotateMemberPqKey>,
    member: Pubkey,
    old_key_hash: [u8; 32],
    new_key_hash: [u8; 32],
    new_algorithm_id: u8,
    reason_code: u8,
) -> Result<()> {
    require!(
        !is_zero32(&old_key_hash),
        IdentityError::InvalidMemberPqKeyHash
    );
    require!(
        !is_zero32(&new_key_hash),
        IdentityError::InvalidMemberPqKeyHash
    );
    require!(
        old_key_hash != new_key_hash,
        IdentityError::MemberPqKeyAlreadyRegistered
    );
    validate_pq_algorithm(new_algorithm_id)?;
    validate_member_pq_reason(reason_code)?;

    let inst = &ctx.accounts.institutional_identity;
    require!(inst.status == 0, IdentityError::InstitutionalNotActive);
    require!(
        ctx.accounts.authority.key() == inst.authority_wallet,
        IdentityError::NotInstitutionalAuthority
    );
    require_member_of_institution(inst, member)?;

    let member_pq_key = &mut ctx.accounts.member_pq_key;
    require!(
        member_pq_key.institutional_identity == inst.key() && member_pq_key.member_wallet == member,
        IdentityError::InvalidInstitutionalSignature
    );
    require!(
        member_pq_key.key_version > 0,
        IdentityError::MemberPqKeyNotRegistered
    );
    require!(
        member_pq_key.key_hash == old_key_hash,
        IdentityError::InvalidMemberPqKeyHash
    );
    require!(
        is_zero32(&member_pq_key.pending_rotation),
        IdentityError::MemberPqKeyRotationPending
    );

    let now = Clock::get()?.unix_timestamp;
    let effective_at = now.saturating_add(MEMBER_PQ_ROTATION_DELAY_SECS);
    let previous_key_version = member_pq_key.key_version;
    let new_key_version = previous_key_version.saturating_add(1);
    member_pq_key.pending_rotation = new_key_hash;
    member_pq_key.updated_at = now;

    let rotation = &mut ctx.accounts.rotation;
    rotation.institutional_identity = inst.key();
    rotation.member_wallet = member;
    rotation.previous_key_hash = old_key_hash;
    rotation.new_key_hash = new_key_hash;
    rotation.previous_key_version = previous_key_version;
    rotation.new_key_version = new_key_version;
    rotation.algorithm_id = new_algorithm_id;
    rotation.reason_code = reason_code;
    rotation.requested_by = ctx.accounts.authority.key();
    rotation.requested_at = now;
    rotation.effective_at = effective_at;
    rotation.consent_digest = [0u8; 32];
    rotation.consented_by = Pubkey::default();
    rotation.consented_at = 0;
    rotation.applied_at = 0;
    rotation.cancelled_at = 0;
    rotation.status = member_pq_rotation_status::PENDING;

    emit!(MemberPqKeyRotationRequested {
        institutional_identity: inst.key(),
        member_wallet: member,
        rotation: rotation.key(),
        previous_key_hash: old_key_hash,
        new_key_hash,
        previous_key_version,
        new_key_version,
        algorithm_id: new_algorithm_id,
        reason_code,
        requested_by: ctx.accounts.authority.key(),
        requested_at: now,
        effective_at,
    });
    Ok(())
}

/// Member co-signs a pending rotation. `consent_digest` is the SHA-256 of
/// the member's new ML-DSA proof-of-possession signature over the canonical
/// rotation consent message (verified off-chain with the new public key).
pub fn consent_member_pq_rotation(
    ctx: Context<crate::ConsentMemberPqRotation>,
    new_key_hash: [u8; 32],
    consent_digest: [u8; 32],
) -> Result<()> {
    require!(
        !is_zero32(&consent_digest),
        IdentityError::EmptyIdentityHash
    );
    let rotation = &mut ctx.accounts.rotation;
    require!(
        rotation.status == member_pq_rotation_status::PENDING,
        IdentityError::MemberPqKeyRotationNotPending
    );
    require!(
        rotation.member_wallet == ctx.accounts.member.key(),
        IdentityError::NotInstitutionalMember
    );
    require!(
        rotation.new_key_hash == new_key_hash,
        IdentityError::InvalidMemberPqKeyHash
    );
    if !rotation.consented_by.eq(&Pubkey::default()) {
        if rotation.consent_digest == consent_digest {
            // Idempotent repeat.
            return Ok(());
        }
        return Err(error!(IdentityError::MemberPqKeyRotationAlreadyConsented));
    }
    let now = Clock::get()?.unix_timestamp;
    rotation.consent_digest = consent_digest;
    rotation.consented_by = ctx.accounts.member.key();
    rotation.consented_at = now;
    emit!(MemberPqKeyRotationConsented {
        institutional_identity: rotation.institutional_identity,
        member_wallet: rotation.member_wallet,
        rotation: rotation.key(),
        new_key_hash,
        consent_digest,
        consented_by: ctx.accounts.member.key(),
        consented_at: now,
    });
    Ok(())
}

/// Activate a pending member PQ rotation after the 72 h timelock and member
/// consent. The rotation record stays on-chain forever (append-only).
pub fn apply_member_pq_rotation(
    ctx: Context<crate::ApplyMemberPqRotation>,
    member: Pubkey,
    new_key_hash: [u8; 32],
) -> Result<()> {
    let inst = &ctx.accounts.institutional_identity;
    require!(inst.status == 0, IdentityError::InstitutionalNotActive);
    let now = Clock::get()?.unix_timestamp;
    let rotation = &mut ctx.accounts.rotation;
    require!(
        rotation.status == member_pq_rotation_status::PENDING,
        IdentityError::MemberPqKeyRotationNotPending
    );
    require!(
        rotation.member_wallet == member && rotation.new_key_hash == new_key_hash,
        IdentityError::InvalidMemberPqKeyHash
    );
    require!(
        now >= rotation.effective_at,
        IdentityError::MemberPqKeyRotationNotReady
    );
    require!(
        !rotation.consented_by.eq(&Pubkey::default()) && !is_zero32(&rotation.consent_digest),
        IdentityError::MemberPqKeyRotationNotConsented
    );

    let member_pq_key = &mut ctx.accounts.member_pq_key;
    require!(
        member_pq_key.institutional_identity == inst.key() && member_pq_key.member_wallet == member,
        IdentityError::InvalidInstitutionalSignature
    );
    require!(
        member_pq_key.key_hash == rotation.previous_key_hash
            && member_pq_key.key_version == rotation.previous_key_version,
        IdentityError::InvalidMemberPqKeyHash
    );
    require!(
        member_pq_key.pending_rotation == new_key_hash,
        IdentityError::MemberPqKeyRotationPending
    );

    let previous_key_hash = member_pq_key.key_hash;
    member_pq_key.algorithm_id = rotation.algorithm_id;
    member_pq_key.key_hash = new_key_hash;
    member_pq_key.key_version = rotation.new_key_version;
    member_pq_key.pending_rotation = [0u8; 32];
    member_pq_key.status = member_pq_status::ACTIVE;
    member_pq_key.suspended_at = 0;
    member_pq_key.updated_at = now;

    rotation.applied_at = now;
    rotation.status = member_pq_rotation_status::ACTIVATED;

    emit!(MemberPqKeyRotationActivated {
        institutional_identity: inst.key(),
        member_wallet: member,
        rotation: rotation.key(),
        previous_key_hash,
        new_key_hash,
        key_version: member_pq_key.key_version,
        requested_by: rotation.requested_by,
        consent_digest: rotation.consent_digest,
        applied_by: ctx.accounts.caller.key(),
        applied_at: now,
    });
    // Retain the legacy event for downstream monitors.
    emit!(MemberPqKeyRotated {
        institutional_identity: inst.key(),
        member_wallet: member,
        rotated_by: ctx.accounts.caller.key(),
        key_version: member_pq_key.key_version,
    });
    Ok(())
}

/// Cancel a pending rotation (authority or the affected member).
pub fn cancel_member_pq_rotation(
    ctx: Context<crate::CancelMemberPqRotation>,
    member: Pubkey,
    new_key_hash: [u8; 32],
) -> Result<()> {
    let inst = &ctx.accounts.institutional_identity;
    let signer = ctx.accounts.signer.key();
    require!(
        signer == inst.authority_wallet || signer == member,
        IdentityError::NotMemberPqKeyAuthority
    );
    let rotation = &mut ctx.accounts.rotation;
    require!(
        rotation.status == member_pq_rotation_status::PENDING,
        IdentityError::MemberPqKeyRotationNotPending
    );
    require!(
        rotation.member_wallet == member && rotation.new_key_hash == new_key_hash,
        IdentityError::InvalidMemberPqKeyHash
    );
    let member_pq_key = &mut ctx.accounts.member_pq_key;
    if member_pq_key.pending_rotation == new_key_hash {
        member_pq_key.pending_rotation = [0u8; 32];
        member_pq_key.updated_at = Clock::get()?.unix_timestamp;
    }
    let now = Clock::get()?.unix_timestamp;
    rotation.cancelled_at = now;
    rotation.status = member_pq_rotation_status::CANCELLED;
    emit!(MemberPqKeyRotationCancelled {
        institutional_identity: inst.key(),
        member_wallet: member,
        rotation: rotation.key(),
        new_key_hash,
        cancelled_by: signer,
        cancelled_at: now,
    });
    Ok(())
}

/// Emergency immediate, non-terminal suspension of a member PQ key.
pub fn suspend_member_pq_key(
    ctx: Context<crate::SuspendMemberPqKey>,
    member: Pubkey,
    reason_code: u8,
) -> Result<()> {
    validate_member_pq_reason(reason_code)?;
    let inst = &ctx.accounts.institutional_identity;
    require!(
        ctx.accounts.authority.key() == inst.authority_wallet,
        IdentityError::NotInstitutionalAuthority
    );
    require_member_of_institution(inst, member)?;
    let member_pq_key = &mut ctx.accounts.member_pq_key;
    require!(
        member_pq_key.institutional_identity == inst.key() && member_pq_key.member_wallet == member,
        IdentityError::InvalidInstitutionalSignature
    );
    let now = Clock::get()?.unix_timestamp;
    member_pq_key.status = member_pq_status::SUSPENDED;
    member_pq_key.suspended_at = now;
    member_pq_key.updated_at = now;
    emit!(MemberPqKeySuspended {
        institutional_identity: inst.key(),
        member_wallet: member,
        reason_code,
        suspended_by: ctx.accounts.authority.key(),
        suspended_at: now,
    });
    Ok(())
}

/// Reinstate a suspended member PQ key. Suspension is non-terminal.
pub fn reinstate_member_pq_key(
    ctx: Context<crate::ReinstateMemberPqKey>,
    member: Pubkey,
) -> Result<()> {
    let inst = &ctx.accounts.institutional_identity;
    require!(
        ctx.accounts.authority.key() == inst.authority_wallet,
        IdentityError::NotInstitutionalAuthority
    );
    require_member_of_institution(inst, member)?;
    let member_pq_key = &mut ctx.accounts.member_pq_key;
    require!(
        member_pq_key.institutional_identity == inst.key() && member_pq_key.member_wallet == member,
        IdentityError::InvalidInstitutionalSignature
    );
    let now = Clock::get()?.unix_timestamp;
    member_pq_key.status = member_pq_status::ACTIVE;
    member_pq_key.suspended_at = 0;
    member_pq_key.updated_at = now;
    emit!(MemberPqKeyReinstated {
        institutional_identity: inst.key(),
        member_wallet: member,
        reinstated_by: ctx.accounts.authority.key(),
        reinstated_at: now,
    });
    Ok(())
}
