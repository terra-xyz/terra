use anchor_lang::prelude::*;

use crate::TerraError;

// ---------------------------------------------------------------------------
// P0 Claims Board review account
// ---------------------------------------------------------------------------
//
// A claim review is a lightweight, claim-bound approve/reject decision with a
// short human reason. It is separate from the W3C VC / SD-JWT attestation used
// by the task verification pipeline, so the two flows can evolve without
// breaking each other's account layouts.
//
// PDA: ["claim_review", claim, reviewer]
// Owner independence is enforced on-chain: reviewer != claim.submitted_by.
// One review per (claim, reviewer) is guaranteed by the PDA seed. Only
// approvals count toward the claim quorum; rejections are recorded with their
// reason but never increment `claim.attestation_count`.

pub const MAX_REVIEW_REASON_LEN: usize = 128;

pub mod review_decision {
    pub const APPROVE: u8 = 0;
    pub const REJECT: u8 = 1;
    pub const MAX: u8 = REJECT;
}

#[account]
#[derive(InitSpace)]
pub struct ClaimReview {
    /// The claim being reviewed.
    pub claim: Pubkey,
    /// Independent reviewer wallet (signer).
    pub reviewer: Pubkey,
    /// 0 = approve, 1 = reject.
    pub decision: u8,
    /// Short human-readable reason for the decision.
    #[max_len(MAX_REVIEW_REASON_LEN)]
    pub reason: String,
    pub created_at: i64,
}

pub fn submit_claim_review(
    ctx: Context<crate::SubmitClaimReview>,
    decision: u8,
    reason: String,
) -> Result<()> {
    require!(
        decision <= review_decision::MAX,
        TerraError::InvalidReviewDecision
    );
    require!(!reason.trim().is_empty(), TerraError::EmptyReviewReason);
    require!(
        reason.len() <= MAX_REVIEW_REASON_LEN,
        TerraError::ReviewReasonTooLong
    );

    let claim = &mut ctx.accounts.claim;
    require!(
        claim.status == crate::verification::claim::claim_status::SUBMITTED
            || claim.status == crate::verification::claim::claim_status::UNDER_VERIFICATION,
        TerraError::InvalidClaimStatus
    );
    // Owner independence: the claim submitter can never review their own claim.
    require!(
        ctx.accounts.reviewer.key() != claim.submitted_by,
        TerraError::NotAuthorized
    );

    let now = Clock::get()?.unix_timestamp;
    let review = &mut ctx.accounts.review;
    review.claim = claim.key();
    review.reviewer = ctx.accounts.reviewer.key();
    review.decision = decision;
    review.reason = reason.clone();
    review.created_at = now;

    if decision == review_decision::APPROVE {
        claim.attestation_count = claim.attestation_count.saturating_add(1);
        claim.updated_at = now;
        if claim.status == crate::verification::claim::claim_status::SUBMITTED {
            claim.status = crate::verification::claim::claim_status::UNDER_VERIFICATION;
        }
        if claim.attestation_count >= claim.required_attestations {
            claim.status = crate::verification::claim::claim_status::VERIFIED;
            claim.version = claim.version.saturating_add(1);
            emit!(crate::ClaimVerified {
                claim: claim.key(),
                parcel: claim.parcel,
                claim_type: claim.claim_type,
                attestation_count: claim.attestation_count,
                verified_at: now,
            });
        }
    } else {
        claim.updated_at = now;
    }

    emit!(crate::ClaimReviewSubmitted {
        claim: claim.key(),
        review: review.key(),
        reviewer: review.reviewer,
        decision,
        reason,
        attestation_count: claim.attestation_count,
        required: claim.required_attestations,
        status: claim.status,
    });
    Ok(())
}
