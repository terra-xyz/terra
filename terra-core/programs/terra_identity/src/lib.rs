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

    /// Add a delegated wallet to an identity (primary admin only). One person
    /// can hold many wallets without fragmenting identity, credentials or
    /// parcel history.
    pub fn add_identity_wallet(
        ctx: Context<AddIdentityWallet>,
        wallet: Pubkey,
        role: u8,
        expires_at: i64,
    ) -> Result<()> {
        instructions::wallet_binding::add_identity_wallet(ctx, wallet, role, expires_at)
    }

    /// Revoke a delegated wallet (primary admin only). The primary admin
    /// binding itself cannot be revoked here; use succession/guardianship.
    pub fn revoke_identity_wallet(
        ctx: Context<RevokeIdentityWallet>,
        wallet: Pubkey,
    ) -> Result<()> {
        instructions::wallet_binding::revoke_identity_wallet(ctx, wallet)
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

    pub fn revoke_guardianship(ctx: Context<RevokeGuardianship>, new_admin: Pubkey) -> Result<()> {
        instructions::guardianship::revoke_guardianship(ctx, new_admin)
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
        instructions::institutional_signing::create_institutional_identity(
            ctx,
            name,
            identity_hash,
            required_signatures,
        )
    }

    pub fn add_institutional_member(
        ctx: Context<AddInstitutionalMember>,
        member: Pubkey,
    ) -> Result<()> {
        instructions::institutional_signing::add_institutional_member(ctx, member)
    }

    pub fn remove_institutional_member(
        ctx: Context<RemoveInstitutionalMember>,
        member: Pubkey,
    ) -> Result<()> {
        instructions::institutional_signing::remove_institutional_member(ctx, member)
    }

    /// Authority-only: change how many distinct member signatures an
    /// institutional action needs. Bounded by the current member count.
    pub fn set_institutional_threshold(
        ctx: Context<SetInstitutionalThreshold>,
        required_signatures: u8,
    ) -> Result<()> {
        instructions::institutional_signing::set_institutional_threshold(ctx, required_signatures)
    }

    pub fn institutional_sign(
        ctx: Context<InstitutionalSign>,
        action_hash: [u8; 32],
    ) -> Result<()> {
        instructions::institutional_signing::institutional_sign(ctx, action_hash)
    }

    pub fn suspend_institutional_identity(
        ctx: Context<SuspendInstitutionalIdentity>,
    ) -> Result<()> {
        instructions::institutional_signing::suspend_institutional_identity(ctx)
    }

    pub fn revoke_institutional_identity(ctx: Context<RevokeInstitutionalIdentity>) -> Result<()> {
        instructions::institutional_signing::revoke_institutional_identity(ctx)
    }

    pub fn verify_institutional_signature(
        ctx: Context<VerifyInstitutionalSignature>,
        action_hash: [u8; 32],
    ) -> Result<()> {
        instructions::institutional_signing::verify_institutional_signature(ctx, action_hash)
    }

    /// Register a member's initial PQ public key commitment (Q-039).
    /// Idempotent for identical bytes; a different key is a conflict — rotate
    /// through the timelocked two-party path instead.
    pub fn register_member_pq_key(
        ctx: Context<RegisterMemberPqKey>,
        algorithm_id: u8,
        key_hash: [u8; 32],
    ) -> Result<()> {
        instructions::institutional_signing::register_member_pq_key(ctx, algorithm_id, key_hash)
    }

    /// Authority initiates a two-party timelocked PQ key rotation (Q-039):
    /// old-key-hash -> new-key-hash with a reason code and 72 h timelock.
    pub fn rotate_member_pq_key(
        ctx: Context<RotateMemberPqKey>,
        member: Pubkey,
        old_key_hash: [u8; 32],
        new_key_hash: [u8; 32],
        new_algorithm_id: u8,
        reason_code: u8,
    ) -> Result<()> {
        instructions::institutional_signing::rotate_member_pq_key(
            ctx,
            member,
            old_key_hash,
            new_key_hash,
            new_algorithm_id,
            reason_code,
        )
    }

    /// Member co-signs a pending rotation with the new ML-DSA key's
    /// proof-of-possession digest. Required for activation.
    pub fn consent_member_pq_rotation(
        ctx: Context<ConsentMemberPqRotation>,
        new_key_hash: [u8; 32],
        consent_digest: [u8; 32],
    ) -> Result<()> {
        instructions::institutional_signing::consent_member_pq_rotation(
            ctx,
            new_key_hash,
            consent_digest,
        )
    }

    /// Activate a pending member PQ rotation after the 72 h timelock and
    /// member consent. The rotation record is never closed.
    pub fn apply_member_pq_rotation(
        ctx: Context<ApplyMemberPqRotation>,
        member: Pubkey,
        new_key_hash: [u8; 32],
    ) -> Result<()> {
        instructions::institutional_signing::apply_member_pq_rotation(ctx, member, new_key_hash)
    }

    /// Cancel a pending member PQ rotation before activation.
    pub fn cancel_member_pq_rotation(
        ctx: Context<CancelMemberPqRotation>,
        member: Pubkey,
        new_key_hash: [u8; 32],
    ) -> Result<()> {
        instructions::institutional_signing::cancel_member_pq_rotation(ctx, member, new_key_hash)
    }

    /// Emergency, non-terminal suspension of a member PQ key. Blocks new
    /// attestations immediately; historical signatures still verify.
    pub fn suspend_member_pq_key(
        ctx: Context<SuspendMemberPqKey>,
        member: Pubkey,
        reason_code: u8,
    ) -> Result<()> {
        instructions::institutional_signing::suspend_member_pq_key(ctx, member, reason_code)
    }

    /// Reinstate a suspended member PQ key (non-terminal suspension).
    pub fn reinstate_member_pq_key(
        ctx: Context<ReinstateMemberPqKey>,
        member: Pubkey,
    ) -> Result<()> {
        instructions::institutional_signing::reinstate_member_pq_key(ctx, member)
    }

    /// Institutional signing path that checks the member's registered PQ key
    /// is active (not suspended) on-chain.
    pub fn institutional_sign_checked(
        ctx: Context<InstitutionalSignChecked>,
        action_hash: [u8; 32],
    ) -> Result<()> {
        instructions::institutional_signing::institutional_sign_checked(ctx, action_hash)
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

    pub fn init_personhood_registry(ctx: Context<InitPersonhoodRegistry>) -> Result<()> {
        instructions::personhood::init_personhood_registry(ctx)
    }

    pub fn transfer_personhood_admin(
        ctx: Context<TransferPersonhoodAdmin>,
        new_admin: Pubkey,
    ) -> Result<()> {
        instructions::personhood::transfer_personhood_admin(ctx, new_admin)
    }

    pub fn accept_personhood_admin(ctx: Context<AcceptPersonhoodAdmin>) -> Result<()> {
        instructions::personhood::accept_personhood_admin(ctx)
    }

    pub fn cancel_personhood_admin_transfer(
        ctx: Context<CancelPersonhoodAdminTransfer>,
    ) -> Result<()> {
        instructions::personhood::cancel_personhood_admin_transfer(ctx)
    }

    pub fn init_personhood_parameters(ctx: Context<InitPersonhoodParameters>) -> Result<()> {
        instructions::personhood::init_personhood_parameters(ctx)
    }

    #[allow(clippy::too_many_arguments)]
    pub fn update_personhood_parameters(
        ctx: Context<UpdatePersonhoodParameters>,
        max_introductions_per_epoch: u16,
        max_endorsements_per_epoch: u16,
        max_verifications_per_epoch: u16,
        max_relationship_age_secs: i64,
        default_relationship_expiry_secs: i64,
    ) -> Result<()> {
        instructions::personhood::update_personhood_parameters(
            ctx,
            max_introductions_per_epoch,
            max_endorsements_per_epoch,
            max_verifications_per_epoch,
            max_relationship_age_secs,
            default_relationship_expiry_secs,
        )
    }

    pub fn register_personhood_issuer(
        ctx: Context<RegisterPersonhoodIssuer>,
        issuer: Pubkey,
        name: String,
        jurisdiction: [u8; 2],
    ) -> Result<()> {
        instructions::personhood::register_personhood_issuer(ctx, issuer, name, jurisdiction)
    }

    pub fn set_personhood_issuer_status(
        ctx: Context<SetPersonhoodIssuerStatus>,
        issuer: Pubkey,
        status: u8,
    ) -> Result<()> {
        let _ = issuer;
        instructions::personhood::set_personhood_issuer_status(ctx, status)
    }

    #[allow(clippy::too_many_arguments)]
    pub fn attest_personhood(
        ctx: Context<AttestPersonhood>,
        domain: [u8; 32],
        scope: [u8; 32],
        nullifier: [u8; 32],
        credential_hash: [u8; 32],
        expires_at: i64,
    ) -> Result<()> {
        instructions::personhood::attest_personhood(
            ctx,
            domain,
            scope,
            nullifier,
            credential_hash,
            expires_at,
        )
    }

    #[allow(clippy::too_many_arguments)]
    pub fn renew_personhood_attestation(
        ctx: Context<RenewPersonhoodAttestation>,
        domain: [u8; 32],
        scope: [u8; 32],
        credential_hash: [u8; 32],
        expires_at: i64,
    ) -> Result<()> {
        instructions::personhood::renew_personhood_attestation(
            ctx,
            domain,
            scope,
            credential_hash,
            expires_at,
        )
    }

    pub fn revoke_personhood_attestation(
        ctx: Context<RevokePersonhoodAttestation>,
        domain: [u8; 32],
        scope: [u8; 32],
    ) -> Result<()> {
        let _ = (domain, scope);
        instructions::personhood::revoke_personhood_attestation(ctx, domain, scope)
    }

    pub fn verify_personhood(
        ctx: Context<VerifyPersonhood>,
        domain: [u8; 32],
        scope: [u8; 32],
    ) -> Result<()> {
        instructions::personhood::verify_personhood(ctx, domain, scope)
    }

    pub fn verify_legacy_personhood(ctx: Context<VerifyLegacyPersonhood>) -> Result<()> {
        instructions::personhood::verify_legacy_personhood(ctx)
    }

    pub fn introduce(ctx: Context<Introduce>, scope: [u8; 32], expires_at: i64) -> Result<()> {
        instructions::endorsements::introduce(ctx, scope, expires_at)
    }

    pub fn reject_introduction(ctx: Context<RejectIntroduction>, scope: [u8; 32]) -> Result<()> {
        instructions::endorsements::reject_introduction(ctx, scope)
    }

    pub fn endorse_claim(
        ctx: Context<EndorseClaim>,
        scope: [u8; 32],
        claim: Pubkey,
        expires_at: i64,
    ) -> Result<()> {
        instructions::endorsements::endorse_claim(ctx, scope, claim, expires_at)
    }

    pub fn verify_claim(
        ctx: Context<VerifyClaimRelationship>,
        scope: [u8; 32],
        claim: Pubkey,
        evidence_manifest: Pubkey,
        expires_at: i64,
    ) -> Result<()> {
        instructions::endorsements::verify_claim(ctx, scope, claim, evidence_manifest, expires_at)
    }

    pub fn revoke_relationship(
        ctx: Context<RevokeRelationship>,
        action: u8,
        scope: [u8; 32],
    ) -> Result<()> {
        instructions::endorsements::revoke_relationship(ctx, action, scope)
    }

    /// Propose a private bilateral agreement. party_a (signer) proposes to
    /// party_b; only hashes are stored on-chain.
    pub fn create_private_agreement(
        ctx: Context<CreatePrivateAgreement>,
        party_b: Pubkey,
        agreement_hash: [u8; 32],
        terms_hash: [u8; 32],
        evidence_hash: [u8; 32],
        scope_notes: String,
    ) -> Result<()> {
        instructions::private_agreement::create_private_agreement(
            ctx,
            party_b,
            agreement_hash,
            terms_hash,
            evidence_hash,
            scope_notes,
        )
    }

    /// Accept a proposed private agreement. Only party_b may accept.
    pub fn accept_private_agreement(ctx: Context<AcceptPrivateAgreement>) -> Result<()> {
        instructions::private_agreement::accept_private_agreement(ctx)
    }

    /// Revoke a private agreement before acceptance. Either party may revoke.
    pub fn revoke_private_agreement(ctx: Context<RevokePrivateAgreement>) -> Result<()> {
        instructions::private_agreement::revoke_private_agreement(ctx)
    }

    /// Execute an accepted private agreement. Both parties must sign.
    pub fn execute_private_agreement(ctx: Context<ExecutePrivateAgreement>) -> Result<()> {
        instructions::private_agreement::execute_private_agreement(ctx)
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
        payer = primary_admin,
        space = 8 + state::Identity::INIT_SPACE,
        seeds = [b"identity".as_ref(), identity_hash.as_ref()],
        bump
    )]
    pub identity: Account<'info, state::Identity>,
    /// The signer's own binding; makes the primary admin an ordinary binding
    /// so every authorization path is uniform.
    #[account(
        init,
        payer = primary_admin,
        space = 8 + state::IdentityWalletBinding::INIT_SPACE,
        seeds = [
            b"identity_wallet_binding".as_ref(),
            identity.key().as_ref(),
            primary_admin.key().as_ref(),
        ],
        bump
    )]
    pub primary_binding: Account<'info, state::IdentityWalletBinding>,
    #[account(mut)]
    pub primary_admin: Signer<'info>,
    pub system_program: Program<'info, System>,
}

