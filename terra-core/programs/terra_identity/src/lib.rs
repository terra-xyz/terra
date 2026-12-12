#![allow(unexpected_cfgs)]

use anchor_lang::prelude::*;

declare_id!("HyjpaHY9yQg1KneLZGjpLDQfP9WV4LUEbNZcb7C4Vo6p");

pub mod constants;
pub mod errors;
pub mod events;
pub mod helpers;
pub mod instructions;
pub mod state;

pub use constants::*;
pub use errors::*;
pub use events::*;

// ---------------------------------------------------------------------------
// Program
// ---------------------------------------------------------------------------

#[program]
pub mod terra_identity_program {
    use super::*;

    pub fn bind_identity(
        ctx: Context<BindIdentity>,
        identity_hash: [u8; 32],
        recovery: Pubkey,
    ) -> Result<()> {
        instructions::bind_identity::bind_identity(ctx, identity_hash, recovery)
    }

    pub fn request_succession(
        ctx: Context<RequestSuccession>,
        successor: Pubkey,
        kind: u8,
        grace_secs: i64,
        required_validations: u8,
        validators: [Pubkey; MAX_VALIDATORS],
    ) -> Result<()> {
        instructions::succession::request_succession(
            ctx,
            successor,
            kind,
            grace_secs,
            required_validations,
            validators,
        )
    }

    pub fn endorse_succession(ctx: Context<EndorseSuccession>) -> Result<()> {
        instructions::succession::endorse_succession(ctx)
    }

    pub fn cancel_succession(ctx: Context<CancelSuccession>) -> Result<()> {
        instructions::succession::cancel_succession(ctx)
    }

    pub fn claim_succession(ctx: Context<ClaimSuccession>) -> Result<()> {
        instructions::succession::claim_succession(ctx)
    }

    pub fn request_court_guardianship(
        ctx: Context<RequestCourtGuardianship>,
        successor: Pubkey,
        grace_secs: i64,
        required_validations: u8,
        validators: [Pubkey; MAX_VALIDATORS],
        case_hash: [u8; 32],
        scope_notes: String,
    ) -> Result<()> {
        instructions::guardianship::request_court_guardianship(
            ctx,
            successor,
            grace_secs,
            required_validations,
            validators,
            case_hash,
            scope_notes,
        )
    }

    pub fn revoke_guardianship(ctx: Context<RevokeGuardianship>, new_owner: Pubkey) -> Result<()> {
        instructions::guardianship::revoke_guardianship(ctx, new_owner)
    }

    pub fn execute_revoke_guardianship(ctx: Context<ExecuteRevokeGuardianship>) -> Result<()> {
        instructions::guardianship::execute_revoke_guardianship(ctx)
    }

