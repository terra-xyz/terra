use anchor_lang::prelude::*;

use crate::constants::*;
use crate::errors::IdentityError;
use crate::events::*;
use crate::helpers::{is_identity_authority, require_identity_authority};

/// Initialize the personhood issuer registry. The signer becomes admin.
pub fn init_personhood_registry(ctx: Context<crate::InitPersonhoodRegistry>) -> Result<()> {
    let now = Clock::get()?.unix_timestamp;
    let registry = &mut ctx.accounts.registry;
    registry.admin = ctx.accounts.admin.key();
    registry.issuer_count = 0;
    registry.created_at = now;
    registry.updated_at = now;
    emit!(PersonhoodRegistryInitialized {
        registry: registry.key(),
        admin: registry.admin,
    });
    Ok(())
}

/// Request a timelocked personhood admin transfer (72 h). The new admin must
/// accept after the delay; admin never freezes identities, only parameters,
/// issuer status (labels) and the allowlist/registry.
pub fn transfer_personhood_admin(
    ctx: Context<crate::TransferPersonhoodAdmin>,
    new_admin: Pubkey,
) -> Result<()> {
    require!(new_admin != Pubkey::default(), IdentityError::NotAuthorized);
    let registry = &ctx.accounts.registry;
    require!(
        registry.admin == ctx.accounts.admin.key(),
        IdentityError::NotAuthorized
    );
    require!(new_admin != registry.admin, IdentityError::NotAuthorized);
    let now = Clock::get()?.unix_timestamp;
    let transfer = &mut ctx.accounts.transfer;
    transfer.new_admin = new_admin;
    transfer.requested_by = ctx.accounts.admin.key();
    transfer.requested_at = now;
    transfer.effective_at = now.saturating_add(PERSONHOOD_ADMIN_TRANSFER_DELAY_SECS);
    emit!(PersonhoodAdminTransferRequested {
        transfer: transfer.key(),
        previous_admin: registry.admin,
        new_admin,
        effective_at: transfer.effective_at,
    });
    Ok(())
}

/// Accept a matured admin transfer. Signed by the nominated new admin.
pub fn accept_personhood_admin(ctx: Context<crate::AcceptPersonhoodAdmin>) -> Result<()> {
    let now = Clock::get()?.unix_timestamp;
    let transfer = &ctx.accounts.transfer;
    let new_admin = ctx.accounts.new_admin.key();
    require!(
        transfer.new_admin == new_admin,
        IdentityError::NotAuthorized
    );
    require!(
        now >= transfer.effective_at,
        IdentityError::PersonhoodTransferNotReady
    );
    let previous_admin = ctx.accounts.registry.admin;
    let registry = &mut ctx.accounts.registry;
    registry.admin = new_admin;
    registry.updated_at = now;
    emit!(PersonhoodAdminTransferred {
        registry: registry.key(),
        previous_admin,
        new_admin,
    });
    Ok(())
}

/// Cancel a pending admin transfer (current admin only).
pub fn cancel_personhood_admin_transfer(
    ctx: Context<crate::CancelPersonhoodAdminTransfer>,
) -> Result<()> {
    let admin = ctx.accounts.admin.key();
    require!(
        ctx.accounts.registry.admin == admin,
        IdentityError::NotAuthorized
    );
    emit!(PersonhoodAdminTransferCancelled {
        transfer: ctx.accounts.transfer.key(),
        admin,
    });
    Ok(())
}

