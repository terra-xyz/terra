//! Chain mirror for `terra_identity` accounts (Sprints 073/075).
//!
//! The `terra_identity` program stores seven typed Anchor account types:
//! `Identity`, `IdentityWalletBinding`, `PqRotation`, `Succession`,
//! `InstitutionalIdentity`, `InstitutionalSignature`, and the Q-039
//! append-only `MemberPqKeyRotation`. The API reads them
//! only through this indexer projection; clients never write these rows.
//!
//! Byte layouts come from `idl/terra_identity.json` (Borsh, little-endian):
//!
//! * `Identity`: `identity_hash: [u8; 32]`, `primary_admin: Pubkey`,
//!   `recovery: Pubkey`, `parcel_count: u16`, `created_at: i64`,
//!   `updated_at: i64`, `pending_revocation: bool`,
//!   `pending_new_admin: Pubkey`, `revoke_after: i64`,
//!   `pq_keyset_root: [u8; 32]`, `pq_keyset_epoch: u64`,
//!   `wallet_count: u8`.
//! * `IdentityWalletBinding`: `identity: Pubkey`, `admin: Pubkey`,
//!   `wallet: Pubkey`, `role: u8`, `added_at: i64`, `expires_at: i64`,
//!   `revoked_at: i64`.
//! * `PqRotation`: `identity: Pubkey`, `new_root: [u8; 32]`,
//!   `new_epoch: u64`, `requested_at: i64`, `effective_at: i64`,
//!   `requested_by: Pubkey`.
//! * `Succession`: `identity: Pubkey`, `successor: Pubkey`, `kind: u8`,
//!   `requested_at: i64`, `effective_at: i64`, `grace_secs: i64`,
//!   `required: u8`, `validations_count: u8`, `validators: [Pubkey; 8]`,
//!   `endorsers: [Pubkey; 8]`, `endorsers_count: u8`.
//! * `InstitutionalIdentity`: `name: String`, `identity_hash: [u8; 32]`,
//!   `authority_wallet: Pubkey`, `members: [Pubkey; 8]`, `member_count: u8`,
//!   `required_signatures: u8`, `status: u8`, `created_at: i64`,
//!   `updated_at: i64`.
//! * `InstitutionalSignature`: `institutional_identity: Pubkey`,
//!   `action_hash: [u8; 32]`, `signer_wallets: [Pubkey; 8]`,
//!   `signer_count: u8`, `signed_at: i64`.
//! * `MemberPqKeyRotation` (Q-039): institutional identity/member pubkeys,
//!   previous/new key hashes, versions, algorithm/reason, requester, timestamps,
//!   consent digest/signer, applied/cancelled timestamps, status.
//!
//! Provenance follows ADR-026: a row is only `chain_verified` when a real
//! non-failing transaction signature was resolved for the account. Nothing
//! here invents chain state.

use anyhow::{Context, Result};
use solana_account_decoder::{UiAccountEncoding, UiDataSliceConfig};
use solana_client::rpc_client::RpcClient;
use solana_client::rpc_config::{RpcAccountInfoConfig, RpcProgramAccountsConfig};
use solana_sdk::pubkey::Pubkey;
use sqlx::PgPool;
use std::collections::HashSet;
use std::str::FromStr;
use tracing::{info, warn};

use crate::indexer::{AccountProvenance, resolve_provenance};

/// `terra_identity` program ID (mirrors routes/institutional_signing.rs).
pub const IDENTITY_PROGRAM_ID: &str = "HyjpaHY9yQg1KneLZGjpLDQfP9WV4LUEbNZcb7C4Vo6p";

/// Anchor discriminator for `Identity` (IDL account entry).
pub const IDENTITY_DISCRIMINATOR: [u8; 8] = [58, 132, 5, 12, 176, 164, 85, 112];
/// Anchor discriminator for `IdentityWalletBinding` (IDL account entry).
pub const IDENTITY_WALLET_BINDING_DISCRIMINATOR: [u8; 8] = [183, 225, 137, 107, 29, 102, 250, 111];
/// Anchor discriminator for `PqRotation` (IDL account entry).
pub const PQ_ROTATION_DISCRIMINATOR: [u8; 8] = [137, 13, 201, 103, 173, 47, 202, 181];
/// Anchor discriminator for `Succession` (IDL account entry).
pub const SUCCESSION_DISCRIMINATOR: [u8; 8] = [51, 87, 221, 243, 105, 19, 68, 109];
/// Anchor discriminator for `InstitutionalIdentity` (IDL account entry).
pub const INSTITUTIONAL_IDENTITY_DISCRIMINATOR: [u8; 8] = [16, 195, 74, 158, 105, 206, 33, 215];
/// Anchor discriminator for `InstitutionalSignature` (IDL account entry).
pub const INSTITUTIONAL_SIGNATURE_DISCRIMINATOR: [u8; 8] = [95, 142, 123, 53, 141, 159, 147, 109];
/// Anchor discriminator for `MemberPqKeyRotation` (Q-039 append-only record).
pub const MEMBER_PQ_KEY_ROTATION_DISCRIMINATOR: [u8; 8] = [79, 247, 68, 107, 216, 85, 167, 186];

/// Generic personhood/MHE account discriminators (migration 0071).
const PERSONHOOD_ACCOUNT_TYPES: &[([u8; 8], &str)] = &[
    ([198, 131, 43, 16, 152, 196, 142, 16], "PersonhoodRegistry"),
    ([47, 92, 9, 25, 45, 93, 41, 39], "PersonhoodIssuer"),
    (
        [133, 103, 115, 254, 161, 136, 144, 234],
        "PersonhoodAttestation",
    ),
    ([14, 225, 191, 128, 104, 214, 45, 89], "PersonhoodNullifier"),
    (
        [185, 133, 65, 52, 201, 130, 249, 200],
        "ScopedPersonhoodAttestation",
    ),
    ([112, 183, 128, 220, 129, 130, 166, 27], "ScopedNullifier"),
    (
        [41, 148, 210, 200, 214, 252, 98, 215],
        "PersonhoodAdminTransfer",
    ),
    ([123, 2, 254, 82, 141, 231, 231, 84], "PersonhoodParameters"),
    ([58, 95, 224, 226, 229, 160, 98, 206], "RelationshipEdge"),
    ([9, 84, 3, 226, 63, 66, 253, 95], "RelationshipBudget"),
];