    pub fn create_institutional_identity(
        ctx: Context<CreateInstitutionalIdentity>,
        name: String,
        identity_hash: [u8; 32],
        required_signatures: u8,
    ) -> Result<()> {
        require!(!name.is_empty(), IdentityError::NotAuthorized);
        require!(
            !identity_hash.iter().all(|b| *b == 0),
            IdentityError::EmptyIdentityHash
        );
        require!(
            required_signatures >= 1,
            IdentityError::InvalidInstitutionalThreshold
        );
        require!(
            required_signatures <= 1,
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

    pub fn add_institutional_member(
        ctx: Context<AddInstitutionalMember>,
        member: Pubkey,
    ) -> Result<()> {
        require!(member != Pubkey::default(), IdentityError::NotAuthorized);
        let inst = &ctx.accounts.institutional_identity;
        require!(inst.status == 0, IdentityError::InstitutionalNotActive);
        require!(
            ctx.accounts.authority.key() == inst.authority_wallet,
            IdentityError::NotInstitutionalAuthority
        );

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

    pub fn remove_institutional_member(
        ctx: Context<RemoveInstitutionalMember>,
        member: Pubkey,
    ) -> Result<()> {
        let inst = &ctx.accounts.institutional_identity;
        require!(
            ctx.accounts.authority.key() == inst.authority_wallet,
            IdentityError::NotInstitutionalAuthority
        );
        require!(inst.member_count > 1, IdentityError::NotAuthorized);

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
        for i in found_idx..member_count - 1 {
            inst.members[i] = inst.members[i + 1];
        }
        inst.members[member_count - 1] = Pubkey::default();
        inst.member_count -= 1;
        inst.updated_at = Clock::get()?.unix_timestamp;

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

    pub fn institutional_sign(
        ctx: Context<InstitutionalSign>,
        action_hash: [u8; 32],
    ) -> Result<()> {
        require!(
            !action_hash.iter().all(|b| *b == 0),
            IdentityError::EmptyIdentityHash
        );
        let inst = &ctx.accounts.institutional_identity;
        require!(inst.status == 0, IdentityError::InstitutionalNotActive);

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

        for i in 0..sig.signer_count as usize {
            if sig.signer_wallets[i] == signer {
                return Err(error!(IdentityError::AlreadySigned));
            }
        }
        require!(
            sig.signer_count < MAX_VALIDATORS as u8,
            IdentityError::TooManyMembers
        );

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

    pub fn suspend_institutional_identity(
        ctx: Context<SuspendInstitutionalIdentity>,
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

    pub fn revoke_institutional_identity(ctx: Context<RevokeInstitutionalIdentity>) -> Result<()> {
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

    pub fn verify_institutional_signature(
        ctx: Context<VerifyInstitutionalSignature>,
        _action_hash: [u8; 32],
    ) -> Result<()> {
        let inst = &ctx.accounts.institutional_identity;
        require!(inst.status == 0, IdentityError::InstitutionalNotActive);
        let sig = &ctx.accounts.institutional_signature;
        require!(
            sig.signer_count >= inst.required_signatures,
            IdentityError::InsufficientInstitutionalSignatures
        );
        Ok(())
    }

    pub fn request_pq_rotation(
        ctx: Context<RequestPqRotation>,
        new_root: [u8; 32],
        new_epoch: u64,
    ) -> Result<()> {
        instructions::pq_rotation::request_pq_rotation(ctx, new_root, new_epoch)
    }

    pub fn cancel_pq_rotation(ctx: Context<CancelPqRotation>) -> Result<()> {
        instructions::pq_rotation::cancel_pq_rotation(ctx)
    }

    pub fn apply_pq_rotation(ctx: Context<ApplyPqRotation>) -> Result<()> {
        instructions::pq_rotation::apply_pq_rotation(ctx)
    }

    pub fn migrate_identity_pq(
        ctx: Context<MigrateIdentityPq>,
        identity_hash: [u8; 32],
    ) -> Result<()> {
        instructions::pq_rotation::migrate_identity_pq(ctx, identity_hash)
    }
}

// ---------------------------------------------------------------------------
// Account contexts
// ---------------------------------------------------------------------------

#[derive(Accounts)]
#[instruction(identity_hash: [u8; 32])]
pub struct BindIdentity<'info> {
    #[account(
        init,
        payer = owner,
        space = 8 + state::Identity::INIT_SPACE,
        seeds = [b"identity".as_ref(), identity_hash.as_ref()],
        bump
    )]
    pub identity: Account<'info, state::Identity>,
    #[account(mut)]
    pub owner: Signer<'info>,
    pub system_program: Program<'info, System>,
}

#[derive(Accounts)]
#[instruction(successor: Pubkey, kind: u8, grace_secs: i64, required_validations: u8, validators: [Pubkey; MAX_VALIDATORS])]
pub struct RequestSuccession<'info> {
    #[account(
        mut,
        seeds = [b"identity".as_ref(), identity.identity_hash.as_ref()],
        bump
    )]
    pub identity: Account<'info, state::Identity>,
    #[account(
        init,
        payer = signer,
        space = 8 + state::Succession::INIT_SPACE,
        seeds = [b"succession".as_ref(), identity.key().as_ref(), successor.as_ref()],
        bump
    )]
    pub succession: Account<'info, state::Succession>,
    #[account(mut)]
    pub signer: Signer<'info>,
    pub system_program: Program<'info, System>,
}

#[derive(Accounts)]
pub struct EndorseSuccession<'info> {
    #[account(
        mut,
        seeds = [b"identity".as_ref(), identity.identity_hash.as_ref()],
        bump
    )]
    pub identity: Account<'info, state::Identity>,
    #[account(
        mut,
        seeds = [b"succession".as_ref(), succession.identity.as_ref(), succession.successor.as_ref()],
        bump
    )]
    pub succession: Account<'info, state::Succession>,
    pub validator: Signer<'info>,
    pub system_program: Program<'info, System>,
}

