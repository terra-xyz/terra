use crate::Identity;
use anchor_lang::prelude::*;

/// Deserialize an Identity account from an UncheckedAccount.
/// The identity account must be owned by the terra_identity program — the
/// callers' `/// CHECK:` comments promise this; enforce it so a foreign
/// program cannot forge `Identity { owner, recovery }` (F6).
pub fn deserialize_identity(info: &UncheckedAccount<'_>) -> Result<Identity> {
    require_keys_eq!(
        *info.owner,
        terra_identity::ID,
        super::TerraError::IdentityMismatch
    );
    let data = info.try_borrow_data()?;
    // The identity account is created by the terra_identity program which uses
    // the #[account] macro, adding an 8-byte Anchor discriminator prefix. Skip
    // it when deserializing with plain AnchorDeserialize (borsh).
    let discriminated = data.len() >= 8;
    let slice = if discriminated { &data[8..] } else { &data };
    Identity::try_from_slice(slice).map_err(|_| error!(super::TerraError::IdentityMismatch))
}

pub const MAX_SHARD_HOLDERS: usize = 8;
pub const MAX_STORAGE_URIS: usize = 4;
pub const PING_INTERVAL_SECS: i64 = 7 * 24 * 3600;
/// Reserved for keeper-driven auto-rotation governance (not yet wired:
/// rotation today is manual via initiate_shard_rotation; see roadmap).
pub const MISSED_PINGS_BEFORE_ROTATION: u8 = 3;
pub const ROTATION_TIMELOCK_SECS: i64 = 7 * 24 * 3600;
pub const EMERGENCY_RECOVERY_FRACTION_BPS: u16 = 7500;
/// Maximum seconds into the future an access expiry may be set (24 hours).
pub const MAX_ACCESS_EXPIRY_SECS: i64 = 24 * 3600;

pub mod vault_algorithm {
    /// Legacy `AES-256-GCM` ciphertext (existing rows only).
    pub const AES_256_GCM: u8 = 0;
    /// Hybrid `X25519MLKEM768` → HKDF → `AES-256-GCM-SIV` (ADR-030 Phase 4).
    pub const X25519_MLKEM768: u8 = 8;
    /// Transitional ML-KEM-768 confidential envelope.
    pub const ML_KEM_768: u8 = 9;

    /// Algorithms a new vault or rotation may register. New writes should use
    /// [`X25519_MLKEM768`]; the other ids exist for legacy/transitional rows.
    pub const fn is_supported(algorithm_id: u8) -> bool {
        matches!(algorithm_id, AES_256_GCM | X25519_MLKEM768 | ML_KEM_768)
    }
}

pub mod rotation_status {
    pub const PENDING: u8 = 0;
    pub const EXECUTED: u8 = 1;
    pub const CANCELLED: u8 = 2;
}

#[account]
#[derive(InitSpace)]
pub struct VaultRecord {
    pub subject: Pubkey,
    #[max_len(128)]
    pub ciphertext_cid: String,
    pub ciphertext_hash: [u8; 32],
    pub algorithm_id: u8,
    #[max_len(4, 128)]
    pub storage_uris: Vec<String>,
    #[max_len(8)]
    pub shard_holders: Vec<Pubkey>,
    pub threshold: u8,
    pub version: u32,
    pub last_ping_at: i64,
    pub created_at: i64,
}

#[account]
#[derive(InitSpace)]
pub struct VaultShardRotation {
    pub vault: Pubkey,
    pub old_ciphertext_hash: [u8; 32],
    pub new_ciphertext_hash: [u8; 32],
    #[max_len(8)]
    pub new_shard_holders: Vec<Pubkey>,
    pub new_threshold: u8,
    /// Algorithm registered when the rotation executes; `0` means keep the
    /// vault's current algorithm. `8` upgrades an existing classical vault to
    /// the hybrid `X25519MLKEM768` envelope (ADR-030 Phase 4).
    pub new_algorithm_id: u8,
    pub initiated_by: Pubkey,
    #[max_len(8)]
    pub endorsements: Vec<Pubkey>,
    pub required_endorsements: u8,
    pub initiated_at: i64,
    pub effective_at: i64,
    pub status: u8,
}