/// Initialize bounded MHE parameters (defaults) — admin only.
pub fn init_personhood_parameters(ctx: Context<crate::InitPersonhoodParameters>) -> Result<()> {
    let admin = ctx.accounts.admin.key();
    require!(
        ctx.accounts.registry.admin == admin,
        IdentityError::NotAuthorized
    );
    let now = Clock::get()?.unix_timestamp;
    let params = &mut ctx.accounts.parameters;
    params.max_introductions_per_epoch = DEFAULT_MAX_INTRODUCTIONS_PER_EPOCH;
    params.max_endorsements_per_epoch = DEFAULT_MAX_ENDORSEMENTS_PER_EPOCH;
    params.max_verifications_per_epoch = DEFAULT_MAX_VERIFICATIONS_PER_EPOCH;
    params.max_relationship_age_secs = MAX_RELATIONSHIP_AGE_SECS;
    params.default_relationship_expiry_secs = DEFAULT_RELATIONSHIP_EXPIRY_SECS;
    params.updated_at = now;
    emit!(PersonhoodParametersUpdated {
        parameters: params.key(),
        max_introductions_per_epoch: params.max_introductions_per_epoch,
        max_endorsements_per_epoch: params.max_endorsements_per_epoch,
        max_verifications_per_epoch: params.max_verifications_per_epoch,
        max_relationship_age_secs: params.max_relationship_age_secs,
        default_relationship_expiry_secs: params.default_relationship_expiry_secs,
        updated_by: admin,
    });
    Ok(())
}

/// Update bounded MHE parameters — admin only (never touches identity state).
#[allow(clippy::too_many_arguments)]
pub fn update_personhood_parameters(
    ctx: Context<crate::UpdatePersonhoodParameters>,
    max_introductions_per_epoch: u16,
    max_endorsements_per_epoch: u16,
    max_verifications_per_epoch: u16,
    max_relationship_age_secs: i64,
    default_relationship_expiry_secs: i64,
) -> Result<()> {
    let admin = ctx.accounts.admin.key();
    require!(
        ctx.accounts.registry.admin == admin,
        IdentityError::NotAuthorized
    );
    require!(
        max_introductions_per_epoch > 0
            && max_introductions_per_epoch <= MAX_MHE_EPOCH_CAP
            && max_endorsements_per_epoch > 0
            && max_endorsements_per_epoch <= MAX_MHE_EPOCH_CAP
            && max_verifications_per_epoch > 0
            && max_verifications_per_epoch <= MAX_MHE_EPOCH_CAP,
        IdentityError::InvalidPersonhoodParameters
    );
    require!(
        (MIN_RELATIONSHIP_EXPIRY_SECS..=MAX_RELATIONSHIP_AGE_SECS)
            .contains(&max_relationship_age_secs)
            && (MIN_RELATIONSHIP_EXPIRY_SECS..=max_relationship_age_secs)
                .contains(&default_relationship_expiry_secs),
        IdentityError::InvalidPersonhoodParameters
    );
    let now = Clock::get()?.unix_timestamp;
    let params = &mut ctx.accounts.parameters;
    params.max_introductions_per_epoch = max_introductions_per_epoch;
    params.max_endorsements_per_epoch = max_endorsements_per_epoch;
    params.max_verifications_per_epoch = max_verifications_per_epoch;
    params.max_relationship_age_secs = max_relationship_age_secs;
    params.default_relationship_expiry_secs = default_relationship_expiry_secs;
    params.updated_at = now;
    emit!(PersonhoodParametersUpdated {
        parameters: params.key(),
        max_introductions_per_epoch,
        max_endorsements_per_epoch,
        max_verifications_per_epoch,
        max_relationship_age_secs,
        default_relationship_expiry_secs,
        updated_by: admin,
    });
    Ok(())
}

/// Register a personhood issuer permissionlessly (issuer wallet signs and
/// pays). Council/admin curates issuer status (labels/suspension), never
/// holders' identities. Legacy admin path is intentionally removed.
pub fn register_personhood_issuer(
    ctx: Context<crate::RegisterPersonhoodIssuer>,
    issuer: Pubkey,
    name: String,
    jurisdiction: [u8; 2],
) -> Result<()> {
    require!(issuer != Pubkey::default(), IdentityError::NotAuthorized);
    require!(
        ctx.accounts.authority.key() == issuer,
        IdentityError::NotAuthorized
    );
    require!(!name.is_empty(), IdentityError::EmptyPersonhoodIssuerName);
    require!(
        name.len() <= MAX_PERSONHOOD_ISSUER_NAME_LEN,
        IdentityError::NotesTooLong
    );
    let now = Clock::get()?.unix_timestamp;
    let issuer_account = &mut ctx.accounts.issuer_account;
    issuer_account.issuer = issuer;
    issuer_account.name = name.clone();
    issuer_account.jurisdiction = jurisdiction;
    issuer_account.status = personhood_issuer_status::ACTIVE;
    issuer_account.attestation_count = 0;
    issuer_account.created_at = now;
    issuer_account.updated_at = now;

    let registry = &mut ctx.accounts.registry;
    registry.issuer_count = registry.issuer_count.saturating_add(1);
    registry.updated_at = now;

    emit!(PersonhoodIssuerRegistered {
        issuer_account: issuer_account.key(),
        issuer,
        name,
        jurisdiction,
    });
    Ok(())
}