#[derive(Accounts)]
pub struct CancelSuccession<'info> {
    #[account(
        mut,
        seeds = [b"identity".as_ref(), identity.identity_hash.as_ref()],
        bump
    )]
    pub identity: Account<'info, state::Identity>,
    #[account(
        mut,
        seeds = [b"succession".as_ref(), succession.identity.as_ref(), succession.successor.as_ref()],
        bump,
        close = signer
    )]
    pub succession: Account<'info, state::Succession>,
    #[account(mut)]
    pub signer: Signer<'info>,
    pub system_program: Program<'info, System>,
}

#[derive(Accounts)]
pub struct ClaimSuccession<'info> {
    #[account(
        mut,
        seeds = [b"identity".as_ref(), identity.identity_hash.as_ref()],
        bump
    )]
    pub identity: Account<'info, state::Identity>,
    #[account(
        mut,
        seeds = [b"succession".as_ref(), succession.identity.as_ref(), succession.successor.as_ref()],
        bump,
        close = signer
    )]
    pub succession: Account<'info, state::Succession>,
    #[account(mut)]
    pub signer: Signer<'info>,
    pub system_program: Program<'info, System>,
}

#[derive(Accounts)]
#[instruction(successor: Pubkey, grace_secs: i64, required_validations: u8, validators: [Pubkey; MAX_VALIDATORS], case_hash: [u8; 32], scope_notes: String)]
pub struct RequestCourtGuardianship<'info> {
    #[account(
        mut,
        seeds = [b"identity".as_ref(), identity.identity_hash.as_ref()],
        bump
    )]
    pub identity: Account<'info, state::Identity>,
    #[account(
        init,
        payer = signer,
        space = 8 + state::Succession::INIT_SPACE,
        seeds = [b"succession".as_ref(), identity.key().as_ref(), successor.as_ref()],
        bump
    )]
    pub succession: Account<'info, state::Succession>,
    #[account(mut)]
    pub signer: Signer<'info>,
    pub system_program: Program<'info, System>,
}

#[derive(Accounts)]
#[instruction(new_owner: Pubkey)]
pub struct RevokeGuardianship<'info> {
    #[account(
        mut,
        seeds = [b"identity".as_ref(), identity.identity_hash.as_ref()],
        bump
    )]
    pub identity: Account<'info, state::Identity>,
    pub revoker: Signer<'info>,
    /// CHECK: the target new owner — validated in handler.
    pub new_owner: UncheckedAccount<'info>,
}

#[derive(Accounts)]
pub struct ExecuteRevokeGuardianship<'info> {
    #[account(
        mut,
        seeds = [b"identity".as_ref(), identity.identity_hash.as_ref()],
        bump
    )]
    pub identity: Account<'info, state::Identity>,
    /// CHECK: validated as the pending new_owner in handler.
    pub new_owner: Signer<'info>,
}

#[derive(Accounts)]
#[instruction(name: String, identity_hash: [u8; 32], required_signatures: u8)]
pub struct CreateInstitutionalIdentity<'info> {
    #[account(
        init,
        payer = authority,
        space = 8 + state::InstitutionalIdentity::INIT_SPACE,
        seeds = [b"institutional_identity".as_ref(), identity_hash.as_ref()],
        bump
    )]
    pub institutional_identity: Account<'info, state::InstitutionalIdentity>,
    #[account(mut)]
    pub authority: Signer<'info>,
    pub system_program: Program<'info, System>,
}

#[derive(Accounts)]
pub struct AddInstitutionalMember<'info> {
    #[account(
        mut,
        seeds = [b"institutional_identity".as_ref(), institutional_identity.key().as_ref()],
        bump
    )]
    pub institutional_identity: Account<'info, state::InstitutionalIdentity>,
    pub authority: Signer<'info>,
    pub system_program: Program<'info, System>,
}

