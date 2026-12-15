//! Chain mirror for `terra_identity` institutional accounts (Sprint 073).
//!
//! The `terra_identity` program stores institutional identities and their
//! accumulated member signatures in two Anchor accounts:
//! `InstitutionalIdentity` and `InstitutionalSignature`. The API reads them
//! only through this indexer projection; clients never write these rows.
//!
//! Byte layouts come from `idl/terra_identity.json` (Borsh, little-endian):
//!
//! * `InstitutionalIdentity`: `name: String`, `identity_hash: [u8; 32]`,
//!   `authority_wallet: Pubkey`, `members: [Pubkey; 8]`, `member_count: u8`,
//!   `required_signatures: u8`, `status: u8`, `created_at: i64`,
//!   `updated_at: i64`.
//! * `InstitutionalSignature`: `institutional_identity: Pubkey`,
//!   `action_hash: [u8; 32]`, `signer_wallets: [Pubkey; 8]`,
//!   `signer_count: u8`, `signed_at: i64`.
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
use std::str::FromStr;
use tracing::{info, warn};

use crate::indexer::{AccountProvenance, resolve_provenance};

/// `terra_identity` program ID (mirrors routes/institutional_signing.rs).
pub const IDENTITY_PROGRAM_ID: &str = "HyjpaHY9yQg1KneLZGjpLDQfP9WV4LUEbNZcb7C4Vo6p";

/// Anchor discriminator for `InstitutionalIdentity` (IDL account entry).
pub const INSTITUTIONAL_IDENTITY_DISCRIMINATOR: [u8; 8] = [16, 195, 74, 158, 105, 206, 33, 215];
/// Anchor discriminator for `InstitutionalSignature` (IDL account entry).
pub const INSTITUTIONAL_SIGNATURE_DISCRIMINATOR: [u8; 8] = [95, 142, 123, 53, 141, 159, 147, 109];

/// `terra_identity::constants::MAX_VALIDATORS` / on-chain member array length.
pub const MAX_INSTITUTIONAL_MEMBERS: usize = 8;
/// Maximum on-chain institution status (`ACTIVE=0`, `SUSPENDED=1`, `REVOKED=2`).
pub const MAX_INSTITUTIONAL_STATUS: u8 = 2;
/// Upper bound for the human-readable institution name read from RPC data.
pub const MAX_INSTITUTION_NAME_LEN: usize = 4096;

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
pub enum ParsedIdentityAccount {
    Identity(ParsedInstitutionalIdentity),
    Signature(ParsedInstitutionalSignature),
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

    fn u32(&mut self) -> Option<u32> {
        Some(u32::from_le_bytes(self.take(4)?.try_into().ok()?))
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

/// Decode either institutional account type by discriminator.
pub fn parse_identity_account(data: &[u8]) -> Option<ParsedIdentityAccount> {
    if let Some(identity) = parse_institutional_identity(data) {
        Some(ParsedIdentityAccount::Identity(identity))
    } else {
        parse_institutional_signature(data).map(ParsedIdentityAccount::Signature)
    }
}

fn is_identity_header(header: &[u8]) -> bool {
    header == INSTITUTIONAL_IDENTITY_DISCRIMINATOR
        || header == INSTITUTIONAL_SIGNATURE_DISCRIMINATOR
}

/// Header-only discriminator scan followed by batched full-account fetch for
/// the two institutional account types (same two-phase read as the registry
/// indexer; Solana RPC has no cursor pagination — Q-034).
fn fetch_identity_accounts(
    client: &RpcClient,
    program_id: &Pubkey,
    batch_size: usize,
) -> Result<Vec<(Pubkey, Vec<u8>)>> {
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

    let mut keys = Vec::with_capacity(headers.len());
    for (pubkey, ui_account) in headers {
        if ui_account
            .data
            .decode()
            .is_some_and(|header| is_identity_header(&header))
        {
            keys.push(pubkey);
        }
    }

    let batch_size = batch_size.max(1);
    let mut accounts = Vec::with_capacity(keys.len());
    for chunk in keys.chunks(batch_size) {
        let fetched = client
            .get_multiple_accounts(chunk)
            .with_context(|| "batched identity full-account fetch failed")?;
        for (pubkey, account) in chunk.iter().zip(fetched) {
            if let Some(account) = account {
                accounts.push((*pubkey, account.data));
            }
        }
    }
    Ok(accounts)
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

/// Single institutional-identity poll. Per-account failures are isolated.
pub(crate) async fn poll_identity_once(
    client: &RpcClient,
    pool: &PgPool,
    batch_size: usize,
) -> Result<usize> {
    let program_id = Pubkey::from_str(IDENTITY_PROGRAM_ID)
        .with_context(|| format!("invalid identity program id: {IDENTITY_PROGRAM_ID}"))?;
    let accounts = fetch_identity_accounts(client, &program_id, batch_size)?;
    let mut upserted = 0usize;
    let mut failed = 0usize;
    for (pubkey, data) in accounts {
        let Some(parsed) = parse_identity_account(&data) else {
            warn!(%pubkey, "institutional account failed to decode; skipping");
            failed += 1;
            continue;
        };
        let provenance = resolve_provenance(client, &pubkey);
        let result = match &parsed {
            ParsedIdentityAccount::Identity(identity) => {
                upsert_institutional_identity(pool, &pubkey, identity, &provenance).await
            }
            ParsedIdentityAccount::Signature(signature) => {
                upsert_institutional_signature(pool, &pubkey, signature, &provenance).await
            }
        };
        match result {
            Ok(()) => upserted += 1,
            Err(err) => {
                warn!(%pubkey, error = %err, "institutional mirror failed; continuing");
                failed += 1;
            }
        }
    }
    if failed > 0 {
        info!(
            upserted,
            failed, "institutional identity poll: isolated failures"
        );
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

    #[test]
    fn discriminators_match_anchor_sha256_and_idl() {
        assert_eq!(
            anchor_account_discriminator("InstitutionalIdentity"),
            INSTITUTIONAL_IDENTITY_DISCRIMINATOR
        );
        assert_eq!(
            anchor_account_discriminator("InstitutionalSignature"),
            INSTITUTIONAL_SIGNATURE_DISCRIMINATOR
        );
        // Pinned from idl/terra_identity.json account entries.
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
            Some(ParsedIdentityAccount::Signature(_))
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
}