/// `terra_identity::constants::MAX_VALIDATORS` / on-chain array length.
pub const MAX_VALIDATORS: usize = 8;
/// `terra_identity::constants::MAX_VALIDATORS` / on-chain member array length.
pub const MAX_INSTITUTIONAL_MEMBERS: usize = MAX_VALIDATORS;
/// Maximum on-chain institution status (`ACTIVE=0`, `SUSPENDED=1`, `REVOKED=2`).
pub const MAX_INSTITUTIONAL_STATUS: u8 = 2;
/// `terra_identity::constants::MAX_IDENTITY_WALLETS`.
pub const MAX_IDENTITY_WALLETS: u8 = 16;
/// Highest valid `IdentityWalletBinding.role` (`READ_ONLY=2`).
pub const MAX_WALLET_ROLE: u8 = 2;
/// `terra_identity::constants::succession_kind::MAX`.
pub const MAX_SUCCESSION_KIND: u8 = 4;
/// Minimum validator threshold for guardianship kinds (3/4).
pub const MIN_GUARDIANSHIP_VALIDATIONS: u8 = 3;
/// Upper bound for the human-readable institution name read from RPC data.
pub const MAX_INSTITUTION_NAME_LEN: usize = 4096;

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct ParsedIdentity {
    pub identity_hash: [u8; 32],
    pub primary_admin: [u8; 32],
    pub recovery: [u8; 32],
    pub parcel_count: u16,
    pub created_at: i64,
    pub updated_at: i64,
    pub pending_revocation: bool,
    pub pending_new_admin: [u8; 32],
    pub revoke_after: i64,
    pub pq_keyset_root: [u8; 32],
    pub pq_keyset_epoch: u64,
    pub wallet_count: u8,
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct ParsedIdentityWalletBinding {
    pub identity: [u8; 32],
    pub admin: [u8; 32],
    pub wallet: [u8; 32],
    pub role: u8,
    pub added_at: i64,
    pub expires_at: i64,
    pub revoked_at: i64,
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct ParsedPqRotation {
    pub identity: [u8; 32],
    pub new_root: [u8; 32],
    pub new_epoch: u64,
    pub requested_at: i64,
    pub effective_at: i64,
    pub requested_by: [u8; 32],
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct ParsedSuccession {
    pub identity: [u8; 32],
    pub successor: [u8; 32],
    pub kind: u8,
    pub requested_at: i64,
    pub effective_at: i64,
    pub grace_secs: i64,
    pub required: u8,
    pub validations_count: u8,
    /// Declared validators with default padding slots dropped.
    pub validators: Vec<[u8; 32]>,
    /// Endorser prefix (`endorsers_count` slots).
    pub endorsers: Vec<[u8; 32]>,
    pub endorsers_count: u8,
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct ParsedInstitutionalIdentity {
    pub name: String,
    pub identity_hash: [u8; 32],
    pub authority_wallet: [u8; 32],
    /// Only the first `member_count` slots; default padding is dropped.
    pub members: Vec<[u8; 32]>,
    pub member_count: u8,
    pub required_signatures: u8,
    pub status: u8,
    pub created_at: i64,
    pub updated_at: i64,
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct ParsedInstitutionalSignature {
    pub institutional_identity: [u8; 32],
    pub action_hash: [u8; 32],
    /// Only the first `signer_count` slots; default padding is dropped.
    pub signer_wallets: Vec<[u8; 32]>,
    pub signer_count: u8,
    pub signed_at: i64,
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct ParsedMemberPqKeyRotation {
    pub institutional_identity: [u8; 32],
    pub member_wallet: [u8; 32],
    pub previous_key_hash: [u8; 32],
    pub new_key_hash: [u8; 32],
    pub previous_key_version: u64,
    pub new_key_version: u64,
    pub algorithm_id: u8,
    pub reason_code: u8,
    pub requested_by: [u8; 32],
    pub requested_at: i64,
    pub effective_at: i64,
    pub consent_digest: [u8; 32],
    pub consented_by: [u8; 32],
    pub consented_at: i64,
    pub applied_at: i64,
    pub cancelled_at: i64,
    pub status: u8,
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub enum ParsedIdentityAccount {
    Identity(ParsedIdentity),
    IdentityWalletBinding(ParsedIdentityWalletBinding),
    PqRotation(ParsedPqRotation),
    Succession(ParsedSuccession),
    InstitutionalIdentity(ParsedInstitutionalIdentity),
    InstitutionalSignature(ParsedInstitutionalSignature),
    MemberPqKeyRotation(ParsedMemberPqKeyRotation),
}

struct Reader<'a> {
    data: &'a [u8],
    pos: usize,
}

impl<'a> Reader<'a> {
    fn new(data: &'a [u8]) -> Self {
        Self { data, pos: 0 }
    }

    fn take(&mut self, len: usize) -> Option<&'a [u8]> {
        let end = self.pos.checked_add(len)?;
        let slice = self.data.get(self.pos..end)?;
        self.pos = end;
        Some(slice)
    }

    fn u8(&mut self) -> Option<u8> {
        Some(self.take(1)?[0])
    }

    fn bool(&mut self) -> Option<bool> {
        match self.u8()? {
            0 => Some(false),
            1 => Some(true),
            _ => None,
        }
    }

    fn u16(&mut self) -> Option<u16> {
        Some(u16::from_le_bytes(self.take(2)?.try_into().ok()?))
    }

    fn u32(&mut self) -> Option<u32> {
        Some(u32::from_le_bytes(self.take(4)?.try_into().ok()?))
    }

    fn u64(&mut self) -> Option<u64> {
        Some(u64::from_le_bytes(self.take(8)?.try_into().ok()?))
    }

    fn i64(&mut self) -> Option<i64> {
        Some(i64::from_le_bytes(self.take(8)?.try_into().ok()?))
    }

    fn bytes32(&mut self) -> Option<[u8; 32]> {
        self.take(32)?.try_into().ok()
    }

    fn string(&mut self) -> Option<String> {
        let len = self.u32()? as usize;
        if len > MAX_INSTITUTION_NAME_LEN {
            return None;
        }
        let bytes = self.take(len)?;
        std::str::from_utf8(bytes).ok().map(ToString::to_string)
    }

    fn pubkeys(&mut self, slots: usize) -> Option<Vec<[u8; 32]>> {
        let mut out = Vec::with_capacity(slots);
        for _ in 0..slots {
            out.push(self.bytes32()?);
        }
        Some(out)
    }
}

fn is_default_pubkey(key: &[u8; 32]) -> bool {
    key.iter().all(|b| *b == 0)
}

/// Decode an Anchor `Identity` account buffer.
///
/// Trailing Anchor allocation padding is allowed; a wrong discriminator,
/// truncation, invalid bool byte, zero identity hash/primary admin, or a
/// pending revocation without a target wallet is rejected (fail closed). A
/// zero recovery wallet is valid after guardianship revocation clears it.
pub fn parse_identity(data: &[u8]) -> Option<ParsedIdentity> {
    if !data.starts_with(&IDENTITY_DISCRIMINATOR) {
        return None;
    }
    let mut r = Reader::new(data);
    r.take(8)?;
    let identity_hash = r.bytes32()?;
    let primary_admin = r.bytes32()?;
    let recovery = r.bytes32()?;
    let parcel_count = r.u16()?;
    let created_at = r.i64()?;
    let updated_at = r.i64()?;
    let pending_revocation = r.bool()?;
    let pending_new_admin = r.bytes32()?;
    let revoke_after = r.i64()?;
    let pq_keyset_root = r.bytes32()?;
    let pq_keyset_epoch = r.u64()?;
    let wallet_count = r.u8()?;

    if is_default_pubkey(&identity_hash)
        || is_default_pubkey(&primary_admin)
        || wallet_count > MAX_IDENTITY_WALLETS
    {
        return None;
    }
    if pending_revocation && (is_default_pubkey(&pending_new_admin) || revoke_after <= 0) {
        return None;
    }

    Some(ParsedIdentity {
        identity_hash,
        primary_admin,
        recovery,
        parcel_count,
        created_at,
        updated_at,
        pending_revocation,
        pending_new_admin,
        revoke_after,
        pq_keyset_root,
        pq_keyset_epoch,
        wallet_count,
    })
}

/// Decode an Anchor `IdentityWalletBinding` account buffer.
///
/// Rejects wrong discriminator, truncation, zero identity/admin/wallet, an
/// unknown role, or a negative expiry/revocation timestamp.
pub fn parse_identity_wallet_binding(data: &[u8]) -> Option<ParsedIdentityWalletBinding> {
    if !data.starts_with(&IDENTITY_WALLET_BINDING_DISCRIMINATOR) {
        return None;
    }
    let mut r = Reader::new(data);
    r.take(8)?;
    let identity = r.bytes32()?;
    let admin = r.bytes32()?;
    let wallet = r.bytes32()?;
    let role = r.u8()?;
    let added_at = r.i64()?;
    let expires_at = r.i64()?;
    let revoked_at = r.i64()?;

    if is_default_pubkey(&identity)
        || is_default_pubkey(&admin)
        || is_default_pubkey(&wallet)
        || role > MAX_WALLET_ROLE
        || expires_at < 0
        || revoked_at < 0
    {
        return None;
    }

    Some(ParsedIdentityWalletBinding {
        identity,
        admin,
        wallet,
        role,
        added_at,
        expires_at,
        revoked_at,
    })
}

/// Decode an Anchor `PqRotation` account buffer.
///
/// Rejects wrong discriminator, truncation, zero `identity`/`new_root`/
/// `requested_by`, epoch zero, or `effective_at` before `requested_at`.
pub fn parse_pq_rotation(data: &[u8]) -> Option<ParsedPqRotation> {
    if !data.starts_with(&PQ_ROTATION_DISCRIMINATOR) {
        return None;
    }
    let mut r = Reader::new(data);
    r.take(8)?;
    let identity = r.bytes32()?;
    let new_root = r.bytes32()?;
    let new_epoch = r.u64()?;
    let requested_at = r.i64()?;
    let effective_at = r.i64()?;
    let requested_by = r.bytes32()?;

    if is_default_pubkey(&identity)
        || is_default_pubkey(&new_root)
        || is_default_pubkey(&requested_by)
        || new_epoch == 0
        || effective_at < requested_at
    {
        return None;
    }

    Some(ParsedPqRotation {
        identity,
        new_root,
        new_epoch,
        requested_at,
        effective_at,
        requested_by,
    })
}

/// Decode an Anchor `Succession` account buffer.
///
/// Rejects wrong discriminator, truncation, zero identity/successor, unknown
/// kind, invalid validator/endorser counts, duplicate validators or endorsers,
/// endorsers outside the declared validator set, and an endorser count that
/// disagrees with `validations_count`. Default validator padding is dropped.
pub fn parse_succession(data: &[u8]) -> Option<ParsedSuccession> {
    if !data.starts_with(&SUCCESSION_DISCRIMINATOR) {
        return None;
    }
    let mut r = Reader::new(data);
    r.take(8)?;
    let identity = r.bytes32()?;
    let successor = r.bytes32()?;
    let kind = r.u8()?;
    let requested_at = r.i64()?;
    let effective_at = r.i64()?;
    let grace_secs = r.i64()?;
    let required = r.u8()?;
    let validations_count = r.u8()?;
    let validator_slots = r.pubkeys(MAX_VALIDATORS)?;
    let endorser_slots = r.pubkeys(MAX_VALIDATORS)?;
    let endorsers_count = r.u8()?;

    if is_default_pubkey(&identity)
        || is_default_pubkey(&successor)
        || kind > MAX_SUCCESSION_KIND
        || effective_at < requested_at
        || grace_secs <= 0
    {
        return None;
    }

    let validators: Vec<[u8; 32]> = validator_slots
        .into_iter()
        .filter(|key| !is_default_pubkey(key))
        .collect();
    let mut seen_validators = HashSet::with_capacity(validators.len());
    for validator in &validators {
        if !seen_validators.insert(*validator) {
            return None;
        }
    }
    if required == 0 || required as usize > validators.len() {
        return None;
    }
    if (kind == 3 || kind == 4) && required < MIN_GUARDIANSHIP_VALIDATIONS {
        return None;
    }

    let endorsers_count_usize = endorsers_count as usize;
    if endorsers_count_usize > MAX_VALIDATORS
        || validations_count != endorsers_count
        || validations_count > required
    {
        return None;
    }
    let endorsers = endorser_slots[..endorsers_count_usize].to_vec();
    let mut seen_endorsers = HashSet::with_capacity(endorsers.len());
    for endorser in &endorsers {
        if is_default_pubkey(endorser)
            || !seen_validators.contains(endorser)
            || !seen_endorsers.insert(*endorser)
        {
            return None;
        }
    }

    Some(ParsedSuccession {
        identity,
        successor,
        kind,
        requested_at,
        effective_at,
        grace_secs,
        required,
        validations_count,
        validators,
        endorsers,
        endorsers_count,
    })
}

/// Decode an Anchor `InstitutionalIdentity` account buffer.
///
/// Trailing Anchor allocation padding is allowed; a wrong discriminator,
/// truncated buffer, invalid UTF-8, oversized name, or out-of-range
/// `member_count`/`status` is rejected (fail closed).
pub fn parse_institutional_identity(data: &[u8]) -> Option<ParsedInstitutionalIdentity> {
    if !data.starts_with(&INSTITUTIONAL_IDENTITY_DISCRIMINATOR) {
        return None;
    }
    let mut r = Reader::new(data);
    r.take(8)?;
    let name = r.string()?;
    let identity_hash = r.bytes32()?;
    let authority_wallet = r.bytes32()?;
    let slots = r.pubkeys(MAX_INSTITUTIONAL_MEMBERS)?;
    let member_count = r.u8()?;
    let required_signatures = r.u8()?;
    let status = r.u8()?;
    let created_at = r.i64()?;
    let updated_at = r.i64()?;

    let member_count_usize = member_count as usize;
    if member_count_usize == 0
        || member_count_usize > MAX_INSTITUTIONAL_MEMBERS
        || status > MAX_INSTITUTIONAL_STATUS
        || required_signatures == 0
        || required_signatures > member_count
    {
        return None;
    }
    let members = slots[..member_count_usize].to_vec();
    // A zero slot inside the declared member range would be an invalid
    // on-chain member; reject rather than expose a fake wallet.
    if members.iter().any(is_default_pubkey) {
        return None;
    }

    Some(ParsedInstitutionalIdentity {
        name,
        identity_hash,
        authority_wallet,
        members,
        member_count,
        required_signatures,
        status,
        created_at,
        updated_at,
    })
}

/// Decode an Anchor `InstitutionalSignature` account buffer.
///
/// Trailing Anchor allocation padding is allowed; a wrong discriminator,
/// truncated buffer, or out-of-range `signer_count` is rejected.
pub fn parse_institutional_signature(data: &[u8]) -> Option<ParsedInstitutionalSignature> {
    if !data.starts_with(&INSTITUTIONAL_SIGNATURE_DISCRIMINATOR) {
        return None;
    }
    let mut r = Reader::new(data);
    r.take(8)?;
    let institutional_identity = r.bytes32()?;
    let action_hash = r.bytes32()?;
    let slots = r.pubkeys(MAX_INSTITUTIONAL_MEMBERS)?;
    let signer_count = r.u8()?;
    let signed_at = r.i64()?;

    let signer_count_usize = signer_count as usize;
    if signer_count_usize == 0 || signer_count_usize > MAX_INSTITUTIONAL_MEMBERS {
        return None;
    }
    let signer_wallets = slots[..signer_count_usize].to_vec();
    if signer_wallets.iter().any(is_default_pubkey) {
        return None;
    }

    Some(ParsedInstitutionalSignature {
        institutional_identity,
        action_hash,
        signer_wallets,
        signer_count,
        signed_at,
    })
}

/// Decode an Anchor `MemberPqKeyRotation` account buffer (Q-039).
///
/// Append-only record: trailing Anchor padding is allowed; a wrong
/// discriminator, truncated buffer, out-of-range enum value, inconsistent
/// version/status or a non-nonzero hash is rejected (fail closed).
pub fn parse_member_pq_key_rotation(data: &[u8]) -> Option<ParsedMemberPqKeyRotation> {
    if !data.starts_with(&MEMBER_PQ_KEY_ROTATION_DISCRIMINATOR) {
        return None;
    }
    let mut r = Reader::new(data);
    r.take(8)?;
    let institutional_identity = r.bytes32()?;
    let member_wallet = r.bytes32()?;
    let previous_key_hash = r.bytes32()?;
    let new_key_hash = r.bytes32()?;
    let previous_key_version = r.u64()?;
    let new_key_version = r.u64()?;
    let algorithm_id = r.u8()?;
    let reason_code = r.u8()?;
    let requested_by = r.bytes32()?;
    let requested_at = r.i64()?;
    let effective_at = r.i64()?;
    let consent_digest = r.bytes32()?;
    let consented_by = r.bytes32()?;
    let consented_at = r.i64()?;
    let applied_at = r.i64()?;
    let cancelled_at = r.i64()?;
    let status = r.u8()?;

    if is_default_pubkey(&previous_key_hash)
        || is_default_pubkey(&new_key_hash)
        || previous_key_hash == new_key_hash
        || previous_key_version == 0
        || new_key_version != previous_key_version + 1
        || !(1..=3).contains(&algorithm_id)
        || reason_code > 4
        || status > 2
        || effective_at < requested_at
        || consented_at < 0
        || applied_at < 0
        || cancelled_at < 0
    {
        return None;
    }
    if status == 1 && (is_default_pubkey(&consent_digest) || applied_at == 0) {
        return None;
    }
    if status != 1 && applied_at != 0 {
        return None;
    }

    Some(ParsedMemberPqKeyRotation {
        institutional_identity,
        member_wallet,
        previous_key_hash,
        new_key_hash,
        previous_key_version,
        new_key_version,
        algorithm_id,
        reason_code,
        requested_by,
        requested_at,
        effective_at,
        consent_digest,
        consented_by,
        consented_at,
        applied_at,
        cancelled_at,
        status,
    })
}

/// Decode any of the seven `terra_identity` account types by discriminator.
pub fn parse_identity_account(data: &[u8]) -> Option<ParsedIdentityAccount> {
    if let Some(identity) = parse_identity(data) {
        Some(ParsedIdentityAccount::Identity(identity))
    } else if let Some(binding) = parse_identity_wallet_binding(data) {
        Some(ParsedIdentityAccount::IdentityWalletBinding(binding))
    } else if let Some(rotation) = parse_pq_rotation(data) {
        Some(ParsedIdentityAccount::PqRotation(rotation))
    } else if let Some(succession) = parse_succession(data) {
        Some(ParsedIdentityAccount::Succession(succession))
    } else if let Some(identity) = parse_institutional_identity(data) {
        Some(ParsedIdentityAccount::InstitutionalIdentity(identity))
    } else if let Some(signature) = parse_institutional_signature(data) {
        Some(ParsedIdentityAccount::InstitutionalSignature(signature))
    } else {
        parse_member_pq_key_rotation(data).map(ParsedIdentityAccount::MemberPqKeyRotation)
    }
}

fn personhood_account_type(header: &[u8]) -> Option<&'static str> {
    PERSONHOOD_ACCOUNT_TYPES
        .iter()
        .find(|(disc, _)| header == disc.as_slice())
        .map(|(_, name)| *name)
}

fn is_identity_header(header: &[u8]) -> bool {
    header == IDENTITY_DISCRIMINATOR
        || header == IDENTITY_WALLET_BINDING_DISCRIMINATOR
        || header == PQ_ROTATION_DISCRIMINATOR
        || header == SUCCESSION_DISCRIMINATOR
        || header == INSTITUTIONAL_IDENTITY_DISCRIMINATOR
        || header == INSTITUTIONAL_SIGNATURE_DISCRIMINATOR
        || header == MEMBER_PQ_KEY_ROTATION_DISCRIMINATOR
        || personhood_account_type(header).is_some()
}

struct IdentityScan {
    /// Every account header that matched one of the identity account types.
    observed_keys: Vec<Pubkey>,
    accounts: Vec<(Pubkey, Vec<u8>)>,
}

/// Header-only discriminator scan followed by batched full-account fetch for
/// the typed identity account types (same two-phase read as the registry
/// indexer; Solana RPC has no cursor pagination — Q-034).
fn fetch_identity_accounts(
    client: &RpcClient,
    program_id: &Pubkey,
    batch_size: usize,
) -> Result<IdentityScan> {
    let config = RpcProgramAccountsConfig {
        filters: None,
        account_config: RpcAccountInfoConfig {
            encoding: Some(UiAccountEncoding::Base64),
            data_slice: Some(UiDataSliceConfig {
                offset: 0,
                length: 8,
            }),
            ..Default::default()
        },
        with_context: None,
        sort_results: None,
    };
    let headers = client
        .get_program_ui_accounts_with_config(program_id, config)
        .with_context(|| "header-only identity program account scan failed")?;

    let mut observed_keys = Vec::with_capacity(headers.len());
    for (pubkey, ui_account) in headers {
        if ui_account
            .data
            .decode()
            .is_some_and(|header| is_identity_header(&header))
        {
            observed_keys.push(pubkey);
        }
    }

    let batch_size = batch_size.max(1);
    let mut accounts = Vec::with_capacity(observed_keys.len());
    for chunk in observed_keys.chunks(batch_size) {
        let fetched = client
            .get_multiple_accounts(chunk)
            .with_context(|| "batched identity full-account fetch failed")?;
        for (pubkey, account) in chunk.iter().zip(fetched) {
            if let Some(account) = account {
                accounts.push((*pubkey, account.data));
            }
        }
    }
    Ok(IdentityScan {
        observed_keys,
        accounts,
    })
}

fn provenance_columns(provenance: &AccountProvenance) -> (bool, Option<i64>, Option<&str>) {
    let verified = provenance.is_verified();
    let chain_slot = if verified {
        provenance.slot.map(|slot| slot as i64)
    } else {
        None
    };
    let chain_signature = if verified {
        provenance.signature.as_deref()
    } else {
        None
    };
    (verified, chain_slot, chain_signature)
}

/// Typed mirror upsert for `Identity`.
pub(crate) async fn upsert_identity_account(
    pool: &PgPool,
    pubkey: &Pubkey,
    identity: &ParsedIdentity,
    provenance: &AccountProvenance,
) -> Result<()> {
    let pda = pubkey.to_string();
    let identity_hash = hex::encode(identity.identity_hash);
    let primary_admin = Pubkey::new_from_array(identity.primary_admin).to_string();
    let recovery = Pubkey::new_from_array(identity.recovery).to_string();
    let pending_new_admin = Pubkey::new_from_array(identity.pending_new_admin).to_string();
    let pq_keyset_root = hex::encode(identity.pq_keyset_root);
    let pq_keyset_epoch = i64::try_from(identity.pq_keyset_epoch)
        .context("identity pq_keyset_epoch exceeds BIGINT")?;
    let (verified, chain_slot, chain_signature) = provenance_columns(provenance);

    sqlx::query(
        r#"
        INSERT INTO identity_accounts (
            pda, identity_hash, primary_admin, recovery, parcel_count, created_at,
            updated_at, pending_revocation, pending_new_admin, revoke_after,
            pq_keyset_root, pq_keyset_epoch, wallet_count, chain_verified,
            chain_slot, chain_signature, mirrored_at
        ) VALUES (
            $1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15, $16, now()
        )
        ON CONFLICT (pda) DO UPDATE SET
            identity_hash = EXCLUDED.identity_hash,
            primary_admin = EXCLUDED.primary_admin,
            recovery = EXCLUDED.recovery,
            parcel_count = EXCLUDED.parcel_count,
            created_at = EXCLUDED.created_at,
            updated_at = EXCLUDED.updated_at,
            pending_revocation = EXCLUDED.pending_revocation,
            pending_new_admin = EXCLUDED.pending_new_admin,
            revoke_after = EXCLUDED.revoke_after,
            pq_keyset_root = EXCLUDED.pq_keyset_root,
            pq_keyset_epoch = EXCLUDED.pq_keyset_epoch,
            wallet_count = EXCLUDED.wallet_count,
            chain_verified = EXCLUDED.chain_verified,
            chain_slot = EXCLUDED.chain_slot,
            chain_signature = EXCLUDED.chain_signature,
            mirrored_at = now()
        "#,
    )
    .bind(&pda)
    .bind(&identity_hash)
    .bind(&primary_admin)
    .bind(&recovery)
    .bind(identity.parcel_count as i32)
    .bind(identity.created_at)
    .bind(identity.updated_at)
    .bind(identity.pending_revocation)
    .bind(&pending_new_admin)
    .bind(identity.revoke_after)
    .bind(&pq_keyset_root)
    .bind(pq_keyset_epoch)
    .bind(identity.wallet_count as i16)
    .bind(verified)
    .bind(chain_slot)
    .bind(chain_signature)
    .execute(pool)
    .await
    .with_context(|| format!("identity mirror failed for {pubkey}"))?;
    Ok(())
}

/// Typed mirror upsert for `IdentityWalletBinding`.
pub(crate) async fn upsert_identity_wallet_binding(
    pool: &PgPool,
    pubkey: &Pubkey,
    binding: &ParsedIdentityWalletBinding,
    provenance: &AccountProvenance,
) -> Result<()> {
    let pda = pubkey.to_string();
    let identity = Pubkey::new_from_array(binding.identity).to_string();
    let admin = Pubkey::new_from_array(binding.admin).to_string();
    let wallet = Pubkey::new_from_array(binding.wallet).to_string();
    let (verified, chain_slot, chain_signature) = provenance_columns(provenance);

    sqlx::query(
        r#"
        INSERT INTO identity_wallet_bindings (
            pda, identity, admin, wallet, role, added_at, expires_at, revoked_at,
            chain_verified, chain_slot, chain_signature, mirrored_at
        ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, now())
        ON CONFLICT (pda) DO UPDATE SET
            identity = EXCLUDED.identity,
            admin = EXCLUDED.admin,
            wallet = EXCLUDED.wallet,
            role = EXCLUDED.role,
            added_at = EXCLUDED.added_at,
            expires_at = EXCLUDED.expires_at,
            revoked_at = EXCLUDED.revoked_at,
            chain_verified = EXCLUDED.chain_verified,
            chain_slot = EXCLUDED.chain_slot,
            chain_signature = EXCLUDED.chain_signature,
            mirrored_at = now()
        "#,
    )
    .bind(&pda)
    .bind(&identity)
    .bind(&admin)
    .bind(&wallet)
    .bind(binding.role as i16)
    .bind(binding.added_at)
    .bind(binding.expires_at)
    .bind(binding.revoked_at)
    .bind(verified)
    .bind(chain_slot)
    .bind(chain_signature)
    .execute(pool)
    .await
    .with_context(|| format!("identity wallet binding mirror failed for {pubkey}"))?;
    Ok(())
}

/// Typed mirror upsert for `PqRotation`.
pub(crate) async fn upsert_pq_rotation(
    pool: &PgPool,
    pubkey: &Pubkey,
    rotation: &ParsedPqRotation,
    provenance: &AccountProvenance,
) -> Result<()> {
    let pda = pubkey.to_string();
    let identity = Pubkey::new_from_array(rotation.identity).to_string();
    let new_root = hex::encode(rotation.new_root);
    let new_epoch =
        i64::try_from(rotation.new_epoch).context("pq rotation new_epoch exceeds BIGINT")?;
    let requested_by = Pubkey::new_from_array(rotation.requested_by).to_string();
    let (verified, chain_slot, chain_signature) = provenance_columns(provenance);

    sqlx::query(
        r#"
        INSERT INTO pq_rotations (
            pda, identity, new_root, new_epoch, requested_at, effective_at,
            requested_by, chain_verified, chain_slot, chain_signature, mirrored_at
        ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, now())
        ON CONFLICT (pda) DO UPDATE SET
            identity = EXCLUDED.identity,
            new_root = EXCLUDED.new_root,
            new_epoch = EXCLUDED.new_epoch,
            requested_at = EXCLUDED.requested_at,
            effective_at = EXCLUDED.effective_at,
            requested_by = EXCLUDED.requested_by,
            chain_verified = EXCLUDED.chain_verified,
            chain_slot = EXCLUDED.chain_slot,
            chain_signature = EXCLUDED.chain_signature,
            mirrored_at = now()
        "#,
    )
    .bind(&pda)
    .bind(&identity)
    .bind(&new_root)
    .bind(new_epoch)
    .bind(rotation.requested_at)
    .bind(rotation.effective_at)
    .bind(&requested_by)
    .bind(verified)
    .bind(chain_slot)
    .bind(chain_signature)
    .execute(pool)
    .await
    .with_context(|| format!("pq rotation mirror failed for {pubkey}"))?;
    Ok(())
}

/// Typed mirror upsert for `Succession`.
pub(crate) async fn upsert_succession_account(
    pool: &PgPool,
    pubkey: &Pubkey,
    succession: &ParsedSuccession,
    provenance: &AccountProvenance,
) -> Result<()> {
    let pda = pubkey.to_string();
    let identity = Pubkey::new_from_array(succession.identity).to_string();
    let successor = Pubkey::new_from_array(succession.successor).to_string();
    let validators: Vec<String> = succession
        .validators
        .iter()
        .map(|key| Pubkey::new_from_array(*key).to_string())
        .collect();
    let endorsers: Vec<String> = succession
        .endorsers
        .iter()
        .map(|key| Pubkey::new_from_array(*key).to_string())
        .collect();
    let validators_json = serde_json::to_string(&validators)?;
    let endorsers_json = serde_json::to_string(&endorsers)?;
    let (verified, chain_slot, chain_signature) = provenance_columns(provenance);

    sqlx::query(
        r#"
        INSERT INTO succession_accounts (
            pda, identity, successor, kind, requested_at, effective_at,
            grace_secs, required, validations_count, validators, endorsers,
            endorsers_count, chain_verified, chain_slot, chain_signature,
            mirrored_at
        ) VALUES (
            $1, $2, $3, $4, $5, $6, $7, $8, $9, $10::jsonb, $11::jsonb,
            $12, $13, $14, $15, now()
        )
        ON CONFLICT (pda) DO UPDATE SET
            identity = EXCLUDED.identity,
            successor = EXCLUDED.successor,
            kind = EXCLUDED.kind,
            requested_at = EXCLUDED.requested_at,
            effective_at = EXCLUDED.effective_at,
            grace_secs = EXCLUDED.grace_secs,
            required = EXCLUDED.required,
            validations_count = EXCLUDED.validations_count,
            validators = EXCLUDED.validators,
            endorsers = EXCLUDED.endorsers,
            endorsers_count = EXCLUDED.endorsers_count,
            chain_verified = EXCLUDED.chain_verified,
            chain_slot = EXCLUDED.chain_slot,
            chain_signature = EXCLUDED.chain_signature,
            mirrored_at = now()
        "#,
    )
    .bind(&pda)
    .bind(&identity)
    .bind(&successor)
    .bind(succession.kind as i16)
    .bind(succession.requested_at)
    .bind(succession.effective_at)
    .bind(succession.grace_secs)
    .bind(succession.required as i16)
    .bind(succession.validations_count as i16)
    .bind(&validators_json)
    .bind(&endorsers_json)
    .bind(succession.endorsers_count as i16)
    .bind(verified)
    .bind(chain_slot)
    .bind(chain_signature)
    .execute(pool)
    .await
    .with_context(|| format!("succession mirror failed for {pubkey}"))?;
    Ok(())
}

/// Typed mirror upsert for `InstitutionalIdentity`.
pub(crate) async fn upsert_institutional_identity(
    pool: &PgPool,
    pubkey: &Pubkey,
    identity: &ParsedInstitutionalIdentity,
    provenance: &AccountProvenance,
) -> Result<()> {
    let pda = pubkey.to_string();
    let identity_hash = hex::encode(identity.identity_hash);
    let authority_wallet = Pubkey::new_from_array(identity.authority_wallet).to_string();
    let members: Vec<String> = identity
        .members
        .iter()
        .map(|key| Pubkey::new_from_array(*key).to_string())
        .collect();
    let members_json = serde_json::to_string(&members)?;
    let (verified, chain_slot, chain_signature) = provenance_columns(provenance);

    sqlx::query(
        r#"
        INSERT INTO institutional_identities (
            pda, identity_hash, name, authority_wallet, members, member_count,
            required_signatures, status, created_at, updated_at,
            chain_verified, chain_slot, chain_signature, mirrored_at
        ) VALUES ($1, $2, $3, $4, $5::jsonb, $6, $7, $8, $9, $10, $11, $12, $13, now())
        ON CONFLICT (pda) DO UPDATE SET
            identity_hash = EXCLUDED.identity_hash,
            name = EXCLUDED.name,
            authority_wallet = EXCLUDED.authority_wallet,
            members = EXCLUDED.members,
            member_count = EXCLUDED.member_count,
            required_signatures = EXCLUDED.required_signatures,
            status = EXCLUDED.status,
            created_at = EXCLUDED.created_at,
            updated_at = EXCLUDED.updated_at,
            chain_verified = EXCLUDED.chain_verified,
            chain_slot = EXCLUDED.chain_slot,
            chain_signature = EXCLUDED.chain_signature,
            mirrored_at = now()
        "#,
    )
    .bind(&pda)
    .bind(&identity_hash)
    .bind(&identity.name)
    .bind(&authority_wallet)
    .bind(&members_json)
    .bind(identity.member_count as i16)
    .bind(identity.required_signatures as i16)
    .bind(identity.status as i16)
    .bind(identity.created_at)
    .bind(identity.updated_at)
    .bind(verified)
    .bind(chain_slot)
    .bind(chain_signature)
    .execute(pool)
    .await
    .with_context(|| format!("institutional identity mirror failed for {pubkey}"))?;
    Ok(())
}

/// Typed mirror upsert for `InstitutionalSignature`.
pub(crate) async fn upsert_institutional_signature(
    pool: &PgPool,
    pubkey: &Pubkey,
    signature: &ParsedInstitutionalSignature,
    provenance: &AccountProvenance,
) -> Result<()> {
    let pda = pubkey.to_string();
    let institutional_identity =
        Pubkey::new_from_array(signature.institutional_identity).to_string();
    let action_hash = hex::encode(signature.action_hash);
    let signer_wallets: Vec<String> = signature
        .signer_wallets
        .iter()
        .map(|key| Pubkey::new_from_array(*key).to_string())
        .collect();
    let signer_wallets_json = serde_json::to_string(&signer_wallets)?;
    let (verified, chain_slot, chain_signature) = provenance_columns(provenance);

    sqlx::query(
        r#"
        INSERT INTO institutional_signatures (
            pda, institutional_identity, action_hash, signer_wallets,
            signer_count, signed_at, chain_verified, chain_slot,
            chain_signature, mirrored_at
        ) VALUES ($1, $2, $3, $4::jsonb, $5, $6, $7, $8, $9, now())
        ON CONFLICT (pda) DO UPDATE SET
            institutional_identity = EXCLUDED.institutional_identity,
            action_hash = EXCLUDED.action_hash,
            signer_wallets = EXCLUDED.signer_wallets,
            signer_count = EXCLUDED.signer_count,
            signed_at = EXCLUDED.signed_at,
            chain_verified = EXCLUDED.chain_verified,
            chain_slot = EXCLUDED.chain_slot,
            chain_signature = EXCLUDED.chain_signature,
            mirrored_at = now()
        "#,
    )
    .bind(&pda)
    .bind(&institutional_identity)
    .bind(&action_hash)
    .bind(&signer_wallets_json)
    .bind(signature.signer_count as i16)
    .bind(signature.signed_at)
    .bind(verified)
    .bind(chain_slot)
    .bind(chain_signature)
    .execute(pool)
    .await
    .with_context(|| format!("institutional signature mirror failed for {pubkey}"))?;
    Ok(())
}

/// Typed mirror upsert for the append-only `MemberPqKeyRotation` PDA (Q-039).
pub(crate) async fn upsert_member_pq_key_rotation(
    pool: &PgPool,
    pubkey: &Pubkey,
    rotation: &ParsedMemberPqKeyRotation,
    provenance: &AccountProvenance,
) -> Result<()> {
    let pda = pubkey.to_string();
    let institutional_identity =
        Pubkey::new_from_array(rotation.institutional_identity).to_string();
    let member_wallet = Pubkey::new_from_array(rotation.member_wallet).to_string();
    let previous_key_hash = hex::encode(rotation.previous_key_hash);
    let new_key_hash = hex::encode(rotation.new_key_hash);
    let requested_by = Pubkey::new_from_array(rotation.requested_by).to_string();
    let consent_digest = hex::encode(rotation.consent_digest);
    let consented_by = Pubkey::new_from_array(rotation.consented_by).to_string();
    let (verified, chain_slot, chain_signature) = provenance_columns(provenance);

    sqlx::query(
        r#"
        INSERT INTO member_pq_key_rotations (
            pda, institutional_identity, member_wallet, previous_key_hash,
            new_key_hash, previous_key_version, new_key_version, algorithm_id,
            reason_code, requested_by, requested_at, effective_at,
            consent_digest, consented_by, consented_at, applied_at, cancelled_at,
            status, chain_verified, chain_slot, chain_signature, mirrored_at
        ) VALUES (
            $1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15,
            $16, $17, $18, $19, $20, $21, now()
        )
        ON CONFLICT (pda) DO UPDATE SET
            institutional_identity = EXCLUDED.institutional_identity,
            member_wallet = EXCLUDED.member_wallet,
            previous_key_hash = EXCLUDED.previous_key_hash,
            new_key_hash = EXCLUDED.new_key_hash,
            previous_key_version = EXCLUDED.previous_key_version,
            new_key_version = EXCLUDED.new_key_version,
            algorithm_id = EXCLUDED.algorithm_id,
            reason_code = EXCLUDED.reason_code,
            requested_by = EXCLUDED.requested_by,
            requested_at = EXCLUDED.requested_at,
            effective_at = EXCLUDED.effective_at,
            consent_digest = EXCLUDED.consent_digest,
            consented_by = EXCLUDED.consented_by,
            consented_at = EXCLUDED.consented_at,
            applied_at = EXCLUDED.applied_at,
            cancelled_at = EXCLUDED.cancelled_at,
            status = EXCLUDED.status,
            chain_verified = EXCLUDED.chain_verified,
            chain_slot = EXCLUDED.chain_slot,
            chain_signature = EXCLUDED.chain_signature,
            mirrored_at = now()
        "#,
    )
    .bind(&pda)
    .bind(&institutional_identity)
    .bind(&member_wallet)
    .bind(&previous_key_hash)
    .bind(&new_key_hash)
    .bind(rotation.previous_key_version as i64)
    .bind(rotation.new_key_version as i64)
    .bind(rotation.algorithm_id as i16)
    .bind(rotation.reason_code as i16)
    .bind(&requested_by)
    .bind(rotation.requested_at)
    .bind(rotation.effective_at)
    .bind(&consent_digest)
    .bind(&consented_by)
    .bind(rotation.consented_at)
    .bind(rotation.applied_at)
    .bind(rotation.cancelled_at)
    .bind(rotation.status as i16)
    .bind(verified)
    .bind(chain_slot)
    .bind(chain_signature)
    .execute(pool)
    .await
    .with_context(|| format!("member PQ key rotation mirror failed for {pubkey}"))?;
    Ok(())
}

/// Delete mirrored `PqRotation` rows whose PDAs are absent from a complete
/// identity-program scan (cancel/apply close the on-chain PDA).
pub(crate) async fn prune_pq_rotations(pool: &PgPool, observed_keys: &[Pubkey]) -> Result<u64> {
    let observed_pdas: Vec<String> = observed_keys.iter().map(ToString::to_string).collect();
    let result = sqlx::query("DELETE FROM pq_rotations WHERE NOT (pda = ANY($1::text[]))")
        .bind(&observed_pdas)
        .execute(pool)
        .await
        .context("pruning closed pq rotation mirrors failed")?;
    Ok(result.rows_affected())
}

/// Generic provenance-preserving mirror for personhood/MHE accounts
/// (migration 0071). Stores raw bytes so future typed projections can be added
/// without losing account history; no nullifier value is exposed via a route.
pub(crate) async fn upsert_identity_personhood_account(
    pool: &PgPool,
    pubkey: &Pubkey,
    account_type: &str,
    data: &[u8],
    provenance: &AccountProvenance,
) -> Result<()> {
    let pda = pubkey.to_string();
    let discriminator = hex::encode(&data[..8.min(data.len())]);
    let (verified, chain_slot, chain_signature) = provenance_columns(provenance);
    sqlx::query(
        r#"
        INSERT INTO identity_personhood_accounts (
            pda, account_type, discriminator, data, chain_verified, chain_slot,
            chain_signature, mirrored_at
        ) VALUES ($1, $2, $3, $4, $5, $6, $7, now())
        ON CONFLICT (pda) DO UPDATE SET
            account_type = EXCLUDED.account_type,
            discriminator = EXCLUDED.discriminator,
            data = EXCLUDED.data,
            chain_verified = EXCLUDED.chain_verified,
            chain_slot = EXCLUDED.chain_slot,
            chain_signature = EXCLUDED.chain_signature,
            mirrored_at = now()
        "#,
    )
    .bind(&pda)
    .bind(account_type)
    .bind(&discriminator)
    .bind(data)
    .bind(verified)
    .bind(chain_slot)
    .bind(chain_signature)
    .execute(pool)
    .await
    .with_context(|| format!("identity personhood mirror failed for {pubkey}"))?;
    Ok(())
}

/// Single identity-program poll. Per-account failures are isolated.
///
/// `PqRotation` PDAs are closed by cancel/apply; after a complete scan any
/// mirrored rotation whose PDA is no longer present on chain is deleted so a
/// stale pending rotation is never served.
pub(crate) async fn poll_identity_once(
    client: &RpcClient,
    pool: &PgPool,
    batch_size: usize,
) -> Result<usize> {
    let program_id = Pubkey::from_str(IDENTITY_PROGRAM_ID)
        .with_context(|| format!("invalid identity program id: {IDENTITY_PROGRAM_ID}"))?;
    let IdentityScan {
        observed_keys,
        accounts,
    } = fetch_identity_accounts(client, &program_id, batch_size)?;
    let mut upserted = 0usize;
    let mut failed = 0usize;
    for (pubkey, data) in accounts {
        if parse_identity_account(&data).is_none() {
            let header: [u8; 8] = match data.get(..8).and_then(|s| s.try_into().ok()) {
                Some(h) => h,
                None => {
                    failed += 1;
                    continue;
                }
            };
            if let Some(account_type) = personhood_account_type(&header) {
                let provenance = resolve_provenance(client, &pubkey);
                match upsert_identity_personhood_account(
                    pool,
                    &pubkey,
                    account_type,
                    &data,
                    &provenance,
                )
                .await
                {
                    Ok(()) => upserted += 1,
                    Err(err) => {
                        warn!(%pubkey, error = %err, "identity personhood mirror failed; continuing");
                        failed += 1;
                    }
                }
                continue;
            }
            warn!(%pubkey, "identity account failed to decode; skipping");
            failed += 1;
            continue;
        }
        let parsed = parse_identity_account(&data).expect("checked above");
        let provenance = resolve_provenance(client, &pubkey);
        let result = match &parsed {
            ParsedIdentityAccount::Identity(identity) => {
                upsert_identity_account(pool, &pubkey, identity, &provenance).await
            }
            ParsedIdentityAccount::IdentityWalletBinding(binding) => {
                upsert_identity_wallet_binding(pool, &pubkey, binding, &provenance).await
            }
            ParsedIdentityAccount::PqRotation(rotation) => {
                upsert_pq_rotation(pool, &pubkey, rotation, &provenance).await
            }
            ParsedIdentityAccount::Succession(succession) => {
                upsert_succession_account(pool, &pubkey, succession, &provenance).await
            }
            ParsedIdentityAccount::InstitutionalIdentity(identity) => {
                upsert_institutional_identity(pool, &pubkey, identity, &provenance).await
            }
            ParsedIdentityAccount::InstitutionalSignature(signature) => {
                upsert_institutional_signature(pool, &pubkey, signature, &provenance).await
            }
            ParsedIdentityAccount::MemberPqKeyRotation(rotation) => {
                upsert_member_pq_key_rotation(pool, &pubkey, rotation, &provenance).await
            }
        };
        match result {
            Ok(()) => upserted += 1,
            Err(err) => {
                warn!(%pubkey, error = %err, "identity mirror failed; continuing");
                failed += 1;
            }
        }
    }

    // The header scan is a complete snapshot of identity-program accounts.
    prune_pq_rotations(pool, &observed_keys).await?;

    if failed > 0 {
        info!(upserted, failed, "identity poll: isolated failures");
    }
    Ok(upserted)
}

#[cfg(test)]
mod tests {
    use super::*;
    use sha2::{Digest, Sha256};

    /// Anchor discriminator derived from `sha256("account:" + name)[..8]`.
    fn anchor_account_discriminator(name: &str) -> [u8; 8] {
        let digest = Sha256::digest(format!("account:{name}").as_bytes());
        let mut out = [0u8; 8];
        out.copy_from_slice(&digest[..8]);
        out
    }

    fn key(byte: u8) -> [u8; 32] {
        [byte; 32]
    }

    fn identity_account_bytes() -> Vec<u8> {
        let mut out = IDENTITY_DISCRIMINATOR.to_vec();
        out.extend_from_slice(&key(1)); // identity_hash
        out.extend_from_slice(&key(2)); // primary_admin
        out.extend_from_slice(&key(3)); // recovery
        out.extend_from_slice(&2u16.to_le_bytes()); // parcel_count
        out.extend_from_slice(&1_700_000_000i64.to_le_bytes()); // created_at
        out.extend_from_slice(&1_700_000_100i64.to_le_bytes()); // updated_at
        out.push(1); // pending_revocation
        out.extend_from_slice(&key(4)); // pending_new_admin
        out.extend_from_slice(&1_700_100_000i64.to_le_bytes()); // revoke_after
        out.extend_from_slice(&key(5)); // pq_keyset_root
        out.extend_from_slice(&3u64.to_le_bytes()); // pq_keyset_epoch
        out.push(2); // wallet_count
        out.extend_from_slice(&[0u8; 16]); // trailing Anchor padding
        out
    }

    fn wallet_binding_bytes(
        identity: [u8; 32],
        admin: [u8; 32],
        wallet: [u8; 32],
        role: u8,
    ) -> Vec<u8> {
        let mut out = IDENTITY_WALLET_BINDING_DISCRIMINATOR.to_vec();
        out.extend_from_slice(&identity);
        out.extend_from_slice(&admin);
        out.extend_from_slice(&wallet);
        out.push(role);
        out.extend_from_slice(&1_700_000_000i64.to_le_bytes()); // added_at
        out.extend_from_slice(&1_700_500_000i64.to_le_bytes()); // expires_at
        out.extend_from_slice(&0i64.to_le_bytes()); // revoked_at
        out.extend_from_slice(&[0u8; 8]); // trailing padding
        out
    }

    fn pq_rotation_bytes(
        identity: [u8; 32],
        new_root: [u8; 32],
        new_epoch: u64,
        requested_at: i64,
        effective_at: i64,
        requested_by: [u8; 32],
    ) -> Vec<u8> {
        let mut out = PQ_ROTATION_DISCRIMINATOR.to_vec();
        out.extend_from_slice(&identity);
        out.extend_from_slice(&new_root);
        out.extend_from_slice(&new_epoch.to_le_bytes());
        out.extend_from_slice(&requested_at.to_le_bytes());
        out.extend_from_slice(&effective_at.to_le_bytes());
        out.extend_from_slice(&requested_by);
        out.extend_from_slice(&[0u8; 8]); // trailing padding
        out
    }

    fn succession_bytes(
        kind: u8,
        required: u8,
        validations_count: u8,
        validators: [[u8; 32]; 8],
        endorsers: [[u8; 32]; 8],
        endorsers_count: u8,
    ) -> Vec<u8> {
        let mut out = SUCCESSION_DISCRIMINATOR.to_vec();
        out.extend_from_slice(&key(30)); // identity
        out.extend_from_slice(&key(31)); // successor
        out.push(kind);
        out.extend_from_slice(&1_700_000_000i64.to_le_bytes()); // requested_at
        out.extend_from_slice(&1_701_000_000i64.to_le_bytes()); // effective_at
        out.extend_from_slice(&1_000_000i64.to_le_bytes()); // grace_secs
        out.push(required);
        out.push(validations_count);
        for v in validators {
            out.extend_from_slice(&v);
        }
        for e in endorsers {
            out.extend_from_slice(&e);
        }
        out.push(endorsers_count);
        out.extend_from_slice(&[0u8; 12]); // trailing Anchor padding
        out
    }

    fn identity_bytes(
        name: &str,
        member_count: u8,
        required_signatures: u8,
        status: u8,
        members: [[u8; 32]; 8],
    ) -> Vec<u8> {
        let mut out = INSTITUTIONAL_IDENTITY_DISCRIMINATOR.to_vec();
        out.extend_from_slice(&(name.len() as u32).to_le_bytes());
        out.extend_from_slice(name.as_bytes());
        out.extend_from_slice(&key(1)); // identity_hash
        out.extend_from_slice(&key(2)); // authority_wallet
        for m in members {
            out.extend_from_slice(&m);
        }
        out.push(member_count);
        out.push(required_signatures);
        out.push(status);
        out.extend_from_slice(&1_700_000_000i64.to_le_bytes());
        out.extend_from_slice(&1_700_000_500i64.to_le_bytes());
        // Trailing Anchor padding must be tolerated.
        out.extend_from_slice(&[0u8; 16]);
        out
    }

    fn signature_bytes(
        signer_count: u8,
        signers: [[u8; 32]; 8],
        signing_identity: [u8; 32],
    ) -> Vec<u8> {
        let mut out = INSTITUTIONAL_SIGNATURE_DISCRIMINATOR.to_vec();
        out.extend_from_slice(&signing_identity);
        out.extend_from_slice(&key(4)); // action_hash
        for s in signers {
            out.extend_from_slice(&s);
        }
        out.push(signer_count);
        out.extend_from_slice(&1_700_000_900i64.to_le_bytes());
        out.extend_from_slice(&[0u8; 8]);
        out
    }

    fn member_pq_rotation_bytes(status: u8, applied_at: i64) -> Vec<u8> {
        let mut out = MEMBER_PQ_KEY_ROTATION_DISCRIMINATOR.to_vec();
        out.extend_from_slice(&key(50)); // institutional_identity
        out.extend_from_slice(&key(51)); // member_wallet
        out.extend_from_slice(&key(52)); // previous_key_hash
        out.extend_from_slice(&key(53)); // new_key_hash
        out.extend_from_slice(&2u64.to_le_bytes()); // previous_key_version
        out.extend_from_slice(&3u64.to_le_bytes()); // new_key_version
        out.push(2); // algorithm_id (ML-DSA-65)
        out.push(1); // reason_code (scheduled)
        out.extend_from_slice(&key(54)); // requested_by
        out.extend_from_slice(&1_700_000_000i64.to_le_bytes()); // requested_at
        out.extend_from_slice(&1_700_259_200i64.to_le_bytes()); // effective_at (72 h)
        out.extend_from_slice(&key(55)); // consent_digest
        out.extend_from_slice(&key(56)); // consented_by
        out.extend_from_slice(&1_700_100_000i64.to_le_bytes()); // consented_at
        out.extend_from_slice(&applied_at.to_le_bytes());
        out.extend_from_slice(&0i64.to_le_bytes()); // cancelled_at
        out.push(status);
        out.extend_from_slice(&[0u8; 8]); // Anchor allocation padding
        out
    }

    fn two_validators_and_one_endorser() -> ([[u8; 32]; 8], [[u8; 32]; 8]) {
        let mut validators = [[0u8; 32]; 8];
        validators[0] = key(20);
        validators[1] = key(21);
        let mut endorsers = [[0u8; 32]; 8];
        endorsers[0] = key(20);
        (validators, endorsers)
    }

    #[test]
    fn discriminators_match_anchor_sha256_and_idl() {
        assert_eq!(
            anchor_account_discriminator("Identity"),
            IDENTITY_DISCRIMINATOR
        );
        assert_eq!(
            anchor_account_discriminator("IdentityWalletBinding"),
            IDENTITY_WALLET_BINDING_DISCRIMINATOR
        );
        assert_eq!(
            anchor_account_discriminator("PqRotation"),
            PQ_ROTATION_DISCRIMINATOR
        );
        assert_eq!(
            anchor_account_discriminator("Succession"),
            SUCCESSION_DISCRIMINATOR
        );
        assert_eq!(
            anchor_account_discriminator("InstitutionalIdentity"),
            INSTITUTIONAL_IDENTITY_DISCRIMINATOR
        );
        assert_eq!(
            anchor_account_discriminator("InstitutionalSignature"),
            INSTITUTIONAL_SIGNATURE_DISCRIMINATOR
        );
        assert_eq!(
            anchor_account_discriminator("MemberPqKeyRotation"),
            MEMBER_PQ_KEY_ROTATION_DISCRIMINATOR
        );
        assert_eq!(
            MEMBER_PQ_KEY_ROTATION_DISCRIMINATOR,
            [79, 247, 68, 107, 216, 85, 167, 186]
        );
        // Pinned from idl/terra_identity.json account entries.
        assert_eq!(IDENTITY_DISCRIMINATOR, [58, 132, 5, 12, 176, 164, 85, 112]);
        assert_eq!(
            IDENTITY_WALLET_BINDING_DISCRIMINATOR,
            [183, 225, 137, 107, 29, 102, 250, 111]
        );
        assert_eq!(
            PQ_ROTATION_DISCRIMINATOR,
            [137, 13, 201, 103, 173, 47, 202, 181]
        );
        assert_eq!(
            SUCCESSION_DISCRIMINATOR,
            [51, 87, 221, 243, 105, 19, 68, 109]
        );
        assert_eq!(
            INSTITUTIONAL_IDENTITY_DISCRIMINATOR,
            [16, 195, 74, 158, 105, 206, 33, 215]
        );
        assert_eq!(
            INSTITUTIONAL_SIGNATURE_DISCRIMINATOR,
            [95, 142, 123, 53, 141, 159, 147, 109]
        );
    }

    #[test]
    fn parses_identity_and_allows_cleared_recovery() {
        let data = identity_account_bytes();
        let parsed = parse_identity(&data).expect("valid identity account");
        assert_eq!(parsed.identity_hash, key(1));
        assert_eq!(parsed.primary_admin, key(2));
        assert_eq!(parsed.recovery, key(3));
        assert_eq!(parsed.parcel_count, 2);
        assert_eq!(parsed.created_at, 1_700_000_000);
        assert_eq!(parsed.updated_at, 1_700_000_100);
        assert!(parsed.pending_revocation);
        assert_eq!(parsed.pending_new_admin, key(4));
        assert_eq!(parsed.revoke_after, 1_700_100_000);
        assert_eq!(parsed.pq_keyset_root, key(5));
        assert_eq!(parsed.pq_keyset_epoch, 3);
        assert_eq!(parsed.wallet_count, 2);
        assert!(matches!(
            parse_identity_account(&data),
            Some(ParsedIdentityAccount::Identity(_))
        ));

        // Guardianship revocation clears recovery to the default pubkey.
        let mut cleared = data.clone();
        cleared[72..104].fill(0);
        assert_eq!(
            parse_identity(&cleared).expect("cleared recovery").recovery,
            [0u8; 32]
        );
    }

    #[test]
    fn rejects_invalid_identity_accounts() {
        let valid = identity_account_bytes();
        let mut wrong_disc = valid.clone();
        wrong_disc[0] ^= 0xff;
        assert!(parse_identity(&wrong_disc).is_none());
        assert!(parse_identity(&valid[..valid.len() - 20]).is_none());

        // Bool byte must be exactly 0 or 1 (offset after 8 disc + 3 keys + u16 + 2 i64).
        let mut bad_bool = valid.clone();
        bad_bool[8 + 32 * 3 + 2 + 8 + 8] = 2;
        assert!(parse_identity(&bad_bool).is_none());

        let mut zero_hash = valid.clone();
        zero_hash[8..40].fill(0);
        assert!(parse_identity(&zero_hash).is_none());

        let mut zero_owner = valid.clone();
        zero_owner[40..72].fill(0);
        assert!(parse_identity(&zero_owner).is_none());

        // wallet_count cannot exceed the on-chain cap.
        let mut too_many_wallets = valid.clone();
        too_many_wallets[203] = MAX_IDENTITY_WALLETS + 1;
        assert!(parse_identity(&too_many_wallets).is_none());

        // Pending revocation without a nonzero target wallet is invalid.
        let mut pending_zero_target = valid.clone();
        pending_zero_target[8 + 32 * 3 + 2 + 8 + 8] = 1;
        pending_zero_target[8 + 32 * 3 + 2 + 8 + 8 + 1..][..32].fill(0);
        assert!(parse_identity(&pending_zero_target).is_none());
    }

    #[test]
    fn parses_identity_wallet_binding_and_rejects_invalid_fields() {
        let data = wallet_binding_bytes(key(1), key(2), key(3), 1);
        let parsed = parse_identity_wallet_binding(&data).expect("valid wallet binding");
        assert_eq!(parsed.identity, key(1));
        assert_eq!(parsed.admin, key(2));
        assert_eq!(parsed.wallet, key(3));
        assert_eq!(parsed.role, 1);
        assert_eq!(parsed.added_at, 1_700_000_000);
        assert_eq!(parsed.expires_at, 1_700_500_000);
        assert_eq!(parsed.revoked_at, 0);
        assert!(matches!(
            parse_identity_account(&data),
            Some(ParsedIdentityAccount::IdentityWalletBinding(_))
        ));

        let mut wrong_disc = data.clone();
        wrong_disc[0] ^= 0xff;
        assert!(parse_identity_wallet_binding(&wrong_disc).is_none());
        assert!(parse_identity_wallet_binding(&data[..data.len() - 12]).is_none());
        // Role beyond READ_ONLY(2) is not a protocol role.
        assert!(
            parse_identity_wallet_binding(&wallet_binding_bytes(key(1), key(2), key(3), 3))
                .is_none()
        );
        assert!(
            parse_identity_wallet_binding(&wallet_binding_bytes([0; 32], key(2), key(3), 1))
                .is_none()
        );
        assert!(
            parse_identity_wallet_binding(&wallet_binding_bytes(key(1), key(2), [0; 32], 1))
                .is_none()
        );
    }

    #[test]
    fn parses_pq_rotation_and_rejects_invalid_fields() {
        let valid = pq_rotation_bytes(key(10), key(11), 4, 1_700_000_000, 1_700_259_200, key(12));
        let parsed = parse_pq_rotation(&valid).expect("valid pq rotation");
        assert_eq!(parsed.identity, key(10));
        assert_eq!(parsed.new_root, key(11));
        assert_eq!(parsed.new_epoch, 4);
        assert_eq!(parsed.requested_at, 1_700_000_000);
        assert_eq!(parsed.effective_at, 1_700_259_200);
        assert_eq!(parsed.requested_by, key(12));
        assert!(matches!(
            parse_identity_account(&valid),
            Some(ParsedIdentityAccount::PqRotation(_))
        ));

        let mut wrong_disc = valid.clone();
        wrong_disc[0] ^= 0xff;
        assert!(parse_pq_rotation(&wrong_disc).is_none());
        assert!(parse_pq_rotation(&valid[..valid.len() - 12]).is_none());
        assert!(
            parse_pq_rotation(&pq_rotation_bytes([0u8; 32], key(11), 4, 100, 200, key(12)))
                .is_none()
        );
        assert!(
            parse_pq_rotation(&pq_rotation_bytes(key(10), [0u8; 32], 4, 100, 200, key(12)))
                .is_none()
        );
        assert!(
            parse_pq_rotation(&pq_rotation_bytes(key(10), key(11), 0, 100, 200, key(12))).is_none()
        );
        assert!(
            parse_pq_rotation(&pq_rotation_bytes(key(10), key(11), 4, 200, 100, key(12))).is_none()
        );
        assert!(
            parse_pq_rotation(&pq_rotation_bytes(key(10), key(11), 4, 100, 200, [0u8; 32]))
                .is_none()
        );
    }

    #[test]
    fn parses_member_pq_key_rotation_and_rejects_invalid_fields() {
        let valid = member_pq_rotation_bytes(1, 1_700_300_000);
        let parsed = parse_member_pq_key_rotation(&valid).expect("valid member rotation");
        assert_eq!(parsed.institutional_identity, key(50));
        assert_eq!(parsed.member_wallet, key(51));
        assert_eq!(parsed.previous_key_hash, key(52));
        assert_eq!(parsed.new_key_hash, key(53));
        assert_eq!(parsed.previous_key_version, 2);
        assert_eq!(parsed.new_key_version, 3);
        assert_eq!(parsed.algorithm_id, 2);
        assert_eq!(parsed.reason_code, 1);
        assert_eq!(parsed.requested_by, key(54));
        assert_eq!(parsed.effective_at - parsed.requested_at, 72 * 3600);
        assert_eq!(parsed.consent_digest, key(55));
        assert_eq!(parsed.consented_by, key(56));
        assert_eq!(parsed.applied_at, 1_700_300_000);
        assert_eq!(parsed.status, 1);
        assert!(matches!(
            parse_identity_account(&valid),
            Some(ParsedIdentityAccount::MemberPqKeyRotation(_))
        ));

        let mut wrong_disc = valid.clone();
        wrong_disc[0] ^= 0xff;
        assert!(parse_member_pq_key_rotation(&wrong_disc).is_none());
        assert!(parse_member_pq_key_rotation(&valid[..valid.len() - 12]).is_none());
        // Activated status requires an applied timestamp and consent digest.
        assert!(parse_member_pq_key_rotation(&member_pq_rotation_bytes(1, 0)).is_none());
        assert!(parse_member_pq_key_rotation(&member_pq_rotation_bytes(0, 1)).is_none());
        assert!(parse_member_pq_key_rotation(&member_pq_rotation_bytes(3, 0)).is_none());
    }

    #[test]
    fn parses_succession_and_drops_validator_padding() {
        let (validators, endorsers) = two_validators_and_one_endorser();
        let data = succession_bytes(0, 2, 1, validators, endorsers, 1);
        let parsed = parse_succession(&data).expect("valid succession");
        assert_eq!(parsed.identity, key(30));
        assert_eq!(parsed.successor, key(31));
        assert_eq!(parsed.kind, 0);
        assert_eq!(parsed.required, 2);
        assert_eq!(parsed.validations_count, 1);
        assert_eq!(parsed.validators, vec![key(20), key(21)]);
        assert_eq!(parsed.endorsers, vec![key(20)]);
        assert_eq!(parsed.endorsers_count, 1);
        assert!(matches!(
            parse_identity_account(&data),
            Some(ParsedIdentityAccount::Succession(_))
        ));

        // A court-appointed guardianship with the required 3 endorsers parses.
        let mut guardians = [[0u8; 32]; 8];
        guardians[0] = key(40);
        guardians[1] = key(41);
        guardians[2] = key(42);
        let mut no_endorsers = [[0u8; 32]; 8];
        no_endorsers[0] = key(43);
        let guardian_data = succession_bytes(4, 3, 0, guardians, no_endorsers, 0);
        assert_eq!(
            parse_succession(&guardian_data)
                .expect("valid guardianship")
                .kind,
            4
        );
    }

    #[test]
    fn rejects_invalid_succession_accounts() {
        let (validators, endorsers) = two_validators_and_one_endorser();
        let valid = succession_bytes(0, 2, 1, validators, endorsers, 1);

        let mut wrong_disc = valid.clone();
        wrong_disc[0] ^= 0xff;
        assert!(parse_succession(&wrong_disc).is_none());
        assert!(parse_succession(&valid[..valid.len() - 20]).is_none());

        // kind > MAX
        assert!(parse_succession(&succession_bytes(5, 2, 1, validators, endorsers, 1)).is_none());
        // zero required and required above declared validator count
        assert!(
            parse_succession(&succession_bytes(0, 0, 0, validators, [[0; 32]; 8], 0)).is_none()
        );
        assert!(parse_succession(&succession_bytes(0, 3, 1, validators, endorsers, 1)).is_none());
        // guardianship threshold below 3
        assert!(
            parse_succession(&succession_bytes(3, 1, 0, validators, [[0; 32]; 8], 0)).is_none()
        );
        // duplicate validators
        let mut dup_validators = validators;
        dup_validators[1] = dup_validators[0];
        assert!(
            parse_succession(&succession_bytes(0, 2, 0, dup_validators, [[0; 32]; 8], 0)).is_none()
        );
        // endorser count and validations_count must agree
        assert!(parse_succession(&succession_bytes(0, 2, 0, validators, endorsers, 1)).is_none());
        // count above array length
        assert!(parse_succession(&succession_bytes(0, 2, 9, validators, endorsers, 9)).is_none());
        // validations cannot exceed required
        let mut two_endorsers = endorsers;
        two_endorsers[1] = key(21);
        assert!(
            parse_succession(&succession_bytes(0, 1, 2, validators, two_endorsers, 2)).is_none()
        );
        // endorser not in validator set
        let mut unknown_endorser = [[0u8; 32]; 8];
        unknown_endorser[0] = key(99);
        assert!(
            parse_succession(&succession_bytes(0, 2, 1, validators, unknown_endorser, 1)).is_none()
        );
        // zero slot inside the declared endorser prefix
        assert!(
            parse_succession(&succession_bytes(0, 2, 1, validators, [[0; 32]; 8], 1)).is_none()
        );
    }

    #[test]
    fn parses_institutional_identity_and_drops_default_padding() {
        let mut members = [[0u8; 32]; 8];
        members[0] = key(10);
        members[1] = key(11);
        let data = identity_bytes("Ministry of Lands", 2, 2, 0, members);
        let parsed = parse_institutional_identity(&data).expect("valid identity");
        assert_eq!(parsed.name, "Ministry of Lands");
        assert_eq!(parsed.identity_hash, key(1));
        assert_eq!(parsed.authority_wallet, key(2));
        assert_eq!(parsed.members, vec![key(10), key(11)]);
        assert_eq!(parsed.member_count, 2);
        assert_eq!(parsed.required_signatures, 2);
        assert_eq!(parsed.status, 0);
        assert_eq!(parsed.created_at, 1_700_000_000);
        assert_eq!(parsed.updated_at, 1_700_000_500);
    }

    #[test]
    fn parses_institutional_signature_and_drops_default_padding() {
        let mut signers = [[0u8; 32]; 8];
        signers[0] = key(20);
        signers[1] = key(21);
        let data = signature_bytes(2, signers, key(30));
        let parsed = parse_institutional_signature(&data).expect("valid signature");
        assert_eq!(parsed.institutional_identity, key(30));
        assert_eq!(parsed.action_hash, key(4));
        assert_eq!(parsed.signer_wallets, vec![key(20), key(21)]);
        assert_eq!(parsed.signer_count, 2);
        assert_eq!(parsed.signed_at, 1_700_000_900);
        assert!(matches!(
            parse_identity_account(&data),
            Some(ParsedIdentityAccount::InstitutionalSignature(_))
        ));
    }

    #[test]
    fn rejects_wrong_discriminator_truncation_and_invalid_fields() {
        let mut members = [[0u8; 32]; 8];
        members[0] = key(10);
        let valid = identity_bytes("Org", 1, 1, 0, members);

        let mut wrong_disc = valid.clone();
        wrong_disc[0] ^= 0xff;
        assert!(parse_institutional_identity(&wrong_disc).is_none());
        assert!(parse_institutional_identity(&[0u8; 8]).is_none());
        assert!(parse_institutional_identity(&valid[..valid.len() - 40]).is_none());

        // member_count cannot exceed the on-chain 8-slot array.
        assert!(parse_institutional_identity(&identity_bytes("Org", 9, 1, 0, members)).is_none());
        // status beyond REVOKED(2) is not a protocol state.
        assert!(parse_institutional_identity(&identity_bytes("Org", 1, 1, 3, members)).is_none());
        // threshold must be within 1..=member_count.
        assert!(parse_institutional_identity(&identity_bytes("Org", 1, 0, 0, members)).is_none());
        assert!(parse_institutional_identity(&identity_bytes("Org", 1, 2, 0, members)).is_none());
        // a zero member inside the declared range is rejected.
        assert!(parse_institutional_identity(&identity_bytes("Org", 2, 1, 0, members)).is_none());

        let mut signers = [[0u8; 32]; 8];
        signers[0] = key(20);
        let sig = signature_bytes(1, signers, key(30));
        assert!(parse_institutional_signature(&sig[..sig.len() - 20]).is_none());
        assert!(parse_institutional_signature(&signature_bytes(0, signers, key(30))).is_none());
        assert!(parse_institutional_signature(&signature_bytes(9, signers, key(30))).is_none());
        // signature bytes are not an identity account and vice versa.
        assert!(parse_institutional_identity(&sig).is_none());
        assert!(parse_institutional_signature(&valid).is_none());
    }

    #[tokio::test]
    async fn prune_pq_rotations_drops_closed_and_keeps_observed() {
        let Ok(database_url) = std::env::var("DATABASE_URL") else {
            eprintln!("skipping DB-backed pq rotation prune test: DATABASE_URL is not set");
            return;
        };
        let pool = sqlx::PgPool::connect(&database_url)
            .await
            .expect("connect test database");

        let make_pda = |tag: u8| {
            let mut bytes = [0u8; 32];
            bytes[0] = tag;
            bytes[1..17].copy_from_slice(uuid::Uuid::new_v4().as_bytes());
            Pubkey::new_from_array(bytes)
        };
        let kept = make_pda(0x31);
        let closed = make_pda(0x32);
        let root = format!("{:0>64}", uuid::Uuid::new_v4().simple());
        for pda in [&kept, &closed] {
            sqlx::query(
                "INSERT INTO pq_rotations ( \
                     pda, identity, new_root, new_epoch, requested_at, effective_at, \
                     requested_by) \
                 VALUES ($1, $2, $3, 1, 100, 200, 'requester')",
            )
            .bind(pda.to_string())
            .bind(format!("prune-identity-{}", uuid::Uuid::new_v4()))
            .bind(&root)
            .execute(&pool)
            .await
            .expect("insert pq rotation mirror row");
        }

        let removed = prune_pq_rotations(&pool, std::slice::from_ref(&kept))
            .await
            .expect("prune closed pq rotation");
        assert!(removed >= 1, "closed rotation row must be deleted");
        let kept_exists: bool =
            sqlx::query_scalar("SELECT EXISTS(SELECT 1 FROM pq_rotations WHERE pda = $1)")
                .bind(kept.to_string())
                .fetch_one(&pool)
                .await
                .expect("check kept pq rotation");
        let closed_exists: bool =
            sqlx::query_scalar("SELECT EXISTS(SELECT 1 FROM pq_rotations WHERE pda = $1)")
                .bind(closed.to_string())
                .fetch_one(&pool)
                .await
                .expect("check closed pq rotation");
        assert!(kept_exists);
        assert!(!closed_exists);

        sqlx::query("DELETE FROM pq_rotations WHERE pda = $1")
            .bind(kept.to_string())
            .execute(&pool)
            .await
            .expect("clean kept pq rotation row");
    }
}