/// Create a new vault for a subject's sensitive personal data.
///
/// Guards:
/// - ciphertext_hash must not be all zeros
/// - ciphertext_cid must not be empty
/// - algorithm_id must be supported
/// - storage_uris length <= MAX_STORAGE_URIS
/// - shard_holders length in [1, MAX_SHARD_HOLDERS]
/// - threshold in [1, shard_holders.len()]
/// - authority must be the identity owner or recovery wallet
pub fn create_vault(
    ctx: Context<super::CreateVault>,
    ciphertext_cid: String,
    ciphertext_hash: [u8; 32],
    algorithm_id: u8,
    storage_uris: Vec<String>,
    shard_holders: Vec<Pubkey>,
    threshold: u8,
) -> Result<()> {
    require!(
        ciphertext_hash != [0u8; 32],
        super::TerraError::CiphertextHashRequired
    );
    require!(!ciphertext_cid.is_empty(), super::TerraError::CidRequired);
    require!(
        vault_algorithm::is_supported(algorithm_id),
        super::TerraError::AlgorithmNotSupported
    );
    require!(
        storage_uris.len() <= MAX_STORAGE_URIS,
        super::TerraError::TooManyStorageUris
    );
    require!(
        !shard_holders.is_empty() && shard_holders.len() <= MAX_SHARD_HOLDERS,
        super::TerraError::TooManyShardHolders
    );
    require!(
        threshold >= 2 && (threshold as usize) <= shard_holders.len(),
        super::TerraError::ThresholdExceedsHolders
    );

    let clock = Clock::get()?;
    let authority_key = ctx.accounts.authority.key();
    let subject_identity = deserialize_identity(&ctx.accounts.subject)?;
    let authorized = authority_key == subject_identity.recovery
        || terra_identity::helpers::is_identity_authority(
            &ctx.accounts.subject.key(),
            &subject_identity,
            &authority_key,
            terra_identity::constants::wallet_role::OPERATOR,
            ctx.remaining_accounts,
            clock.unix_timestamp,
        );
    require!(authorized, super::TerraError::NotAuthorizedToCreate);
    let vault = &mut ctx.accounts.vault_record;
    vault.subject = ctx.accounts.subject.key();
    vault.ciphertext_cid = ciphertext_cid;
    vault.ciphertext_hash = ciphertext_hash;
    vault.algorithm_id = algorithm_id;
    vault.storage_uris = storage_uris;
    vault.shard_holders = shard_holders;
    vault.threshold = threshold;
    vault.version = 0;
    vault.last_ping_at = clock.unix_timestamp;
    vault.created_at = clock.unix_timestamp;

    emit!(super::VaultCreated {
        subject: vault.subject,
        vault: vault.key(),
        ciphertext_hash: vault.ciphertext_hash,
        algorithm_id: vault.algorithm_id,
        threshold: vault.threshold,
        holder_count: vault.shard_holders.len() as u8,
    });

    Ok(())
}

/// Authorize temporary access to the vault's encrypted data.
///
/// The grant itself is ephemeral and recorded as an event; durable audit
/// lives in the API mirror (`vault_access_logs`). Callers needing durable
/// on-chain proof must also anchor via a document attestation.
///
/// Guards:
/// - subject must match the vault's subject
/// - authority must be one of the shard holders
/// - at least `threshold` signers in `remaining_accounts` must be in `shard_holders`
/// - expiry must be in the future and within 24 hours
/// - off_chain_nonce must not be all zeros
pub fn authorize_vault_access(
    ctx: Context<super::AuthorizeVaultAccess>,
    purpose: String,
    expiry: i64,
    off_chain_nonce: [u8; 32],
) -> Result<()> {
    let clock = Clock::get()?;
    let vault = &ctx.accounts.vault_record;
    require!(
        vault.subject == ctx.accounts.subject.key(),
        super::TerraError::IdentityMismatch
    );
    require!(
        vault.shard_holders.contains(&ctx.accounts.authority.key()),
        super::TerraError::NotShardHolder
    );
    require!(
        expiry > clock.unix_timestamp,
        super::TerraError::ExpiryInPast
    );
    require!(
        expiry <= clock.unix_timestamp + MAX_ACCESS_EXPIRY_SECS,
        super::TerraError::ExpiryTooFar
    );
    require!(
        off_chain_nonce != [0u8; 32],
        super::TerraError::NonceRequired
    );

    // Count actual signer validators via remaining_accounts (deduplicated).
    let signers = super::quorum::verify_quorum_signers(
        ctx.remaining_accounts,
        &vault.shard_holders,
        vault.threshold,
        None,
    )?;
    let _present = signers.len() as u8;

    emit!(super::VaultAccessAuthorized {
        subject: ctx.accounts.subject.key(),
        vault: vault.key(),
        purpose,
        validators: signers,
        off_chain_nonce,
        expiry,
        block_time: clock.unix_timestamp,
    });

    Ok(())
}

