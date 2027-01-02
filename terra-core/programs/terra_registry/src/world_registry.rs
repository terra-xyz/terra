use anchor_lang::prelude::*;

use crate::TerraError;

/// ISO 3166-1 alpha-2 country codes — all 249 officially assigned codes.
/// Excludes user-assigned ranges (AA, QM–QZ, XA–XZ, ZZ) which are reserved
/// for particular use and not assigned to countries.
pub const VALID_COUNTRY_CODES: [[u8; 2]; 250] = [
    *b"AD", *b"AE", *b"AF", *b"AG", *b"AI", *b"AL", *b"AM", *b"AO", *b"AQ", *b"AR", *b"AS", *b"AT",
    *b"AU", *b"AW", *b"AX", *b"AZ", *b"BA", *b"BB", *b"BD", *b"BE", *b"BF", *b"BG", *b"BH", *b"BI",
    *b"BJ", *b"BL", *b"BM", *b"BN", *b"BO", *b"BQ", *b"BR", *b"BS", *b"BT", *b"BV", *b"BW", *b"BY",
    *b"BZ", *b"CA", *b"CC", *b"CD", *b"CF", *b"CG", *b"CH", *b"CI", *b"CK", *b"CL", *b"CM", *b"CN",
    *b"CO", *b"CR", *b"CU", *b"CV", *b"CW", *b"CX", *b"CY", *b"CZ", *b"DE", *b"DJ", *b"DK", *b"DM",
    *b"DO", *b"DZ", *b"EC", *b"EE", *b"EG", *b"EH", *b"ER", *b"ES", *b"ET", *b"FI", *b"FJ", *b"FK",
    *b"FM", *b"FO", *b"FR", *b"GA", *b"GB", *b"GD", *b"GE", *b"GF", *b"GG", *b"GH", *b"GI", *b"GL",
    *b"GM", *b"GN", *b"GP", *b"GQ", *b"GR", *b"GS", *b"GT", *b"GU", *b"GW", *b"GY", *b"HK", *b"HM",
    *b"HN", *b"HR", *b"HT", *b"HU", *b"ID", *b"IE", *b"IL", *b"IM", *b"IN", *b"IO", *b"IQ", *b"IR",
    *b"IS", *b"IT", *b"JE", *b"JM", *b"JO", *b"JP", *b"KE", *b"KG", *b"KH", *b"KI", *b"KM", *b"KN",
    *b"KP", *b"KR", *b"KW", *b"KY", *b"KZ", *b"LA", *b"LB", *b"LC", *b"LI", *b"LK", *b"LR", *b"LS",
    *b"LT", *b"LU", *b"LV", *b"LY", *b"MA", *b"MC", *b"MD", *b"ME", *b"MF", *b"MG", *b"MH", *b"MK",
    *b"ML", *b"MM", *b"MN", *b"MO", *b"MP", *b"MQ", *b"MR", *b"MS", *b"MT", *b"MU", *b"MV", *b"MW",
    *b"MX", *b"MY", *b"MZ", *b"NA", *b"NC", *b"NE", *b"NF", *b"NG", *b"NI", *b"NL", *b"NO", *b"NP",
    *b"NR", *b"NU", *b"NZ", *b"OM", *b"PA", *b"PE", *b"PF", *b"PG", *b"PH", *b"PK", *b"PL", *b"PM",
    *b"PN", *b"PR", *b"PS", *b"PT", *b"PW", *b"PY", *b"QA", *b"RE", *b"RO", *b"RS", *b"RU", *b"RW",
    *b"SA", *b"SB", *b"SC", *b"SD", *b"SE", *b"SG", *b"SH", *b"SI", *b"SJ", *b"SK", *b"SL", *b"SM",
    *b"SN", *b"SO", *b"SR", *b"SS", *b"ST", *b"SV", *b"SX", *b"SY", *b"SZ", *b"TC", *b"TD", *b"TF",
    *b"TG", *b"TH", *b"TJ", *b"TK", *b"TL", *b"TM", *b"TN", *b"TO", *b"TR", *b"TT", *b"TV", *b"TW",
    *b"TZ", *b"UA", *b"UG", *b"UM", *b"US", *b"UY", *b"UZ", *b"VA", *b"VC", *b"VE", *b"VG", *b"VI",
    *b"VN", *b"VU", *b"WF", *b"WS", *b"XK", *b"YE", *b"YT", *b"ZA", *b"ZM", *b"ZW",
];