#[derive(Accounts)]
#[instruction(wallet: Pubkey, role: u8, expires_at: i64)]
pub struct AddIdentityWallet<'info> {
    #[account(
        mut,
        seeds = [b"identity".as_ref(), identity.identity_hash.as_ref()],
        bump
    )]
    pub identity: Account<'info, state::Identity>,
    #[account(
        init_if_needed,
        payer = authority,
        space = 8 + state::IdentityWalletBinding::INIT_SPACE,
        seeds = [
            b"identity_wallet_binding".as_ref(),
            identity.key().as_ref(),
            wallet.as_ref(),
        ],
        bump
    )]
    pub binding: Account<'info, state::IdentityWalletBinding>,
    #[account(mut)]
    pub authority: Signer<'info>,
    pub system_program: Program<'info, System>,
}

#[derive(Accounts)]
#[instruction(wallet: Pubkey)]
pub struct RevokeIdentityWallet<'info> {
    #[account(
        mut,
        seeds = [b"identity".as_ref(), identity.identity_hash.as_ref()],
        bump
    )]
    pub identity: Account<'info, state::Identity>,
    #[account(
        mut,
        seeds = [
            b"identity_wallet_binding".as_ref(),
            identity.key().as_ref(),
            wallet.as_ref(),
        ],
        bump
    )]
    pub binding: Account<'info, state::IdentityWalletBinding>,
    pub authority: Signer<'info>,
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
#[instruction(new_admin: Pubkey)]
pub struct RevokeGuardianship<'info> {
    #[account(
        mut,
        seeds = [b"identity".as_ref(), identity.identity_hash.as_ref()],
        bump
    )]
    pub identity: Account<'info, state::Identity>,
    pub revoker: Signer<'info>,
    /// CHECK: the target new primary admin — validated in handler.
    pub new_admin: UncheckedAccount<'info>,
}