#[derive(Accounts)]
pub struct RemoveInstitutionalMember<'info> {
    #[account(
        mut,
        seeds = [b"institutional_identity".as_ref(), institutional_identity.key().as_ref()],
        bump
    )]
    pub institutional_identity: Account<'info, state::InstitutionalIdentity>,
    pub authority: Signer<'info>,
    pub system_program: Program<'info, System>,
}

#[derive(Accounts)]
#[instruction(action_hash: [u8; 32])]
pub struct InstitutionalSign<'info> {
    #[account(
        seeds = [b"institutional_identity".as_ref(), institutional_identity.key().as_ref()],
        bump
    )]
    pub institutional_identity: Account<'info, state::InstitutionalIdentity>,
    #[account(
        init,
        payer = member,
        space = 8 + state::InstitutionalSignature::INIT_SPACE,
        seeds = [
            b"institutional_signature".as_ref(),
            institutional_identity.key().as_ref(),
            action_hash.as_ref(),
        ],
        bump
    )]
    pub institutional_signature: Account<'info, state::InstitutionalSignature>,
    #[account(mut)]
    pub member: Signer<'info>,
    pub system_program: Program<'info, System>,
}

#[derive(Accounts)]
pub struct SuspendInstitutionalIdentity<'info> {
    #[account(
        mut,
        seeds = [b"institutional_identity".as_ref(), institutional_identity.key().as_ref()],
        bump
    )]
    pub institutional_identity: Account<'info, state::InstitutionalIdentity>,
    pub authority: Signer<'info>,
}

#[derive(Accounts)]
pub struct RevokeInstitutionalIdentity<'info> {
    #[account(
        mut,
        seeds = [b"institutional_identity".as_ref(), institutional_identity.key().as_ref()],
        bump
    )]
    pub institutional_identity: Account<'info, state::InstitutionalIdentity>,
    pub authority: Signer<'info>,
}

#[derive(Accounts)]
#[instruction(action_hash: [u8; 32])]
pub struct VerifyInstitutionalSignature<'info> {
    #[account(
        seeds = [b"institutional_identity".as_ref(), institutional_identity.key().as_ref()],
        bump
    )]
    pub institutional_identity: Account<'info, state::InstitutionalIdentity>,
    #[account(
        seeds = [
            b"institutional_signature".as_ref(),
            institutional_identity.key().as_ref(),
            action_hash.as_ref(),
        ],
        bump
    )]
    pub institutional_signature: Account<'info, state::InstitutionalSignature>,
}

#[derive(Accounts)]
#[instruction(new_root: [u8; 32], new_epoch: u64)]
pub struct RequestPqRotation<'info> {
    #[account(
        mut,
        seeds = [b"identity".as_ref(), identity.identity_hash.as_ref()],
        bump
    )]
    pub identity: Account<'info, state::Identity>,
    #[account(
        init,
        payer = owner,
        space = 8 + state::PqRotation::INIT_SPACE,
        seeds = [b"pq_rotation".as_ref(), identity.key().as_ref()],
        bump
    )]
    pub pq_rotation: Account<'info, state::PqRotation>,
    #[account(mut)]
    pub owner: Signer<'info>,
    pub system_program: Program<'info, System>,
}

#[derive(Accounts)]
pub struct CancelPqRotation<'info> {
    #[account(
        seeds = [b"identity".as_ref(), identity.identity_hash.as_ref()],
        bump
    )]
    pub identity: Account<'info, state::Identity>,
    #[account(
        mut,
        close = authority,
        seeds = [b"pq_rotation".as_ref(), identity.key().as_ref()],
        bump
    )]
    pub pq_rotation: Account<'info, state::PqRotation>,
    /// Owner or recovery authority of the identity.
    pub authority: Signer<'info>,
}

#[derive(Accounts)]
pub struct ApplyPqRotation<'info> {
    #[account(
        mut,
        seeds = [b"identity".as_ref(), identity.identity_hash.as_ref()],
        bump
    )]
    pub identity: Account<'info, state::Identity>,
    #[account(
        mut,
        close = caller,
        seeds = [b"pq_rotation".as_ref(), identity.key().as_ref()],
        bump
    )]
    pub pq_rotation: Account<'info, state::PqRotation>,
    /// Anyone may apply a matured rotation; receives the rent refund.
    #[account(mut)]
    pub caller: Signer<'info>,
}

