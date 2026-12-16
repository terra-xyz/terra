use anchor_lang::prelude::*;

use crate::constants::*;
use crate::errors::IdentityError;
use crate::events::*;

/// Initialize the personhood issuer registry. The signer becomes admin.
/// Intended to be called once immediately after deployment; admin should be
/// handed to a council/multisig before any real-world pilot.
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

/// Transfer registry admin authority to a new wallet (e.g. multisig/council).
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
    let previous_admin = registry.admin;
    let registry = &mut ctx.accounts.registry;
    registry.admin = new_admin;
    registry.updated_at = Clock::get()?.unix_timestamp;
    emit!(PersonhoodAdminTransferred {
        registry: registry.key(),
        previous_admin,
        new_admin,
    });
    Ok(())
}

/// Register an issuer wallet in the personhood allowlist. Admin only.
pub fn register_personhood_issuer(
    ctx: Context<crate::RegisterPersonhoodIssuer>,
    issuer: Pubkey,
    name: String,
    jurisdiction: [u8; 2],
) -> Result<()> {
    require!(issuer != Pubkey::default(), IdentityError::NotAuthorized);
    require!(!name.is_empty(), IdentityError::EmptyPersonhoodIssuerName);
    require!(
        name.len() <= MAX_PERSONHOOD_ISSUER_NAME_LEN,
        IdentityError::NotesTooLong
    );
    let admin_key = ctx.accounts.admin.key();
    let registry = &ctx.accounts.registry;
    require!(registry.admin == admin_key, IdentityError::NotAuthorized);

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

/// Change an issuer's status. Admin only; revoked issuers cannot be reactivated.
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

    let current = ctx.accounts.issuer_account.status;
    require!(
        current != personhood_issuer_status::REVOKED || status == personhood_issuer_status::REVOKED,
        IdentityError::PersonhoodIssuerRevoked
    );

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

/// Attest that an identity belongs to a unique human, binding a pseudonymous
/// nullifier globally (one identity per nullifier). Issuer and identity owner
/// must both sign. Only hashes/nullifiers are stored — no PII or biometrics.
pub fn attest_personhood(
    ctx: Context<crate::AttestPersonhood>,
    nullifier: [u8; 32],
    credential_hash: [u8; 32],
    expires_at: i64,
) -> Result<()> {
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
    require!(
        ctx.accounts.owner.key() == ctx.accounts.identity.owner,
        IdentityError::NotOwner
    );

    // Global nullifier uniqueness: if this PDA already exists it must belong
    // to the same identity (re-attestation after revocation only).
    let nullifier_account = &mut ctx.accounts.nullifier_account;
    if nullifier_account.nullifier == [0u8; 32] {
        nullifier_account.nullifier = nullifier;
        nullifier_account.identity = identity_key;
        nullifier_account.issuer = issuer_key;
        nullifier_account.created_at = now;
    } else {
        require!(
            nullifier_account.nullifier == nullifier,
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
        nullifier_account: ctx.accounts.nullifier_account.key(),
        identity: identity_key,
        issuer: issuer_key,
        nullifier,
        credential_hash,
        expires_at,
    });
    Ok(())
}

/// Renew an active attestation's credential hash and expiry. Same issuer only.
pub fn renew_personhood_attestation(
    ctx: Context<crate::RenewPersonhoodAttestation>,
    credential_hash: [u8; 32],
    expires_at: i64,
) -> Result<()> {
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
        ctx.accounts.attestation.issuer == issuer_key,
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
    emit!(PersonhoodAttestationRenewed {
        attestation: attestation.key(),
        identity: attestation.identity,
        issuer: issuer_key,
        credential_hash,
        expires_at,
    });
    Ok(())
}

/// Revoke an attestation. Allowed by the original issuer or the identity owner.
/// The nullifier remains bound to the identity to block duplicate identities.
pub fn revoke_personhood_attestation(
    ctx: Context<crate::RevokePersonhoodAttestation>,
) -> Result<()> {
    let authority = ctx.accounts.authority.key();
    let owner = ctx.accounts.identity.owner;
    let issuer = ctx.accounts.attestation.issuer;
    require!(
        authority == issuer || authority == owner,
        IdentityError::NotAuthorized
    );
    require!(
        ctx.accounts.attestation.revoked_at == 0,
        IdentityError::PersonhoodAttestationRevoked
    );
    let now = Clock::get()?.unix_timestamp;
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

/// Read-only verification of an active, unexpired personhood attestation and
/// its global nullifier binding. Fails closed on any mismatch/revocation.
pub fn verify_personhood(ctx: Context<crate::VerifyPersonhood>) -> Result<()> {
    let issuer_account = &ctx.accounts.issuer_account;
    match issuer_account.status {
        personhood_issuer_status::ACTIVE => {}
        personhood_issuer_status::REVOKED => {
            return Err(error!(IdentityError::PersonhoodIssuerRevoked));
        }
        _ => return Err(error!(IdentityError::PersonhoodIssuerNotActive)),
    }
    let attestation = &ctx.accounts.attestation;
    let identity = &ctx.accounts.identity;
    let nullifier_account = &ctx.accounts.nullifier_account;
    require!(
        attestation.identity == identity.key(),
        IdentityError::AttestationMismatch
    );
    require!(
        attestation.issuer == issuer_account.issuer,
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