#[derive(Accounts)]
pub struct ExecuteRevokeGuardianship<'info> {
    #[account(
        mut,
        seeds = [b"identity".as_ref(), identity.identity_hash.as_ref()],
        bump
    )]
    pub identity: Account<'info, state::Identity>,
    /// CHECK: validated as the pending new_admin in handler.
    pub new_admin: Signer<'info>,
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
        seeds = [
            b"institutional_identity".as_ref(),
            institutional_identity.identity_hash.as_ref(),
        ],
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
        seeds = [
            b"institutional_identity".as_ref(),
            institutional_identity.identity_hash.as_ref(),
        ],
        bump
    )]
    pub institutional_identity: Account<'info, state::InstitutionalIdentity>,
    pub authority: Signer<'info>,
    pub system_program: Program<'info, System>,
}

#[derive(Accounts)]
pub struct SetInstitutionalThreshold<'info> {
    #[account(
        mut,
        seeds = [
            b"institutional_identity".as_ref(),
            institutional_identity.identity_hash.as_ref(),
        ],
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
        seeds = [
            b"institutional_identity".as_ref(),
            institutional_identity.identity_hash.as_ref(),
        ],
        bump
    )]
    pub institutional_identity: Account<'info, state::InstitutionalIdentity>,
    // The signature record is shared by all members signing the same action,
    // so the first signature creates it and later members accumulate into it.
    #[account(
        init_if_needed,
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
        seeds = [
            b"institutional_identity".as_ref(),
            institutional_identity.identity_hash.as_ref(),
        ],
        bump
    )]
    pub institutional_identity: Account<'info, state::InstitutionalIdentity>,
    pub authority: Signer<'info>,
}

#[derive(Accounts)]
pub struct RevokeInstitutionalIdentity<'info> {
    #[account(
        mut,
        seeds = [
            b"institutional_identity".as_ref(),
            institutional_identity.identity_hash.as_ref(),
        ],
        bump
    )]
    pub institutional_identity: Account<'info, state::InstitutionalIdentity>,
    pub authority: Signer<'info>,
}