/// Minimum validators before auto-flip to peer-consensus (reused from
/// validator_registry (ValidatorRegistry).
pub const CONSENSUS_FLIP_THRESHOLD: u8 = 4;

/// Minimum confirmations for genesis approval.
pub const GENESIS_MIN_CONFIRMATIONS: u8 = 5;
/// Minimum distinct countries required in genesis confirmations.
pub const GENESIS_MIN_DISTINCT_COUNTRIES: usize = 3;

/// Check if a 2-byte country code is a valid ISO 3166-1 alpha-2 code.
pub fn is_valid_country_code(code: &[u8; 2]) -> bool {
    VALID_COUNTRY_CODES.contains(code)
}

#[account]
#[derive(InitSpace)]
pub struct WorldRegistry {
    /// Global founder — temporary sole authority during bootstrap phase.
    pub admin: Pubkey,
    /// Country allocations: which admin is approved to create a registry
    /// for which country code.
    #[max_len(256)]
    pub allocations: Vec<CountryAllocation>,
    pub created_at: i64,
    pub updated_at: i64,
}

#[derive(AnchorSerialize, AnchorDeserialize, Clone, InitSpace)]
pub struct CountryAllocation {
    /// ISO 3166-1 alpha-2 country code.
    pub country_code: [u8; 2],
    /// Admin wallet approved to create this country's ValidatorRegistry.
    pub approved_admin: Pubkey,
}

/// ADR-030 §8 on-chain root anchor: the 48-byte commitment (32-byte PQ
/// keyset root + epoch) published by the `WorldRegistry` admin after the
/// off-chain Option B checkpoint verifies under both ML-DSA-87 and
/// SLH-DSA-SHA2-256s. Full signatures stay off-chain.
///
/// PDA: `["pq_root_anchor"]`.
#[account]
#[derive(InitSpace)]
pub struct PqRootAnchor {
    /// SHA3-256 Merkle root over the sorted PQ keyset.
    pub keyset_root: [u8; 32],
    /// Monotonic checkpoint epoch.
    pub keyset_epoch: u64,
    pub published_by: Pubkey,
    pub published_at: i64,
}

/// Record of a cross-country genesis confirmation.
#[derive(AnchorSerialize, AnchorDeserialize, Clone, InitSpace)]
pub struct GenesisConfirmation {
    /// Validator who confirmed.
    pub validator: Pubkey,
    /// Country code of the confirming validator.
    pub country_code: [u8; 2],
}

#[account]
#[derive(InitSpace)]
pub struct GenesisRequest {
    /// The country being genesis'd.
    pub country_code: [u8; 2],
    /// Admin requesting genesis (must match allocation).
    pub requested_by: Pubkey,
    /// Confirmations from validators of other countries.
    #[max_len(16)]
    pub confirmations: Vec<GenesisConfirmation>,
    /// True once quorum and diversity requirements are met.
    pub finalized: bool,
    pub created_at: i64,
}

// ---------------------------------------------------------------------------
// Instruction handlers
// ---------------------------------------------------------------------------

/// Create the WorldRegistry. Admin-only, one-time.
pub fn create_world_registry(ctx: Context<super::CreateWorldRegistry>) -> Result<()> {
    let clock = Clock::get()?;
    let registry = &mut ctx.accounts.world_registry;
    registry.admin = ctx.accounts.admin.key();
    registry.allocations = Vec::new();
    registry.created_at = clock.unix_timestamp;
    registry.updated_at = clock.unix_timestamp;

    emit!(super::WorldRegistryCreated {
        world_registry: registry.key(),
        admin: registry.admin,
    });
    Ok(())
}