/// Initiate a shard rotation ceremony. Creates a time-locked rotation record.
///
/// Guards:
/// - initiator must be one of the current shard holders
/// - no pending rotation may already exist for this vault
/// - new_ciphertext_hash must not be all zeros
/// - new_shard_holders must be non-empty and within limit
/// - new_threshold must be <= new_shard_holders.len()
/// - new_algorithm_id must be `0` (keep current) or a supported id (`8` to
///   upgrade to the hybrid `X25519MLKEM768` envelope)
pub fn initiate_shard_rotation(
    ctx: Context<super::InitiateShardRotation>,
    new_ciphertext_hash: [u8; 32],
    new_shard_holders: Vec<Pubkey>,
    new_threshold: u8,
    new_algorithm_id: u8,
) -> Result<()> {
    require!(
        new_ciphertext_hash != [0u8; 32],
        super::TerraError::CiphertextHashRequired
    );
    require!(
        !new_shard_holders.is_empty() && new_shard_holders.len() <= MAX_SHARD_HOLDERS,
        super::TerraError::TooManyShardHolders
    );
    require!(
        new_threshold >= 2 && (new_threshold as usize) <= new_shard_holders.len(),
        super::TerraError::NewThresholdExceedsHolders
    );
    // `0` is the rotation sentinel for "keep the current algorithm"; other ids
    // must be registered (legacy AES-256-GCM downgrades are not expressible).
    require!(
        new_algorithm_id == 0 || vault_algorithm::is_supported(new_algorithm_id),
        super::TerraError::AlgorithmNotSupported
    );
    require!(
        ctx.accounts
            .vault_record
            .shard_holders
            .contains(&ctx.accounts.initiator.key()),
        super::TerraError::NotActiveValidator
    );

    let vault_key = ctx.accounts.vault_record.key();
    let clock = Clock::get()?;
    let n = ctx.accounts.vault_record.shard_holders.len() as u8;
    let required = (n * 2).div_ceil(3);

    let rotation = &mut ctx.accounts.rotation;
    rotation.vault = vault_key;
    rotation.old_ciphertext_hash = ctx.accounts.vault_record.ciphertext_hash;
    rotation.new_ciphertext_hash = new_ciphertext_hash;
    rotation.new_shard_holders = new_shard_holders;
    rotation.new_threshold = new_threshold;
    rotation.new_algorithm_id = new_algorithm_id;
    rotation.initiated_by = ctx.accounts.initiator.key();
    rotation.endorsements = Vec::new();
    rotation.required_endorsements = required;
    rotation.initiated_at = clock.unix_timestamp;
    rotation.effective_at = clock.unix_timestamp + ROTATION_TIMELOCK_SECS;
    rotation.status = rotation_status::PENDING;

    emit!(super::ShardRotationInitiated {
        vault: vault_key,
        old_ciphertext_hash: rotation.old_ciphertext_hash,
        new_ciphertext_hash: rotation.new_ciphertext_hash,
        new_algorithm_id: rotation.new_algorithm_id,
        initiated_by: rotation.initiated_by,
        effective_at: rotation.effective_at,
    });

    Ok(())
}

/// Endorse a pending shard rotation.
///
/// Guards:
/// - rotation must be pending
/// - validator must be one of the current shard holders
/// - validator must not be the initiator (initiator auto-endorsed)
/// - validator must not have already endorsed
pub fn endorse_shard_rotation(ctx: Context<super::EndorseShardRotation>) -> Result<()> {
    let rotation = &mut ctx.accounts.rotation;
    require!(
        rotation.status == rotation_status::PENDING,
        super::TerraError::RotationAlreadyFinalized
    );
    // C-1: bind the rotation to the vault it claims so an attacker cannot
    // supply a different vault_record to satisfy the shard-holder check.
    require!(
        rotation.vault == ctx.accounts.vault_record.key(),
        super::TerraError::VaultMismatch
    );
    let validator_key = ctx.accounts.validator.key();
    require!(
        ctx.accounts
            .vault_record
            .shard_holders
            .contains(&validator_key),
        super::TerraError::NotActiveValidator
    );
    require!(
        validator_key != rotation.initiated_by,
        super::TerraError::SelfEndorsementNotAllowed
    );
    require!(
        !rotation.endorsements.contains(&validator_key),
        super::TerraError::AlreadyEndorsedRotation
    );
    // Self-dealing check: validator must not be the vault subject's primary admin.
    let subject_identity = deserialize_identity(&ctx.accounts.subject)?;
    require!(
        validator_key != subject_identity.primary_admin,
        super::TerraError::ValidatorOwnsAsset
    );

    rotation.endorsements.push(validator_key);

    emit!(super::RotationEndorsed {
        vault: rotation.vault,
        new_ciphertext_hash: rotation.new_ciphertext_hash,
        validator: validator_key,
        endorsements_count: rotation.endorsements.len() as u8,
        required: rotation.required_endorsements,
    });

    Ok(())
}