#[derive(Accounts)]
#[instruction(action_hash: [u8; 32])]
pub struct InstitutionalSignChecked<'info> {
    #[account(
        seeds = [
            b"institutional_identity".as_ref(),
            institutional_identity.identity_hash.as_ref(),
        ],
        bump
    )]
    pub institutional_identity: Account<'info, state::InstitutionalIdentity>,
    #[account(
        init_if_needed,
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
    #[account(
        seeds = [
            b"member_pq_key".as_ref(),
            institutional_identity.key().as_ref(),
            member.key().as_ref(),
        ],
        bump
    )]
    pub member_pq_key: Account<'info, state::MemberPqKey>,
    #[account(mut)]
    pub member: Signer<'info>,
    pub system_program: Program<'info, System>,
}

#[derive(Accounts)]
#[instruction(action_hash: [u8; 32])]
pub struct VerifyInstitutionalSignature<'info> {
    #[account(
        seeds = [
            b"institutional_identity".as_ref(),
            institutional_identity.identity_hash.as_ref(),
        ],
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
#[instruction(algorithm_id: u8, key_hash: [u8; 32])]
pub struct RegisterMemberPqKey<'info> {
    #[account(
        seeds = [
            b"institutional_identity".as_ref(),
            institutional_identity.identity_hash.as_ref(),
        ],
        bump
    )]
    pub institutional_identity: Account<'info, state::InstitutionalIdentity>,
    #[account(
        init_if_needed,
        payer = member,
        space = 8 + state::MemberPqKey::INIT_SPACE,
        seeds = [
            b"member_pq_key".as_ref(),
            institutional_identity.key().as_ref(),
            member.key().as_ref(),
        ],
        bump
    )]
    pub member_pq_key: Account<'info, state::MemberPqKey>,
    #[account(mut)]
    pub member: Signer<'info>,
    pub system_program: Program<'info, System>,
}

#[derive(Accounts)]
#[instruction(member: Pubkey, old_key_hash: [u8; 32], new_key_hash: [u8; 32], new_algorithm_id: u8, reason_code: u8)]
pub struct RotateMemberPqKey<'info> {
    #[account(
        seeds = [
            b"institutional_identity".as_ref(),
            institutional_identity.identity_hash.as_ref(),
        ],
        bump
    )]
    pub institutional_identity: Account<'info, state::InstitutionalIdentity>,
    #[account(
        mut,
        seeds = [
            b"member_pq_key".as_ref(),
            institutional_identity.key().as_ref(),
            member.as_ref(),
        ],
        bump
    )]
    pub member_pq_key: Account<'info, state::MemberPqKey>,
    /// Append-only rotation record PDA. Never closed.
    #[account(
        init,
        payer = authority,
        space = 8 + state::MemberPqKeyRotation::INIT_SPACE,
        seeds = [
            b"member_pq_key_rotation".as_ref(),
            institutional_identity.key().as_ref(),
            member.as_ref(),
            new_key_hash.as_ref(),
        ],
        bump
    )]
    pub rotation: Account<'info, state::MemberPqKeyRotation>,
    #[account(mut)]
    pub authority: Signer<'info>,
    pub system_program: Program<'info, System>,
}

#[derive(Accounts)]
#[instruction(new_key_hash: [u8; 32], consent_digest: [u8; 32])]
pub struct ConsentMemberPqRotation<'info> {
    #[account(
        seeds = [
            b"institutional_identity".as_ref(),
            institutional_identity.identity_hash.as_ref(),
        ],
        bump
    )]
    pub institutional_identity: Account<'info, state::InstitutionalIdentity>,
    #[account(
        mut,
        seeds = [
            b"member_pq_key_rotation".as_ref(),
            institutional_identity.key().as_ref(),
            member.key().as_ref(),
            new_key_hash.as_ref(),
        ],
        bump
    )]
    pub rotation: Account<'info, state::MemberPqKeyRotation>,
    /// The member wallet (classical co-sign); the new ML-DSA key's
    /// proof-of-possession is bound through `consent_digest`.
    pub member: Signer<'info>,
}

#[derive(Accounts)]
#[instruction(member: Pubkey, new_key_hash: [u8; 32])]
pub struct ApplyMemberPqRotation<'info> {
    #[account(
        seeds = [
            b"institutional_identity".as_ref(),
            institutional_identity.identity_hash.as_ref(),
        ],
        bump
    )]
    pub institutional_identity: Account<'info, state::InstitutionalIdentity>,
    #[account(
        mut,
        seeds = [
            b"member_pq_key".as_ref(),
            institutional_identity.key().as_ref(),
            member.as_ref(),
        ],
        bump
    )]
    pub member_pq_key: Account<'info, state::MemberPqKey>,
    #[account(
        mut,
        seeds = [
            b"member_pq_key_rotation".as_ref(),
            institutional_identity.key().as_ref(),
            member.as_ref(),
            new_key_hash.as_ref(),
        ],
        bump
    )]
    pub rotation: Account<'info, state::MemberPqKeyRotation>,
    /// Anyone may apply a consented, matured rotation; rent remains with the
    /// append-only rotation record.
    pub caller: Signer<'info>,
}

#[derive(Accounts)]
#[instruction(member: Pubkey, new_key_hash: [u8; 32])]
pub struct CancelMemberPqRotation<'info> {
    #[account(
        seeds = [
            b"institutional_identity".as_ref(),
            institutional_identity.identity_hash.as_ref(),
        ],
        bump
    )]
    pub institutional_identity: Account<'info, state::InstitutionalIdentity>,
    #[account(
        mut,
        seeds = [
            b"member_pq_key".as_ref(),
            institutional_identity.key().as_ref(),
            member.as_ref(),
        ],
        bump
    )]
    pub member_pq_key: Account<'info, state::MemberPqKey>,
    #[account(
        mut,
        seeds = [
            b"member_pq_key_rotation".as_ref(),
            institutional_identity.key().as_ref(),
            member.as_ref(),
            new_key_hash.as_ref(),
        ],
        bump
    )]
    pub rotation: Account<'info, state::MemberPqKeyRotation>,
    pub signer: Signer<'info>,
}

