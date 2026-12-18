use anchor_lang::prelude::*;

use crate::constants::*;
use crate::errors::IdentityError;
use crate::events::*;
use crate::helpers::{is_identity_authority, require_identity_authority};

/// Compute the current MHE epoch number.
fn current_epoch(now: i64) -> i64 {
    now.div_euclid(PERSONHOOD_EPOCH_SECS)
}

/// Prepare the per-identity budget for the current epoch. Fresh accounts are
/// zeroed by `init_if_needed`; an account from an older epoch resets counters.
fn touch_budget(
    budget: &mut crate::state::RelationshipBudget,
    identity: Pubkey,
    epoch: i64,
    now: i64,
) -> Result<()> {
    if budget.identity == Pubkey::default() {
        budget.identity = identity;
        budget.epoch = epoch;
        budget.introductions = 0;
        budget.endorsements = 0;
        budget.verifications = 0;
        budget.created_at = now;
    } else if budget.epoch != epoch {
        budget.epoch = epoch;
        budget.introductions = 0;
        budget.endorsements = 0;
        budget.verifications = 0;
    }
    Ok(())
}

fn validate_edge_expiry(
    expires_at: i64,
    now: i64,
    params: &crate::state::PersonhoodParameters,
) -> Result<i64> {
    if expires_at == 0 {
        return Ok(now.saturating_add(params.default_relationship_expiry_secs));
    }
    require!(
        expires_at > now && expires_at <= now.saturating_add(params.max_relationship_age_secs),
        IdentityError::InvalidRelationshipExpiry
    );
    Ok(expires_at)
}

fn validate_scope(scope: &[u8; 32]) -> Result<()> {
    require!(
        !scope.iter().all(|b| *b == 0),
        IdentityError::EmptyPersonhoodScope
    );
    Ok(())
}

/// Introduction: "I know this person" (action 0). Distinct from endorsement
/// and verification; cap/epoch + expiry enforced by MHE parameters.
pub fn introduce(ctx: Context<crate::Introduce>, scope: [u8; 32], expires_at: i64) -> Result<()> {
    validate_scope(&scope)?;
    let now = Clock::get()?.unix_timestamp;
    let from_key = ctx.accounts.from_identity.key();
    let to_key = ctx.accounts.to_identity.key();
    require!(from_key != to_key, IdentityError::SelfRelationshipEdge);
    require_identity_authority(
        &from_key,
        &ctx.accounts.from_identity,
        &ctx.accounts.signer.key(),
        wallet_role::OPERATOR,
        ctx.remaining_accounts,
        now,
    )?;
    let expires_at = validate_edge_expiry(expires_at, now, &ctx.accounts.parameters)?;
    let epoch = current_epoch(now);
    let budget = &mut ctx.accounts.budget;
    touch_budget(budget, from_key, epoch, now)?;
    require!(
        budget.introductions < ctx.accounts.parameters.max_introductions_per_epoch,
        IdentityError::RelationshipCapReached
    );
    budget.introductions = budget.introductions.saturating_add(1);

    let edge = &mut ctx.accounts.edge;
    edge.from_identity = from_key;
    edge.to_identity = to_key;
    edge.action = relationship_action::INTRODUCTION;
    edge.scope = scope;
    edge.claim = Pubkey::default();
    edge.evidence_manifest = Pubkey::default();
    edge.created_at = now;
    edge.expires_at = expires_at;
    edge.revoked_at = 0;
    emit!(RelationshipIntroduced {
        edge: edge.key(),
        from_identity: from_key,
        to_identity: to_key,
        scope,
        expires_at,
    });
    Ok(())
}

/// Target identity rejects an introduction (right of the introduced person).
pub fn reject_introduction(
    ctx: Context<crate::RejectIntroduction>,
    _scope: [u8; 32],
) -> Result<()> {
    let now = Clock::get()?.unix_timestamp;
    let edge = &mut ctx.accounts.edge;
    require!(
        edge.action == relationship_action::INTRODUCTION,
        IdentityError::InvalidRelationshipAction
    );
    require_identity_authority(
        &ctx.accounts.to_identity.key(),
        &ctx.accounts.to_identity,
        &ctx.accounts.signer.key(),
        wallet_role::OPERATOR,
        ctx.remaining_accounts,
        now,
    )
    .map_err(|_| error!(IdentityError::NotRelationshipParty))?;
    require!(edge.revoked_at == 0, IdentityError::RelationshipRevoked);
    edge.revoked_at = now;
    emit!(IntroductionRejected {
        edge: edge.key(),
        from_identity: edge.from_identity,
        to_identity: edge.to_identity,
        rejected_by: ctx.accounts.signer.key(),
        rejected_at: now,
    });
    Ok(())
}