/// Execute a shard rotation after the time lock and quorum are met.
///
/// Guards:
/// - rotation must be pending
/// - time lock must have elapsed
/// - endorsements must meet quorum (ceil(2n/3))
///
/// Effects:
/// - vault ciphertext_hash, shard_holders, threshold updated
/// - algorithm upgraded when the rotation requested a non-zero id
/// - vault version bumped
/// - rotation account closed (lamports returned to initiator)
pub fn execute_shard_rotation(ctx: Context<super::ExecuteShardRotation>) -> Result<()> {
    let rotation = &ctx.accounts.rotation;
    require!(
        rotation.status == rotation_status::PENDING,
        super::TerraError::RotationAlreadyFinalized
    );
    let clock = Clock::get()?;
    require!(
        clock.unix_timestamp >= rotation.effective_at,
        super::TerraError::RotationNotYetEffective
    );
    require!(
        rotation.endorsements.len() as u8 >= rotation.required_endorsements,
        super::TerraError::QuorumNotMetForRotation
    );
    // C-1: every recorded endorser must be a current shard holder of the
    // vault at execution time, so stale/injected endorsements cannot count.
    for endorser in &rotation.endorsements {
        require!(
            ctx.accounts.vault_record.shard_holders.contains(endorser),
            super::TerraError::NotActiveValidator
        );
    }

    let vault = &mut ctx.accounts.vault_record;
    vault.ciphertext_hash = rotation.new_ciphertext_hash;
    vault.shard_holders = rotation.new_shard_holders.clone();
    vault.threshold = rotation.new_threshold;
    if rotation.new_algorithm_id != 0 {
        vault.algorithm_id = rotation.new_algorithm_id;
    }
    vault.version = vault.version.saturating_add(1);

    emit!(super::ShardRotationExecuted {
        vault: vault.key(),
        new_ciphertext_hash: vault.ciphertext_hash,
        new_version: vault.version,
        new_threshold: vault.threshold,
        new_algorithm_id: vault.algorithm_id,
    });

    // Rotation account is closed by the `close = initiator` constraint.
    Ok(())
}

/// Cancel a pending shard rotation.
///
/// Guards:
/// - rotation must be pending
/// - canceller must be the registry admin (identity owner/recovery) or the
///   original initiator
pub fn cancel_shard_rotation(ctx: Context<super::CancelShardRotation>) -> Result<()> {
    let rotation = &ctx.accounts.rotation;
    require!(
        rotation.status == rotation_status::PENDING,
        super::TerraError::RotationAlreadyFinalized
    );

    let canceller_key = ctx.accounts.canceller.key();
    // Deserialize the subject identity and check against primary_admin/recovery
    // rather than the bare subject pubkey (which is just a stored address with
    // no associated signing capability). Neither the identity owner nor recovery
    // can sign; only the initiator or an authorized admin may cancel.
    let subject_identity = deserialize_identity(&ctx.accounts.subject)?;
    require!(
        canceller_key == rotation.initiated_by
            || canceller_key == subject_identity.primary_admin
            || canceller_key == subject_identity.recovery,
        super::TerraError::NotAuthorizedToCancel
    );

    let vault_key = rotation.vault;
    let new_hash = rotation.new_ciphertext_hash;

    // Rotation account is closed by the `close = canceller` constraint.
    // We need to emit before close consumes the account data.
    emit!(super::ShardRotationCancelled {
        vault: vault_key,
        new_ciphertext_hash: new_hash,
        cancelled_by: canceller_key,
    });

    Ok(())
}

/// Record a shard liveness ping.
///
/// Guards:
/// - validator must be one of the current shard holders
/// - at least PING_INTERVAL_SECS must have elapsed since last ping
pub fn ping_shard(ctx: Context<super::PingShard>) -> Result<()> {
    let validator_key = ctx.accounts.validator.key();
    require!(
        ctx.accounts
            .vault_record
            .shard_holders
            .contains(&validator_key),
        super::TerraError::NotShardHolder
    );

    let clock = Clock::get()?;
    let vault = &mut ctx.accounts.vault_record;
    require!(
        clock.unix_timestamp >= vault.last_ping_at + PING_INTERVAL_SECS,
        super::TerraError::PingIntervalNotElapsed
    );

    vault.last_ping_at = clock.unix_timestamp;

    emit!(super::ShardPinged {
        vault: vault.key(),
        validator: validator_key,
        pinged_at: clock.unix_timestamp,
    });

    Ok(())
}

#[cfg(test)]
mod tests {
    use super::vault_algorithm;

    #[test]
    fn supported_vault_algorithms_include_the_pq_suites() {
        assert!(vault_algorithm::is_supported(vault_algorithm::AES_256_GCM));
        assert!(vault_algorithm::is_supported(
            vault_algorithm::X25519_MLKEM768
        ));
        assert!(vault_algorithm::is_supported(vault_algorithm::ML_KEM_768));
        // Unknown / signature ids must be rejected by the on-chain guard.
        assert!(!vault_algorithm::is_supported(1));
        assert!(!vault_algorithm::is_supported(2));
        assert!(!vault_algorithm::is_supported(42));
    }
}