#[derive(Accounts)]
#[instruction(member: Pubkey, reason_code: u8)]
pub struct SuspendMemberPqKey<'info> {
    #[account(
        seeds = [
            b"institutional_identity".as_ref(),
            institutional_identity.identity_hash.as_ref(),
        ],
        bump
    )]
    pub institutional_identity: Account<'info, state::InstitutionalIdentity>,
    #[account(
        mut,
        seeds = [
            b"member_pq_key".as_ref(),
            institutional_identity.key().as_ref(),
            member.as_ref(),
        ],
        bump
    )]
    pub member_pq_key: Account<'info, state::MemberPqKey>,
    pub authority: Signer<'info>,
}

#[derive(Accounts)]
#[instruction(member: Pubkey)]
pub struct ReinstateMemberPqKey<'info> {
    #[account(
        seeds = [
            b"institutional_identity".as_ref(),
            institutional_identity.identity_hash.as_ref(),
        ],
        bump
    )]
    pub institutional_identity: Account<'info, state::InstitutionalIdentity>,
    #[account(
        mut,
        seeds = [
            b"member_pq_key".as_ref(),
            institutional_identity.key().as_ref(),
            member.as_ref(),
        ],
        bump
    )]
    pub member_pq_key: Account<'info, state::MemberPqKey>,
    pub authority: Signer<'info>,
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
        payer = primary_admin,
        space = 8 + state::PqRotation::INIT_SPACE,
        seeds = [b"pq_rotation".as_ref(), identity.key().as_ref()],
        bump
    )]
    pub pq_rotation: Account<'info, state::PqRotation>,
    #[account(mut)]
    pub primary_admin: Signer<'info>,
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
    /// handler validates discriminator + primary admin against the raw prefix
    /// (layout is append-only) before reallocating.
    #[account(
        mut,
        seeds = [b"identity".as_ref(), identity_hash.as_ref()],
        bump
    )]
    pub identity: UncheckedAccount<'info>,
    /// Identity primary admin; pays the rent top-up for the appended bytes.
    #[account(mut)]
    pub primary_admin: Signer<'info>,
    pub system_program: Program<'info, System>,
}

// ---------------------------------------------------------------------------
// Personhood / MHE credentials (RFC-006)
// ---------------------------------------------------------------------------

#[derive(Accounts)]
pub struct InitPersonhoodRegistry<'info> {
    #[account(
        init,
        payer = admin,
        space = 8 + state::PersonhoodRegistry::INIT_SPACE,
        seeds = [b"personhood_registry"],
        bump
    )]
    pub registry: Account<'info, state::PersonhoodRegistry>,
    #[account(mut)]
    pub admin: Signer<'info>,
    pub system_program: Program<'info, System>,
}

#[derive(Accounts)]
#[instruction(new_admin: Pubkey)]
pub struct TransferPersonhoodAdmin<'info> {
    #[account(mut, seeds = [b"personhood_registry"], bump)]
    pub registry: Account<'info, state::PersonhoodRegistry>,
    #[account(
        init,
        payer = admin,
        space = 8 + state::PersonhoodAdminTransfer::INIT_SPACE,
        seeds = [b"personhood_admin_transfer"],
        bump
    )]
    pub transfer: Account<'info, state::PersonhoodAdminTransfer>,
    #[account(mut)]
    pub admin: Signer<'info>,
    pub system_program: Program<'info, System>,
}

#[derive(Accounts)]
pub struct AcceptPersonhoodAdmin<'info> {
    #[account(mut, seeds = [b"personhood_registry"], bump)]
    pub registry: Account<'info, state::PersonhoodRegistry>,
    #[account(
        mut,
        close = new_admin,
        seeds = [b"personhood_admin_transfer"],
        bump
    )]
    pub transfer: Account<'info, state::PersonhoodAdminTransfer>,
    #[account(mut)]
    pub new_admin: Signer<'info>,
}

#[derive(Accounts)]
pub struct CancelPersonhoodAdminTransfer<'info> {
    #[account(seeds = [b"personhood_registry"], bump)]
    pub registry: Account<'info, state::PersonhoodRegistry>,
    #[account(
        mut,
        close = admin,
        seeds = [b"personhood_admin_transfer"],
        bump
    )]
    pub transfer: Account<'info, state::PersonhoodAdminTransfer>,
    #[account(mut)]
    pub admin: Signer<'info>,
}

#[derive(Accounts)]
pub struct InitPersonhoodParameters<'info> {
    #[account(seeds = [b"personhood_registry"], bump)]
    pub registry: Account<'info, state::PersonhoodRegistry>,
    #[account(
        init,
        payer = admin,
        space = 8 + state::PersonhoodParameters::INIT_SPACE,
        seeds = [b"personhood_parameters"],
        bump
    )]
    pub parameters: Account<'info, state::PersonhoodParameters>,
    #[account(mut)]
    pub admin: Signer<'info>,
    pub system_program: Program<'info, System>,
}

#[derive(Accounts)]
pub struct UpdatePersonhoodParameters<'info> {
    #[account(seeds = [b"personhood_registry"], bump)]
    pub registry: Account<'info, state::PersonhoodRegistry>,
    #[account(mut, seeds = [b"personhood_parameters"], bump)]
    pub parameters: Account<'info, state::PersonhoodParameters>,
    pub admin: Signer<'info>,
}

#[derive(Accounts)]
#[instruction(issuer: Pubkey, name: String, jurisdiction: [u8; 2])]
pub struct RegisterPersonhoodIssuer<'info> {
    #[account(mut, seeds = [b"personhood_registry"], bump)]
    pub registry: Account<'info, state::PersonhoodRegistry>,
    #[account(
        init,
        payer = authority,
        space = 8 + state::PersonhoodIssuer::INIT_SPACE,
        seeds = [b"personhood_issuer", issuer.as_ref()],
        bump
    )]
    pub issuer_account: Account<'info, state::PersonhoodIssuer>,
    #[account(mut)]
    pub authority: Signer<'info>,
    pub system_program: Program<'info, System>,
}