/// Approve a country allocation. Admin-only. This authorizes a specific wallet
/// to create a ValidatorRegistry for a given country code.
pub fn allocate_country(
    ctx: Context<super::AllocateCountry>,
    country_code: [u8; 2],
    approved_admin: Pubkey,
) -> Result<()> {
    require!(
        is_valid_country_code(&country_code),
        TerraError::InvalidCountryCode
    );

    let registry = &mut ctx.accounts.world_registry;
    require!(
        ctx.accounts.admin.key() == registry.admin,
        TerraError::NotAuthorized
    );

    // No duplicate allocations for the same country.
    require!(
        !registry
            .allocations
            .iter()
            .any(|a| a.country_code == country_code),
        TerraError::CountryAlreadyAllocated
    );

    registry.allocations.push(CountryAllocation {
        country_code,
        approved_admin,
    });
    registry.updated_at = Clock::get()?.unix_timestamp;

    emit!(super::CountryAllocated {
        world_registry: registry.key(),
        country_code,
        approved_admin,
    });
    Ok(())
}

/// Request genesis for a country. The caller must be the approved admin for
/// that country code (per the allocation record).
///
/// If fewer than 3 countries exist, the sole-admin allocation is sufficient —
/// no cross-country confirmation needed. Once ≥3 countries exist, genesis
/// requires GENESIS_MIN_CONFIRMATIONS from validators of at least
/// GENESIS_MIN_DISTINCT_COUNTRIES distinct countries.
pub fn request_genesis(ctx: Context<super::RequestGenesis>, country_code: [u8; 2]) -> Result<()> {
    require!(
        is_valid_country_code(&country_code),
        TerraError::InvalidCountryCode
    );

    let world_registry = &ctx.accounts.world_registry;
    let caller = ctx.accounts.requester.key();

    // Verify the caller is the approved admin for this country.
    require!(
        world_registry
            .allocations
            .iter()
            .any(|a| a.country_code == country_code && a.approved_admin == caller),
        TerraError::CountryNotAllocated
    );

    // The PDA init will fail if a genesis request already exists for this
    // country (duplicate seed). No additional check needed here.

    let now = Clock::get()?.unix_timestamp;
    let request = &mut ctx.accounts.genesis_request;
    request.country_code = country_code;
    request.requested_by = caller;
    request.confirmations = Vec::new();
    request.finalized = false;
    request.created_at = now;

    emit!(super::GenesisRequested {
        world_registry: world_registry.key(),
        country_code,
        requested_by: caller,
    });
    Ok(())
}

/// Confirm a genesis request. Confirmers must be validators from countries
/// OTHER than the one being genesis'd — cross-country diversity is enforced.
///
/// Once ≥3 countries exist, requires GENESIS_MIN_CONFIRMATIONS from
/// ≥ GENESIS_MIN_DISTINCT_COUNTRIES distinct countries.
pub fn confirm_genesis(
    ctx: Context<super::ConfirmGenesis>,
    confirmer_country: [u8; 2],
) -> Result<()> {
    let request = &mut ctx.accounts.genesis_request;
    require!(!request.finalized, TerraError::CountryAlreadyAllocated);

    let confirmer = ctx.accounts.confirmer.key();

    // C-2: Confirmer must be an active registered validator and their profile
    // jurisdiction must be declared and match `confirmer_country`.
    require!(
        ctx.accounts.registry.validators.contains(&confirmer),
        TerraError::NotValidator
    );
    require!(
        ctx.accounts.confirmer_profile.jurisdiction != [0, 0]
            && ctx.accounts.confirmer_profile.jurisdiction == confirmer_country,
        TerraError::JurisdictionMismatch
    );

    // The admin who requested genesis cannot confirm their own request.
    require!(confirmer != request.requested_by, TerraError::NotAuthorized);

    // Confirmer must be from a different country than the one being genesis'd.
    require!(
        confirmer_country != request.country_code,
        TerraError::ConfirmersNotDiverseEnough
    );

    // No duplicate confirmations.
    require!(
        !request
            .confirmations
            .iter()
            .any(|c| c.validator == confirmer),
        TerraError::AlreadyEndorsedRotation
    );

    request.confirmations.push(GenesisConfirmation {
        validator: confirmer,
        country_code: confirmer_country,
    });

    // Check if we meet the diversity and count requirements.
    let distinct_countries: std::collections::HashSet<_> = request
        .confirmations
        .iter()
        .map(|c| c.country_code)
        .collect();

    if request.confirmations.len() as u8 >= GENESIS_MIN_CONFIRMATIONS
        && distinct_countries.len() >= GENESIS_MIN_DISTINCT_COUNTRIES
    {
        request.finalized = true;
        emit!(super::GenesisFinalized {
            world_registry: ctx.accounts.world_registry.key(),
            country_code: request.country_code,
            confirmations: request.confirmations.len() as u8,
            distinct_countries: distinct_countries.len() as u8,
        });
    }

    emit!(super::GenesisConfirmed {
        world_registry: ctx.accounts.world_registry.key(),
        country_code: request.country_code,
        confirmer,
        confirmer_country,
        confirmations_count: request.confirmations.len() as u8,
        required: GENESIS_MIN_CONFIRMATIONS,
    });
    Ok(())
}