/// Change an issuer's admin-curated status. Suspension blocks new issuance but
/// historical credentials remain verifiable (verifiers see the flag). Revoked
/// likewise does not erase history; revocation is not terminal (reactivation
/// is allowed after review). Admins never freeze holder identities.
pub fn set_personhood_issuer_status(
    ctx: Context<crate::SetPersonhoodIssuerStatus>,
    status: u8,
) -> Result<()> {
    require!(
        status <= personhood_issuer_status::MAX,
        IdentityError::InvalidPersonhoodIssuerStatus
    );
    let admin_key = ctx.accounts.admin.key();
    let registry = &ctx.accounts.registry;
    require!(registry.admin == admin_key, IdentityError::NotAuthorized);

    let now = Clock::get()?.unix_timestamp;
    let issuer_account = &mut ctx.accounts.issuer_account;
    issuer_account.status = status;
    issuer_account.updated_at = now;

    let registry = &mut ctx.accounts.registry;
    registry.updated_at = now;

    emit!(PersonhoodIssuerStatusChanged {
        issuer_account: issuer_account.key(),
        issuer: issuer_account.issuer,
        status,
        changed_by: admin_key,
    });
    Ok(())
}

/// Attest scoped personhood. Issuer + identity authority co-sign. The nullifier
/// PDA is scoped: `["nullifier", domain, scope, N]`, preventing a single global
/// correlation handle. Only hashes/scope/nullifier are stored -- no PII.
#[allow(clippy::too_many_arguments)]
pub fn attest_personhood(
    ctx: Context<crate::AttestPersonhood>,
    domain: [u8; 32],
    scope: [u8; 32],
    nullifier: [u8; 32],
    credential_hash: [u8; 32],
    expires_at: i64,
) -> Result<()> {
    require!(
        !domain.iter().all(|b| *b == 0) && !scope.iter().all(|b| *b == 0),
        IdentityError::EmptyPersonhoodScope
    );
    require!(
        !nullifier.iter().all(|b| *b == 0),
        IdentityError::EmptyPersonhoodNullifier
    );
    require!(
        !credential_hash.iter().all(|b| *b == 0),
        IdentityError::EmptyPersonhoodCredentialHash
    );
    let now = Clock::get()?.unix_timestamp;
    require!(
        expires_at == 0 || expires_at > now,
        IdentityError::InvalidPersonhoodExpiry
    );

    let issuer_key = ctx.accounts.issuer.key();
    let issuer_status = ctx.accounts.issuer_account.status;
    require!(
        issuer_status != personhood_issuer_status::REVOKED,
        IdentityError::PersonhoodIssuerRevoked
    );
    require!(
        issuer_status == personhood_issuer_status::ACTIVE,
        IdentityError::PersonhoodIssuerNotActive
    );
    require!(
        ctx.accounts.issuer_account.issuer == issuer_key,
        IdentityError::NotAuthorized
    );

    let identity_key = ctx.accounts.identity.key();
    require_identity_authority(
        &identity_key,
        &ctx.accounts.identity,
        &ctx.accounts.authority.key(),
        wallet_role::OPERATOR,
        ctx.remaining_accounts,
        now,
    )?;

    // Scoped nullifier first-use; scoped domain/scope prevent global tracking.
    let nullifier_account = &mut ctx.accounts.nullifier_account;
    if nullifier_account.nullifier == [0u8; 32] {
        nullifier_account.domain = domain;
        nullifier_account.scope = scope;
        nullifier_account.nullifier = nullifier;
        nullifier_account.identity = identity_key;
        nullifier_account.issuer = issuer_key;
        nullifier_account.created_at = now;
    } else {
        require!(
            nullifier_account.domain == domain
                && nullifier_account.scope == scope
                && nullifier_account.nullifier == nullifier,
            IdentityError::PersonhoodNullifierAlreadyUsed
        );
        require!(
            nullifier_account.identity == identity_key,
            IdentityError::PersonhoodNullifierAlreadyUsed
        );
    }

    let is_new = ctx.accounts.attestation.identity == Pubkey::default();
    let attestation = &mut ctx.accounts.attestation;
    if is_new {
        attestation.identity = identity_key;
        attestation.issuer = issuer_key;
        attestation.domain = domain;
        attestation.scope = scope;
        attestation.nullifier = nullifier;
        attestation.credential_hash = credential_hash;
        attestation.issued_at = now;
        attestation.expires_at = expires_at;
        attestation.revoked_at = 0;
        attestation.created_at = now;
        attestation.updated_at = now;

        let issuer_account = &mut ctx.accounts.issuer_account;
        issuer_account.attestation_count = issuer_account.attestation_count.saturating_add(1);
        issuer_account.updated_at = now;
    } else {
        require!(
            attestation.revoked_at != 0,
            IdentityError::PersonhoodAlreadyAttested
        );
        require!(
            attestation.nullifier == nullifier,
            IdentityError::PersonhoodNullifierMismatch
        );
        attestation.issuer = issuer_key;
        attestation.credential_hash = credential_hash;
        attestation.issued_at = now;
        attestation.expires_at = expires_at;
        attestation.revoked_at = 0;
        attestation.updated_at = now;
    }

    emit!(PersonhoodAttested {
        attestation: attestation.key(),
        identity: identity_key,
        issuer: issuer_key,
        domain,
        scope,
        credential_hash,
        expires_at,
    });
    Ok(())
}