#[derive(Accounts)]
#[instruction(identity_hash: [u8; 32])]
pub struct MigrateIdentityPq<'info> {
    /// Loaded unchecked: legacy accounts are shorter than the current
    /// `Identity` layout and would fail Anchor deserialization. The
    /// handler validates discriminator + owner against the raw prefix
    /// (layout is append-only) before reallocating.
    #[account(
        mut,
        seeds = [b"identity".as_ref(), identity_hash.as_ref()],
        bump
    )]
    pub identity: UncheckedAccount<'info>,
    /// Identity owner; pays the rent top-up for the appended 40 B.
    #[account(mut)]
    pub owner: Signer<'info>,
    pub system_program: Program<'info, System>,
}

// ---------------------------------------------------------------------------
// SDK metadata (directive §3 / §12): declares the Terra Identity SDK
// identity, capabilities, schema versions, dependencies, security
// assumptions, and upgrade behavior so the SDK is an explicit, versioned
// standard rather than an implicit crate.
// ---------------------------------------------------------------------------
pub mod sdk_meta {
    //! Metadata describing the `terra-identity` SDK standard.

    /// SDK crate name.
    pub fn sdk_name() -> &'static str {
        "terra-identity"
    }
    /// SDK crate version (semver).
    pub fn sdk_version() -> &'static str {
        env!("CARGO_PKG_VERSION")
    }

    /// Capabilities exposed by this SDK module.
    pub fn sdk_capabilities() -> &'static [&'static str] {
        &[
            "identity-binding: bind_identity (identity_hash -> owner)",
            "succession: request/endorse/cancel/claim identity succession",
            "guardianship: request/execute/revoke court-appointed guardianship",
            "institutional-signing: create/add/remove/sign/verify institutional identities",
            "pq-keyset: request_pq_rotation/cancel_pq_rotation/apply_pq_rotation (timelocked, ADR-030) + migrate_identity_pq",
        ]
    }

    /// Protocol schemas implemented by this SDK, with versions.
    pub fn sdk_schema_versions() -> &'static [(&'static str, &'static str)] {
        &[
            ("RFC-006 Cross-Border Identity Bridge", "1.0"),
            ("Identity PDA schema", "1"),
            ("Succession PDA schema", "1"),
            ("InstitutionalIdentity PDA schema", "1"),
            ("InstitutionalSignature PDA schema", "1"),
        ]
    }

    /// Direct crate dependencies.
    pub fn sdk_dependencies() -> &'static [(&'static str, &'static str)] {
        &[("anchor-lang", "0.30")]
    }

    /// Security assumptions made by this SDK.
    pub fn sdk_security_assumptions() -> &'static [&'static str] {
        &[
            "Identity PDA is derived from [b\"identity\", identity_hash]; owner is the sole authority.",
            "Succession requires quorum of validators before claim can execute.",
            "Guardianship revocation requires court order scope and pending revocation.",
            "InstitutionalIdentity requires authority_wallet for member management; actions require threshold signatures.",
        ]
    }

    /// Upgrade / migration behavior.
    pub fn sdk_upgrade_migration() -> &'static str {
        "Schema versions are additive. Identity PDA seeds are stable; new \
         instruction accounts are appended, never replaced. A change to one \
         SDK module does not force any other module or application to upgrade \
         (directive §4)."
    }

    #[cfg(test)]
    mod tests {
        use super::*;

        #[test]
        fn sdk_metadata_is_well_formed() {
            assert!(!sdk_name().is_empty());
            assert!(!sdk_version().is_empty());
            assert!(!sdk_capabilities().is_empty());
            assert!(!sdk_schema_versions().is_empty());
            assert!(!sdk_security_assumptions().is_empty());
            assert!(!sdk_upgrade_migration().is_empty());
            for (name, version) in sdk_schema_versions() {
                assert!(!name.is_empty());
                assert!(!version.is_empty());
            }
            assert!(
                sdk_capabilities()
                    .iter()
                    .any(|c| c.contains("identity-binding"))
            );
            assert!(
                sdk_schema_versions()
                    .iter()
                    .any(|(n, _)| *n == "RFC-006 Cross-Border Identity Bridge")
            );
        }
    }
}
