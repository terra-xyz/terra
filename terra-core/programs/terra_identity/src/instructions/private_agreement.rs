use anchor_lang::prelude::*;

use crate::constants::*;
use crate::errors::IdentityError;
use crate::events::*;

/// Propose a private bilateral agreement. party_a (the signer) proposes terms
/// to party_b. Only hashes are stored on-chain; terms and evidence live
/// off-chain.
#[allow(clippy::too_many_arguments)]
pub fn create_private_agreement(
    ctx: Context<crate::CreatePrivateAgreement>,
    party_b: Pubkey,
    agreement_hash: [u8; 32],
    terms_hash: [u8; 32],
    evidence_hash: [u8; 32],
    scope_notes: String,
) -> Result<()> {
    require!(
        !agreement_hash.iter().all(|b| *b == 0),
        IdentityError::EmptyAgreementHash
    );
    require!(
        party_b != ctx.accounts.party_a.key(),
        IdentityError::PartiesMustDiffer
    );
    require!(
        scope_notes.len() <= MAX_PRIVATE_AGREEMENT_NOTES_LEN,
        IdentityError::AgreementNotesTooLong
    );

    let now = Clock::get()?.unix_timestamp;
    let agreement = &mut ctx.accounts.agreement;
    agreement.party_a = ctx.accounts.party_a.key();
    agreement.party_b = party_b;
    agreement.agreement_hash = agreement_hash;
    agreement.status = private_agreement_status::PROPOSED;
    agreement.terms_hash = terms_hash;
    agreement.evidence_hash = evidence_hash;
    agreement.created_at = now;
    agreement.accepted_at = 0;
    agreement.revoked_at = 0;
    agreement.executed_at = 0;
    agreement.scope_notes = scope_notes;

    emit!(PrivateAgreementCreated {
        agreement: agreement.key(),
        party_a: agreement.party_a,
        party_b: agreement.party_b,
        agreement_hash,
        created_at: now,
    });
    Ok(())
}

/// Accept a proposed private agreement. Only party_b may accept.
pub fn accept_private_agreement(ctx: Context<crate::AcceptPrivateAgreement>) -> Result<()> {
    let agreement = &ctx.accounts.agreement;
    require!(
        agreement.status == private_agreement_status::PROPOSED,
        IdentityError::AgreementAlreadyFinalized
    );
    require!(
        ctx.accounts.party_b.key() == agreement.party_b,
        IdentityError::NotCounterparty
    );

    let now = Clock::get()?.unix_timestamp;
    let agreement = &mut ctx.accounts.agreement;
    agreement.status = private_agreement_status::ACCEPTED;
    agreement.accepted_at = now;

    emit!(PrivateAgreementAccepted {
        agreement: agreement.key(),
        party_a: agreement.party_a,
        party_b: agreement.party_b,
        accepted_at: now,
    });
    Ok(())
}

/// Revoke a private agreement. Either party may revoke before acceptance.
pub fn revoke_private_agreement(ctx: Context<crate::RevokePrivateAgreement>) -> Result<()> {
    let agreement = &ctx.accounts.agreement;
    require!(
        agreement.status == private_agreement_status::PROPOSED,
        IdentityError::AgreementAlreadyFinalized
    );
    require!(
        ctx.accounts.signer.key() == agreement.party_a
            || ctx.accounts.signer.key() == agreement.party_b,
        IdentityError::NotAgreementParty
    );

    let now = Clock::get()?.unix_timestamp;
    let agreement = &mut ctx.accounts.agreement;
    agreement.status = private_agreement_status::REVOKED;
    agreement.revoked_at = now;

    emit!(PrivateAgreementRevoked {
        agreement: agreement.key(),
        party_a: agreement.party_a,
        party_b: agreement.party_b,
        revoked_by: ctx.accounts.signer.key(),
        revoked_at: now,
    });
    Ok(())
}

/// Execute a private agreement. Both parties must sign; agreement must be
/// accepted first.
pub fn execute_private_agreement(ctx: Context<crate::ExecutePrivateAgreement>) -> Result<()> {
    let agreement = &ctx.accounts.agreement;
    require!(
        agreement.status == private_agreement_status::ACCEPTED,
        IdentityError::AgreementNotAccepted
    );
    // Both parties must have signed this transaction. The account
    // constraints already bind each signer to its agreement field; keep the
    // explicit check so both signatures are always required.
    require!(
        ctx.accounts.party_a.key() == agreement.party_a
            && ctx.accounts.party_b.key() == agreement.party_b,
        IdentityError::BothPartiesMustSign
    );

    let now = Clock::get()?.unix_timestamp;
    let agreement = &mut ctx.accounts.agreement;
    agreement.status = private_agreement_status::EXECUTED;
    agreement.executed_at = now;

    emit!(PrivateAgreementExecuted {
        agreement: agreement.key(),
        party_a: agreement.party_a,
        party_b: agreement.party_b,
        executed_at: now,
    });
    Ok(())
}