#[derive(Accounts)]
#[instruction(issuer: Pubkey, status: u8)]
pub struct SetPersonhoodIssuerStatus<'info> {
    #[account(mut, seeds = [b"personhood_registry"], bump)]
    pub registry: Account<'info, state::PersonhoodRegistry>,
    #[account(mut, seeds = [b"personhood_issuer", issuer.as_ref()], bump)]
    pub issuer_account: Account<'info, state::PersonhoodIssuer>,
    pub admin: Signer<'info>,
}

#[derive(Accounts)]
#[instruction(domain: [u8; 32], scope: [u8; 32], nullifier: [u8; 32], credential_hash: [u8; 32], expires_at: i64)]
pub struct AttestPersonhood<'info> {
    #[account(
        mut,
        seeds = [b"personhood_issuer", issuer.key().as_ref()],
        bump
    )]
    pub issuer_account: Account<'info, state::PersonhoodIssuer>,
    pub issuer: Signer<'info>,
    #[account(
        seeds = [b"identity", identity.identity_hash.as_ref()],
        bump
    )]
    pub identity: Account<'info, state::Identity>,
    /// Primary admin or a delegated operator wallet. Delegated wallets pass
    /// their `IdentityWalletBinding` in `remaining_accounts`.
    #[account(mut)]
    pub authority: Signer<'info>,
    #[account(
        init_if_needed,
        payer = authority,
        space = 8 + state::ScopedPersonhoodAttestation::INIT_SPACE,
        seeds = [
            b"personhood_attestation",
            identity.key().as_ref(),
            domain.as_ref(),
            scope.as_ref(),
        ],
        bump
    )]
    pub attestation: Account<'info, state::ScopedPersonhoodAttestation>,
    #[account(
        init_if_needed,
        payer = authority,
        space = 8 + state::ScopedNullifier::INIT_SPACE,
        seeds = [b"nullifier", domain.as_ref(), scope.as_ref(), nullifier.as_ref()],
        bump
    )]
    pub nullifier_account: Account<'info, state::ScopedNullifier>,
    pub system_program: Program<'info, System>,
}

#[derive(Accounts)]
#[instruction(domain: [u8; 32], scope: [u8; 32], credential_hash: [u8; 32], expires_at: i64)]
pub struct RenewPersonhoodAttestation<'info> {
    #[account(
        seeds = [b"personhood_issuer", issuer.key().as_ref()],
        bump
    )]
    pub issuer_account: Account<'info, state::PersonhoodIssuer>,
    pub issuer: Signer<'info>,
    #[account(
        mut,
        seeds = [
            b"personhood_attestation",
            attestation.identity.as_ref(),
            domain.as_ref(),
            scope.as_ref(),
        ],
        bump
    )]
    pub attestation: Account<'info, state::ScopedPersonhoodAttestation>,
}

#[derive(Accounts)]
#[instruction(domain: [u8; 32], scope: [u8; 32])]
pub struct RevokePersonhoodAttestation<'info> {
    #[account(
        seeds = [b"identity", identity.identity_hash.as_ref()],
        bump
    )]
    pub identity: Account<'info, state::Identity>,
    #[account(
        mut,
        seeds = [
            b"personhood_attestation",
            identity.key().as_ref(),
            domain.as_ref(),
            scope.as_ref(),
        ],
        bump
    )]
    pub attestation: Account<'info, state::ScopedPersonhoodAttestation>,
    pub authority: Signer<'info>,
}

#[derive(Accounts)]
#[instruction(domain: [u8; 32], scope: [u8; 32])]
pub struct VerifyPersonhood<'info> {
    #[account(
        seeds = [b"personhood_issuer", issuer_account.issuer.as_ref()],
        bump
    )]
    pub issuer_account: Account<'info, state::PersonhoodIssuer>,
    #[account(
        seeds = [b"identity", identity.identity_hash.as_ref()],
        bump
    )]
    pub identity: Account<'info, state::Identity>,
    #[account(
        seeds = [
            b"personhood_attestation",
            identity.key().as_ref(),
            domain.as_ref(),
            scope.as_ref(),
        ],
        bump
    )]
    pub attestation: Account<'info, state::ScopedPersonhoodAttestation>,
    #[account(
        seeds = [
            b"nullifier",
            domain.as_ref(),
            scope.as_ref(),
            attestation.nullifier.as_ref(),
        ],
        bump
    )]
    pub nullifier_account: Account<'info, state::ScopedNullifier>,
}

#[derive(Accounts)]
pub struct VerifyLegacyPersonhood<'info> {
    #[account(
        seeds = [b"personhood_issuer", issuer_account.issuer.as_ref()],
        bump
    )]
    pub issuer_account: Account<'info, state::PersonhoodIssuer>,
    #[account(
        seeds = [b"identity", identity.identity_hash.as_ref()],
        bump
    )]
    pub identity: Account<'info, state::Identity>,
    #[account(
        seeds = [b"personhood_attestation", identity.key().as_ref()],
        bump
    )]
    pub attestation: Account<'info, state::PersonhoodAttestation>,
    #[account(
        seeds = [b"personhood_nullifier", attestation.nullifier.as_ref()],
        bump
    )]
    pub nullifier_account: Account<'info, state::PersonhoodNullifier>,
}