/// Renew an active scoped attestation for the same domain/scope/issuer.
#[allow(clippy::too_many_arguments)]
pub fn renew_personhood_attestation(
    ctx: Context<crate::RenewPersonhoodAttestation>,
    domain: [u8; 32],
    scope: [u8; 32],
    credential_hash: [u8; 32],
    expires_at: i64,
) -> Result<()> {
    require!(
        !domain.iter().all(|b| *b == 0) && !scope.iter().all(|b| *b == 0),
        IdentityError::EmptyPersonhoodScope
    );
    require!(
        !credential_hash.iter().all(|b| *b == 0),
        IdentityError::EmptyPersonhoodCredentialHash
    );
    let now = Clock::get()?.unix_timestamp;
    require!(
        expires_at == 0 || expires_at > now,
        IdentityError::InvalidPersonhoodExpiry
    );
    let issuer_key = ctx.accounts.issuer.key();
    let issuer_status = ctx.accounts.issuer_account.status;
    require!(
        issuer_status != personhood_issuer_status::REVOKED,
        IdentityError::PersonhoodIssuerRevoked
    );
    require!(
        issuer_status == personhood_issuer_status::ACTIVE,
        IdentityError::PersonhoodIssuerNotActive
    );
    require!(
        ctx.accounts.issuer_account.issuer == issuer_key,
        IdentityError::NotAuthorized
    );
    require!(
        ctx.accounts.attestation.issuer == issuer_key
            && ctx.accounts.attestation.domain == domain
            && ctx.accounts.attestation.scope == scope,
        IdentityError::NotAuthorized
    );
    require!(
        ctx.accounts.attestation.revoked_at == 0,
        IdentityError::PersonhoodAttestationRevoked
    );

    let attestation = &mut ctx.accounts.attestation;
    attestation.credential_hash = credential_hash;
    attestation.issued_at = now;
    attestation.expires_at = expires_at;
    attestation.updated_at = now;
    let identity = attestation.identity;
    let attestation_key = attestation.key();
    emit!(PersonhoodAttestationRenewed {
        attestation: attestation_key,
        identity,
        issuer: issuer_key,
        domain,
        scope,
        credential_hash,
        expires_at,
    });
    Ok(())
}

