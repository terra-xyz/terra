use anchor_lang::prelude::*;

use crate::TerraError;

// ---------------------------------------------------------------------------
// Validator reputation status
// ---------------------------------------------------------------------------

pub mod validator_status {
    pub const ACTIVE: u8 = 0;
    pub const JAILED: u8 = 1;
    pub const SLASHED: u8 = 2;
    pub const MAX: u8 = SLASHED;
}

/// Maximum reputation score (basis points, 10000 = perfect).
pub const MAX_REPUTATION: u16 = 10_000;

/// Jail duration for misconduct (7 days).
pub const JAIL_DURATION_SECS: i64 = 7 * 24 * 3600;

// ---------------------------------------------------------------------------
// ValidatorReputation account
// ---------------------------------------------------------------------------

/// Tracks an individual validator's reputation and performance metrics.
///
/// PDA: `["validator_reputation", validator]`
#[account]
#[derive(InitSpace)]
pub struct ValidatorReputation {
    /// The validator's pubkey.
    pub validator: Pubkey,
    /// Current status (ACTIVE, JAILED, SLASHED).
    pub status: u8,
    /// Total attestations submitted.
    pub total_attestations: u64,
    /// Attestations that were confirmed by quorum.
    pub confirmed_attestations: u64,
    /// Attestations that were disputed/challenged.
    pub disputed_attestations: u64,
    /// Reputation score in basis points (0 = slashed, 10000 = perfect).
    pub reputation_score: u16,
    /// Timestamp when the validator was jailed (0 if not jailed).
    pub jailed_until: i64,
    /// Total number of successful challenges against this validator.
    pub challenges_received: u8,
    /// Total number of challenges raised by this validator.
    pub challenges_raised: u8,
    pub created_at: i64,
    pub updated_at: i64,
}

impl ValidatorReputation {
    /// Compute reputation score based on performance.
    /// Formula: confirmed / total * MAX_REPUTATION, with penalties for disputes.
    pub fn compute_reputation(&self) -> u16 {
        if self.total_attestations == 0 {
            return MAX_REPUTATION; // new validators start at perfect
        }
        // Compute in u128 so large u64 counters are not truncated.
        let total = self.total_attestations as u128;
        let confirmed = self.confirmed_attestations as u128;
        let base =
            ((confirmed * MAX_REPUTATION as u128) / total).min(MAX_REPUTATION as u128) as u16;
        // Penalty: each dispute costs 500 bps (5%), floor at 0.
        let penalty = ((self.disputed_attestations as u128) * 500).min(base as u128) as u16;
        base.saturating_sub(penalty)
    }
}

// ---------------------------------------------------------------------------
// Instruction handlers
// ---------------------------------------------------------------------------

/// Initialize reputation tracking for a validator. Called automatically
/// when a validator is first added to the registry, or can be called
/// explicitly.
pub fn initialize_validator_reputation(
    ctx: Context<crate::InitializeValidatorReputation>,
) -> Result<()> {
    let now = Clock::get()?.unix_timestamp;
    let rep = &mut ctx.accounts.reputation;
    rep.validator = ctx.accounts.validator.key();
    rep.status = validator_status::ACTIVE;
    rep.total_attestations = 0;
    rep.confirmed_attestations = 0;
    rep.disputed_attestations = 0;
    rep.reputation_score = MAX_REPUTATION;
    rep.jailed_until = 0;
    rep.challenges_received = 0;
    rep.challenges_raised = 0;
    rep.created_at = now;
    rep.updated_at = now;

    emit!(crate::ValidatorReputationInitialized {
        validator: rep.validator,
        initialized_at: now,
    });
    Ok(())
}

/// Record an attestation outcome for a validator. Called after a claim
/// is verified or rejected to update the validator's reputation.
pub fn record_attestation_outcome(
    ctx: Context<crate::RecordAttestationOutcome>,
    confirmed: bool,
) -> Result<()> {
    let rep = &mut ctx.accounts.reputation;
    require!(
        rep.status == validator_status::ACTIVE,
        TerraError::ValidatorNotActive
    );

    rep.total_attestations = rep.total_attestations.saturating_add(1);
    if confirmed {
        rep.confirmed_attestations = rep.confirmed_attestations.saturating_add(1);
    } else {
        rep.disputed_attestations = rep.disputed_attestations.saturating_add(1);
    }
    rep.reputation_score = rep.compute_reputation();
    rep.updated_at = Clock::get()?.unix_timestamp;

    // Auto-jail if reputation drops below 2000 bps (20%).
    if rep.reputation_score < 2000 {
        rep.status = validator_status::JAILED;
        rep.jailed_until = Clock::get()?
            .unix_timestamp
            .saturating_add(JAIL_DURATION_SECS);

        emit!(crate::ValidatorJailed {
            validator: rep.validator,
            reputation_score: rep.reputation_score,
            jailed_until: rep.jailed_until,
        });
    }

    Ok(())
}

/// Jail a validator for misconduct. Only callable through dispute resolution
/// or by the registry admin.
/// Slash a validator's reputation. Called through dispute resolution.
pub fn slash_validator(ctx: Context<crate::SlashValidator>, reputation_penalty: u16) -> Result<()> {
    let rep = &mut ctx.accounts.reputation;
    require!(
        rep.status == validator_status::ACTIVE,
        TerraError::ValidatorNotActive
    );

    let new_score = rep.reputation_score.saturating_sub(reputation_penalty);
    rep.reputation_score = new_score;
    rep.updated_at = Clock::get()?.unix_timestamp;

    if new_score == 0 {
        rep.status = validator_status::SLASHED;

        emit!(crate::ReputationSlashed {
            validator: rep.validator,
            reputation_score: 0,
            slashed_at: rep.updated_at,
        });
    } else if new_score < 2000 {
        rep.status = validator_status::JAILED;
        rep.jailed_until = Clock::get()?
            .unix_timestamp
            .saturating_add(JAIL_DURATION_SECS);

        emit!(crate::ValidatorJailed {
            validator: rep.validator,
            reputation_score: new_score,
            jailed_until: rep.jailed_until,
        });
    }

    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    fn reputation(
        total_attestations: u64,
        confirmed_attestations: u64,
        disputed_attestations: u64,
    ) -> ValidatorReputation {
        ValidatorReputation {
            validator: Pubkey::default(),
            status: validator_status::ACTIVE,
            total_attestations,
            confirmed_attestations,
            disputed_attestations,
            reputation_score: MAX_REPUTATION,
            jailed_until: 0,
            challenges_received: 0,
            challenges_raised: 0,
            created_at: 0,
            updated_at: 0,
        }
    }

    #[test]
    fn compute_reputation_applies_confirmation_ratio_and_dispute_penalty() {
        assert_eq!(reputation(0, 0, 0).compute_reputation(), MAX_REPUTATION);
        assert_eq!(reputation(100, 100, 0).compute_reputation(), 10_000);
        assert_eq!(reputation(100, 50, 2).compute_reputation(), 4_000);
        assert_eq!(reputation(100, 50, 1_000).compute_reputation(), 0);
    }

    #[test]
    fn compute_reputation_does_not_truncate_large_counters() {
        assert_eq!(reputation(70_000, 35_000, 0).compute_reputation(), 5_000);
        assert_eq!(
            reputation(1 << 40, 1 << 39, 1 << 30).compute_reputation(),
            0
        );
    }
}