#[derive(Accounts)]
#[instruction(scope: [u8; 32], expires_at: i64)]
pub struct Introduce<'info> {
    #[account(
        seeds = [b"identity", from_identity.identity_hash.as_ref()],
        bump
    )]
    pub from_identity: Account<'info, state::Identity>,
    #[account(
        seeds = [b"identity", to_identity.identity_hash.as_ref()],
        bump
    )]
    pub to_identity: Account<'info, state::Identity>,
    #[account(mut)]
    pub signer: Signer<'info>,
    #[account(seeds = [b"personhood_parameters"], bump)]
    pub parameters: Account<'info, state::PersonhoodParameters>,
    #[account(
        init_if_needed,
        payer = signer,
        space = 8 + state::RelationshipBudget::INIT_SPACE,
        seeds = [b"relationship_budget", from_identity.key().as_ref()],
        bump
    )]
    pub budget: Account<'info, state::RelationshipBudget>,
    #[account(
        init,
        payer = signer,
        space = 8 + state::RelationshipEdge::INIT_SPACE,
        seeds = [
            b"relationship_edge",
            from_identity.key().as_ref(),
            to_identity.key().as_ref(),
            &[0u8],
            scope.as_ref(),
        ],
        bump
    )]
    pub edge: Account<'info, state::RelationshipEdge>,
    pub system_program: Program<'info, System>,
}

#[derive(Accounts)]
#[instruction(scope: [u8; 32])]
pub struct RejectIntroduction<'info> {
    #[account(
        seeds = [b"identity", from_identity.identity_hash.as_ref()],
        bump
    )]
    pub from_identity: Account<'info, state::Identity>,
    #[account(
        seeds = [b"identity", to_identity.identity_hash.as_ref()],
        bump
    )]
    pub to_identity: Account<'info, state::Identity>,
    #[account(
        mut,
        seeds = [
            b"relationship_edge",
            from_identity.key().as_ref(),
            to_identity.key().as_ref(),
            &[0u8],
            scope.as_ref(),
        ],
        bump
    )]
    pub edge: Account<'info, state::RelationshipEdge>,
    pub signer: Signer<'info>,
}

#[derive(Accounts)]
#[instruction(scope: [u8; 32], claim: Pubkey, expires_at: i64)]
pub struct EndorseClaim<'info> {
    #[account(
        seeds = [b"identity", from_identity.identity_hash.as_ref()],
        bump
    )]
    pub from_identity: Account<'info, state::Identity>,
    #[account(
        seeds = [b"identity", to_identity.identity_hash.as_ref()],
        bump
    )]
    pub to_identity: Account<'info, state::Identity>,
    #[account(mut)]
    pub signer: Signer<'info>,
    #[account(seeds = [b"personhood_parameters"], bump)]
    pub parameters: Account<'info, state::PersonhoodParameters>,
    #[account(
        init_if_needed,
        payer = signer,
        space = 8 + state::RelationshipBudget::INIT_SPACE,
        seeds = [b"relationship_budget", from_identity.key().as_ref()],
        bump
    )]
    pub budget: Account<'info, state::RelationshipBudget>,
    #[account(
        init,
        payer = signer,
        space = 8 + state::RelationshipEdge::INIT_SPACE,
        seeds = [
            b"relationship_edge",
            from_identity.key().as_ref(),
            to_identity.key().as_ref(),
            &[1u8],
            scope.as_ref(),
        ],
        bump
    )]
    pub edge: Account<'info, state::RelationshipEdge>,
    pub system_program: Program<'info, System>,
}

#[derive(Accounts)]
#[instruction(scope: [u8; 32], claim: Pubkey, evidence_manifest: Pubkey, expires_at: i64)]
pub struct VerifyClaimRelationship<'info> {
    #[account(
        seeds = [b"identity", from_identity.identity_hash.as_ref()],
        bump
    )]
    pub from_identity: Account<'info, state::Identity>,
    #[account(
        seeds = [b"identity", to_identity.identity_hash.as_ref()],
        bump
    )]
    pub to_identity: Account<'info, state::Identity>,
    #[account(mut)]
    pub signer: Signer<'info>,
    #[account(seeds = [b"personhood_parameters"], bump)]
    pub parameters: Account<'info, state::PersonhoodParameters>,
    #[account(
        init_if_needed,
        payer = signer,
        space = 8 + state::RelationshipBudget::INIT_SPACE,
        seeds = [b"relationship_budget", from_identity.key().as_ref()],
        bump
    )]
    pub budget: Account<'info, state::RelationshipBudget>,
    #[account(
        init,
        payer = signer,
        space = 8 + state::RelationshipEdge::INIT_SPACE,
        seeds = [
            b"relationship_edge",
            from_identity.key().as_ref(),
            to_identity.key().as_ref(),
            &[2u8],
            scope.as_ref(),
        ],
        bump
    )]
    pub edge: Account<'info, state::RelationshipEdge>,
    pub system_program: Program<'info, System>,
}

#[derive(Accounts)]
#[instruction(action: u8, scope: [u8; 32])]
pub struct RevokeRelationship<'info> {
    #[account(
        seeds = [b"identity", from_identity.identity_hash.as_ref()],
        bump
    )]
    pub from_identity: Account<'info, state::Identity>,
    #[account(
        seeds = [b"identity", to_identity.identity_hash.as_ref()],
        bump
    )]
    pub to_identity: Account<'info, state::Identity>,
    #[account(
        mut,
        seeds = [
            b"relationship_edge",
            from_identity.key().as_ref(),
            to_identity.key().as_ref(),
            &[action],
            scope.as_ref(),
        ],
        bump
    )]
    pub edge: Account<'info, state::RelationshipEdge>,
    pub authority: Signer<'info>,
}

#[derive(Accounts)]
#[instruction(party_b: Pubkey, agreement_hash: [u8; 32], terms_hash: [u8; 32], evidence_hash: [u8; 32], scope_notes: String)]
pub struct CreatePrivateAgreement<'info> {
    #[account(
        init,
        payer = party_a,
        space = 8 + state::PrivateAgreement::INIT_SPACE,
        seeds = [
            b"private_agreement".as_ref(),
            party_a.key().as_ref(),
            party_b.key().as_ref(),
            agreement_hash.as_ref(),
        ],
        bump
    )]
    pub agreement: Account<'info, state::PrivateAgreement>,
    #[account(mut)]
    pub party_a: Signer<'info>,
    /// CHECK: counterparty pubkey; validated in handler.
    pub party_b: UncheckedAccount<'info>,
    pub system_program: Program<'info, System>,
}