/// Claim-scoped endorsement: "I support claim X about this person/entity".
pub fn endorse_claim(
    ctx: Context<crate::EndorseClaim>,
    scope: [u8; 32],
    claim: Pubkey,
    expires_at: i64,
) -> Result<()> {
    validate_scope(&scope)?;
    require!(
        claim != Pubkey::default(),
        IdentityError::InvalidRelationshipClaim
    );
    let now = Clock::get()?.unix_timestamp;
    let from_key = ctx.accounts.from_identity.key();
    let to_key = ctx.accounts.to_identity.key();
    require!(from_key != to_key, IdentityError::SelfRelationshipEdge);
    require_identity_authority(
        &from_key,
        &ctx.accounts.from_identity,
        &ctx.accounts.signer.key(),
        wallet_role::OPERATOR,
        ctx.remaining_accounts,
        now,
    )?;
    let expires_at = validate_edge_expiry(expires_at, now, &ctx.accounts.parameters)?;
    let epoch = current_epoch(now);
    let budget = &mut ctx.accounts.budget;
    touch_budget(budget, from_key, epoch, now)?;
    require!(
        budget.endorsements < ctx.accounts.parameters.max_endorsements_per_epoch,
        IdentityError::RelationshipCapReached
    );
    budget.endorsements = budget.endorsements.saturating_add(1);

    let edge = &mut ctx.accounts.edge;
    edge.from_identity = from_key;
    edge.to_identity = to_key;
    edge.action = relationship_action::ENDORSEMENT;
    edge.scope = scope;
    edge.claim = claim;
    edge.evidence_manifest = Pubkey::default();
    edge.created_at = now;
    edge.expires_at = expires_at;
    edge.revoked_at = 0;
    emit!(ClaimEndorsed {
        edge: edge.key(),
        from_identity: from_key,
        to_identity: to_key,
        claim,
        scope,
        expires_at,
    });
    Ok(())
}

/// Evidence-linked verification: "I checked claim X against EvidenceManifest Y".
pub fn verify_claim(
    ctx: Context<crate::VerifyClaimRelationship>,
    scope: [u8; 32],
    claim: Pubkey,
    evidence_manifest: Pubkey,
    expires_at: i64,
) -> Result<()> {
    validate_scope(&scope)?;
    require!(
        claim != Pubkey::default(),
        IdentityError::InvalidRelationshipClaim
    );
    require!(
        evidence_manifest != Pubkey::default(),
        IdentityError::InvalidRelationshipEvidence
    );
    let now = Clock::get()?.unix_timestamp;
    let from_key = ctx.accounts.from_identity.key();
    let to_key = ctx.accounts.to_identity.key();
    require!(from_key != to_key, IdentityError::SelfRelationshipEdge);
    require_identity_authority(
        &from_key,
        &ctx.accounts.from_identity,
        &ctx.accounts.signer.key(),
        wallet_role::OPERATOR,
        ctx.remaining_accounts,
        now,
    )?;
    let expires_at = validate_edge_expiry(expires_at, now, &ctx.accounts.parameters)?;
    let epoch = current_epoch(now);
    let budget = &mut ctx.accounts.budget;
    touch_budget(budget, from_key, epoch, now)?;
    require!(
        budget.verifications < ctx.accounts.parameters.max_verifications_per_epoch,
        IdentityError::RelationshipCapReached
    );
    budget.verifications = budget.verifications.saturating_add(1);

    let edge = &mut ctx.accounts.edge;
    edge.from_identity = from_key;
    edge.to_identity = to_key;
    edge.action = relationship_action::VERIFICATION;
    edge.scope = scope;
    edge.claim = claim;
    edge.evidence_manifest = evidence_manifest;
    edge.created_at = now;
    edge.expires_at = expires_at;
    edge.revoked_at = 0;
    emit!(ClaimVerificationRecorded {
        edge: edge.key(),
        from_identity: from_key,
        to_identity: to_key,
        claim,
        evidence_manifest,
        scope,
        expires_at,
    });
    Ok(())
}

/// Revoke/reject any MHE relationship edge (either party may revoke).
pub fn revoke_relationship(
    ctx: Context<crate::RevokeRelationship>,
    action: u8,
    scope: [u8; 32],
) -> Result<()> {
    require!(
        action <= relationship_action::MAX,
        IdentityError::InvalidRelationshipAction
    );
    validate_scope(&scope)?;
    let edge = &mut ctx.accounts.edge;
    require!(
        edge.action == action,
        IdentityError::InvalidRelationshipAction
    );
    let now = Clock::get()?.unix_timestamp;
    let authority = ctx.accounts.authority.key();
    let from_key = ctx.accounts.from_identity.key();
    let to_key = ctx.accounts.to_identity.key();
    require!(
        is_identity_authority(
            &from_key,
            &ctx.accounts.from_identity,
            &authority,
            wallet_role::OPERATOR,
            ctx.remaining_accounts,
            now,
        ) || is_identity_authority(
            &to_key,
            &ctx.accounts.to_identity,
            &authority,
            wallet_role::OPERATOR,
            ctx.remaining_accounts,
            now,
        ),
        IdentityError::NotRelationshipParty
    );
    require!(edge.revoked_at == 0, IdentityError::RelationshipRevoked);
    edge.revoked_at = now;
    emit!(RelationshipRevoked {
        edge: edge.key(),
        from_identity: edge.from_identity,
        to_identity: edge.to_identity,
        action,
        revoked_by: authority,
        revoked_at: now,
    });
    Ok(())
}

/// Pure helper for off-chain/unit tests: is an edge active at `now`?
pub fn relationship_is_active(edge: &crate::state::RelationshipEdge, now: i64) -> bool {
    edge.revoked_at == 0 && (edge.expires_at == 0 || edge.expires_at > now)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn mhe_epoch_math_is_stable() {
        assert_eq!(current_epoch(0), 0);
        assert_eq!(current_epoch(PERSONHOOD_EPOCH_SECS - 1), 0);
        assert_eq!(current_epoch(PERSONHOOD_EPOCH_SECS), 1);
        assert_eq!(PERSONHOOD_EPOCH_SECS, 30 * 24 * 3600);
    }
}