/// Revoke a scoped attestation (issuer or identity authority). Scoped nullifier
/// remains bound (anti-replay), and history stays readable.
pub fn revoke_personhood_attestation(
    ctx: Context<crate::RevokePersonhoodAttestation>,
    _domain: [u8; 32],
    _scope: [u8; 32],
) -> Result<()> {
    let now = Clock::get()?.unix_timestamp;
    let authority = ctx.accounts.authority.key();
    let identity_key = ctx.accounts.identity.key();
    let issuer = ctx.accounts.attestation.issuer;
    require!(
        authority == issuer
            || is_identity_authority(
                &identity_key,
                &ctx.accounts.identity,
                &authority,
                wallet_role::OPERATOR,
                ctx.remaining_accounts,
                now,
            ),
        IdentityError::NotAuthorized
    );
    require!(
        ctx.accounts.attestation.revoked_at == 0,
        IdentityError::PersonhoodAttestationRevoked
    );
    let attestation = &mut ctx.accounts.attestation;
    attestation.revoked_at = now;
    attestation.updated_at = now;
    let identity = attestation.identity;
    let attestation_key = attestation.key();
    emit!(PersonhoodAttestationRevoked {
        attestation: attestation_key,
        identity,
        revoked_by: authority,
        revoked_at: now,
    });
    Ok(())
}

/// Read-only verification of an active/unexpired scoped attestation. Issuer
/// suspension/revocation does not erase historical verification; callers read
/// the issuer status separately and apply sensitivity policy. Fails closed on
/// attestation revocation/expiry, nullifier mismatch or wrong identity.
pub fn verify_personhood(
    ctx: Context<crate::VerifyPersonhood>,
    domain: [u8; 32],
    scope: [u8; 32],
) -> Result<()> {
    let attestation = &ctx.accounts.attestation;
    let identity = &ctx.accounts.identity;
    let nullifier_account = &ctx.accounts.nullifier_account;
    require!(
        attestation.identity == identity.key(),
        IdentityError::AttestationMismatch
    );
    require!(
        attestation.issuer == ctx.accounts.issuer_account.issuer,
        IdentityError::NotAuthorized
    );
    require!(
        attestation.domain == domain && attestation.scope == scope,
        IdentityError::EmptyPersonhoodScope
    );
    require!(
        attestation.nullifier == nullifier_account.nullifier
            && nullifier_account.domain == domain
            && nullifier_account.scope == scope
            && nullifier_account.identity == identity.key(),
        IdentityError::PersonhoodNullifierAlreadyUsed
    );
    require!(
        attestation.revoked_at == 0,
        IdentityError::PersonhoodAttestationRevoked
    );
    if attestation.expires_at != 0 {
        require!(
            attestation.expires_at > Clock::get()?.unix_timestamp,
            IdentityError::PersonhoodAttestationExpired
        );
    }
    Ok(())
}

/// Legacy Sprint 088 global-nullifier attestations remain readable/verifiable
/// as legacy domain `d0`; they cannot be newly minted. Issuer suspension or
/// revocation does not erase historical legacy records.
pub fn verify_legacy_personhood(ctx: Context<crate::VerifyLegacyPersonhood>) -> Result<()> {
    let attestation = &ctx.accounts.attestation;
    let identity = &ctx.accounts.identity;
    let nullifier_account = &ctx.accounts.nullifier_account;
    require!(
        attestation.identity == identity.key(),
        IdentityError::AttestationMismatch
    );
    require!(
        attestation.issuer == ctx.accounts.issuer_account.issuer,
        IdentityError::NotAuthorized
    );
    require!(
        attestation.nullifier == nullifier_account.nullifier
            && nullifier_account.identity == identity.key(),
        IdentityError::PersonhoodNullifierAlreadyUsed
    );
    require!(
        attestation.revoked_at == 0,
        IdentityError::PersonhoodAttestationRevoked
    );
    if attestation.expires_at != 0 {
        require!(
            attestation.expires_at > Clock::get()?.unix_timestamp,
            IdentityError::PersonhoodAttestationExpired
        );
    }
    Ok(())
}