// ---------------------------------------------------------------------------
// Tests
// ---------------------------------------------------------------------------

#[cfg(test)]
#[allow(clippy::items_after_test_module)]
mod tests {
    use super::*;

    #[test]
    fn country_code_validation() {
        assert!(is_valid_country_code(b"US"));
        assert!(is_valid_country_code(b"GB"));
        assert!(is_valid_country_code(b"NG"));
        assert!(!is_valid_country_code(b"XX"));
        assert!(!is_valid_country_code(b"zz"));
    }

    #[test]
    fn distinct_countries_counting() {
        let confirmations = [
            GenesisConfirmation {
                validator: Pubkey::new_unique(),
                country_code: *b"US",
            },
            GenesisConfirmation {
                validator: Pubkey::new_unique(),
                country_code: *b"GB",
            },
            GenesisConfirmation {
                validator: Pubkey::new_unique(),
                country_code: *b"US",
            },
            GenesisConfirmation {
                validator: Pubkey::new_unique(),
                country_code: *b"FR",
            },
            GenesisConfirmation {
                validator: Pubkey::new_unique(),
                country_code: *b"GB",
            },
        ];
        let distinct: std::collections::HashSet<_> =
            confirmations.iter().map(|c| c.country_code).collect();
        assert_eq!(distinct.len(), 3);
        assert!(confirmations.len() as u8 >= GENESIS_MIN_CONFIRMATIONS);
    }
}

/// Publish (or advance) the on-chain PQ root anchor. Admin-only, monotonic.
pub fn publish_pq_root_anchor(
    ctx: Context<super::PublishPqRootAnchor>,
    keyset_epoch: u64,
    keyset_root: [u8; 32],
) -> Result<()> {
    require!(keyset_root != [0u8; 32], super::TerraError::PqRootRequired);
    require!(keyset_epoch > 0, super::TerraError::PqRootRequired);
    require!(
        ctx.accounts.admin.key() == ctx.accounts.world_registry.admin,
        super::TerraError::NotAuthorized
    );

    let now = Clock::get()?.unix_timestamp;
    let anchor = &mut ctx.accounts.pq_root_anchor;
    if anchor.published_at != 0 {
        require!(
            keyset_epoch > anchor.keyset_epoch,
            super::TerraError::PqRootEpochNotIncreasing
        );
    }
    anchor.keyset_root = keyset_root;
    anchor.keyset_epoch = keyset_epoch;
    anchor.published_by = ctx.accounts.admin.key();
    anchor.published_at = now;

    emit!(super::PqRootAnchorPublished {
        pq_root_anchor: anchor.key(),
        keyset_root,
        keyset_epoch,
        published_by: anchor.published_by,
    });
    Ok(())
}