#[derive(Accounts)]
pub struct AcceptPrivateAgreement<'info> {
    #[account(
        mut,
        seeds = [
            b"private_agreement".as_ref(),
            agreement.party_a.as_ref(),
            agreement.party_b.as_ref(),
            agreement.agreement_hash.as_ref(),
        ],
        bump
    )]
    pub agreement: Account<'info, state::PrivateAgreement>,
    #[account(mut)]
    pub party_b: Signer<'info>,
}

#[derive(Accounts)]
pub struct RevokePrivateAgreement<'info> {
    #[account(
        mut,
        seeds = [
            b"private_agreement".as_ref(),
            agreement.party_a.as_ref(),
            agreement.party_b.as_ref(),
            agreement.agreement_hash.as_ref(),
        ],
        bump
    )]
    pub agreement: Account<'info, state::PrivateAgreement>,
    pub signer: Signer<'info>,
}

#[derive(Accounts)]
pub struct ExecutePrivateAgreement<'info> {
    #[account(
        mut,
        seeds = [
            b"private_agreement".as_ref(),
            agreement.party_a.as_ref(),
            agreement.party_b.as_ref(),
            agreement.agreement_hash.as_ref(),
        ],
        bump
    )]
    pub agreement: Account<'info, state::PrivateAgreement>,
    #[account(
        constraint = party_a.key() == agreement.party_a @ IdentityError::NotAgreementParty
    )]
    pub party_a: Signer<'info>,
    #[account(
        constraint = party_b.key() == agreement.party_b @ IdentityError::NotAgreementParty
    )]
    pub party_b: Signer<'info>,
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
            "identity-binding: bind_identity (identity_hash -> primary_admin) + add_identity_wallet/revoke_identity_wallet (one person, many wallets)",
            "succession: request/endorse/cancel/claim identity succession",
            "guardianship: request/execute/revoke court-appointed guardianship",
            "institutional-signing: create/add/remove/sign/verify institutional identities + two-party 72 h timelocked member PQ key rotation with append-only rotation records and non-terminal suspension (Q-039)",
            "pq-keyset: request_pq_rotation/cancel_pq_rotation/apply_pq_rotation (timelocked, ADR-030) + migrate_identity_pq",
            "personhood: permissionless issuer registration + admin-curated status, scoped-nullifier attestation/renewal/revocation/verification + legacy reader",
            "mhe: Introduction / Endorsement / Verification relationship edges with epoch caps + expiry + rejection/revocation",
            "private-agreements: create/accept/revoke/execute bilateral private agreements between identity holders (hashes only on-chain)",
            "governance: timelocked personhood admin transfer + bounded MHE parameters",
        ]
    }

    /// Protocol schemas implemented by this SDK. No feature-version suffixes:
    /// a schema is either the current one or explicitly labelled legacy.
    pub fn sdk_schemas() -> &'static [&'static str] {
        &[
            "RFC-006 Cross-Border Identity Bridge",
            "Identity PDA schema",
            "IdentityWalletBinding PDA schema",
            "Succession PDA schema",
            "InstitutionalIdentity PDA schema",
            "InstitutionalSignature PDA schema",
            "MemberPqKey PDA schema",
            "MemberPqKeyRotation PDA schema",
            "PersonhoodRegistry PDA schema",
            "PersonhoodIssuer PDA schema",
            "Legacy PersonhoodAttestation PDA schema",
            "Legacy PersonhoodNullifier PDA schema",
            "ScopedPersonhoodAttestation PDA schema",
            "ScopedNullifier PDA schema",
            "RelationshipEdge PDA schema",
            "RelationshipBudget PDA schema",
            "PersonhoodParameters PDA schema",
            "PersonhoodAdminTransfer PDA schema",
        ]
    }

    /// Direct crate dependencies.
    pub fn sdk_dependencies() -> &'static [(&'static str, &'static str)] {
        &[("anchor-lang", "0.30")]
    }

    /// Security assumptions made by this SDK.
    pub fn sdk_security_assumptions() -> &'static [&'static str] {
        &[
            "Identity PDA is derived from [b\"identity\", identity_hash]; the primary admin is the root authority and delegated wallets act only through live IdentityWalletBinding accounts.",
            "Rotating the primary admin invalidates every older delegated binding (bindings store the admin in force when granted).",
            "Succession requires quorum of validators before claim can execute.",
            "Guardianship revocation requires court order scope and pending revocation.",
            "InstitutionalIdentity requires authority_wallet for member management; actions require threshold signatures.",
            "Personhood attestations require a registered issuer and an identity authority (primary admin or operator binding); scoped nullifier PDAs are domain+scope separated, events/UI redact identifiers, and raw PII/biometrics stay off-chain.",
            "MHE edges are distinct signed actions (Introduction/Endorsement/Verification) with per-epoch caps and expiry; consequences are off-chain capability policy, never protocol-level user bans.",
            "Personhood admin is timelocked (72 h) and parameter-scoped; admin cannot freeze holder identities.",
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
            assert!(!sdk_schemas().is_empty());
            assert!(!sdk_security_assumptions().is_empty());
            assert!(!sdk_upgrade_migration().is_empty());
            for name in sdk_schemas() {
                assert!(!name.is_empty());
            }
            assert!(
                sdk_capabilities()
                    .iter()
                    .any(|c| c.contains("identity-binding"))
            );
            assert!(sdk_schemas().contains(&"RFC-006 Cross-Border Identity Bridge"));
        }
    }
}
