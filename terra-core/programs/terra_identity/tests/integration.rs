use anchor_lang::AccountDeserialize;
use solana_program_test::{ProgramTest, ProgramTestContext, tokio};
use solana_sdk::{
    hash::hash,
    instruction::{AccountMeta, Instruction},
    pubkey::Pubkey,
    signature::{Keypair, Signer},
    transaction::Transaction,
};
use terra_identity::{
    ID as PROGRAM_ID,
    constants::*,
    helpers::*,
    state::{
        Identity, IdentityWalletBinding, InstitutionalIdentity, InstitutionalSignature,
        MemberPqKey, MemberPqKeyRotation, PersonhoodAdminTransfer, PersonhoodIssuer,
        PersonhoodParameters, PersonhoodRegistry, PrivateAgreement, RelationshipBudget,
        RelationshipEdge, ScopedNullifier, ScopedPersonhoodAttestation, Succession,
    },
};

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

fn identity_pda(identity_hash: &[u8; 32]) -> (Pubkey, u8) {
    Pubkey::find_program_address(&[b"identity".as_ref(), identity_hash.as_ref()], &PROGRAM_ID)
}

fn wallet_binding_pda(identity: &Pubkey, wallet: &Pubkey) -> (Pubkey, u8) {
    Pubkey::find_program_address(
        &[
            b"identity_wallet_binding".as_ref(),
            identity.as_ref(),
            wallet.as_ref(),
        ],
        &PROGRAM_ID,
    )
}

fn succession_pda(identity: &Pubkey, successor: &Pubkey) -> (Pubkey, u8) {
    Pubkey::find_program_address(
        &[
            b"succession".as_ref(),
            identity.as_ref(),
            successor.as_ref(),
        ],
        &PROGRAM_ID,
    )
}

fn personhood_registry_pda() -> (Pubkey, u8) {
    Pubkey::find_program_address(&[b"personhood_registry"], &PROGRAM_ID)
}

fn personhood_issuer_pda(issuer: &Pubkey) -> (Pubkey, u8) {
    Pubkey::find_program_address(&[b"personhood_issuer", issuer.as_ref()], &PROGRAM_ID)
}

fn discriminator(namespace: &str, name: &str) -> [u8; 8] {
    let result = hash(format!("{}:{}", namespace, name).as_bytes());
    let mut out = [0u8; 8];
    out.copy_from_slice(&result.to_bytes()[..8]);
    out
}

fn borsh_ser<T: borsh::BorshSerialize>(v: &T) -> Vec<u8> {
    let mut out = Vec::new();
    v.serialize(&mut out).unwrap();
    out
}

fn system_program_id() -> Pubkey {
    solana_sdk_ids::system_program::id()
}

/// ProgramTest loads the prebuilt `target/deploy/terra_identity.so`
/// (processor is `None`), so editing `src/` without re-running
/// `anchor build --skip-lint` makes this suite silently test stale
/// on-chain code. Compare mtimes once per test process and fail loudly.
fn assert_program_so_fresh() {
    use std::sync::Once;
    static CHECK: Once = Once::new();
    CHECK.call_once(|| {
        let manifest = std::path::Path::new(env!("CARGO_MANIFEST_DIR"));
        let mut newest_src = std::time::UNIX_EPOCH;
        let mut stack = vec![manifest.join("src")];
        while let Some(d) = stack.pop() {
            let Ok(entries) = std::fs::read_dir(&d) else {
                continue;
            };
            for e in entries.flatten() {
                let p = e.path();
                if p.is_dir() {
                    stack.push(p);
                } else if p.extension().is_some_and(|x| x == "rs")
                    && let Ok(m) = e.metadata().and_then(|m| m.modified())
                    && m > newest_src
                {
                    newest_src = m;
                }
            }
        }
        let so = manifest.join("../../target/deploy/terra_identity.so");
        let m = std::fs::metadata(&so)
            .and_then(|m| m.modified())
            .unwrap_or_else(|_| {
                panic!(
                    "{} missing — run: cd terra-core && anchor build --skip-lint",
                    so.display()
                )
            });
        assert!(
            m >= newest_src,
            "{} is older than the newest .rs under programs/terra_identity/src — stale build.\n\
             Run: cd terra-core && anchor build --skip-lint",
            so.display()
        );
    });
}

async fn setup() -> (ProgramTestContext, Keypair) {
    assert_program_so_fresh();
    let mut pt = ProgramTest::new("terra_identity", PROGRAM_ID, None);
    pt.set_compute_max_units(200_000);
    let ctx = pt.start_with_context().await;
    let payer = ctx.payer.insecure_clone();
    (ctx, payer)
}

/// Build, sign and send one transaction on a fresh blockhash.
///
/// Two hazards are handled here so negative tests are deterministic:
///
/// 1. *Stale blockhash*: always fetch the latest one before signing
///    (banks advance under load; an old hash surfaces as client errors
///    unrelated to the program under test).
/// 2. *Signature dedup*: the banks status cache answers a byte-identical
///    transaction (same message ⇒ same signature ⇒ same blockhash) with the
///    CACHED result instead of executing it — a phantom `Ok`/`Err` that makes
///    double-vote / replay / re-bind tests flaky. The simulated PohService
///    only rotates the blockhash every target_tick_duration × ticks_per_slot
///    (100µs × 64 ≈ 6.4 ms), so identical transactions sent inside one
///    window would dedup. Every submitted signature is remembered; on a hit
///    we wait for a rotation (bounded) and re-sign so the signature changes.
async fn send_tx(
    ctx: &mut ProgramTestContext,
    fee_payer: &Pubkey,
    signers: &[&Keypair],
    ixs: &[Instruction],
) -> Result<(), solana_program_test::BanksClientError> {
    use solana_sdk::signature::Signature;
    use std::collections::HashSet;
    use std::sync::Mutex;

    static SEEN: Mutex<Option<HashSet<Signature>>> = Mutex::new(None);

    let mut blockhash = ctx.banks_client.get_latest_blockhash().await.unwrap();
    let mut tx = Transaction::new_signed_with_payer(ixs, Some(fee_payer), signers, blockhash);

    let duplicate = {
        let mut guard = SEEN.lock().unwrap();
        let set = guard.get_or_insert_with(HashSet::new);
        if set.len() > 16_384 {
            set.clear();
        }
        let dup = set.contains(&tx.signatures[0]);
        set.insert(tx.signatures[0]);
        dup
    };
    if duplicate {
        // Wait (≤ ~128 ms) for the PohService to register a new blockhash,
        // then re-sign. If the ticker never fires we proceed with the
        // original hash — no worse than the previous behaviour.
        for _ in 0..64 {
            tokio::time::sleep(std::time::Duration::from_millis(2)).await;
            let next = ctx.banks_client.get_latest_blockhash().await.unwrap();
            if next != blockhash {
                blockhash = next;
                break;
            }
        }
        tx = Transaction::new_signed_with_payer(ixs, Some(fee_payer), signers, blockhash);
        SEEN.lock()
            .unwrap()
            .get_or_insert_with(HashSet::new)
            .insert(tx.signatures[0]);
    }

    ctx.last_blockhash = blockhash;
    ctx.banks_client.process_transaction(tx).await.map(|_| ())
}

async fn process(
    ctx: &mut ProgramTestContext,
    payer: &Keypair,
    ix: Instruction,
) -> Result<(), solana_program_test::BanksClientError> {
    send_tx(ctx, &payer.pubkey(), &[payer], &[ix]).await
}

async fn process_with(
    ctx: &mut ProgramTestContext,
    fee_payer: &Keypair,
    signers: &[&Keypair],
    ix: Instruction,
) -> Result<(), solana_program_test::BanksClientError> {
    // Identity call sites pass extra signers only; the fee payer always signs.
    let mut all = vec![fee_payer];
    for s in signers {
        if s.pubkey() != fee_payer.pubkey() {
            all.push(s);
        }
    }
    send_tx(ctx, &fee_payer.pubkey(), &all, &[ix]).await
}

fn fund_ix(from: &Pubkey, to: &Pubkey, lamports: u64) -> Instruction {
    let mut data = vec![2u8, 0, 0, 0];
    data.extend_from_slice(&lamports.to_le_bytes());
    Instruction {
        program_id: system_program_id(),
        accounts: vec![AccountMeta::new(*from, true), AccountMeta::new(*to, false)],
        data,
    }
}

async fn read_account<T: AccountDeserialize>(ctx: &ProgramTestContext, key: Pubkey) -> T {
    let acc = ctx
        .banks_client
        .get_account(key)
        .await
        .unwrap()
        .expect("account missing");
    let mut data: &[u8] = &acc.data;
    T::try_deserialize(&mut data).unwrap()
}

// ---------------------------------------------------------------------------
// Instruction builders
// ---------------------------------------------------------------------------

fn bind_identity_ix(identity_hash: &[u8; 32], recovery: &Pubkey, owner: &Pubkey) -> Instruction {
    let (pk, _) = identity_pda(identity_hash);
    let (binding_pk, _) = wallet_binding_pda(&pk, owner);
    let mut data = discriminator("global", "bind_identity").to_vec();
    data.extend_from_slice(identity_hash);
    data.extend_from_slice(&recovery.to_bytes());
    Instruction {
        program_id: PROGRAM_ID,
        accounts: vec![
            AccountMeta::new(pk, false),
            AccountMeta::new(binding_pk, false),
            AccountMeta::new(*owner, true),
            AccountMeta::new_readonly(system_program_id(), false),
        ],
        data,
    }
}

fn add_identity_wallet_ix(
    identity: &Pubkey,
    wallet: &Pubkey,
    role: u8,
    expires_at: i64,
    authority: &Pubkey,
) -> Instruction {
    let (binding_pk, _) = wallet_binding_pda(identity, wallet);
    let mut data = discriminator("global", "add_identity_wallet").to_vec();
    data.extend_from_slice(&wallet.to_bytes());
    data.push(role);
    data.extend_from_slice(&expires_at.to_le_bytes());
    Instruction {
        program_id: PROGRAM_ID,
        accounts: vec![
            AccountMeta::new(*identity, false),
            AccountMeta::new(binding_pk, false),
            AccountMeta::new(*authority, true),
            AccountMeta::new_readonly(system_program_id(), false),
        ],
        data,
    }
}

fn revoke_identity_wallet_ix(
    identity: &Pubkey,
    wallet: &Pubkey,
    authority: &Pubkey,
) -> Instruction {
    let (binding_pk, _) = wallet_binding_pda(identity, wallet);
    let mut data = discriminator("global", "revoke_identity_wallet").to_vec();
    data.extend_from_slice(&wallet.to_bytes());
    Instruction {
        program_id: PROGRAM_ID,
        accounts: vec![
            AccountMeta::new(*identity, false),
            AccountMeta::new(binding_pk, false),
            AccountMeta::new(*authority, true),
        ],
        data,
    }
}

#[allow(clippy::too_many_arguments)]
fn request_succession_ix(
    identity: &Pubkey,
    _identity_hash: &[u8; 32],
    successor: &Pubkey,
    kind: u8,
    grace_secs: i64,
    required_validations: u8,
    validators: &[Pubkey],
    signer: &Pubkey,
) -> Instruction {
    let (succ_pk, _) = succession_pda(identity, successor);
    let mut data = discriminator("global", "request_succession").to_vec();
    data.extend_from_slice(&successor.to_bytes());
    data.push(kind);
    data.extend_from_slice(&grace_secs.to_le_bytes());
    data.push(required_validations);
    // Pad validators to MAX_VALIDATORS (8) with default Pubkey.
    let mut vld = [Pubkey::default(); MAX_VALIDATORS];
    for (i, v) in validators.iter().enumerate() {
        vld[i] = *v;
    }
    for v in &vld {
        data.extend_from_slice(&v.to_bytes());
    }
    Instruction {
        program_id: PROGRAM_ID,
        accounts: vec![
            AccountMeta::new(*identity, false),
            AccountMeta::new(succ_pk, false),
            AccountMeta::new(*signer, true),
            AccountMeta::new_readonly(system_program_id(), false),
        ],
        data,
    }
}

fn endorse_succession_ix(
    identity: &Pubkey,
    _identity_hash: &[u8; 32],
    successor: &Pubkey,
    validator: &Keypair,
) -> Instruction {
    let (succ_pk, _) = succession_pda(identity, successor);
    let data = discriminator("global", "endorse_succession").to_vec();
    Instruction {
        program_id: PROGRAM_ID,
        accounts: vec![
            AccountMeta::new(*identity, false),
            AccountMeta::new(succ_pk, false),
            AccountMeta::new(validator.pubkey(), true),
            AccountMeta::new_readonly(system_program_id(), false),
        ],
        data,
    }
}

fn cancel_succession_ix(
    identity: &Pubkey,
    _identity_hash: &[u8; 32],
    successor: &Pubkey,
    signer: &Pubkey,
) -> Instruction {
    let (succ_pk, _) = succession_pda(identity, successor);
    let data = discriminator("global", "cancel_succession").to_vec();
    Instruction {
        program_id: PROGRAM_ID,
        accounts: vec![
            AccountMeta::new(*identity, false),
            AccountMeta::new(succ_pk, false),
            AccountMeta::new(*signer, true),
            AccountMeta::new_readonly(system_program_id(), false),
        ],
        data,
    }
}

fn claim_succession_ix(
    identity: &Pubkey,
    _identity_hash: &[u8; 32],
    successor: &Keypair,
) -> Instruction {
    let (succ_pk, _) = succession_pda(identity, &successor.pubkey());
    let data = discriminator("global", "claim_succession").to_vec();
    Instruction {
        program_id: PROGRAM_ID,
        accounts: vec![
            AccountMeta::new(*identity, false),
            AccountMeta::new(succ_pk, false),
            AccountMeta::new(successor.pubkey(), true),
            AccountMeta::new_readonly(system_program_id(), false),
        ],
        data,
    }
}

#[allow(clippy::too_many_arguments)]
fn request_court_guardianship_ix(
    identity: &Pubkey,
    _identity_hash: &[u8; 32],
    successor: &Pubkey,
    grace_secs: i64,
    required_validations: u8,
    validators: &[Pubkey],
    case_hash: &[u8; 32],
    scope_notes: &str,
    signer: &Pubkey,
) -> Instruction {
    let (succ_pk, _) = succession_pda(identity, successor);
    let mut data = discriminator("global", "request_court_guardianship").to_vec();
    data.extend_from_slice(&successor.to_bytes());
    data.extend_from_slice(&grace_secs.to_le_bytes());
    data.push(required_validations);
    let mut vld = [Pubkey::default(); MAX_VALIDATORS];
    for (i, v) in validators.iter().enumerate() {
        vld[i] = *v;
    }
    for v in &vld {
        data.extend_from_slice(&v.to_bytes());
    }
    data.extend_from_slice(case_hash);
    data.extend_from_slice(&borsh_ser(&scope_notes.to_string()));
    Instruction {
        program_id: PROGRAM_ID,
        accounts: vec![
            AccountMeta::new(*identity, false),
            AccountMeta::new(succ_pk, false),
            AccountMeta::new(*signer, true),
            AccountMeta::new_readonly(system_program_id(), false),
        ],
        data,
    }
}

fn revoke_guardianship_ix(
    identity: &Pubkey,
    _identity_hash: &[u8; 32],
    new_admin: &Pubkey,
    revoker: &Pubkey,
) -> Instruction {
    let mut data = discriminator("global", "revoke_guardianship").to_vec();
    data.extend_from_slice(&new_admin.to_bytes());
    Instruction {
        program_id: PROGRAM_ID,
        accounts: vec![
            AccountMeta::new(*identity, false),
            AccountMeta::new(*revoker, true),
            AccountMeta::new(*new_admin, false),
        ],
        data,
    }
}

fn execute_revoke_guardianship_ix(identity: &Pubkey, new_admin: &Keypair) -> Instruction {
    let data = discriminator("global", "execute_revoke_guardianship").to_vec();
    Instruction {
        program_id: PROGRAM_ID,
        accounts: vec![
            AccountMeta::new(*identity, false),
            AccountMeta::new(new_admin.pubkey(), true),
        ],
        data,
    }
}

// ===========================================================================
// Unit tests (moved from constants.rs and helpers.rs)
// ===========================================================================

#[test]
fn succession_kind_reserved_variants_are_contiguous() {
    assert_eq!(succession_kind::SUCCESSOR, 0);
    assert_eq!(succession_kind::RECOVERY, 1);
    assert_eq!(succession_kind::TRANSFER, 2);
    assert_eq!(succession_kind::GUARDIANSHIP, 3);
    assert_eq!(succession_kind::COURT_APPOINTED_GUARDIAN, 4);
    assert_eq!(
        succession_kind::MAX,
        succession_kind::COURT_APPOINTED_GUARDIAN
    );
}

#[test]
fn is_guardianship_kind_works() {
    assert!(!is_guardianship_kind(succession_kind::SUCCESSOR));
    assert!(!is_guardianship_kind(succession_kind::RECOVERY));
    assert!(!is_guardianship_kind(succession_kind::TRANSFER));
    assert!(is_guardianship_kind(succession_kind::GUARDIANSHIP));
    assert!(is_guardianship_kind(
        succession_kind::COURT_APPOINTED_GUARDIAN
    ));
}

#[test]
fn normalize_guardianship_grace_defaults_to_180d() {
    assert_eq!(
        normalize_guardianship_grace(0),
        DEFAULT_GUARDIANSHIP_GRACE_SECS
    );
}

#[test]
fn normalize_guardianship_grace_clamps() {
    assert_eq!(
        normalize_guardianship_grace(120 * 24 * 3600),
        120 * 24 * 3600
    );
    assert_eq!(
        normalize_guardianship_grace(50 * 24 * 3600),
        MIN_GUARDIANSHIP_GRACE_SECS
    );
    assert_eq!(
        normalize_guardianship_grace(200 * 24 * 3600),
        MAX_SUCCESSION_GRACE_SECS
    );
}

#[test]
fn validate_guardianship_threshold_works() {
    assert!(validate_guardianship_threshold(3, 3));
    assert!(validate_guardianship_threshold(3, 5));
    assert!(!validate_guardianship_threshold(2, 3));
    assert!(!validate_guardianship_threshold(4, 3));
}

// ===========================================================================
// Integration tests — bind_identity
// ===========================================================================

#[tokio::test]
async fn bind_identity_ok() {
    let (mut ctx, payer) = setup().await;
    let hash: [u8; 32] = [1u8; 32];
    let recovery = Keypair::new();
    let (pk, _) = identity_pda(&hash);

    process(
        &mut ctx,
        &payer,
        bind_identity_ix(&hash, &recovery.pubkey(), &payer.pubkey()),
    )
    .await
    .expect("bind_identity failed");

    let id: Identity = read_account(&ctx, pk).await;
    assert_eq!(id.identity_hash, hash);
    assert_eq!(id.primary_admin, payer.pubkey());
    assert_eq!(id.recovery, recovery.pubkey());
    assert_eq!(id.parcel_count, 0);
}

#[tokio::test]
async fn bind_identity_empty_hash_fails() {
    let (mut ctx, payer) = setup().await;
    let zero_hash = [0u8; 32];
    let recovery = Keypair::new();

    let result = process(
        &mut ctx,
        &payer,
        bind_identity_ix(&zero_hash, &recovery.pubkey(), &payer.pubkey()),
    )
    .await;

    assert!(result.is_err());
}

// ===========================================================================
// Integration tests — identity wallet bindings (one person, many wallets)
// ===========================================================================

#[tokio::test]
async fn wallet_binding_lifecycle_roles_and_cap() {
    let (mut ctx, payer) = setup().await;
    let hash: [u8; 32] = [101u8; 32];
    let recovery = Keypair::new();
    let (identity_pk, _) = identity_pda(&hash);

    process(
        &mut ctx,
        &payer,
        bind_identity_ix(&hash, &recovery.pubkey(), &payer.pubkey()),
    )
    .await
    .expect("bind identity");

    // bind_identity creates the primary admin binding and counts it.
    let (primary_binding_pk, _) = wallet_binding_pda(&identity_pk, &payer.pubkey());
    let primary_binding: IdentityWalletBinding = read_account(&ctx, primary_binding_pk).await;
    assert_eq!(primary_binding.identity, identity_pk);
    assert_eq!(primary_binding.admin, payer.pubkey());
    assert_eq!(primary_binding.wallet, payer.pubkey());
    assert_eq!(primary_binding.role, wallet_role::PRIMARY_ADMIN);
    assert_eq!(primary_binding.expires_at, 0);
    assert_eq!(primary_binding.revoked_at, 0);
    let identity: Identity = read_account(&ctx, identity_pk).await;
    assert_eq!(identity.wallet_count, 1);

    let operator = Keypair::new();
    let read_only = Keypair::new();
    process(
        &mut ctx,
        &payer,
        fund_ix(&payer.pubkey(), &operator.pubkey(), 20_000_000),
    )
    .await
    .unwrap();

    // Primary admin adds an operator and a read-only wallet.
    process(
        &mut ctx,
        &payer,
        add_identity_wallet_ix(
            &identity_pk,
            &operator.pubkey(),
            wallet_role::OPERATOR,
            0,
            &payer.pubkey(),
        ),
    )
    .await
    .expect("add operator wallet");
    let (operator_binding_pk, _) = wallet_binding_pda(&identity_pk, &operator.pubkey());
    let operator_binding: IdentityWalletBinding = read_account(&ctx, operator_binding_pk).await;
    assert_eq!(operator_binding.admin, payer.pubkey());
    assert_eq!(operator_binding.role, wallet_role::OPERATOR);
    assert_eq!(operator_binding.revoked_at, 0);

    process(
        &mut ctx,
        &payer,
        add_identity_wallet_ix(
            &identity_pk,
            &read_only.pubkey(),
            wallet_role::READ_ONLY,
            0,
            &payer.pubkey(),
        ),
    )
    .await
    .expect("add read-only wallet");
    let identity: Identity = read_account(&ctx, identity_pk).await;
    assert_eq!(identity.wallet_count, 3);

    // Duplicate active binding is rejected.
    let duplicate = process(
        &mut ctx,
        &payer,
        add_identity_wallet_ix(
            &identity_pk,
            &operator.pubkey(),
            wallet_role::OPERATOR,
            0,
            &payer.pubkey(),
        ),
    )
    .await;
    assert_custom_error(duplicate, 6071, "duplicate active binding rejected");

    // Delegated wallets cannot add bindings; only the primary admin can.
    let unauthorized = process(
        &mut ctx,
        &operator,
        add_identity_wallet_ix(
            &identity_pk,
            &read_only.pubkey(),
            wallet_role::READ_ONLY,
            0,
            &operator.pubkey(),
        ),
    )
    .await;
    assert_custom_error(unauthorized, 6005, "non-admin cannot add wallets");

    // Bindings cannot mint a second primary-admin role.
    let invalid_role = process(
        &mut ctx,
        &payer,
        add_identity_wallet_ix(
            &identity_pk,
            &Keypair::new().pubkey(),
            wallet_role::PRIMARY_ADMIN,
            0,
            &payer.pubkey(),
        ),
    )
    .await;
    assert_custom_error(invalid_role, 6067, "primary role cannot be added");

    // Expiry must be zero or in the future.
    let expired_add = process(
        &mut ctx,
        &payer,
        add_identity_wallet_ix(
            &identity_pk,
            &Keypair::new().pubkey(),
            wallet_role::OPERATOR,
            -1,
            &payer.pubkey(),
        ),
    )
    .await;
    assert_custom_error(expired_add, 6068, "already-expired binding rejected");

    // The primary admin binding cannot be revoked directly.
    let cannot_revoke_primary = process(
        &mut ctx,
        &payer,
        revoke_identity_wallet_ix(&identity_pk, &payer.pubkey(), &payer.pubkey()),
    )
    .await;
    assert_custom_error(
        cannot_revoke_primary,
        6070,
        "primary admin binding cannot be revoked directly",
    );

    // Non-admin cannot revoke.
    let unauthorized_revoke = process(
        &mut ctx,
        &operator,
        revoke_identity_wallet_ix(&identity_pk, &read_only.pubkey(), &operator.pubkey()),
    )
    .await;
    assert_custom_error(unauthorized_revoke, 6005, "non-admin cannot revoke");

    // Primary admin revokes the operator; count drops, then reactivation
    // restores it without allowing active-binding duplication.
    process(
        &mut ctx,
        &payer,
        revoke_identity_wallet_ix(&identity_pk, &operator.pubkey(), &payer.pubkey()),
    )
    .await
    .expect("revoke operator wallet");
    let revoked_binding: IdentityWalletBinding = read_account(&ctx, operator_binding_pk).await;
    assert_ne!(revoked_binding.revoked_at, 0);
    let identity: Identity = read_account(&ctx, identity_pk).await;
    assert_eq!(identity.wallet_count, 2);

    let double_revoke = process(
        &mut ctx,
        &payer,
        revoke_identity_wallet_ix(&identity_pk, &operator.pubkey(), &payer.pubkey()),
    )
    .await;
    assert_custom_error(double_revoke, 6069, "double revoke rejected");

    process(
        &mut ctx,
        &payer,
        add_identity_wallet_ix(
            &identity_pk,
            &operator.pubkey(),
            wallet_role::OPERATOR,
            0,
            &payer.pubkey(),
        ),
    )
    .await
    .expect("reactivate revoked binding");
    let reactivated: IdentityWalletBinding = read_account(&ctx, operator_binding_pk).await;
    assert_eq!(reactivated.revoked_at, 0);
    assert_eq!(reactivated.role, wallet_role::OPERATOR);
    let identity: Identity = read_account(&ctx, identity_pk).await;
    assert_eq!(identity.wallet_count, 3);

    // Fill to MAX_IDENTITY_WALLETS, then reject one more.
    for i in 0..(MAX_IDENTITY_WALLETS - 3) {
        let wallet = Keypair::new().pubkey();
        process(
            &mut ctx,
            &payer,
            add_identity_wallet_ix(
                &identity_pk,
                &wallet,
                wallet_role::READ_ONLY,
                0,
                &payer.pubkey(),
            ),
        )
        .await
        .unwrap_or_else(|e| panic!("fill slot {i} failed: {e:?}"));
    }
    let identity: Identity = read_account(&ctx, identity_pk).await;
    assert_eq!(identity.wallet_count, MAX_IDENTITY_WALLETS);

    let full = process(
        &mut ctx,
        &payer,
        add_identity_wallet_ix(
            &identity_pk,
            &Keypair::new().pubkey(),
            wallet_role::READ_ONLY,
            0,
            &payer.pubkey(),
        ),
    )
    .await;
    assert_custom_error(full, 6073, "wallet cap enforced");

    // Revoking a wallet frees one slot.
    process(
        &mut ctx,
        &payer,
        revoke_identity_wallet_ix(&identity_pk, &read_only.pubkey(), &payer.pubkey()),
    )
    .await
    .expect("revoke read-only wallet");
    let identity: Identity = read_account(&ctx, identity_pk).await;
    assert_eq!(identity.wallet_count, MAX_IDENTITY_WALLETS - 1);
    process(
        &mut ctx,
        &payer,
        add_identity_wallet_ix(
            &identity_pk,
            &Keypair::new().pubkey(),
            wallet_role::READ_ONLY,
            0,
            &payer.pubkey(),
        ),
    )
    .await
    .expect("freed slot allows a new wallet");
}

#[tokio::test]
async fn wallet_binding_delegates_operator_authority_and_checks_role_expiry_revocation() {
    let (mut ctx, payer) = setup().await;
    init_personhood_stack(&mut ctx, &payer).await;

    let hash_a: [u8; 32] = [102u8; 32];
    let (identity_a, _) = identity_pda(&hash_a);
    let recovery_a = Keypair::new();
    process(
        &mut ctx,
        &payer,
        bind_identity_ix(&hash_a, &recovery_a.pubkey(), &payer.pubkey()),
    )
    .await
    .expect("bind A");

    let owner_b = Keypair::new();
    let hash_b: [u8; 32] = [103u8; 32];
    let (identity_b, _) = identity_pda(&hash_b);
    let recovery_b = Keypair::new();
    process(
        &mut ctx,
        &payer,
        fund_ix(&payer.pubkey(), &owner_b.pubkey(), 50_000_000),
    )
    .await
    .unwrap();
    process(
        &mut ctx,
        &owner_b,
        bind_identity_ix(&hash_b, &recovery_b.pubkey(), &owner_b.pubkey()),
    )
    .await
    .expect("bind B");

    let operator = Keypair::new();
    let read_only = Keypair::new();
    let expiring = Keypair::new();
    for signer in [&operator, &read_only, &expiring] {
        process(
            &mut ctx,
            &payer,
            fund_ix(&payer.pubkey(), &signer.pubkey(), 50_000_000),
        )
        .await
        .unwrap();
    }

    process(
        &mut ctx,
        &payer,
        add_identity_wallet_ix(
            &identity_a,
            &operator.pubkey(),
            wallet_role::OPERATOR,
            0,
            &payer.pubkey(),
        ),
    )
    .await
    .expect("add operator");
    process(
        &mut ctx,
        &payer,
        add_identity_wallet_ix(
            &identity_a,
            &read_only.pubkey(),
            wallet_role::READ_ONLY,
            0,
            &payer.pubkey(),
        ),
    )
    .await
    .expect("add read-only");

    let (operator_binding, _) = wallet_binding_pda(&identity_a, &operator.pubkey());
    let (read_only_binding, _) = wallet_binding_pda(&identity_a, &read_only.pubkey());

    // Operator binding in remaining_accounts authorizes a state-changing edge.
    let mut ix = introduce_ix(&identity_a, &identity_b, &operator.pubkey(), [71u8; 32], 0);
    ix.accounts
        .push(AccountMeta::new_readonly(operator_binding, false));
    process_with(&mut ctx, &payer, &[&operator], ix)
        .await
        .expect("operator binding authorizes introduce");

    // Read-only wallet cannot sign state changes.
    let mut ix = introduce_ix(&identity_a, &identity_b, &read_only.pubkey(), [72u8; 32], 0);
    ix.accounts
        .push(AccountMeta::new_readonly(read_only_binding, false));
    let read_only_res = process_with(&mut ctx, &payer, &[&read_only], ix).await;
    assert_custom_error(read_only_res, 6005, "read-only wallet cannot act");

    // Operator without presenting its binding is not authorized.
    let missing_binding = process_with(
        &mut ctx,
        &payer,
        &[&operator],
        introduce_ix(&identity_a, &identity_b, &operator.pubkey(), [73u8; 32], 0),
    )
    .await;
    assert_custom_error(missing_binding, 6005, "binding must be presented");

    // Expired operator binding is rejected once the clock passes expires_at.
    let clock = ctx
        .banks_client
        .get_sysvar::<solana_sdk::sysvar::clock::Clock>()
        .await
        .unwrap();
    let expires_at = clock.unix_timestamp + 100;
    process(
        &mut ctx,
        &payer,
        add_identity_wallet_ix(
            &identity_a,
            &expiring.pubkey(),
            wallet_role::OPERATOR,
            expires_at,
            &payer.pubkey(),
        ),
    )
    .await
    .expect("add expiring operator");
    let (expiring_binding, _) = wallet_binding_pda(&identity_a, &expiring.pubkey());
    ctx.set_sysvar(&solana_sdk::sysvar::clock::Clock {
        slot: clock.slot + 1_000_000,
        epoch_start_timestamp: clock.epoch_start_timestamp,
        epoch: clock.epoch,
        leader_schedule_epoch: clock.leader_schedule_epoch,
        unix_timestamp: expires_at + 1,
    });
    let mut ix = introduce_ix(&identity_a, &identity_b, &expiring.pubkey(), [74u8; 32], 0);
    ix.accounts
        .push(AccountMeta::new_readonly(expiring_binding, false));
    let expired_res = process_with(&mut ctx, &payer, &[&expiring], ix).await;
    assert_custom_error(expired_res, 6005, "expired binding rejected");

    // Revoked operator binding is rejected even when presented.
    process(
        &mut ctx,
        &payer,
        revoke_identity_wallet_ix(&identity_a, &operator.pubkey(), &payer.pubkey()),
    )
    .await
    .expect("revoke operator");
    let mut ix = introduce_ix(&identity_a, &identity_b, &operator.pubkey(), [75u8; 32], 0);
    ix.accounts
        .push(AccountMeta::new_readonly(operator_binding, false));
    let revoked_res = process_with(&mut ctx, &payer, &[&operator], ix).await;
    assert_custom_error(revoked_res, 6005, "revoked binding rejected");
}

#[tokio::test]
async fn wallet_binding_is_stale_after_primary_admin_succession() {
    let (mut ctx, payer) = setup().await;
    init_personhood_stack(&mut ctx, &payer).await;

    let hash_a: [u8; 32] = [104u8; 32];
    let (identity_a, _) = identity_pda(&hash_a);
    let recovery_a = Keypair::new();
    process(
        &mut ctx,
        &payer,
        bind_identity_ix(&hash_a, &recovery_a.pubkey(), &payer.pubkey()),
    )
    .await
    .expect("bind A");

    let owner_b = Keypair::new();
    let hash_b: [u8; 32] = [105u8; 32];
    let (identity_b, _) = identity_pda(&hash_b);
    let recovery_b = Keypair::new();
    process(
        &mut ctx,
        &payer,
        fund_ix(&payer.pubkey(), &owner_b.pubkey(), 50_000_000),
    )
    .await
    .unwrap();
    process(
        &mut ctx,
        &owner_b,
        bind_identity_ix(&hash_b, &recovery_b.pubkey(), &owner_b.pubkey()),
    )
    .await
    .expect("bind B");

    let operator = Keypair::new();
    let successor = Keypair::new();
    let validator = Keypair::new();
    let new_operator = Keypair::new();
    for signer in [&operator, &successor, &validator, &new_operator] {
        process(
            &mut ctx,
            &payer,
            fund_ix(&payer.pubkey(), &signer.pubkey(), 50_000_000),
        )
        .await
        .unwrap();
    }

    process(
        &mut ctx,
        &payer,
        add_identity_wallet_ix(
            &identity_a,
            &operator.pubkey(),
            wallet_role::OPERATOR,
            0,
            &payer.pubkey(),
        ),
    )
    .await
    .expect("add operator");
    let (operator_binding, _) = wallet_binding_pda(&identity_a, &operator.pubkey());
    let (primary_binding, _) = wallet_binding_pda(&identity_a, &payer.pubkey());

    // Operator works before succession.
    let mut ix = introduce_ix(&identity_a, &identity_b, &operator.pubkey(), [81u8; 32], 0);
    ix.accounts
        .push(AccountMeta::new_readonly(operator_binding, false));
    process_with(&mut ctx, &payer, &[&operator], ix)
        .await
        .expect("operator works before succession");

    // Transfer primary admin via succession.
    process(
        &mut ctx,
        &payer,
        request_succession_ix(
            &identity_a,
            &hash_a,
            &successor.pubkey(),
            succession_kind::TRANSFER,
            MIN_SUCCESSION_GRACE_SECS,
            1,
            &[validator.pubkey()],
            &payer.pubkey(),
        ),
    )
    .await
    .expect("request succession");
    process_with(
        &mut ctx,
        &payer,
        &[&validator],
        endorse_succession_ix(&identity_a, &hash_a, &successor.pubkey(), &validator),
    )
    .await
    .expect("endorse succession");
    let clock = ctx
        .banks_client
        .get_sysvar::<solana_sdk::sysvar::clock::Clock>()
        .await
        .unwrap();
    ctx.set_sysvar(&solana_sdk::sysvar::clock::Clock {
        slot: clock.slot + 1_000_000,
        epoch_start_timestamp: clock.unix_timestamp + MIN_SUCCESSION_GRACE_SECS + 1,
        epoch: clock.epoch,
        leader_schedule_epoch: clock.leader_schedule_epoch,
        unix_timestamp: clock.unix_timestamp + MIN_SUCCESSION_GRACE_SECS + 1,
    });
    process_with(
        &mut ctx,
        &payer,
        &[&successor],
        claim_succession_ix(&identity_a, &hash_a, &successor),
    )
    .await
    .expect("claim succession");

    let identity: Identity = read_account(&ctx, identity_a).await;
    assert_eq!(identity.primary_admin, successor.pubkey());

    // Old primary admin's binding is stale after succession.
    let mut ix = introduce_ix(&identity_a, &identity_b, &payer.pubkey(), [82u8; 32], 0);
    ix.accounts
        .push(AccountMeta::new_readonly(primary_binding, false));
    let old_admin_res = process(&mut ctx, &payer, ix).await;
    assert_custom_error(old_admin_res, 6005, "old admin rejected after succession");

    // Delegated bindings granted by the old admin are stale too.
    let mut ix = introduce_ix(&identity_a, &identity_b, &operator.pubkey(), [83u8; 32], 0);
    ix.accounts
        .push(AccountMeta::new_readonly(operator_binding, false));
    let stale_res = process_with(&mut ctx, &payer, &[&operator], ix).await;
    assert_custom_error(stale_res, 6005, "stale delegate binding rejected");

    // New primary admin acts through the fast path without a binding account.
    process_with(
        &mut ctx,
        &payer,
        &[&successor],
        introduce_ix(&identity_a, &identity_b, &successor.pubkey(), [84u8; 32], 0),
    )
    .await
    .expect("new primary admin introduces");

    // Old admin can no longer manage bindings; new admin can.
    let old_add = process(
        &mut ctx,
        &payer,
        add_identity_wallet_ix(
            &identity_a,
            &new_operator.pubkey(),
            wallet_role::OPERATOR,
            0,
            &payer.pubkey(),
        ),
    )
    .await;
    assert_custom_error(old_add, 6005, "old admin cannot add wallets");

    process_with(
        &mut ctx,
        &payer,
        &[&successor],
        add_identity_wallet_ix(
            &identity_a,
            &new_operator.pubkey(),
            wallet_role::OPERATOR,
            0,
            &successor.pubkey(),
        ),
    )
    .await
    .expect("new admin adds operator");
    let (new_operator_binding, _) = wallet_binding_pda(&identity_a, &new_operator.pubkey());
    let new_binding: IdentityWalletBinding = read_account(&ctx, new_operator_binding).await;
    assert_eq!(new_binding.admin, successor.pubkey());

    let mut ix = introduce_ix(
        &identity_a,
        &identity_b,
        &new_operator.pubkey(),
        [85u8; 32],
        0,
    );
    ix.accounts
        .push(AccountMeta::new_readonly(new_operator_binding, false));
    process_with(&mut ctx, &payer, &[&new_operator], ix)
        .await
        .expect("new admin's delegate works");
}

// ===========================================================================
// Integration tests — succession
// ===========================================================================

#[tokio::test]
async fn succession_request_endorse_claim_ok() {
    let (mut ctx, payer) = setup().await;

    // Bind identity.
    let id_hash: [u8; 32] = [2u8; 32];
    let recovery = Keypair::new();
    let (identity_pk, _) = identity_pda(&id_hash);
    process(
        &mut ctx,
        &payer,
        bind_identity_ix(&id_hash, &recovery.pubkey(), &payer.pubkey()),
    )
    .await
    .expect("bind_identity failed");

    // Two validators.
    let v1 = Keypair::new();
    let v2 = Keypair::new();
    process(
        &mut ctx,
        &payer,
        fund_ix(&payer.pubkey(), &v1.pubkey(), 10_000_000),
    )
    .await
    .unwrap();
    process(
        &mut ctx,
        &payer,
        fund_ix(&payer.pubkey(), &v2.pubkey(), 10_000_000),
    )
    .await
    .unwrap();

    let successor = Keypair::new();

    // Request succession (TRANSFER, required=2, grace=7d).
    process(
        &mut ctx,
        &payer,
        request_succession_ix(
            &identity_pk,
            &id_hash,
            &successor.pubkey(),
            succession_kind::TRANSFER,
            7 * 24 * 3600,
            2,
            &[v1.pubkey(), v2.pubkey()],
            &payer.pubkey(),
        ),
    )
    .await
    .expect("request_succession failed");

    let (succ_pk, _) = succession_pda(&identity_pk, &successor.pubkey());
    let succ: Succession = read_account(&ctx, succ_pk).await;
    assert_eq!(succ.validations_count, 0);
    assert_eq!(succ.required, 2);

    // Endorse from v1.
    process_with(
        &mut ctx,
        &payer,
        &[&v1],
        endorse_succession_ix(&identity_pk, &id_hash, &successor.pubkey(), &v1),
    )
    .await
    .expect("endorse v1 failed");

    let succ_after_v1: Succession = read_account(&ctx, succ_pk).await;
    assert_eq!(succ_after_v1.validations_count, 1);

    // Endorse from v2.
    process_with(
        &mut ctx,
        &payer,
        &[&v2],
        endorse_succession_ix(&identity_pk, &id_hash, &successor.pubkey(), &v2),
    )
    .await
    .expect("endorse v2 failed");

    let succ_after_v2: Succession = read_account(&ctx, succ_pk).await;
    assert_eq!(succ_after_v2.validations_count, 2);

    // Fast-forward past grace period (7 days = 604800s).
    let clock = ctx
        .banks_client
        .get_sysvar::<solana_sdk::sysvar::clock::Clock>()
        .await
        .unwrap();
    ctx.set_sysvar(&solana_sdk::sysvar::clock::Clock {
        slot: clock.slot + 1_000_000,
        epoch_start_timestamp: clock.unix_timestamp + 604800 + 1,
        epoch: clock.epoch,
        leader_schedule_epoch: clock.leader_schedule_epoch,
        unix_timestamp: clock.unix_timestamp + 604800 + 1,
    });

    // Claim succession.
    process_with(
        &mut ctx,
        &payer,
        &[&successor],
        claim_succession_ix(&identity_pk, &id_hash, &successor),
    )
    .await
    .expect("claim_succession failed");

    let id_after: Identity = read_account(&ctx, identity_pk).await;
    assert_eq!(id_after.primary_admin, successor.pubkey());
    assert_eq!(id_after.recovery, Pubkey::default());
}

#[tokio::test]
async fn succession_cancel_ok() {
    let (mut ctx, payer) = setup().await;

    let id_hash: [u8; 32] = [3u8; 32];
    let recovery = Keypair::new();
    let (identity_pk, _) = identity_pda(&id_hash);
    process(
        &mut ctx,
        &payer,
        bind_identity_ix(&id_hash, &recovery.pubkey(), &payer.pubkey()),
    )
    .await
    .expect("bind_identity failed");

    let v1 = Keypair::new();
    process(
        &mut ctx,
        &payer,
        fund_ix(&payer.pubkey(), &v1.pubkey(), 10_000_000),
    )
    .await
    .unwrap();

    let successor = Keypair::new();

    process(
        &mut ctx,
        &payer,
        request_succession_ix(
            &identity_pk,
            &id_hash,
            &successor.pubkey(),
            succession_kind::SUCCESSOR,
            0, // default grace
            1,
            &[v1.pubkey()],
            &payer.pubkey(),
        ),
    )
    .await
    .expect("request_succession failed");

    // Cancel.
    process(
        &mut ctx,
        &payer,
        cancel_succession_ix(&identity_pk, &id_hash, &successor.pubkey(), &payer.pubkey()),
    )
    .await
    .expect("cancel_succession failed");

    // Verify the succession account is closed (gone).
    let (succ_pk, _) = succession_pda(&identity_pk, &successor.pubkey());
    let gone = ctx.banks_client.get_account(succ_pk).await.unwrap();
    assert!(gone.is_none(), "succession account should be closed");
}

#[tokio::test]
async fn succession_unauthorized_requester_fails() {
    let (mut ctx, payer) = setup().await;

    let id_hash: [u8; 32] = [4u8; 32];
    let recovery = Keypair::new();
    let (identity_pk, _) = identity_pda(&id_hash);
    process(
        &mut ctx,
        &payer,
        bind_identity_ix(&id_hash, &recovery.pubkey(), &payer.pubkey()),
    )
    .await
    .expect("bind_identity failed");

    let v1 = Keypair::new();
    let attacker = Keypair::new();
    process(
        &mut ctx,
        &payer,
        fund_ix(&payer.pubkey(), &attacker.pubkey(), 10_000_000),
    )
    .await
    .unwrap();

    let successor = Keypair::new();

    let result = process(
        &mut ctx,
        &attacker,
        request_succession_ix(
            &identity_pk,
            &id_hash,
            &successor.pubkey(),
            succession_kind::SUCCESSOR,
            0,
            1,
            &[v1.pubkey()],
            &attacker.pubkey(),
        ),
    )
    .await;

    assert!(result.is_err());
}

#[tokio::test]
async fn succession_wrong_validator_endorsement_fails() {
    let (mut ctx, payer) = setup().await;

    let id_hash: [u8; 32] = [5u8; 32];
    let recovery = Keypair::new();
    let (identity_pk, _) = identity_pda(&id_hash);
    process(
        &mut ctx,
        &payer,
        bind_identity_ix(&id_hash, &recovery.pubkey(), &payer.pubkey()),
    )
    .await
    .expect("bind_identity failed");

    let v1 = Keypair::new();
    let v2_not_listed = Keypair::new();
    process(
        &mut ctx,
        &payer,
        fund_ix(&payer.pubkey(), &v1.pubkey(), 10_000_000),
    )
    .await
    .unwrap();
    process(
        &mut ctx,
        &payer,
        fund_ix(&payer.pubkey(), &v2_not_listed.pubkey(), 10_000_000),
    )
    .await
    .unwrap();

    let successor = Keypair::new();

    process(
        &mut ctx,
        &payer,
        request_succession_ix(
            &identity_pk,
            &id_hash,
            &successor.pubkey(),
            succession_kind::SUCCESSOR,
            0,
            1,
            &[v1.pubkey()],
            &payer.pubkey(),
        ),
    )
    .await
    .expect("request_succession failed");

    // v2_not_listed was NOT in the validators list — should fail.
    let result = process_with(
        &mut ctx,
        &payer,
        &[&v2_not_listed],
        endorse_succession_ix(&identity_pk, &id_hash, &successor.pubkey(), &v2_not_listed),
    )
    .await;

    assert!(result.is_err());
}

// ===========================================================================
// Integration tests — guardianship
// ===========================================================================

#[tokio::test]
async fn guardianship_request_ok() {
    let (mut ctx, payer) = setup().await;

    let id_hash: [u8; 32] = [6u8; 32];
    let recovery = Keypair::new();
    let (identity_pk, _) = identity_pda(&id_hash);
    process(
        &mut ctx,
        &payer,
        bind_identity_ix(&id_hash, &recovery.pubkey(), &payer.pubkey()),
    )
    .await
    .expect("bind_identity failed");

    let v1 = Keypair::new();
    let v2 = Keypair::new();
    let v3 = Keypair::new();
    process(
        &mut ctx,
        &payer,
        fund_ix(&payer.pubkey(), &v1.pubkey(), 10_000_000),
    )
    .await
    .unwrap();
    process(
        &mut ctx,
        &payer,
        fund_ix(&payer.pubkey(), &v2.pubkey(), 10_000_000),
    )
    .await
    .unwrap();
    process(
        &mut ctx,
        &payer,
        fund_ix(&payer.pubkey(), &v3.pubkey(), 10_000_000),
    )
    .await
    .unwrap();

    let guardian = Keypair::new();
    let case_hash = [7u8; 32];
    let scope_notes = "Court case #12345";

    process(
        &mut ctx,
        &payer,
        request_court_guardianship_ix(
            &identity_pk,
            &id_hash,
            &guardian.pubkey(),
            0, // default 180d grace
            3, // min guardianship threshold
            &[v1.pubkey(), v2.pubkey(), v3.pubkey()],
            &case_hash,
            scope_notes,
            &payer.pubkey(),
        ),
    )
    .await
    .expect("request_court_guardianship failed");

    let (succ_pk, _) = succession_pda(&identity_pk, &guardian.pubkey());
    let succ: Succession = read_account(&ctx, succ_pk).await;
    assert_eq!(succ.kind, succession_kind::COURT_APPOINTED_GUARDIAN);
    assert_eq!(succ.required, 3);
    assert_eq!(succ.grace_secs, DEFAULT_GUARDIANSHIP_GRACE_SECS);
}

#[tokio::test]
async fn guardianship_revoke_and_execute_ok() {
    let (mut ctx, payer) = setup().await;

    // Bind identity with a guardian as owner (simulate an active guardianship).
    let id_hash: [u8; 32] = [8u8; 32];
    let recovery = Keypair::new();
    let guardian_owner = Keypair::new();
    let (identity_pk, _) = identity_pda(&id_hash);

    process(
        &mut ctx,
        &payer,
        fund_ix(&payer.pubkey(), &guardian_owner.pubkey(), 10_000_000),
    )
    .await
    .unwrap();

    process(
        &mut ctx,
        &guardian_owner,
        bind_identity_ix(&id_hash, &recovery.pubkey(), &guardian_owner.pubkey()),
    )
    .await
    .expect("bind_identity failed");

    // Recovery requests revocation.
    let new_admin = Keypair::new();
    process(
        &mut ctx,
        &payer,
        fund_ix(&payer.pubkey(), &new_admin.pubkey(), 10_000_000),
    )
    .await
    .unwrap();

    // Actually call as recovery.
    process_with(
        &mut ctx,
        &payer,
        &[&recovery],
        revoke_guardianship_ix(
            &identity_pk,
            &id_hash,
            &new_admin.pubkey(),
            &recovery.pubkey(),
        ),
    )
    .await
    .expect("revoke_guardianship failed");

    let id_after_revoke: Identity = read_account(&ctx, identity_pk).await;
    assert!(id_after_revoke.pending_revocation);
    assert_eq!(id_after_revoke.pending_new_admin, new_admin.pubkey());

    // Execute before timelock — should fail.
    let result = process_with(
        &mut ctx,
        &payer,
        &[&new_admin],
        execute_revoke_guardianship_ix(&identity_pk, &new_admin),
    )
    .await;
    assert!(result.is_err(), "execute before timelock should fail");

    // Fast-forward past timelock (48h = 172800s).
    let clock = ctx
        .banks_client
        .get_sysvar::<solana_sdk::sysvar::clock::Clock>()
        .await
        .unwrap();
    ctx.set_sysvar(&solana_sdk::sysvar::clock::Clock {
        slot: clock.slot + 1_000_000,
        epoch_start_timestamp: clock.unix_timestamp + 172800 + 1,
        epoch: clock.epoch,
        leader_schedule_epoch: clock.leader_schedule_epoch,
        unix_timestamp: clock.unix_timestamp + 172800 + 1,
    });

    // Execute after timelock.
    process_with(
        &mut ctx,
        &payer,
        &[&new_admin],
        execute_revoke_guardianship_ix(&identity_pk, &new_admin),
    )
    .await
    .expect("execute_revoke_guardianship failed");

    let id_final: Identity = read_account(&ctx, identity_pk).await;
    assert_eq!(id_final.primary_admin, new_admin.pubkey());
    assert_eq!(id_final.recovery, Pubkey::default());
    assert!(!id_final.pending_revocation);
}

#[tokio::test]
async fn guardianship_scope_notes_too_long_fails() {
    let (mut ctx, payer) = setup().await;

    let id_hash: [u8; 32] = [9u8; 32];
    let recovery = Keypair::new();
    let (identity_pk, _) = identity_pda(&id_hash);
    process(
        &mut ctx,
        &payer,
        bind_identity_ix(&id_hash, &recovery.pubkey(), &payer.pubkey()),
    )
    .await
    .expect("bind_identity failed");

    let v1 = Keypair::new();
    process(
        &mut ctx,
        &payer,
        fund_ix(&payer.pubkey(), &v1.pubkey(), 10_000_000),
    )
    .await
    .unwrap();

    let guardian = Keypair::new();
    let case_hash = [10u8; 32];
    let long_notes = "x".repeat(MAX_SCOPE_NOTES_LEN + 1);

    let result = process(
        &mut ctx,
        &payer,
        request_court_guardianship_ix(
            &identity_pk,
            &id_hash,
            &guardian.pubkey(),
            0,
            1,
            &[v1.pubkey()],
            &case_hash,
            &long_notes,
            &payer.pubkey(),
        ),
    )
    .await;

    assert!(result.is_err(), "scope_notes > 128 should fail");
}

#[tokio::test]
async fn guardianship_empty_case_hash_fails() {
    let (mut ctx, payer) = setup().await;

    let id_hash: [u8; 32] = [11u8; 32];
    let recovery = Keypair::new();
    let (identity_pk, _) = identity_pda(&id_hash);
    process(
        &mut ctx,
        &payer,
        bind_identity_ix(&id_hash, &recovery.pubkey(), &payer.pubkey()),
    )
    .await
    .expect("bind_identity failed");

    let v1 = Keypair::new();
    process(
        &mut ctx,
        &payer,
        fund_ix(&payer.pubkey(), &v1.pubkey(), 10_000_000),
    )
    .await
    .unwrap();

    let guardian = Keypair::new();
    let zero_hash = [0u8; 32];

    let result = process(
        &mut ctx,
        &payer,
        request_court_guardianship_ix(
            &identity_pk,
            &id_hash,
            &guardian.pubkey(),
            0,
            1,
            &[v1.pubkey()],
            &zero_hash,
            "ok",
            &payer.pubkey(),
        ),
    )
    .await;

    assert!(result.is_err(), "empty case_hash should fail");
}

// ===========================================================================
// Integration tests — duplicate validators / duplicate endorsements
// ===========================================================================

#[tokio::test]
async fn succession_duplicate_validators_fails() {
    let (mut ctx, payer) = setup().await;

    let id_hash: [u8; 32] = [20u8; 32];
    let recovery = Keypair::new();
    let (identity_pk, _) = identity_pda(&id_hash);
    process(
        &mut ctx,
        &payer,
        bind_identity_ix(&id_hash, &recovery.pubkey(), &payer.pubkey()),
    )
    .await
    .expect("bind_identity failed");

    let v1 = Keypair::new();
    process(
        &mut ctx,
        &payer,
        fund_ix(&payer.pubkey(), &v1.pubkey(), 10_000_000),
    )
    .await
    .unwrap();

    let successor = Keypair::new();

    // [v1, v1, ...] — duplicate must be rejected with DuplicateValidator.
    let result = process(
        &mut ctx,
        &payer,
        request_succession_ix(
            &identity_pk,
            &id_hash,
            &successor.pubkey(),
            succession_kind::SUCCESSOR,
            0,
            2, // would be "reachable" only if duplicates counted as unique
            &[v1.pubkey(), v1.pubkey()],
            &payer.pubkey(),
        ),
    )
    .await;

    assert!(
        result.is_err(),
        "duplicate validators in request_succession must fail"
    );
}

#[tokio::test]
async fn succession_duplicate_endorsement_fails() {
    let (mut ctx, payer) = setup().await;

    let id_hash: [u8; 32] = [21u8; 32];
    let recovery = Keypair::new();
    let (identity_pk, _) = identity_pda(&id_hash);
    process(
        &mut ctx,
        &payer,
        bind_identity_ix(&id_hash, &recovery.pubkey(), &payer.pubkey()),
    )
    .await
    .expect("bind_identity failed");

    let v1 = Keypair::new();
    let v2 = Keypair::new();
    process(
        &mut ctx,
        &payer,
        fund_ix(&payer.pubkey(), &v1.pubkey(), 10_000_000),
    )
    .await
    .unwrap();
    process(
        &mut ctx,
        &payer,
        fund_ix(&payer.pubkey(), &v2.pubkey(), 10_000_000),
    )
    .await
    .unwrap();

    let successor = Keypair::new();

    // required=2 with two distinct validators so the first endorse can succeed
    // and the second (duplicate) hits AlreadyEndorsed, not ValidationLimitReached.
    process(
        &mut ctx,
        &payer,
        request_succession_ix(
            &identity_pk,
            &id_hash,
            &successor.pubkey(),
            succession_kind::SUCCESSOR,
            0,
            2,
            &[v1.pubkey(), v2.pubkey()],
            &payer.pubkey(),
        ),
    )
    .await
    .expect("request_succession failed");

    // First endorsement succeeds.
    process_with(
        &mut ctx,
        &payer,
        &[&v1],
        endorse_succession_ix(&identity_pk, &id_hash, &successor.pubkey(), &v1),
    )
    .await
    .expect("first endorse should succeed");

    // Second endorsement from the same validator must fail.
    let result = process_with(
        &mut ctx,
        &payer,
        &[&v1],
        endorse_succession_ix(&identity_pk, &id_hash, &successor.pubkey(), &v1),
    )
    .await;

    assert!(
        result.is_err(),
        "duplicate endorsement from same validator must fail"
    );
}

#[tokio::test]
async fn guardianship_duplicate_validators_fails() {
    let (mut ctx, payer) = setup().await;

    let id_hash: [u8; 32] = [22u8; 32];
    let recovery = Keypair::new();
    let (identity_pk, _) = identity_pda(&id_hash);
    process(
        &mut ctx,
        &payer,
        bind_identity_ix(&id_hash, &recovery.pubkey(), &payer.pubkey()),
    )
    .await
    .expect("bind_identity failed");

    let v1 = Keypair::new();
    process(
        &mut ctx,
        &payer,
        fund_ix(&payer.pubkey(), &v1.pubkey(), 10_000_000),
    )
    .await
    .unwrap();

    let guardian = Keypair::new();
    let case_hash = [7u8; 32];

    // Duplicate v1 must be rejected.
    let result = process(
        &mut ctx,
        &payer,
        request_court_guardianship_ix(
            &identity_pk,
            &id_hash,
            &guardian.pubkey(),
            0,
            3,
            &[v1.pubkey(), v1.pubkey(), v1.pubkey()],
            &case_hash,
            "ok",
            &payer.pubkey(),
        ),
    )
    .await;

    assert!(
        result.is_err(),
        "duplicate validators in request_court_guardianship must fail"
    );
}

fn assert_custom_error(
    res: Result<(), solana_program_test::BanksClientError>,
    code: u32,
    what: &str,
) {
    let err = res.unwrap_err();
    assert!(
        matches!(
            err,
            solana_program_test::BanksClientError::TransactionError(
                solana_sdk::transaction::TransactionError::InstructionError(
                    0,
                    solana_sdk::instruction::InstructionError::Custom(c)
                )
            ) if c == code
        ),
        "{what}: expected Custom({code}), got {err:?}"
    );
}

// ===========================================================================
// B6: identity-subject tests moved from terra_registry's integration suite
// ===========================================================================

// ===========================================================================
// Batch 2 (moved): endorse_succession, claim_succession, cancel_succession
// ===========================================================================

// ===========================================================================
// Batch 2: endorse_succession, claim_succession, cancel_succession
// ===========================================================================

#[tokio::test]
async fn succession_endorse_and_cancel() {
    let (mut ctx, payer) = setup().await;

    // Bind identity: owner = payer, recovery = some other wallet.
    let identity_hash = [10u8; 32];
    let (id_pda, _) = identity_pda(&identity_hash);
    let recovery = Keypair::new();
    process(
        &mut ctx,
        &payer,
        bind_identity_ix(&identity_hash, &recovery.pubkey(), &payer.pubkey()),
    )
    .await
    .expect("bind_identity failed");

    let id: Identity = read_account(&ctx, id_pda).await;
    assert_eq!(id.primary_admin, payer.pubkey());
    assert_eq!(id.recovery, recovery.pubkey());

    // Request succession: owner transfers to successor.
    let successor = Keypair::new();
    let validator1 = Keypair::new();
    let validator2 = Keypair::new();
    let (succession_pda, _) = succession_pda(&id_pda, &successor.pubkey());
    let mut validators = [Pubkey::default(); 8]; // MAX_VALIDATORS = 8
    validators[0] = validator1.pubkey();
    validators[1] = validator2.pubkey();

    process(
        &mut ctx,
        &payer,
        Instruction {
            program_id: PROGRAM_ID,
            accounts: vec![
                AccountMeta::new(id_pda, false),
                AccountMeta::new(succession_pda, false),
                AccountMeta::new(payer.pubkey(), true),
                AccountMeta::new_readonly(system_program_id(), false),
            ],
            data: {
                let mut d = discriminator("global", "request_succession").to_vec();
                d.extend_from_slice(&successor.pubkey().to_bytes());
                d.push(0u8); // kind = SUCCESSOR
                d.extend_from_slice(&0i64.to_le_bytes()); // grace_secs = 0 (default 30d)
                d.push(2u8); // required_validations = 2
                for v in &validators {
                    d.extend_from_slice(&v.to_bytes());
                }
                d
            },
        },
    )
    .await
    .expect("request_succession failed");

    let s: Succession = read_account(&ctx, succession_pda).await;
    assert_eq!(s.validations_count, 0);
    assert_eq!(s.required, 2);

    // Fund validators so they can sign transactions.
    process(
        &mut ctx,
        &payer,
        fund_ix(&payer.pubkey(), &validator1.pubkey(), 10_000_000),
    )
    .await
    .expect("fund validator1 failed");
    process(
        &mut ctx,
        &payer,
        fund_ix(&payer.pubkey(), &validator2.pubkey(), 10_000_000),
    )
    .await
    .expect("fund validator2 failed");

    // Validator1 endorses the succession.
    process(
        &mut ctx,
        &validator1,
        Instruction {
            program_id: PROGRAM_ID,
            accounts: vec![
                AccountMeta::new(id_pda, false),
                AccountMeta::new(succession_pda, false),
                AccountMeta::new(validator1.pubkey(), true),
                AccountMeta::new_readonly(system_program_id(), false),
            ],
            data: discriminator("global", "endorse_succession").to_vec(),
        },
    )
    .await
    .expect("endorse_succession failed");

    let s: Succession = read_account(&ctx, succession_pda).await;
    assert_eq!(s.validations_count, 1);

    // Owner cancels the succession before it becomes effective.
    process(
        &mut ctx,
        &payer,
        Instruction {
            program_id: PROGRAM_ID,
            accounts: vec![
                AccountMeta::new(id_pda, false),
                AccountMeta::new(succession_pda, false),
                AccountMeta::new(payer.pubkey(), true),
                AccountMeta::new_readonly(system_program_id(), false),
            ],
            data: discriminator("global", "cancel_succession").to_vec(),
        },
    )
    .await
    .expect("cancel_succession failed");

    // Succession account should be closed (close = signer).
    let acc = ctx.banks_client.get_account(succession_pda).await.unwrap();
    assert!(
        acc.is_none(),
        "succession account should be closed after cancel"
    );
}

#[tokio::test]
async fn claim_succession_not_yet_effective() {
    let (mut ctx, payer) = setup().await;

    // Bind identity.
    let identity_hash = [11u8; 32];
    let (id_pda, _) = identity_pda(&identity_hash);
    let recovery = Keypair::new();
    process(
        &mut ctx,
        &payer,
        bind_identity_ix(&identity_hash, &recovery.pubkey(), &payer.pubkey()),
    )
    .await
    .expect("bind_identity failed");

    // Request succession with default grace (30 days).
    let successor = Keypair::new();
    let validator1 = Keypair::new();
    let (succession_pda, _) = succession_pda(&id_pda, &successor.pubkey());
    let mut validators = [Pubkey::default(); 8];
    validators[0] = validator1.pubkey();

    process(
        &mut ctx,
        &payer,
        Instruction {
            program_id: PROGRAM_ID,
            accounts: vec![
                AccountMeta::new(id_pda, false),
                AccountMeta::new(succession_pda, false),
                AccountMeta::new(payer.pubkey(), true),
                AccountMeta::new_readonly(system_program_id(), false),
            ],
            data: {
                let mut d = discriminator("global", "request_succession").to_vec();
                d.extend_from_slice(&successor.pubkey().to_bytes());
                d.push(0u8); // kind = SUCCESSOR
                d.extend_from_slice(&0i64.to_le_bytes()); // grace_secs = 0 (default)
                d.push(1u8); // required_validations = 1
                for v in &validators {
                    d.extend_from_slice(&v.to_bytes());
                }
                d
            },
        },
    )
    .await
    .expect("request_succession failed");

    // Fund validator and endorse.
    process(
        &mut ctx,
        &payer,
        fund_ix(&payer.pubkey(), &validator1.pubkey(), 10_000_000),
    )
    .await
    .expect("fund validator1 failed");
    process(
        &mut ctx,
        &validator1,
        Instruction {
            program_id: PROGRAM_ID,
            accounts: vec![
                AccountMeta::new(id_pda, false),
                AccountMeta::new(succession_pda, false),
                AccountMeta::new(validator1.pubkey(), true),
                AccountMeta::new_readonly(system_program_id(), false),
            ],
            data: discriminator("global", "endorse_succession").to_vec(),
        },
    )
    .await
    .expect("endorse_succession failed");

    // Claim fails: grace period not elapsed (30 days default).
    process(
        &mut ctx,
        &payer,
        fund_ix(&payer.pubkey(), &successor.pubkey(), 10_000_000),
    )
    .await
    .expect("fund successor failed");
    let res = process(
        &mut ctx,
        &successor,
        Instruction {
            program_id: PROGRAM_ID,
            accounts: vec![
                AccountMeta::new(id_pda, false),
                AccountMeta::new(succession_pda, false),
                AccountMeta::new(successor.pubkey(), true),
                AccountMeta::new_readonly(system_program_id(), false),
            ],
            data: discriminator("global", "claim_succession").to_vec(),
        },
    )
    .await;
    assert!(res.is_err(), "claim should fail — not yet effective");
}

// ============================================================================
// P0-1: Succession Endorsement Duplication Prevention
// ============================================================================

/// Helper: bind identity + request succession, return (identity_pda, succession_pda).
async fn setup_succession(
    ctx: &mut ProgramTestContext,
    payer: &Keypair,
    identity_hash: [u8; 32],
    successor: &Pubkey,
    validators: &[Pubkey; 8],
    required: u8,
) -> (Pubkey, Pubkey) {
    let (id_pda, _) = identity_pda(&identity_hash);
    let recovery = Keypair::new();

    // Bind identity
    process(
        ctx,
        payer,
        bind_identity_ix(&identity_hash, &recovery.pubkey(), &payer.pubkey()),
    )
    .await
    .expect("bind_identity");

    let (succ_pda, _) = succession_pda(&id_pda, successor);

    // Request succession
    process(
        ctx,
        payer,
        Instruction {
            program_id: PROGRAM_ID,
            accounts: vec![
                AccountMeta::new(id_pda, false),
                AccountMeta::new(succ_pda, false),
                AccountMeta::new(payer.pubkey(), true),
                AccountMeta::new_readonly(system_program_id(), false),
            ],
            data: {
                let mut d = discriminator("global", "request_succession").to_vec();
                d.extend_from_slice(&successor.to_bytes());
                d.push(0u8); // kind = SUCCESSOR
                d.extend_from_slice(&0i64.to_le_bytes()); // grace_secs = 0 (default)
                d.push(required);
                for v in validators {
                    d.extend_from_slice(&v.to_bytes());
                }
                d
            },
        },
    )
    .await
    .expect("request_succession");

    (id_pda, succ_pda)
}

/// Helper: endorse a succession.
async fn endorse(
    ctx: &mut ProgramTestContext,
    _payer: &Keypair,
    id_pda: Pubkey,
    succ_pda: Pubkey,
    validator: &Keypair,
) {
    process(
        ctx,
        validator,
        Instruction {
            program_id: PROGRAM_ID,
            accounts: vec![
                AccountMeta::new(id_pda, false),
                AccountMeta::new(succ_pda, false),
                AccountMeta::new(validator.pubkey(), true),
                AccountMeta::new_readonly(system_program_id(), false),
            ],
            data: discriminator("global", "endorse_succession").to_vec(),
        },
    )
    .await
    .expect("endorse_succession");
}

// P0-1 Test 1: Duplicate endorsement by same validator is rejected.
#[tokio::test]
async fn p0_1_succession_duplicate_endorsement_rejected() {
    let (mut ctx, payer) = setup().await;
    let identity_hash = [0xA1u8; 32];
    let successor = Keypair::new();
    let v1 = Keypair::new();
    let v2 = Keypair::new();
    let mut validators = [Pubkey::default(); 8];
    validators[0] = v1.pubkey();
    validators[1] = v2.pubkey();

    // required=2, 2 declared validators — valid setup.
    let (id_pda, succ_pda) = setup_succession(
        &mut ctx,
        &payer,
        identity_hash,
        &successor.pubkey(),
        &validators,
        2,
    )
    .await;

    process(
        &mut ctx,
        &payer,
        fund_ix(&payer.pubkey(), &v1.pubkey(), 10_000_000),
    )
    .await
    .unwrap();

    // First endorsement succeeds.
    endorse(&mut ctx, &payer, id_pda, succ_pda, &v1).await;

    let s: Succession = read_account(&ctx, succ_pda).await;
    assert_eq!(s.validations_count, 1);
    assert_eq!(s.endorsers_count, 1);
    assert_eq!(s.endorsers[0], v1.pubkey());

    // Second endorsement by same validator fails.
    let res = process(
        &mut ctx,
        &v1,
        Instruction {
            program_id: PROGRAM_ID,
            accounts: vec![
                AccountMeta::new(id_pda, false),
                AccountMeta::new(succ_pda, false),
                AccountMeta::new(v1.pubkey(), true),
                AccountMeta::new_readonly(system_program_id(), false),
            ],
            data: discriminator("global", "endorse_succession").to_vec(),
        },
    )
    .await;
    assert_custom_error(res, 6027, "duplicate endorsement rejected");

    // Count unchanged.
    let s: Succession = read_account(&ctx, succ_pda).await;
    assert_eq!(s.validations_count, 1);
    assert_eq!(s.endorsers_count, 1);
}

// P0-1 Test 2: Two distinct validators reach quorum.
#[tokio::test]
async fn p0_1_succession_two_distinct_validators_reach_quorum() {
    let (mut ctx, payer) = setup().await;
    let identity_hash = [0xA2u8; 32];
    let successor = Keypair::new();
    let v1 = Keypair::new();
    let v2 = Keypair::new();
    let mut validators = [Pubkey::default(); 8];
    validators[0] = v1.pubkey();
    validators[1] = v2.pubkey();

    let (id_pda, succ_pda) = setup_succession(
        &mut ctx,
        &payer,
        identity_hash,
        &successor.pubkey(),
        &validators,
        2,
    )
    .await;

    process(
        &mut ctx,
        &payer,
        fund_ix(&payer.pubkey(), &v1.pubkey(), 10_000_000),
    )
    .await
    .unwrap();
    process(
        &mut ctx,
        &payer,
        fund_ix(&payer.pubkey(), &v2.pubkey(), 10_000_000),
    )
    .await
    .unwrap();

    // V1 endorses.
    endorse(&mut ctx, &payer, id_pda, succ_pda, &v1).await;
    let s: Succession = read_account(&ctx, succ_pda).await;
    assert_eq!(s.validations_count, 1);

    // V2 endorses — quorum met.
    endorse(&mut ctx, &payer, id_pda, succ_pda, &v2).await;
    let s: Succession = read_account(&ctx, succ_pda).await;
    assert_eq!(s.validations_count, 2);
    assert_eq!(s.endorsers_count, 2);
}

// P0-1 Test 3: Single validator cannot reach quorum via duplicate endorsement.
#[tokio::test]
async fn p0_1_succession_quorum_cannot_be_reached_by_one_validator() {
    let (mut ctx, payer) = setup().await;
    let identity_hash = [0xA3u8; 32];
    let successor = Keypair::new();
    let v1 = Keypair::new();
    let v2 = Keypair::new();
    let mut validators = [Pubkey::default(); 8];
    validators[0] = v1.pubkey();
    validators[1] = v2.pubkey();

    // required=2, 2 validators declared. Only v1 will endorse.
    let (id_pda, succ_pda) = setup_succession(
        &mut ctx,
        &payer,
        identity_hash,
        &successor.pubkey(),
        &validators,
        2,
    )
    .await;

    process(
        &mut ctx,
        &payer,
        fund_ix(&payer.pubkey(), &v1.pubkey(), 10_000_000),
    )
    .await
    .unwrap();

    // First endorsement succeeds.
    endorse(&mut ctx, &payer, id_pda, succ_pda, &v1).await;

    // Second endorsement by v1 rejected (duplicate).
    let res = process(
        &mut ctx,
        &v1,
        Instruction {
            program_id: PROGRAM_ID,
            accounts: vec![
                AccountMeta::new(id_pda, false),
                AccountMeta::new(succ_pda, false),
                AccountMeta::new(v1.pubkey(), true),
                AccountMeta::new_readonly(system_program_id(), false),
            ],
            data: discriminator("global", "endorse_succession").to_vec(),
        },
    )
    .await;
    assert_custom_error(
        res,
        6027,
        "single validator cannot reach quorum via duplication",
    );

    // Quorum not met — only 1 endorsement for required=2.
    let s: Succession = read_account(&ctx, succ_pda).await;
    assert_eq!(s.validations_count, 1);
    assert!(s.validations_count < s.required);
}

// ---------------------------------------------------------------------------
// PQ keyset rotation (ADR-030 Phase 2, timelocked)
// ---------------------------------------------------------------------------

fn pq_rotation_pda(identity: &Pubkey) -> (Pubkey, u8) {
    Pubkey::find_program_address(&[b"pq_rotation".as_ref(), identity.as_ref()], &PROGRAM_ID)
}

fn request_pq_rotation_ix(
    identity: &Pubkey,
    new_root: &[u8; 32],
    new_epoch: u64,
    owner: &Pubkey,
) -> Instruction {
    let (rot_pk, _) = pq_rotation_pda(identity);
    let mut data = discriminator("global", "request_pq_rotation").to_vec();
    data.extend_from_slice(new_root);
    data.extend_from_slice(&new_epoch.to_le_bytes());
    Instruction {
        program_id: PROGRAM_ID,
        accounts: vec![
            AccountMeta::new(*identity, false),
            AccountMeta::new(rot_pk, false),
            AccountMeta::new(*owner, true),
            AccountMeta::new_readonly(system_program_id(), false),
        ],
        data,
    }
}

fn cancel_pq_rotation_ix(identity: &Pubkey, authority: &Pubkey) -> Instruction {
    let (rot_pk, _) = pq_rotation_pda(identity);
    Instruction {
        program_id: PROGRAM_ID,
        accounts: vec![
            AccountMeta::new(*identity, false),
            AccountMeta::new(rot_pk, false),
            AccountMeta::new(*authority, true),
        ],
        data: discriminator("global", "cancel_pq_rotation").to_vec(),
    }
}

fn apply_pq_rotation_ix(identity: &Pubkey, caller: &Pubkey) -> Instruction {
    let (rot_pk, _) = pq_rotation_pda(identity);
    Instruction {
        program_id: PROGRAM_ID,
        accounts: vec![
            AccountMeta::new(*identity, false),
            AccountMeta::new(rot_pk, false),
            AccountMeta::new(*caller, true),
        ],
        data: discriminator("global", "apply_pq_rotation").to_vec(),
    }
}

fn migrate_identity_pq_ix(
    identity: &Pubkey,
    identity_hash: &[u8; 32],
    owner: &Pubkey,
) -> Instruction {
    let mut data = discriminator("global", "migrate_identity_pq").to_vec();
    data.extend_from_slice(identity_hash);
    Instruction {
        program_id: PROGRAM_ID,
        accounts: vec![
            AccountMeta::new(*identity, false),
            AccountMeta::new(*owner, true),
            AccountMeta::new_readonly(system_program_id(), false),
        ],
        data,
    }
}

#[tokio::test]
async fn pq_rotation_request_apply_after_timelock_ok() {
    let (mut ctx, payer) = setup().await;

    let id_hash: [u8; 32] = [41u8; 32];
    let recovery = Keypair::new();
    let (identity_pk, _) = identity_pda(&id_hash);
    process(
        &mut ctx,
        &payer,
        bind_identity_ix(&id_hash, &recovery.pubkey(), &payer.pubkey()),
    )
    .await
    .expect("bind_identity failed");

    // Fresh identity starts unbound (epoch 0, zero root).
    let bound: Identity = read_account(&ctx, identity_pk).await;
    assert_eq!(bound.pq_keyset_epoch, 0);
    assert_eq!(bound.pq_keyset_root, [0u8; 32]);

    let new_root = [7u8; 32];
    process(
        &mut ctx,
        &payer,
        request_pq_rotation_ix(&identity_pk, &new_root, 1, &payer.pubkey()),
    )
    .await
    .expect("request_pq_rotation failed");

    // Apply before the 72 h timelock elapses must fail (604... NotReady).
    let early = process(
        &mut ctx,
        &payer,
        apply_pq_rotation_ix(&identity_pk, &payer.pubkey()),
    )
    .await;
    assert_custom_error(early, 6039, "apply before timelock must fail");

    // Warp past effective_at (72 h + 1s).
    let clock = ctx
        .banks_client
        .get_sysvar::<solana_sdk::sysvar::clock::Clock>()
        .await
        .unwrap();
    ctx.set_sysvar(&solana_sdk::sysvar::clock::Clock {
        slot: clock.slot + 1_000_000,
        epoch_start_timestamp: clock.epoch_start_timestamp,
        epoch: clock.epoch,
        leader_schedule_epoch: clock.leader_schedule_epoch,
        unix_timestamp: clock.unix_timestamp + PQ_ROTATION_DELAY_SECS + 1,
    });

    process(
        &mut ctx,
        &payer,
        apply_pq_rotation_ix(&identity_pk, &payer.pubkey()),
    )
    .await
    .expect("apply_pq_rotation after timelock failed");

    let applied: Identity = read_account(&ctx, identity_pk).await;
    assert_eq!(applied.pq_keyset_root, new_root);
    assert_eq!(applied.pq_keyset_epoch, 1);

    // Rotation PDA closed (rent refunded to caller).
    let (rot_pk, _) = pq_rotation_pda(&identity_pk);
    let gone = ctx.banks_client.get_account(rot_pk).await.unwrap();
    assert!(gone.is_none(), "pq_rotation account should be closed");
}

#[tokio::test]
async fn pq_rotation_cancel_by_recovery_ok() {
    let (mut ctx, payer) = setup().await;

    let id_hash: [u8; 32] = [42u8; 32];
    let recovery = Keypair::new();
    let (identity_pk, _) = identity_pda(&id_hash);
    process(
        &mut ctx,
        &payer,
        bind_identity_ix(&id_hash, &recovery.pubkey(), &payer.pubkey()),
    )
    .await
    .expect("bind_identity failed");

    process(
        &mut ctx,
        &payer,
        fund_ix(&payer.pubkey(), &recovery.pubkey(), 10_000_000),
    )
    .await
    .unwrap();

    process(
        &mut ctx,
        &payer,
        request_pq_rotation_ix(&identity_pk, &[9u8; 32], 1, &payer.pubkey()),
    )
    .await
    .expect("request_pq_rotation failed");

    // Recovery (not owner) cancels inside the timelock window.
    process_with(
        &mut ctx,
        &payer,
        &[&recovery],
        cancel_pq_rotation_ix(&identity_pk, &recovery.pubkey()),
    )
    .await
    .expect("cancel_pq_rotation by recovery failed");

    let (rot_pk, _) = pq_rotation_pda(&identity_pk);
    let gone = ctx.banks_client.get_account(rot_pk).await.unwrap();
    assert!(gone.is_none(), "pq_rotation account should be closed");

    let id: Identity = read_account(&ctx, identity_pk).await;
    assert_eq!(id.pq_keyset_epoch, 0);
    assert_eq!(id.pq_keyset_root, [0u8; 32]);
}

#[tokio::test]
async fn pq_rotation_wrong_epoch_fails() {
    let (mut ctx, payer) = setup().await;

    let id_hash: [u8; 32] = [43u8; 32];
    let recovery = Keypair::new();
    let (identity_pk, _) = identity_pda(&id_hash);
    process(
        &mut ctx,
        &payer,
        bind_identity_ix(&id_hash, &recovery.pubkey(), &payer.pubkey()),
    )
    .await
    .expect("bind_identity failed");

    // Epoch must be current (0) + 1; epoch 5 is rejected.
    let res = process(
        &mut ctx,
        &payer,
        request_pq_rotation_ix(&identity_pk, &[5u8; 32], 5, &payer.pubkey()),
    )
    .await;
    assert_custom_error(res, 6040, "epoch skip must fail");
}

#[tokio::test]
async fn migrate_identity_pq_legacy_account_ok() {
    let (mut ctx, payer) = setup().await;

    let id_hash: [u8; 32] = [44u8; 32];
    let recovery = Keypair::new();
    let (identity_pk, _) = identity_pda(&id_hash);

    // Craft a legacy-layout Identity (163 B: discriminator + pre-PQ fields)
    // at the PDA, owned by the program, exactly as a pre-Phase-2 account
    // would exist on-chain.
    let mut legacy = discriminator("account", "Identity").to_vec();
    legacy.extend_from_slice(&id_hash);
    legacy.extend_from_slice(&payer.pubkey().to_bytes());
    legacy.extend_from_slice(&recovery.pubkey().to_bytes());
    legacy.extend_from_slice(&0u16.to_le_bytes()); // parcel_count
    legacy.extend_from_slice(&1_700_000_000i64.to_le_bytes()); // created_at
    legacy.extend_from_slice(&1_700_000_100i64.to_le_bytes()); // updated_at
    legacy.push(0u8); // pending_revocation
    legacy.extend_from_slice(&Pubkey::default().to_bytes()); // pending_new_admin
    legacy.extend_from_slice(&0i64.to_le_bytes()); // revoke_after
    assert_eq!(legacy.len(), 163);

    // Plant the legacy account directly in the test runtime (a PDA cannot
    // sign a system CreateAccount from the client side).
    let mut legacy_acct =
        solana_sdk::account::AccountSharedData::new(2_000_000, legacy.len(), &PROGRAM_ID);
    legacy_acct.set_data_from_slice(&legacy);
    ctx.set_account(&identity_pk, &legacy_acct);

    process(
        &mut ctx,
        &payer,
        migrate_identity_pq_ix(&identity_pk, &id_hash, &payer.pubkey()),
    )
    .await
    .expect("migrate_identity_pq failed");

    // Account in the new layout now, PQ fields zero-initialized, legacy
    // fields preserved.
    let raw = ctx
        .banks_client
        .get_account(identity_pk)
        .await
        .unwrap()
        .expect("identity account missing");
    assert_eq!(raw.data.len(), 204);
    assert_eq!(&raw.data[8..40], &id_hash);
    assert_eq!(&raw.data[40..72], &payer.pubkey().to_bytes());
    assert_eq!(&raw.data[163..204], &[0u8; 41]);

    let migrated: Identity = read_account(&ctx, identity_pk).await;
    assert_eq!(migrated.pq_keyset_epoch, 0);
    assert_eq!(migrated.pq_keyset_root, [0u8; 32]);
    assert_eq!(migrated.created_at, 1_700_000_000);
}

// ---------------------------------------------------------------------------
// Institutional identity + multi-signature (Sprint 072)
// ---------------------------------------------------------------------------

fn institution_pda(identity_hash: &[u8; 32]) -> (Pubkey, u8) {
    Pubkey::find_program_address(
        &[b"institutional_identity".as_ref(), identity_hash.as_ref()],
        &PROGRAM_ID,
    )
}

fn institution_signature_pda(inst: &Pubkey, action_hash: &[u8; 32]) -> (Pubkey, u8) {
    Pubkey::find_program_address(
        &[
            b"institutional_signature".as_ref(),
            inst.as_ref(),
            action_hash.as_ref(),
        ],
        &PROGRAM_ID,
    )
}

fn create_institution_ix(
    inst: Pubkey,
    authority: Pubkey,
    name: &str,
    identity_hash: [u8; 32],
    required: u8,
) -> Instruction {
    let mut data = discriminator("global", "create_institutional_identity").to_vec();
    data.extend_from_slice(&borsh_ser(&name.to_string()));
    data.extend_from_slice(&identity_hash);
    data.push(required);
    Instruction {
        program_id: PROGRAM_ID,
        accounts: vec![
            AccountMeta::new(inst, false),
            AccountMeta::new(authority, true),
            AccountMeta::new_readonly(system_program_id(), false),
        ],
        data,
    }
}

fn member_ix(inst: Pubkey, authority: Pubkey, name: &str, member: Pubkey) -> Instruction {
    let mut data = discriminator("global", name).to_vec();
    data.extend_from_slice(&borsh_ser(&member));
    Instruction {
        program_id: PROGRAM_ID,
        accounts: vec![
            AccountMeta::new(inst, false),
            AccountMeta::new(authority, true),
            AccountMeta::new_readonly(system_program_id(), false),
        ],
        data,
    }
}

fn set_threshold_ix(inst: Pubkey, authority: Pubkey, required: u8) -> Instruction {
    let mut data = discriminator("global", "set_institutional_threshold").to_vec();
    data.push(required);
    Instruction {
        program_id: PROGRAM_ID,
        accounts: vec![
            AccountMeta::new(inst, false),
            AccountMeta::new(authority, true),
            AccountMeta::new_readonly(system_program_id(), false),
        ],
        data,
    }
}

fn institutional_sign_ix(
    inst: Pubkey,
    signature: Pubkey,
    member: Pubkey,
    action_hash: [u8; 32],
) -> Instruction {
    Instruction {
        program_id: PROGRAM_ID,
        accounts: vec![
            AccountMeta::new_readonly(inst, false),
            AccountMeta::new(signature, false),
            AccountMeta::new(member, true),
            AccountMeta::new_readonly(system_program_id(), false),
        ],
        data: {
            let mut d = discriminator("global", "institutional_sign").to_vec();
            d.extend_from_slice(&action_hash);
            d
        },
    }
}

fn verify_institutional_ix(inst: Pubkey, signature: Pubkey, action_hash: [u8; 32]) -> Instruction {
    Instruction {
        program_id: PROGRAM_ID,
        accounts: vec![
            AccountMeta::new_readonly(inst, false),
            AccountMeta::new_readonly(signature, false),
        ],
        data: {
            let mut d = discriminator("global", "verify_institutional_signature").to_vec();
            d.extend_from_slice(&action_hash);
            d
        },
    }
}

async fn create_institution_ok(
    ctx: &mut ProgramTestContext,
    payer: &Keypair,
    identity_hash: [u8; 32],
) -> Pubkey {
    let (inst, _) = institution_pda(&identity_hash);
    process(
        ctx,
        payer,
        create_institution_ix(inst, payer.pubkey(), "Ministry of Lands", identity_hash, 1),
    )
    .await
    .expect("create_institutional_identity");
    inst
}

#[tokio::test]
async fn institutional_threshold_requires_multiple_members() {
    let (mut ctx, payer) = setup().await;
    let identity_hash = [201u8; 32];
    let inst = create_institution_ok(&mut ctx, &payer, identity_hash).await;

    let member2 = Keypair::new();
    process(
        &mut ctx,
        &payer,
        fund_ix(&payer.pubkey(), &member2.pubkey(), 10_000_000),
    )
    .await
    .expect("fund member2");
    process(
        &mut ctx,
        &payer,
        member_ix(
            inst,
            payer.pubkey(),
            "add_institutional_member",
            member2.pubkey(),
        ),
    )
    .await
    .expect("add member");

    // Threshold cannot exceed the member count.
    let res = process(&mut ctx, &payer, set_threshold_ix(inst, payer.pubkey(), 3)).await;
    assert_custom_error(res, 6036, "threshold above member count");

    process(&mut ctx, &payer, set_threshold_ix(inst, payer.pubkey(), 2))
        .await
        .expect("set 2-of-2 threshold");

    let state: InstitutionalIdentity = read_account(&ctx, inst).await;
    assert_eq!(state.member_count, 2);
    assert_eq!(state.required_signatures, 2);

    // One signature is not enough.
    let action = [31u8; 32];
    let (sig, _) = institution_signature_pda(&inst, &action);
    process(
        &mut ctx,
        &payer,
        institutional_sign_ix(inst, sig, payer.pubkey(), action),
    )
    .await
    .expect("first signature");
    let res = process(&mut ctx, &payer, verify_institutional_ix(inst, sig, action)).await;
    assert_custom_error(res, 6033, "threshold not met after one signature");

    // Duplicate member signature is rejected.
    let action2 = [32u8; 32];
    let (sig2, _) = institution_signature_pda(&inst, &action2);
    process(
        &mut ctx,
        &payer,
        institutional_sign_ix(inst, sig2, payer.pubkey(), action2),
    )
    .await
    .expect("first signature on action2");
    let res = process(
        &mut ctx,
        &payer,
        institutional_sign_ix(inst, sig2, payer.pubkey(), action2),
    )
    .await;
    assert_custom_error(res, 6034, "duplicate signature rejected");

    // Second distinct member reaches the threshold.
    let (sig3, _) = institution_signature_pda(&inst, &action);
    process_with(
        &mut ctx,
        &payer,
        &[&member2],
        institutional_sign_ix(inst, sig3, member2.pubkey(), action),
    )
    .await
    .expect("second signature");
    let record: InstitutionalSignature = read_account(&ctx, sig).await;
    assert_eq!(record.institutional_identity, inst);
    assert_eq!(record.action_hash, action);
    assert_eq!(record.signer_count, 2);
    process(&mut ctx, &payer, verify_institutional_ix(inst, sig, action))
        .await
        .expect("threshold met");
}

#[tokio::test]
async fn institutional_threshold_rejects_non_authority_and_zero() {
    let (mut ctx, payer) = setup().await;
    let identity_hash = [202u8; 32];
    let inst = create_institution_ok(&mut ctx, &payer, identity_hash).await;

    let outsider = Keypair::new();
    process(
        &mut ctx,
        &payer,
        fund_ix(&payer.pubkey(), &outsider.pubkey(), 10_000_000),
    )
    .await
    .expect("fund outsider");
    let res = process_with(
        &mut ctx,
        &payer,
        &[&outsider],
        set_threshold_ix(inst, outsider.pubkey(), 1),
    )
    .await;
    assert_custom_error(res, 6032, "non-authority cannot set threshold");

    let member2 = Keypair::new();
    process(
        &mut ctx,
        &payer,
        member_ix(
            inst,
            payer.pubkey(),
            "add_institutional_member",
            member2.pubkey(),
        ),
    )
    .await
    .expect("add member");
    let res = process(&mut ctx, &payer, set_threshold_ix(inst, payer.pubkey(), 0)).await;
    assert_custom_error(res, 6036, "zero threshold rejected");
}

#[tokio::test]
async fn institutional_sign_rejects_non_member() {
    let (mut ctx, payer) = setup().await;
    let identity_hash = [203u8; 32];
    let inst = create_institution_ok(&mut ctx, &payer, identity_hash).await;

    let outsider = Keypair::new();
    process(
        &mut ctx,
        &payer,
        fund_ix(&payer.pubkey(), &outsider.pubkey(), 10_000_000),
    )
    .await
    .expect("fund outsider");
    let action = [41u8; 32];
    let (sig, _) = institution_signature_pda(&inst, &action);
    let res = process_with(
        &mut ctx,
        &payer,
        &[&outsider],
        institutional_sign_ix(inst, sig, outsider.pubkey(), action),
    )
    .await;
    assert_custom_error(res, 6031, "non-member signature rejected");
}

// ---------------------------------------------------------------------------
// Q-039: institutional member ML-DSA key rotation
// ---------------------------------------------------------------------------

fn member_pq_key_pda(inst: &Pubkey, member: &Pubkey) -> (Pubkey, u8) {
    Pubkey::find_program_address(
        &[b"member_pq_key".as_ref(), inst.as_ref(), member.as_ref()],
        &PROGRAM_ID,
    )
}

fn member_pq_rotation_pda(inst: &Pubkey, member: &Pubkey, new_key_hash: &[u8; 32]) -> (Pubkey, u8) {
    Pubkey::find_program_address(
        &[
            b"member_pq_key_rotation".as_ref(),
            inst.as_ref(),
            member.as_ref(),
            new_key_hash.as_ref(),
        ],
        &PROGRAM_ID,
    )
}

fn register_member_pq_key_ix(
    inst: Pubkey,
    member_pq_key: Pubkey,
    member: Pubkey,
    algorithm_id: u8,
    key_hash: [u8; 32],
) -> Instruction {
    let mut data = discriminator("global", "register_member_pq_key").to_vec();
    data.push(algorithm_id);
    data.extend_from_slice(&key_hash);
    Instruction {
        program_id: PROGRAM_ID,
        accounts: vec![
            AccountMeta::new_readonly(inst, false),
            AccountMeta::new(member_pq_key, false),
            AccountMeta::new(member, true),
            AccountMeta::new_readonly(system_program_id(), false),
        ],
        data,
    }
}

#[allow(clippy::too_many_arguments)]
fn rotate_member_pq_key_ix(
    inst: Pubkey,
    member_pq_key: Pubkey,
    rotation: Pubkey,
    authority: Pubkey,
    member: Pubkey,
    old_key_hash: [u8; 32],
    new_key_hash: [u8; 32],
    new_algorithm_id: u8,
    reason_code: u8,
) -> Instruction {
    let mut data = discriminator("global", "rotate_member_pq_key").to_vec();
    data.extend_from_slice(&borsh_ser(&member));
    data.extend_from_slice(&old_key_hash);
    data.extend_from_slice(&new_key_hash);
    data.push(new_algorithm_id);
    data.push(reason_code);
    Instruction {
        program_id: PROGRAM_ID,
        accounts: vec![
            AccountMeta::new_readonly(inst, false),
            AccountMeta::new(member_pq_key, false),
            AccountMeta::new(rotation, false),
            AccountMeta::new(authority, true),
            AccountMeta::new_readonly(system_program_id(), false),
        ],
        data,
    }
}

fn consent_member_pq_rotation_ix(
    inst: Pubkey,
    rotation: Pubkey,
    member: Pubkey,
    new_key_hash: [u8; 32],
    consent_digest: [u8; 32],
) -> Instruction {
    let mut data = discriminator("global", "consent_member_pq_rotation").to_vec();
    data.extend_from_slice(&new_key_hash);
    data.extend_from_slice(&consent_digest);
    Instruction {
        program_id: PROGRAM_ID,
        accounts: vec![
            AccountMeta::new_readonly(inst, false),
            AccountMeta::new(rotation, false),
            AccountMeta::new_readonly(member, true),
        ],
        data,
    }
}

fn apply_member_pq_rotation_ix(
    inst: Pubkey,
    member_pq_key: Pubkey,
    rotation: Pubkey,
    caller: Pubkey,
    member: Pubkey,
    new_key_hash: [u8; 32],
) -> Instruction {
    let mut data = discriminator("global", "apply_member_pq_rotation").to_vec();
    data.extend_from_slice(&borsh_ser(&member));
    data.extend_from_slice(&new_key_hash);
    Instruction {
        program_id: PROGRAM_ID,
        accounts: vec![
            AccountMeta::new_readonly(inst, false),
            AccountMeta::new(member_pq_key, false),
            AccountMeta::new(rotation, false),
            AccountMeta::new_readonly(caller, true),
        ],
        data,
    }
}

fn cancel_member_pq_rotation_ix(
    inst: Pubkey,
    member_pq_key: Pubkey,
    rotation: Pubkey,
    signer: Pubkey,
    member: Pubkey,
    new_key_hash: [u8; 32],
) -> Instruction {
    let mut data = discriminator("global", "cancel_member_pq_rotation").to_vec();
    data.extend_from_slice(&borsh_ser(&member));
    data.extend_from_slice(&new_key_hash);
    Instruction {
        program_id: PROGRAM_ID,
        accounts: vec![
            AccountMeta::new_readonly(inst, false),
            AccountMeta::new(member_pq_key, false),
            AccountMeta::new(rotation, false),
            AccountMeta::new_readonly(signer, true),
        ],
        data,
    }
}

fn suspend_member_pq_key_ix(
    inst: Pubkey,
    member_pq_key: Pubkey,
    authority: Pubkey,
    member: Pubkey,
    reason_code: u8,
) -> Instruction {
    let mut data = discriminator("global", "suspend_member_pq_key").to_vec();
    data.extend_from_slice(&borsh_ser(&member));
    data.push(reason_code);
    Instruction {
        program_id: PROGRAM_ID,
        accounts: vec![
            AccountMeta::new_readonly(inst, false),
            AccountMeta::new(member_pq_key, false),
            AccountMeta::new_readonly(authority, true),
        ],
        data,
    }
}

fn reinstate_member_pq_key_ix(
    inst: Pubkey,
    member_pq_key: Pubkey,
    authority: Pubkey,
    member: Pubkey,
) -> Instruction {
    let mut data = discriminator("global", "reinstate_member_pq_key").to_vec();
    data.extend_from_slice(&borsh_ser(&member));
    Instruction {
        program_id: PROGRAM_ID,
        accounts: vec![
            AccountMeta::new_readonly(inst, false),
            AccountMeta::new(member_pq_key, false),
            AccountMeta::new_readonly(authority, true),
        ],
        data,
    }
}

fn institutional_sign_checked_ix(
    inst: Pubkey,
    signature: Pubkey,
    member_pq_key: Pubkey,
    member: Pubkey,
    action_hash: [u8; 32],
) -> Instruction {
    let mut data = discriminator("global", "institutional_sign_checked").to_vec();
    data.extend_from_slice(&action_hash);
    Instruction {
        program_id: PROGRAM_ID,
        accounts: vec![
            AccountMeta::new_readonly(inst, false),
            AccountMeta::new(signature, false),
            AccountMeta::new_readonly(member_pq_key, false),
            AccountMeta::new(member, true),
            AccountMeta::new_readonly(system_program_id(), false),
        ],
        data,
    }
}

async fn add_member_ok(
    ctx: &mut ProgramTestContext,
    payer: &Keypair,
    inst: Pubkey,
    member: &Keypair,
) {
    process(
        ctx,
        payer,
        fund_ix(&payer.pubkey(), &member.pubkey(), 50_000_000),
    )
    .await
    .expect("fund member");
    process(
        ctx,
        payer,
        member_ix(
            inst,
            payer.pubkey(),
            "add_institutional_member",
            member.pubkey(),
        ),
    )
    .await
    .expect("add member");
}

#[tokio::test]
async fn member_pq_key_register_is_idempotent_and_conflicts_on_different_key() {
    let (mut ctx, payer) = setup().await;
    let identity_hash = [211u8; 32];
    let inst = create_institution_ok(&mut ctx, &payer, identity_hash).await;
    let member = Keypair::new();
    add_member_ok(&mut ctx, &payer, inst, &member).await;
    let (key_pda, _) = member_pq_key_pda(&inst, &member.pubkey());
    let key_hash = [0x11u8; 32];

    process_with(
        &mut ctx,
        &payer,
        &[&member],
        register_member_pq_key_ix(inst, key_pda, member.pubkey(), 2, key_hash),
    )
    .await
    .expect("register member PQ key");
    let registered: MemberPqKey = read_account(&ctx, key_pda).await;
    assert_eq!(registered.institutional_identity, inst);
    assert_eq!(registered.member_wallet, member.pubkey());
    assert_eq!(registered.algorithm_id, 2);
    assert_eq!(registered.key_hash, key_hash);
    assert_eq!(registered.key_version, 1);
    assert_eq!(registered.status, member_pq_status::ACTIVE);
    assert_eq!(registered.pending_rotation, [0u8; 32]);

    // Identical bytes are idempotent (no version bump, no mutation).
    process_with(
        &mut ctx,
        &payer,
        &[&member],
        register_member_pq_key_ix(inst, key_pda, member.pubkey(), 2, key_hash),
    )
    .await
    .expect("idempotent re-register");
    let again: MemberPqKey = read_account(&ctx, key_pda).await;
    assert_eq!(again.key_version, 1);
    assert_eq!(again.key_hash, key_hash);

    // A different key is a conflict — rotation must use the two-party path.
    let res = process_with(
        &mut ctx,
        &payer,
        &[&member],
        register_member_pq_key_ix(inst, key_pda, member.pubkey(), 2, [0x22u8; 32]),
    )
    .await;
    assert_custom_error(res, 6074, "different PQ key on re-register conflicts");

    // Zero key hash / unsupported algorithm are rejected.
    let (other_pda, _) = member_pq_key_pda(&inst, &payer.pubkey());
    let res = process(
        &mut ctx,
        &payer,
        register_member_pq_key_ix(inst, other_pda, payer.pubkey(), 2, [0u8; 32]),
    )
    .await;
    assert_custom_error(res, 6076, "zero key hash rejected");
    let res = process(
        &mut ctx,
        &payer,
        register_member_pq_key_ix(inst, other_pda, payer.pubkey(), 9, [0x33u8; 32]),
    )
    .await;
    assert_custom_error(res, 6077, "unsupported PQ algorithm rejected");
}

#[tokio::test]
async fn member_pq_key_rotation_enforces_consent_and_72h_timelock_append_only() {
    let (mut ctx, payer) = setup().await;
    let identity_hash = [212u8; 32];
    let inst = create_institution_ok(&mut ctx, &payer, identity_hash).await;
    let member = Keypair::new();
    add_member_ok(&mut ctx, &payer, inst, &member).await;
    let (key_pda, _) = member_pq_key_pda(&inst, &member.pubkey());
    let old_hash = [0x44u8; 32];
    let new_hash = [0x55u8; 32];
    let third_hash = [0x66u8; 32];

    process_with(
        &mut ctx,
        &payer,
        &[&member],
        register_member_pq_key_ix(inst, key_pda, member.pubkey(), 2, old_hash),
    )
    .await
    .expect("register initial key");

    let (rotation_pda, _) = member_pq_rotation_pda(&inst, &member.pubkey(), &new_hash);
    process(
        &mut ctx,
        &payer,
        rotate_member_pq_key_ix(
            inst,
            key_pda,
            rotation_pda,
            payer.pubkey(),
            member.pubkey(),
            old_hash,
            new_hash,
            2,
            0,
        ),
    )
    .await
    .expect("authority initiates rotation");

    let rotation: MemberPqKeyRotation = read_account(&ctx, rotation_pda).await;
    assert_eq!(rotation.institutional_identity, inst);
    assert_eq!(rotation.member_wallet, member.pubkey());
    assert_eq!(rotation.previous_key_hash, old_hash);
    assert_eq!(rotation.new_key_hash, new_hash);
    assert_eq!(rotation.previous_key_version, 1);
    assert_eq!(rotation.new_key_version, 2);
    assert_eq!(rotation.reason_code, 0);
    assert_eq!(rotation.requested_by, payer.pubkey());
    assert_eq!(
        rotation.effective_at - rotation.requested_at,
        72 * 3600,
        "Q-039 reuses the 72 h identity admin-transfer timelock"
    );
    assert_eq!(rotation.status, member_pq_rotation_status::PENDING);
    assert_eq!(rotation.consented_by, Pubkey::default());
    let pending_key: MemberPqKey = read_account(&ctx, key_pda).await;
    assert_eq!(pending_key.key_hash, old_hash, "old key stays active");
    assert_eq!(pending_key.key_version, 1);
    assert_eq!(pending_key.pending_rotation, new_hash);

    // Only one pending rotation per member.
    let (other_rotation_pda, _) = member_pq_rotation_pda(&inst, &member.pubkey(), &third_hash);
    let res = process(
        &mut ctx,
        &payer,
        rotate_member_pq_key_ix(
            inst,
            key_pda,
            other_rotation_pda,
            payer.pubkey(),
            member.pubkey(),
            old_hash,
            third_hash,
            2,
            1,
        ),
    )
    .await;
    assert_custom_error(res, 6079, "concurrent pending rotation rejected");

    // Apply before the timelock fails even after consent.
    process_with(
        &mut ctx,
        &payer,
        &[&member],
        consent_member_pq_rotation_ix(inst, rotation_pda, member.pubkey(), new_hash, [0x77u8; 32]),
    )
    .await
    .expect("member consent");
    let res = process(
        &mut ctx,
        &payer,
        apply_member_pq_rotation_ix(
            inst,
            key_pda,
            rotation_pda,
            payer.pubkey(),
            member.pubkey(),
            new_hash,
        ),
    )
    .await;
    assert_custom_error(res, 6080, "apply before 72 h timelock rejected");

    // Consent is idempotent for the same digest and immutable for a new one.
    process_with(
        &mut ctx,
        &payer,
        &[&member],
        consent_member_pq_rotation_ix(inst, rotation_pda, member.pubkey(), new_hash, [0x77u8; 32]),
    )
    .await
    .expect("idempotent consent");
    let res = process_with(
        &mut ctx,
        &payer,
        &[&member],
        consent_member_pq_rotation_ix(inst, rotation_pda, member.pubkey(), new_hash, [0x78u8; 32]),
    )
    .await;
    assert_custom_error(res, 6082, "consent digest cannot be swapped");

    // Warp past the 72 h timelock and activate.
    let clock = ctx
        .banks_client
        .get_sysvar::<solana_sdk::sysvar::clock::Clock>()
        .await
        .unwrap();
    ctx.set_sysvar(&solana_sdk::sysvar::clock::Clock {
        epoch_start_timestamp: clock.unix_timestamp + MEMBER_PQ_ROTATION_DELAY_SECS + 1,
        unix_timestamp: clock.unix_timestamp + MEMBER_PQ_ROTATION_DELAY_SECS + 1,
        ..clock
    });
    process(
        &mut ctx,
        &payer,
        apply_member_pq_rotation_ix(
            inst,
            key_pda,
            rotation_pda,
            payer.pubkey(),
            member.pubkey(),
            new_hash,
        ),
    )
    .await
    .expect("apply after timelock and consent");

    let activated: MemberPqKey = read_account(&ctx, key_pda).await;
    assert_eq!(activated.key_hash, new_hash);
    assert_eq!(activated.key_version, 2);
    assert_eq!(activated.status, member_pq_status::ACTIVE);
    assert_eq!(activated.pending_rotation, [0u8; 32]);

    // The append-only rotation record is retained with both key hashes.
    let record: MemberPqKeyRotation = read_account(&ctx, rotation_pda).await;
    assert_eq!(record.status, member_pq_rotation_status::ACTIVATED);
    assert_eq!(record.previous_key_hash, old_hash);
    assert_eq!(record.new_key_hash, new_hash);
    assert_eq!(record.consent_digest, [0x77u8; 32]);
    assert_eq!(record.consented_by, member.pubkey());
    assert!(record.applied_at > 0);

    // A second apply is rejected (rotation is no longer pending).
    let res = process(
        &mut ctx,
        &payer,
        apply_member_pq_rotation_ix(
            inst,
            key_pda,
            rotation_pda,
            payer.pubkey(),
            member.pubkey(),
            new_hash,
        ),
    )
    .await;
    assert_custom_error(res, 6084, "rotation record cannot be applied twice");

    // A new rotation can be requested and cancelled; its record persists too.
    let (cancel_pda, _) = member_pq_rotation_pda(&inst, &member.pubkey(), &third_hash);
    process(
        &mut ctx,
        &payer,
        rotate_member_pq_key_ix(
            inst,
            key_pda,
            cancel_pda,
            payer.pubkey(),
            member.pubkey(),
            new_hash,
            third_hash,
            2,
            2,
        ),
    )
    .await
    .expect("initiate second rotation");
    process(
        &mut ctx,
        &payer,
        cancel_member_pq_rotation_ix(
            inst,
            key_pda,
            cancel_pda,
            payer.pubkey(),
            member.pubkey(),
            third_hash,
        ),
    )
    .await
    .expect("cancel second rotation");
    let cancelled_key: MemberPqKey = read_account(&ctx, key_pda).await;
    assert_eq!(cancelled_key.key_hash, new_hash);
    assert_eq!(cancelled_key.pending_rotation, [0u8; 32]);
    let cancelled: MemberPqKeyRotation = read_account(&ctx, cancel_pda).await;
    assert_eq!(cancelled.status, member_pq_rotation_status::CANCELLED);
    assert_eq!(cancelled.previous_key_hash, new_hash);
    assert_eq!(cancelled.new_key_hash, third_hash);
}

#[tokio::test]
async fn suspended_member_pq_key_blocks_new_attestations_but_history_verifies() {
    let (mut ctx, payer) = setup().await;
    let identity_hash = [213u8; 32];
    let inst = create_institution_ok(&mut ctx, &payer, identity_hash).await;
    let member = Keypair::new();
    add_member_ok(&mut ctx, &payer, inst, &member).await;
    let (key_pda, _) = member_pq_key_pda(&inst, &member.pubkey());

    process_with(
        &mut ctx,
        &payer,
        &[&member],
        register_member_pq_key_ix(inst, key_pda, member.pubkey(), 2, [0x88u8; 32]),
    )
    .await
    .expect("register key");

    let historical_action = [0xa1u8; 32];
    let (historical_sig, _) = institution_signature_pda(&inst, &historical_action);
    process_with(
        &mut ctx,
        &payer,
        &[&member],
        institutional_sign_checked_ix(
            inst,
            historical_sig,
            key_pda,
            member.pubkey(),
            historical_action,
        ),
    )
    .await
    .expect("active key signs historical action");

    // Authority suspends immediately.
    process(
        &mut ctx,
        &payer,
        suspend_member_pq_key_ix(inst, key_pda, payer.pubkey(), member.pubkey(), 0),
    )
    .await
    .expect("suspend member key");
    let suspended: MemberPqKey = read_account(&ctx, key_pda).await;
    assert_eq!(suspended.status, member_pq_status::SUSPENDED);
    assert!(suspended.suspended_at > 0);
    assert_eq!(suspended.key_hash, [0x88u8; 32]);
    assert_eq!(suspended.key_version, 1);

    // Historical signatures remain verifiable after suspension.
    process(
        &mut ctx,
        &payer,
        verify_institutional_ix(inst, historical_sig, historical_action),
    )
    .await
    .expect("historical signature still verifies while key suspended");

    // New attestations are blocked while suspended.
    let blocked_action = [0xa2u8; 32];
    let (blocked_sig, _) = institution_signature_pda(&inst, &blocked_action);
    let res = process_with(
        &mut ctx,
        &payer,
        &[&member],
        institutional_sign_checked_ix(inst, blocked_sig, key_pda, member.pubkey(), blocked_action),
    )
    .await;
    assert_custom_error(res, 6083, "suspended key cannot authorise new attestation");

    // Suspension is non-terminal: authority can reinstate and signing resumes.
    process(
        &mut ctx,
        &payer,
        reinstate_member_pq_key_ix(inst, key_pda, payer.pubkey(), member.pubkey()),
    )
    .await
    .expect("reinstate member key");
    let reinstated: MemberPqKey = read_account(&ctx, key_pda).await;
    assert_eq!(reinstated.status, member_pq_status::ACTIVE);
    assert_eq!(reinstated.suspended_at, 0);
    assert_eq!(reinstated.key_hash, [0x88u8; 32]);
    process_with(
        &mut ctx,
        &payer,
        &[&member],
        institutional_sign_checked_ix(inst, blocked_sig, key_pda, member.pubkey(), blocked_action),
    )
    .await
    .expect("reinstated key signs again");
}

// ===========================================================================
// Integration tests — personhood v2 (scoped nullifiers, issuer lifecycle,
// admin timelock, MHE edges, recovery continuity)
// ===========================================================================

const PERSONHOOD_DOMAIN: [u8; 32] = [31u8; 32];
const PERSONHOOD_SCOPE: [u8; 32] = [32u8; 32];
const PERSONHOOD_NULLIFIER: [u8; 32] = [33u8; 32];
const PERSONHOOD_CREDENTIAL: [u8; 32] = [34u8; 32];
const MHE_SCOPE: [u8; 32] = [35u8; 32];

fn personhood_parameters_pda() -> (Pubkey, u8) {
    Pubkey::find_program_address(&[b"personhood_parameters"], &PROGRAM_ID)
}

fn personhood_admin_transfer_pda() -> (Pubkey, u8) {
    Pubkey::find_program_address(&[b"personhood_admin_transfer"], &PROGRAM_ID)
}

fn scoped_attestation_pda(identity: &Pubkey, domain: &[u8; 32], scope: &[u8; 32]) -> (Pubkey, u8) {
    Pubkey::find_program_address(
        &[
            b"personhood_attestation",
            identity.as_ref(),
            domain.as_ref(),
            scope.as_ref(),
        ],
        &PROGRAM_ID,
    )
}

fn scoped_nullifier_pda(domain: &[u8; 32], scope: &[u8; 32], nullifier: &[u8; 32]) -> (Pubkey, u8) {
    Pubkey::find_program_address(
        &[
            b"nullifier",
            domain.as_ref(),
            scope.as_ref(),
            nullifier.as_ref(),
        ],
        &PROGRAM_ID,
    )
}

fn relationship_edge_pda(from: &Pubkey, to: &Pubkey, action: u8, scope: &[u8; 32]) -> (Pubkey, u8) {
    Pubkey::find_program_address(
        &[
            b"relationship_edge",
            from.as_ref(),
            to.as_ref(),
            &[action],
            scope.as_ref(),
        ],
        &PROGRAM_ID,
    )
}

fn relationship_budget_pda(identity: &Pubkey) -> (Pubkey, u8) {
    Pubkey::find_program_address(&[b"relationship_budget", identity.as_ref()], &PROGRAM_ID)
}

fn init_personhood_registry_ix(admin: &Pubkey) -> Instruction {
    let (registry, _) = personhood_registry_pda();
    Instruction {
        program_id: PROGRAM_ID,
        accounts: vec![
            AccountMeta::new(registry, false),
            AccountMeta::new(*admin, true),
            AccountMeta::new_readonly(system_program_id(), false),
        ],
        data: discriminator("global", "init_personhood_registry").to_vec(),
    }
}

fn init_personhood_parameters_ix(admin: &Pubkey) -> Instruction {
    let (registry, _) = personhood_registry_pda();
    let (parameters, _) = personhood_parameters_pda();
    Instruction {
        program_id: PROGRAM_ID,
        accounts: vec![
            AccountMeta::new_readonly(registry, false),
            AccountMeta::new(parameters, false),
            AccountMeta::new(*admin, true),
            AccountMeta::new_readonly(system_program_id(), false),
        ],
        data: discriminator("global", "init_personhood_parameters").to_vec(),
    }
}

#[allow(clippy::too_many_arguments)]
fn update_personhood_parameters_ix(
    admin: &Pubkey,
    max_introductions: u16,
    max_endorsements: u16,
    max_verifications: u16,
    max_age: i64,
    default_expiry: i64,
) -> Instruction {
    let (registry, _) = personhood_registry_pda();
    let (parameters, _) = personhood_parameters_pda();
    let mut data = discriminator("global", "update_personhood_parameters").to_vec();
    data.extend_from_slice(&max_introductions.to_le_bytes());
    data.extend_from_slice(&max_endorsements.to_le_bytes());
    data.extend_from_slice(&max_verifications.to_le_bytes());
    data.extend_from_slice(&max_age.to_le_bytes());
    data.extend_from_slice(&default_expiry.to_le_bytes());
    Instruction {
        program_id: PROGRAM_ID,
        accounts: vec![
            AccountMeta::new_readonly(registry, false),
            AccountMeta::new(parameters, false),
            AccountMeta::new_readonly(*admin, true),
        ],
        data,
    }
}

fn register_personhood_issuer_ix(
    issuer: &Pubkey,
    name: &str,
    jurisdiction: [u8; 2],
) -> Instruction {
    let (registry, _) = personhood_registry_pda();
    let (issuer_account, _) = personhood_issuer_pda(issuer);
    let mut data = discriminator("global", "register_personhood_issuer").to_vec();
    data.extend_from_slice(&issuer.to_bytes());
    data.extend_from_slice(&borsh_ser(&name.to_string()));
    data.extend_from_slice(&jurisdiction);
    Instruction {
        program_id: PROGRAM_ID,
        accounts: vec![
            AccountMeta::new(registry, false),
            AccountMeta::new(issuer_account, false),
            AccountMeta::new(*issuer, true),
            AccountMeta::new_readonly(system_program_id(), false),
        ],
        data,
    }
}

fn set_personhood_issuer_status_ix(issuer: &Pubkey, status: u8, admin: &Pubkey) -> Instruction {
    let (registry, _) = personhood_registry_pda();
    let (issuer_account, _) = personhood_issuer_pda(issuer);
    let mut data = discriminator("global", "set_personhood_issuer_status").to_vec();
    data.extend_from_slice(&issuer.to_bytes());
    data.push(status);
    Instruction {
        program_id: PROGRAM_ID,
        accounts: vec![
            AccountMeta::new(registry, false),
            AccountMeta::new(issuer_account, false),
            AccountMeta::new_readonly(*admin, true),
        ],
        data,
    }
}

fn transfer_personhood_admin_ix(new_admin: &Pubkey, admin: &Pubkey) -> Instruction {
    let (registry, _) = personhood_registry_pda();
    let (transfer, _) = personhood_admin_transfer_pda();
    let mut data = discriminator("global", "transfer_personhood_admin").to_vec();
    data.extend_from_slice(&new_admin.to_bytes());
    Instruction {
        program_id: PROGRAM_ID,
        accounts: vec![
            AccountMeta::new(registry, false),
            AccountMeta::new(transfer, false),
            AccountMeta::new(*admin, true),
            AccountMeta::new_readonly(system_program_id(), false),
        ],
        data,
    }
}

fn accept_personhood_admin_ix(new_admin: &Pubkey) -> Instruction {
    let (registry, _) = personhood_registry_pda();
    let (transfer, _) = personhood_admin_transfer_pda();
    Instruction {
        program_id: PROGRAM_ID,
        accounts: vec![
            AccountMeta::new(registry, false),
            AccountMeta::new(transfer, false),
            AccountMeta::new(*new_admin, true),
        ],
        data: discriminator("global", "accept_personhood_admin").to_vec(),
    }
}

fn cancel_personhood_admin_transfer_ix(admin: &Pubkey) -> Instruction {
    let (registry, _) = personhood_registry_pda();
    let (transfer, _) = personhood_admin_transfer_pda();
    Instruction {
        program_id: PROGRAM_ID,
        accounts: vec![
            AccountMeta::new_readonly(registry, false),
            AccountMeta::new(transfer, false),
            AccountMeta::new(*admin, true),
        ],
        data: discriminator("global", "cancel_personhood_admin_transfer").to_vec(),
    }
}

#[allow(clippy::too_many_arguments)]
fn attest_personhood_ix(
    identity: &Pubkey,
    issuer: &Pubkey,
    owner: &Pubkey,
    domain: [u8; 32],
    scope: [u8; 32],
    nullifier: [u8; 32],
    credential_hash: [u8; 32],
    expires_at: i64,
) -> Instruction {
    let (issuer_account, _) = personhood_issuer_pda(issuer);
    let (attestation, _) = scoped_attestation_pda(identity, &domain, &scope);
    let (nullifier_account, _) = scoped_nullifier_pda(&domain, &scope, &nullifier);
    let mut data = discriminator("global", "attest_personhood").to_vec();
    data.extend_from_slice(&domain);
    data.extend_from_slice(&scope);
    data.extend_from_slice(&nullifier);
    data.extend_from_slice(&credential_hash);
    data.extend_from_slice(&expires_at.to_le_bytes());
    Instruction {
        program_id: PROGRAM_ID,
        accounts: vec![
            AccountMeta::new(issuer_account, false),
            AccountMeta::new_readonly(*issuer, true),
            AccountMeta::new_readonly(*identity, false),
            AccountMeta::new(*owner, true),
            AccountMeta::new(attestation, false),
            AccountMeta::new(nullifier_account, false),
            AccountMeta::new_readonly(system_program_id(), false),
        ],
        data,
    }
}

fn renew_personhood_attestation_ix(
    identity: &Pubkey,
    issuer: &Pubkey,
    domain: [u8; 32],
    scope: [u8; 32],
    credential_hash: [u8; 32],
    expires_at: i64,
) -> Instruction {
    let (issuer_account, _) = personhood_issuer_pda(issuer);
    let (attestation, _) = scoped_attestation_pda(identity, &domain, &scope);
    let mut data = discriminator("global", "renew_personhood_attestation").to_vec();
    data.extend_from_slice(&domain);
    data.extend_from_slice(&scope);
    data.extend_from_slice(&credential_hash);
    data.extend_from_slice(&expires_at.to_le_bytes());
    Instruction {
        program_id: PROGRAM_ID,
        accounts: vec![
            AccountMeta::new_readonly(issuer_account, false),
            AccountMeta::new_readonly(*issuer, true),
            AccountMeta::new(attestation, false),
        ],
        data,
    }
}

fn revoke_personhood_attestation_ix(
    identity: &Pubkey,
    authority: &Pubkey,
    domain: [u8; 32],
    scope: [u8; 32],
) -> Instruction {
    let (attestation, _) = scoped_attestation_pda(identity, &domain, &scope);
    let mut data = discriminator("global", "revoke_personhood_attestation").to_vec();
    data.extend_from_slice(&domain);
    data.extend_from_slice(&scope);
    Instruction {
        program_id: PROGRAM_ID,
        accounts: vec![
            AccountMeta::new_readonly(*identity, false),
            AccountMeta::new(attestation, false),
            AccountMeta::new_readonly(*authority, true),
        ],
        data,
    }
}

fn verify_personhood_ix(
    identity: &Pubkey,
    issuer: &Pubkey,
    domain: [u8; 32],
    scope: [u8; 32],
    nullifier: [u8; 32],
) -> Instruction {
    let (issuer_account, _) = personhood_issuer_pda(issuer);
    let (attestation, _) = scoped_attestation_pda(identity, &domain, &scope);
    let (nullifier_account, _) = scoped_nullifier_pda(&domain, &scope, &nullifier);
    let mut data = discriminator("global", "verify_personhood").to_vec();
    data.extend_from_slice(&domain);
    data.extend_from_slice(&scope);
    Instruction {
        program_id: PROGRAM_ID,
        accounts: vec![
            AccountMeta::new_readonly(issuer_account, false),
            AccountMeta::new_readonly(*identity, false),
            AccountMeta::new_readonly(attestation, false),
            AccountMeta::new_readonly(nullifier_account, false),
        ],
        data,
    }
}

#[allow(clippy::too_many_arguments)]
fn introduce_ix(
    from_identity: &Pubkey,
    to_identity: &Pubkey,
    signer: &Pubkey,
    scope: [u8; 32],
    expires_at: i64,
) -> Instruction {
    let (parameters, _) = personhood_parameters_pda();
    let (budget, _) = relationship_budget_pda(from_identity);
    let (edge, _) = relationship_edge_pda(from_identity, to_identity, 0, &scope);
    let mut data = discriminator("global", "introduce").to_vec();
    data.extend_from_slice(&scope);
    data.extend_from_slice(&expires_at.to_le_bytes());
    Instruction {
        program_id: PROGRAM_ID,
        accounts: vec![
            AccountMeta::new_readonly(*from_identity, false),
            AccountMeta::new_readonly(*to_identity, false),
            AccountMeta::new(*signer, true),
            AccountMeta::new_readonly(parameters, false),
            AccountMeta::new(budget, false),
            AccountMeta::new(edge, false),
            AccountMeta::new_readonly(system_program_id(), false),
        ],
        data,
    }
}

fn reject_introduction_ix(
    from_identity: &Pubkey,
    to_identity: &Pubkey,
    signer: &Pubkey,
    scope: [u8; 32],
) -> Instruction {
    let (edge, _) = relationship_edge_pda(from_identity, to_identity, 0, &scope);
    let mut data = discriminator("global", "reject_introduction").to_vec();
    data.extend_from_slice(&scope);
    Instruction {
        program_id: PROGRAM_ID,
        accounts: vec![
            AccountMeta::new_readonly(*from_identity, false),
            AccountMeta::new_readonly(*to_identity, false),
            AccountMeta::new(edge, false),
            AccountMeta::new_readonly(*signer, true),
        ],
        data,
    }
}

#[allow(clippy::too_many_arguments)]
fn endorse_claim_ix(
    from_identity: &Pubkey,
    to_identity: &Pubkey,
    signer: &Pubkey,
    scope: [u8; 32],
    claim: Pubkey,
    expires_at: i64,
) -> Instruction {
    let (parameters, _) = personhood_parameters_pda();
    let (budget, _) = relationship_budget_pda(from_identity);
    let (edge, _) = relationship_edge_pda(from_identity, to_identity, 1, &scope);
    let mut data = discriminator("global", "endorse_claim").to_vec();
    data.extend_from_slice(&scope);
    data.extend_from_slice(&claim.to_bytes());
    data.extend_from_slice(&expires_at.to_le_bytes());
    Instruction {
        program_id: PROGRAM_ID,
        accounts: vec![
            AccountMeta::new_readonly(*from_identity, false),
            AccountMeta::new_readonly(*to_identity, false),
            AccountMeta::new(*signer, true),
            AccountMeta::new_readonly(parameters, false),
            AccountMeta::new(budget, false),
            AccountMeta::new(edge, false),
            AccountMeta::new_readonly(system_program_id(), false),
        ],
        data,
    }
}

#[allow(clippy::too_many_arguments)]
fn verify_claim_relationship_ix(
    from_identity: &Pubkey,
    to_identity: &Pubkey,
    signer: &Pubkey,
    scope: [u8; 32],
    claim: Pubkey,
    evidence_manifest: Pubkey,
    expires_at: i64,
) -> Instruction {
    let (parameters, _) = personhood_parameters_pda();
    let (budget, _) = relationship_budget_pda(from_identity);
    let (edge, _) = relationship_edge_pda(from_identity, to_identity, 2, &scope);
    let mut data = discriminator("global", "verify_claim").to_vec();
    data.extend_from_slice(&scope);
    data.extend_from_slice(&claim.to_bytes());
    data.extend_from_slice(&evidence_manifest.to_bytes());
    data.extend_from_slice(&expires_at.to_le_bytes());
    Instruction {
        program_id: PROGRAM_ID,
        accounts: vec![
            AccountMeta::new_readonly(*from_identity, false),
            AccountMeta::new_readonly(*to_identity, false),
            AccountMeta::new(*signer, true),
            AccountMeta::new_readonly(parameters, false),
            AccountMeta::new(budget, false),
            AccountMeta::new(edge, false),
            AccountMeta::new_readonly(system_program_id(), false),
        ],
        data,
    }
}

fn revoke_relationship_ix(
    from_identity: &Pubkey,
    to_identity: &Pubkey,
    authority: &Pubkey,
    action: u8,
    scope: [u8; 32],
) -> Instruction {
    let (edge, _) = relationship_edge_pda(from_identity, to_identity, action, &scope);
    let mut data = discriminator("global", "revoke_relationship").to_vec();
    data.push(action);
    data.extend_from_slice(&scope);
    Instruction {
        program_id: PROGRAM_ID,
        accounts: vec![
            AccountMeta::new_readonly(*from_identity, false),
            AccountMeta::new_readonly(*to_identity, false),
            AccountMeta::new(edge, false),
            AccountMeta::new_readonly(*authority, true),
        ],
        data,
    }
}

async fn init_personhood_stack(ctx: &mut ProgramTestContext, admin: &Keypair) {
    process(ctx, admin, init_personhood_registry_ix(&admin.pubkey()))
        .await
        .expect("init registry");
    process(ctx, admin, init_personhood_parameters_ix(&admin.pubkey()))
        .await
        .expect("init parameters");
}

#[tokio::test]
async fn personhood_scoped_attestation_nullifier_isolation_and_issuer_lifecycle() {
    let (mut ctx, payer) = setup().await;
    init_personhood_stack(&mut ctx, &payer).await;

    let issuer = Keypair::new();
    process(
        &mut ctx,
        &payer,
        fund_ix(&payer.pubkey(), &issuer.pubkey(), 20_000_000),
    )
    .await
    .unwrap();
    // Permissionless issuer registration: issuer signs and pays.
    process_with(
        &mut ctx,
        &issuer,
        &[&issuer],
        register_personhood_issuer_ix(&issuer.pubkey(), "Pilot University", *b"CM"),
    )
    .await
    .expect("register issuer");
    let (issuer_account_pk, _) = personhood_issuer_pda(&issuer.pubkey());
    let issuer_account: PersonhoodIssuer = read_account(&ctx, issuer_account_pk).await;
    assert_eq!(issuer_account.status, personhood_issuer_status::ACTIVE);

    // Bind two identities.
    let id_hash_a = [210u8; 32];
    let (identity_a, _) = identity_pda(&id_hash_a);
    let recovery_a = Keypair::new();
    process(
        &mut ctx,
        &payer,
        bind_identity_ix(&id_hash_a, &recovery_a.pubkey(), &payer.pubkey()),
    )
    .await
    .expect("bind identity A");

    let owner_b = Keypair::new();
    let id_hash_b = [211u8; 32];
    let (identity_b, _) = identity_pda(&id_hash_b);
    let recovery_b = Keypair::new();
    process(
        &mut ctx,
        &payer,
        fund_ix(&payer.pubkey(), &owner_b.pubkey(), 20_000_000),
    )
    .await
    .unwrap();
    process(
        &mut ctx,
        &owner_b,
        bind_identity_ix(&id_hash_b, &recovery_b.pubkey(), &owner_b.pubkey()),
    )
    .await
    .expect("bind identity B");

    let domain = PERSONHOOD_DOMAIN;
    let scope = PERSONHOOD_SCOPE;
    let nullifier = PERSONHOOD_NULLIFIER;
    let credential = PERSONHOOD_CREDENTIAL;
    process_with(
        &mut ctx,
        &payer,
        &[&issuer],
        attest_personhood_ix(
            &identity_a,
            &issuer.pubkey(),
            &payer.pubkey(),
            domain,
            scope,
            nullifier,
            credential,
            0,
        ),
    )
    .await
    .expect("attest scoped personhood A");

    let (attestation_pk, _) = scoped_attestation_pda(&identity_a, &domain, &scope);
    let attestation: ScopedPersonhoodAttestation = read_account(&ctx, attestation_pk).await;
    assert_eq!(attestation.identity, identity_a);
    assert_eq!(attestation.issuer, issuer.pubkey());
    assert_eq!(attestation.domain, domain);
    assert_eq!(attestation.scope, scope);
    assert_eq!(attestation.nullifier, nullifier);
    assert_eq!(attestation.credential_hash, credential);
    assert_eq!(attestation.revoked_at, 0);

    // Scoped nullifier PDA (not a global nullifier PDA).
    let (scoped_nullifier_pk, _) = scoped_nullifier_pda(&domain, &scope, &nullifier);
    let scoped_nullifier: ScopedNullifier = read_account(&ctx, scoped_nullifier_pk).await;
    assert_eq!(scoped_nullifier.identity, identity_a);
    assert_eq!(scoped_nullifier.domain, domain);
    assert_eq!(scoped_nullifier.scope, scope);

    process(
        &mut ctx,
        &payer,
        verify_personhood_ix(&identity_a, &issuer.pubkey(), domain, scope, nullifier),
    )
    .await
    .expect("verify scoped personhood A");

    // Duplicate identity B reusing A's nullifier in the same scope is rejected.
    let duplicate = process_with(
        &mut ctx,
        &owner_b,
        &[&issuer],
        attest_personhood_ix(
            &identity_b,
            &issuer.pubkey(),
            &owner_b.pubkey(),
            domain,
            scope,
            nullifier,
            [9u8; 32],
            0,
        ),
    )
    .await;
    assert!(
        duplicate.is_err(),
        "duplicate scoped nullifier must be rejected"
    );
    let (attestation_b, _) = scoped_attestation_pda(&identity_b, &domain, &scope);
    assert!(
        ctx.banks_client
            .get_account(attestation_b)
            .await
            .unwrap()
            .is_none(),
        "failed duplicate attestation must roll back account creation"
    );

    // Different scope uses a distinct nullifier PDA and succeeds for B.
    let scope2 = [36u8; 32];
    process_with(
        &mut ctx,
        &owner_b,
        &[&issuer],
        attest_personhood_ix(
            &identity_b,
            &issuer.pubkey(),
            &owner_b.pubkey(),
            domain,
            scope2,
            nullifier,
            [10u8; 32],
            0,
        ),
    )
    .await
    .expect("fresh scope isolates scoped nullifier");
    process(
        &mut ctx,
        &owner_b,
        verify_personhood_ix(&identity_b, &issuer.pubkey(), domain, scope2, nullifier),
    )
    .await
    .expect("verify scoped personhood B");
    assert_ne!(
        scoped_nullifier_pda(&domain, &scope, &nullifier).0,
        scoped_nullifier_pda(&domain, &scope2, &nullifier).0
    );

    // Active attestation cannot be overwritten with a different nullifier.
    let already = process_with(
        &mut ctx,
        &payer,
        &[&issuer],
        attest_personhood_ix(
            &identity_a,
            &issuer.pubkey(),
            &payer.pubkey(),
            domain,
            scope,
            [37u8; 32],
            [11u8; 32],
            0,
        ),
    )
    .await;
    assert!(
        already.is_err(),
        "active scoped attestation must not be overwritten"
    );

    // Owner revokes; verify fails; re-attestation same identity/scope/nullifier works.
    process(
        &mut ctx,
        &payer,
        revoke_personhood_attestation_ix(&identity_a, &payer.pubkey(), domain, scope),
    )
    .await
    .expect("owner revoke");
    assert!(
        process(
            &mut ctx,
            &payer,
            verify_personhood_ix(&identity_a, &issuer.pubkey(), domain, scope, nullifier),
        )
        .await
        .is_err()
    );
    process_with(
        &mut ctx,
        &payer,
        &[&issuer],
        attest_personhood_ix(
            &identity_a,
            &issuer.pubkey(),
            &payer.pubkey(),
            domain,
            scope,
            nullifier,
            [12u8; 32],
            0,
        ),
    )
    .await
    .expect("re-attest scoped personhood");
    process(
        &mut ctx,
        &payer,
        verify_personhood_ix(&identity_a, &issuer.pubkey(), domain, scope, nullifier),
    )
    .await
    .expect("verify re-attested personhood");

    // Suspended issuer cannot mint but historical attestations still verify.
    process(
        &mut ctx,
        &payer,
        set_personhood_issuer_status_ix(&issuer.pubkey(), 1, &payer.pubkey()),
    )
    .await
    .expect("suspend issuer");
    let suspended_mint = process_with(
        &mut ctx,
        &payer,
        &[&issuer],
        attest_personhood_ix(
            &identity_a,
            &issuer.pubkey(),
            &payer.pubkey(),
            domain,
            [38u8; 32],
            [39u8; 32],
            [40u8; 32],
            0,
        ),
    )
    .await;
    assert!(suspended_mint.is_err(), "suspended issuer cannot mint");
    process(
        &mut ctx,
        &payer,
        verify_personhood_ix(&identity_a, &issuer.pubkey(), domain, scope, nullifier),
    )
    .await
    .expect("historical credential survives issuer suspension");

    // Revoked issuer cannot mint; historical verification survives; admin can
    // reactivate after review (no terminal revocation).
    process(
        &mut ctx,
        &payer,
        set_personhood_issuer_status_ix(&issuer.pubkey(), 2, &payer.pubkey()),
    )
    .await
    .expect("revoke issuer");
    let revoked_mint = process_with(
        &mut ctx,
        &payer,
        &[&issuer],
        attest_personhood_ix(
            &identity_a,
            &issuer.pubkey(),
            &payer.pubkey(),
            domain,
            [41u8; 32],
            [42u8; 32],
            [43u8; 32],
            0,
        ),
    )
    .await;
    assert!(revoked_mint.is_err(), "revoked issuer cannot mint");
    process(
        &mut ctx,
        &payer,
        verify_personhood_ix(&identity_a, &issuer.pubkey(), domain, scope, nullifier),
    )
    .await
    .expect("historical credential survives issuer revocation");
    process(
        &mut ctx,
        &payer,
        set_personhood_issuer_status_ix(&issuer.pubkey(), 0, &payer.pubkey()),
    )
    .await
    .expect("reactivate issuer");
    process_with(
        &mut ctx,
        &payer,
        &[&issuer],
        renew_personhood_attestation_ix(
            &identity_a,
            &issuer.pubkey(),
            domain,
            scope,
            [13u8; 32],
            0,
        ),
    )
    .await
    .expect("renew after reactivation");
    let renewed: ScopedPersonhoodAttestation = read_account(&ctx, attestation_pk).await;
    assert_eq!(renewed.credential_hash, [13u8; 32]);
}

#[tokio::test]
async fn personhood_admin_transfer_timelock_and_parameters_bounds() {
    let (mut ctx, payer) = setup().await;
    init_personhood_stack(&mut ctx, &payer).await;

    // Parameters can be updated by admin; invalid bounds fail.
    let (params_pk, _) = personhood_parameters_pda();
    let bad = process(
        &mut ctx,
        &payer,
        update_personhood_parameters_ix(&payer.pubkey(), 0, 32, 32, 1000, 1000),
    )
    .await;
    assert!(bad.is_err(), "zero cap must be rejected");
    process(
        &mut ctx,
        &payer,
        update_personhood_parameters_ix(&payer.pubkey(), 2, 3, 4, 2_000_000, 1_000_000),
    )
    .await
    .expect("valid parameter update");
    let params: PersonhoodParameters = read_account(&ctx, params_pk).await;
    assert_eq!(params.max_introductions_per_epoch, 2);
    assert_eq!(params.max_endorsements_per_epoch, 3);
    assert_eq!(params.max_verifications_per_epoch, 4);

    // Non-admin cannot update parameters.
    let outsider = Keypair::new();
    process(
        &mut ctx,
        &payer,
        fund_ix(&payer.pubkey(), &outsider.pubkey(), 10_000_000),
    )
    .await
    .unwrap();
    let denied = process_with(
        &mut ctx,
        &payer,
        &[&outsider],
        update_personhood_parameters_ix(&outsider.pubkey(), 2, 3, 4, 2_000_000, 1_000_000),
    )
    .await;
    assert!(denied.is_err(), "non-admin parameter update must fail");

    // Timelocked admin transfer: request, early accept fails, cancel works,
    // then request + mature accept succeeds.
    let new_admin = Keypair::new();
    process(
        &mut ctx,
        &payer,
        transfer_personhood_admin_ix(&new_admin.pubkey(), &payer.pubkey()),
    )
    .await
    .expect("request admin transfer");
    let (transfer_pk, _) = personhood_admin_transfer_pda();
    let transfer: PersonhoodAdminTransfer = read_account(&ctx, transfer_pk).await;
    assert_eq!(transfer.new_admin, new_admin.pubkey());
    let early = process_with(
        &mut ctx,
        &payer,
        &[&new_admin],
        accept_personhood_admin_ix(&new_admin.pubkey()),
    )
    .await;
    assert!(early.is_err(), "early admin accept must fail");

    process(
        &mut ctx,
        &payer,
        cancel_personhood_admin_transfer_ix(&payer.pubkey()),
    )
    .await
    .expect("cancel admin transfer");
    assert!(
        ctx.banks_client
            .get_account(transfer_pk)
            .await
            .unwrap()
            .is_none(),
        "cancelled transfer account must be closed"
    );

    process(
        &mut ctx,
        &payer,
        transfer_personhood_admin_ix(&new_admin.pubkey(), &payer.pubkey()),
    )
    .await
    .expect("request admin transfer again");
    let clock = ctx
        .banks_client
        .get_sysvar::<solana_sdk::sysvar::clock::Clock>()
        .await
        .unwrap();
    ctx.set_sysvar(&solana_sdk::sysvar::clock::Clock {
        slot: clock.slot + 1_000_000,
        epoch_start_timestamp: clock.unix_timestamp + PERSONHOOD_ADMIN_TRANSFER_DELAY_SECS + 1,
        epoch: clock.epoch,
        leader_schedule_epoch: clock.leader_schedule_epoch,
        unix_timestamp: clock.unix_timestamp + PERSONHOOD_ADMIN_TRANSFER_DELAY_SECS + 1,
    });
    process_with(
        &mut ctx,
        &payer,
        &[&new_admin],
        accept_personhood_admin_ix(&new_admin.pubkey()),
    )
    .await
    .expect("accept matured admin transfer");
    let (registry_pk, _) = personhood_registry_pda();
    let registry: PersonhoodRegistry = read_account(&ctx, registry_pk).await;
    assert_eq!(registry.admin, new_admin.pubkey());
}

#[tokio::test]
async fn mhe_relationships_are_distinct_capped_rejectable_and_revocable() {
    let (mut ctx, payer) = setup().await;
    init_personhood_stack(&mut ctx, &payer).await;

    // Cap each action at 1 per epoch to test caps deterministically.
    process(
        &mut ctx,
        &payer,
        update_personhood_parameters_ix(&payer.pubkey(), 1, 1, 1, 2_000_000, 1_000_000),
    )
    .await
    .expect("update caps");

    // Bind three identities A, B, C.
    let hash_a = [220u8; 32];
    let (identity_a, _) = identity_pda(&hash_a);
    let recovery_a = Keypair::new();
    process(
        &mut ctx,
        &payer,
        bind_identity_ix(&hash_a, &recovery_a.pubkey(), &payer.pubkey()),
    )
    .await
    .expect("bind A");
    let owner_b = Keypair::new();
    let hash_b = [221u8; 32];
    let (identity_b, _) = identity_pda(&hash_b);
    let recovery_b = Keypair::new();
    process(
        &mut ctx,
        &payer,
        fund_ix(&payer.pubkey(), &owner_b.pubkey(), 20_000_000),
    )
    .await
    .unwrap();
    process(
        &mut ctx,
        &owner_b,
        bind_identity_ix(&hash_b, &recovery_b.pubkey(), &owner_b.pubkey()),
    )
    .await
    .expect("bind B");
    let owner_c = Keypair::new();
    let hash_c = [222u8; 32];
    let (identity_c, _) = identity_pda(&hash_c);
    let recovery_c = Keypair::new();
    process(
        &mut ctx,
        &payer,
        fund_ix(&payer.pubkey(), &owner_c.pubkey(), 20_000_000),
    )
    .await
    .unwrap();
    process(
        &mut ctx,
        &owner_c,
        bind_identity_ix(&hash_c, &recovery_c.pubkey(), &owner_c.pubkey()),
    )
    .await
    .expect("bind C");

    // Introduction A -> B.
    let scope_intro = MHE_SCOPE;
    process(
        &mut ctx,
        &payer,
        introduce_ix(&identity_a, &identity_b, &payer.pubkey(), scope_intro, 0),
    )
    .await
    .expect("introduce A->B");
    let (intro_edge_pk, _) = relationship_edge_pda(&identity_a, &identity_b, 0, &scope_intro);
    let edge: RelationshipEdge = read_account(&ctx, intro_edge_pk).await;
    assert_eq!(edge.action, 0);
    assert_eq!(edge.from_identity, identity_a);
    assert_eq!(edge.to_identity, identity_b);
    assert!(edge.expires_at > 0);
    assert_eq!(edge.revoked_at, 0);
    let (budget_pk, _) = relationship_budget_pda(&identity_a);
    let budget: RelationshipBudget = read_account(&ctx, budget_pk).await;
    assert_eq!(budget.introductions, 1);

    // Cap reached: second introduction from A in same epoch fails.
    let second_intro = process(
        &mut ctx,
        &payer,
        introduce_ix(&identity_a, &identity_c, &payer.pubkey(), [51u8; 32], 0),
    )
    .await;
    assert!(second_intro.is_err(), "introduction epoch cap must hold");

    // Target can reject introduction; then rejection is terminal for that edge.
    process_with(
        &mut ctx,
        &payer,
        &[&owner_b],
        reject_introduction_ix(&identity_a, &identity_b, &owner_b.pubkey(), scope_intro),
    )
    .await
    .expect("reject introduction");
    let rejected: RelationshipEdge = read_account(&ctx, intro_edge_pk).await;
    assert_ne!(rejected.revoked_at, 0);
    let double_reject = process_with(
        &mut ctx,
        &owner_b,
        &[&owner_b],
        reject_introduction_ix(&identity_a, &identity_b, &owner_b.pubkey(), scope_intro),
    )
    .await;
    assert!(
        double_reject.is_err(),
        "already rejected introduction must fail"
    );

    // Distinct claim-scoped endorsement (A -> B), separate counter/cap.
    let scope_endorse = [52u8; 32];
    let claim = Pubkey::new_unique();
    process(
        &mut ctx,
        &payer,
        endorse_claim_ix(
            &identity_a,
            &identity_b,
            &payer.pubkey(),
            scope_endorse,
            claim,
            0,
        ),
    )
    .await
    .expect("endorse claim");
    let (endorse_edge_pk, _) = relationship_edge_pda(&identity_a, &identity_b, 1, &scope_endorse);
    let endorse_edge: RelationshipEdge = read_account(&ctx, endorse_edge_pk).await;
    assert_eq!(endorse_edge.action, 1);
    assert_eq!(endorse_edge.claim, claim);
    let second_endorse = process(
        &mut ctx,
        &payer,
        endorse_claim_ix(
            &identity_a,
            &identity_c,
            &payer.pubkey(),
            [53u8; 32],
            Pubkey::new_unique(),
            0,
        ),
    )
    .await;
    assert!(second_endorse.is_err(), "endorsement epoch cap must hold");

    // Evidence-linked verification (A -> B) is distinct and capped separately.
    let scope_verify = [54u8; 32];
    let evidence_manifest = Pubkey::new_unique();
    process(
        &mut ctx,
        &payer,
        verify_claim_relationship_ix(
            &identity_a,
            &identity_b,
            &payer.pubkey(),
            scope_verify,
            claim,
            evidence_manifest,
            0,
        ),
    )
    .await
    .expect("verify claim evidence");
    let (verify_edge_pk, _) = relationship_edge_pda(&identity_a, &identity_b, 2, &scope_verify);
    let verify_edge: RelationshipEdge = read_account(&ctx, verify_edge_pk).await;
    assert_eq!(verify_edge.action, 2);
    assert_eq!(verify_edge.claim, claim);
    assert_eq!(verify_edge.evidence_manifest, evidence_manifest);
    let second_verify = process(
        &mut ctx,
        &payer,
        verify_claim_relationship_ix(
            &identity_a,
            &identity_c,
            &payer.pubkey(),
            [55u8; 32],
            claim,
            evidence_manifest,
            0,
        ),
    )
    .await;
    assert!(second_verify.is_err(), "verification epoch cap must hold");

    // Wrong party/action cannot revoke; either party can revoke the right edge.
    let wrong_action = process_with(
        &mut ctx,
        &payer,
        &[&payer],
        revoke_relationship_ix(&identity_a, &identity_b, &payer.pubkey(), 0, scope_endorse),
    )
    .await;
    assert!(wrong_action.is_err(), "wrong action revoke must fail");
    process_with(
        &mut ctx,
        &payer,
        &[&owner_b],
        revoke_relationship_ix(&identity_a, &identity_b, &owner_b.pubkey(), 2, scope_verify),
    )
    .await
    .expect("target revokes verification edge");
    let revoked_edge: RelationshipEdge = read_account(&ctx, verify_edge_pk).await;
    assert_ne!(revoked_edge.revoked_at, 0);

    // Past expiry and self-edge are rejected.
    let bad_expiry = process(
        &mut ctx,
        &payer,
        introduce_ix(&identity_a, &identity_b, &payer.pubkey(), [56u8; 32], 1),
    )
    .await;
    assert!(bad_expiry.is_err(), "past expiry must be rejected");
    let self_edge = process(
        &mut ctx,
        &payer,
        introduce_ix(&identity_a, &identity_a, &payer.pubkey(), [57u8; 32], 0),
    )
    .await;
    assert!(self_edge.is_err(), "self relationship must fail");
}

#[tokio::test]
async fn personhood_survives_owner_recovery_rotation() {
    let (mut ctx, payer) = setup().await;
    init_personhood_stack(&mut ctx, &payer).await;
    let issuer = Keypair::new();
    process(
        &mut ctx,
        &payer,
        fund_ix(&payer.pubkey(), &issuer.pubkey(), 20_000_000),
    )
    .await
    .unwrap();
    process_with(
        &mut ctx,
        &issuer,
        &[&issuer],
        register_personhood_issuer_ix(&issuer.pubkey(), "Pilot Notary", *b"CM"),
    )
    .await
    .expect("register issuer");

    let id_hash = [230u8; 32];
    let (identity_pk, _) = identity_pda(&id_hash);
    let recovery = Keypair::new();
    process(
        &mut ctx,
        &payer,
        bind_identity_ix(&id_hash, &recovery.pubkey(), &payer.pubkey()),
    )
    .await
    .expect("bind identity");
    process_with(
        &mut ctx,
        &payer,
        &[&issuer],
        attest_personhood_ix(
            &identity_pk,
            &issuer.pubkey(),
            &payer.pubkey(),
            PERSONHOOD_DOMAIN,
            PERSONHOOD_SCOPE,
            PERSONHOOD_NULLIFIER,
            PERSONHOOD_CREDENTIAL,
            0,
        ),
    )
    .await
    .expect("attest personhood");

    // Rotate owner via succession/recovery: identity PDA stays stable, so the
    // scoped attestation and nullifier base survive recovery.
    let successor = Keypair::new();
    let validator = Keypair::new();
    process(
        &mut ctx,
        &payer,
        fund_ix(&payer.pubkey(), &successor.pubkey(), 20_000_000),
    )
    .await
    .unwrap();
    process(
        &mut ctx,
        &payer,
        fund_ix(&payer.pubkey(), &validator.pubkey(), 20_000_000),
    )
    .await
    .unwrap();
    process(
        &mut ctx,
        &payer,
        request_succession_ix(
            &identity_pk,
            &id_hash,
            &successor.pubkey(),
            succession_kind::RECOVERY,
            MIN_SUCCESSION_GRACE_SECS,
            1,
            &[validator.pubkey()],
            &payer.pubkey(),
        ),
    )
    .await
    .expect("request recovery succession");
    process_with(
        &mut ctx,
        &payer,
        &[&validator],
        endorse_succession_ix(&identity_pk, &id_hash, &successor.pubkey(), &validator),
    )
    .await
    .expect("endorse succession");
    let clock = ctx
        .banks_client
        .get_sysvar::<solana_sdk::sysvar::clock::Clock>()
        .await
        .unwrap();
    ctx.set_sysvar(&solana_sdk::sysvar::clock::Clock {
        slot: clock.slot + 1_000_000,
        epoch_start_timestamp: clock.unix_timestamp + MIN_SUCCESSION_GRACE_SECS + 1,
        epoch: clock.epoch,
        leader_schedule_epoch: clock.leader_schedule_epoch,
        unix_timestamp: clock.unix_timestamp + MIN_SUCCESSION_GRACE_SECS + 1,
    });
    process_with(
        &mut ctx,
        &payer,
        &[&successor],
        claim_succession_ix(&identity_pk, &id_hash, &successor),
    )
    .await
    .expect("claim succession");

    let identity_after: Identity = read_account(&ctx, identity_pk).await;
    assert_eq!(identity_after.primary_admin, successor.pubkey());

    // Personhood attestation still resolves under the same identity/nullifier.
    process(
        &mut ctx,
        &payer,
        verify_personhood_ix(
            &identity_pk,
            &issuer.pubkey(),
            PERSONHOOD_DOMAIN,
            PERSONHOOD_SCOPE,
            PERSONHOOD_NULLIFIER,
        ),
    )
    .await
    .expect("personhood survives recovery rotation");

    // New owner can revoke the attestation; old owner can no longer do so.
    let old_revoke = process(
        &mut ctx,
        &payer,
        revoke_personhood_attestation_ix(
            &identity_pk,
            &payer.pubkey(),
            PERSONHOOD_DOMAIN,
            PERSONHOOD_SCOPE,
        ),
    )
    .await;
    assert!(
        old_revoke.is_err(),
        "old owner must not revoke after rotation"
    );
    process_with(
        &mut ctx,
        &payer,
        &[&successor],
        revoke_personhood_attestation_ix(
            &identity_pk,
            &successor.pubkey(),
            PERSONHOOD_DOMAIN,
            PERSONHOOD_SCOPE,
        ),
    )
    .await
    .expect("new owner revokes attestation");
}

#[tokio::test]
async fn legacy_personhood_accounts_remain_verifiable_as_domain_d0() {
    let (mut ctx, payer) = setup().await;

    let id_hash = [240u8; 32];
    let (identity_pk, _) = identity_pda(&id_hash);
    let recovery = Keypair::new();
    process(
        &mut ctx,
        &payer,
        bind_identity_ix(&id_hash, &recovery.pubkey(), &payer.pubkey()),
    )
    .await
    .expect("bind identity");

    let issuer_wallet = Keypair::new().pubkey();
    let nullifier = [241u8; 32];
    let credential = [242u8; 32];
    let now = 1_700_000_000i64;
    let (issuer_pk, _) = personhood_issuer_pda(&issuer_wallet);
    let (attestation_pk, _) = Pubkey::find_program_address(
        &[b"personhood_attestation", identity_pk.as_ref()],
        &PROGRAM_ID,
    );
    let (nullifier_pk, _) =
        Pubkey::find_program_address(&[b"personhood_nullifier", nullifier.as_ref()], &PROGRAM_ID);

    // Plant Sprint 088 legacy accounts with their original layouts. The issuer
    // is marked revoked to demonstrate historical credentials remain readable
    // as legacy domain d0 (status is interpreted by verifier policy).
    let mut issuer_data = discriminator("account", "PersonhoodIssuer").to_vec();
    issuer_data.extend_from_slice(&borsh_ser(&(
        issuer_wallet,
        "Legacy Issuer".to_string(),
        *b"CM",
        2u8, // revoked
        1u32,
        now,
        now,
    )));
    let mut attestation_data = discriminator("account", "PersonhoodAttestation").to_vec();
    attestation_data.extend_from_slice(&borsh_ser(&(
        identity_pk,
        issuer_wallet,
        nullifier,
        credential,
        now,
        0i64,
        0i64,
        now,
        now,
    )));
    let mut nullifier_data = discriminator("account", "PersonhoodNullifier").to_vec();
    nullifier_data.extend_from_slice(&borsh_ser(&(nullifier, identity_pk, issuer_wallet, now)));

    let plant = |ctx: &mut ProgramTestContext, key: &Pubkey, data: &[u8]| {
        let mut account =
            solana_sdk::account::AccountSharedData::new(2_000_000, data.len(), &PROGRAM_ID);
        account.set_data_from_slice(data);
        ctx.set_account(key, &account);
    };
    plant(&mut ctx, &issuer_pk, &issuer_data);
    plant(&mut ctx, &attestation_pk, &attestation_data);
    plant(&mut ctx, &nullifier_pk, &nullifier_data);

    let legacy_ix = || Instruction {
        program_id: PROGRAM_ID,
        accounts: vec![
            AccountMeta::new_readonly(issuer_pk, false),
            AccountMeta::new_readonly(identity_pk, false),
            AccountMeta::new_readonly(attestation_pk, false),
            AccountMeta::new_readonly(nullifier_pk, false),
        ],
        data: discriminator("global", "verify_legacy_personhood").to_vec(),
    };
    process(&mut ctx, &payer, legacy_ix())
        .await
        .expect("legacy personhood remains verifiable");

    // A revoked legacy credential still fails closed.
    let mut revoked_data = discriminator("account", "PersonhoodAttestation").to_vec();
    revoked_data.extend_from_slice(&borsh_ser(&(
        identity_pk,
        issuer_wallet,
        nullifier,
        credential,
        now,
        0i64,
        now + 100,
        now,
        now + 100,
    )));
    plant(&mut ctx, &attestation_pk, &revoked_data);
    let revoked = process(&mut ctx, &payer, legacy_ix()).await;
    assert!(
        revoked.is_err(),
        "revoked legacy attestation must not verify"
    );
}

// ===========================================================================
// Integration tests — private agreements
// ===========================================================================

fn private_agreement_pda(
    party_a: &Pubkey,
    party_b: &Pubkey,
    agreement_hash: &[u8; 32],
) -> (Pubkey, u8) {
    Pubkey::find_program_address(
        &[
            b"private_agreement".as_ref(),
            party_a.as_ref(),
            party_b.as_ref(),
            agreement_hash.as_ref(),
        ],
        &PROGRAM_ID,
    )
}

fn create_private_agreement_ix(
    party_a: &Pubkey,
    party_b: &Pubkey,
    agreement_hash: &[u8; 32],
    terms_hash: &[u8; 32],
    evidence_hash: &[u8; 32],
    scope_notes: &str,
) -> Instruction {
    let (agreement, _) = private_agreement_pda(party_a, party_b, agreement_hash);
    let mut data = discriminator("global", "create_private_agreement").to_vec();
    data.extend_from_slice(&party_b.to_bytes());
    data.extend_from_slice(agreement_hash);
    data.extend_from_slice(terms_hash);
    data.extend_from_slice(evidence_hash);
    data.extend_from_slice(&borsh_ser(&scope_notes.to_string()));
    Instruction {
        program_id: PROGRAM_ID,
        accounts: vec![
            AccountMeta::new(agreement, false),
            AccountMeta::new(*party_a, true),
            AccountMeta::new_readonly(*party_b, false),
            AccountMeta::new_readonly(system_program_id(), false),
        ],
        data,
    }
}

fn accept_private_agreement_ix(agreement: &Pubkey, party_b: &Pubkey) -> Instruction {
    let mut data = discriminator("global", "accept_private_agreement").to_vec();
    let _ = &mut data;
    Instruction {
        program_id: PROGRAM_ID,
        accounts: vec![
            AccountMeta::new(*agreement, false),
            AccountMeta::new(*party_b, true),
        ],
        data,
    }
}

fn revoke_private_agreement_ix(agreement: &Pubkey, signer: &Pubkey) -> Instruction {
    Instruction {
        program_id: PROGRAM_ID,
        accounts: vec![
            AccountMeta::new(*agreement, false),
            AccountMeta::new_readonly(*signer, true),
        ],
        data: discriminator("global", "revoke_private_agreement").to_vec(),
    }
}

fn execute_private_agreement_ix(
    agreement: &Pubkey,
    party_a: &Pubkey,
    party_b: &Pubkey,
    party_b_signs: bool,
) -> Instruction {
    Instruction {
        program_id: PROGRAM_ID,
        accounts: vec![
            AccountMeta::new(*agreement, false),
            AccountMeta::new_readonly(*party_a, true),
            AccountMeta::new_readonly(*party_b, party_b_signs),
        ],
        data: discriminator("global", "execute_private_agreement").to_vec(),
    }
}

#[tokio::test]
async fn private_agreement_lifecycle_requires_both_signatures_to_execute() {
    let (mut ctx, payer) = setup().await;
    let party_a = payer.pubkey();
    let party_b = Keypair::new();
    let hash = [0x51u8; 32];
    let terms = [0x52u8; 32];
    let evidence = [0x53u8; 32];
    let (agreement_pk, _) = private_agreement_pda(&party_a, &party_b.pubkey(), &hash);

    process(
        &mut ctx,
        &payer,
        create_private_agreement_ix(
            &party_a,
            &party_b.pubkey(),
            &hash,
            &terms,
            &evidence,
            "parcel lease",
        ),
    )
    .await
    .expect("create private agreement");

    let agreement: PrivateAgreement = read_account(&ctx, agreement_pk).await;
    assert_eq!(agreement.party_a, party_a);
    assert_eq!(agreement.party_b, party_b.pubkey());
    assert_eq!(agreement.status, private_agreement_status::PROPOSED);
    assert_eq!(agreement.scope_notes, "parcel lease");

    // Cannot execute while only proposed.
    let not_accepted = process_with(
        &mut ctx,
        &payer,
        &[&party_b],
        execute_private_agreement_ix(&agreement_pk, &party_a, &party_b.pubkey(), true),
    )
    .await;
    assert!(not_accepted.is_err(), "execute before accept must fail");

    // Only party_b can accept.
    let wrong_acceptor = process(
        &mut ctx,
        &payer,
        accept_private_agreement_ix(&agreement_pk, &party_a),
    )
    .await;
    assert!(wrong_acceptor.is_err(), "party_a cannot accept");

    process_with(
        &mut ctx,
        &payer,
        &[&party_b],
        accept_private_agreement_ix(&agreement_pk, &party_b.pubkey()),
    )
    .await
    .expect("party_b accepts");
    let accepted: PrivateAgreement = read_account(&ctx, agreement_pk).await;
    assert_eq!(accepted.status, private_agreement_status::ACCEPTED);

    // A single party signature is not enough to execute.
    let single_sig = process(
        &mut ctx,
        &payer,
        execute_private_agreement_ix(&agreement_pk, &party_a, &party_b.pubkey(), false),
    )
    .await;
    assert!(
        single_sig.is_err(),
        "execute must require both parties to sign"
    );

    process_with(
        &mut ctx,
        &payer,
        &[&party_b],
        execute_private_agreement_ix(&agreement_pk, &party_a, &party_b.pubkey(), true),
    )
    .await
    .expect("both parties execute");

    let executed: PrivateAgreement = read_account(&ctx, agreement_pk).await;
    assert_eq!(executed.status, private_agreement_status::EXECUTED);
    assert!(executed.executed_at > 0);

    // Terminal state cannot be re-executed or revoked.
    let reexecute = process_with(
        &mut ctx,
        &payer,
        &[&party_b],
        execute_private_agreement_ix(&agreement_pk, &party_a, &party_b.pubkey(), true),
    )
    .await;
    assert!(reexecute.is_err(), "executed agreement is final");
    let revoke_after = process(
        &mut ctx,
        &payer,
        revoke_private_agreement_ix(&agreement_pk, &party_a),
    )
    .await;
    assert!(
        revoke_after.is_err(),
        "executed agreement cannot be revoked"
    );
}

#[tokio::test]
async fn private_agreement_revoke_preserves_account_and_blocks_further_lifecycle() {
    let (mut ctx, payer) = setup().await;
    let party_a = payer.pubkey();
    let party_b = Keypair::new();
    let hash = [0x61u8; 32];
    let terms = [0x62u8; 32];
    let evidence = [0x63u8; 32];
    let (agreement_pk, _) = private_agreement_pda(&party_a, &party_b.pubkey(), &hash);

    process(
        &mut ctx,
        &payer,
        create_private_agreement_ix(
            &party_a,
            &party_b.pubkey(),
            &hash,
            &terms,
            &evidence,
            "easement access",
        ),
    )
    .await
    .expect("create private agreement");

    // A non-party cannot revoke.
    let outsider = Keypair::new();
    process(
        &mut ctx,
        &payer,
        fund_ix(&payer.pubkey(), &outsider.pubkey(), 1_000_000_000),
    )
    .await
    .expect("fund outsider");
    let outsider_revoke = process_with(
        &mut ctx,
        &payer,
        &[&outsider],
        revoke_private_agreement_ix(&agreement_pk, &outsider.pubkey()),
    )
    .await;
    assert!(outsider_revoke.is_err(), "outsider cannot revoke");

    // Party B may revoke before acceptance.
    process_with(
        &mut ctx,
        &payer,
        &[&party_b],
        revoke_private_agreement_ix(&agreement_pk, &party_b.pubkey()),
    )
    .await
    .expect("party_b revokes");

    // Revoke closes no account: the record remains readable with REVOKED
    // status and evidence of who revoked it / when.
    let account = ctx
        .banks_client
        .get_account(agreement_pk)
        .await
        .expect("fetch agreement")
        .expect("revoked agreement account must not be closed");
    assert_eq!(account.owner, PROGRAM_ID);
    let revoked: PrivateAgreement = read_account(&ctx, agreement_pk).await;
    assert_eq!(revoked.status, private_agreement_status::REVOKED);
    assert!(revoked.revoked_at > 0);
    assert_eq!(revoked.party_a, party_a);
    assert_eq!(revoked.party_b, party_b.pubkey());

    // A revoked agreement can be neither accepted nor executed.
    let accept_after = process_with(
        &mut ctx,
        &payer,
        &[&party_b],
        accept_private_agreement_ix(&agreement_pk, &party_b.pubkey()),
    )
    .await;
    assert!(
        accept_after.is_err(),
        "revoked agreement cannot be accepted"
    );
    let execute_after = process_with(
        &mut ctx,
        &payer,
        &[&party_b],
        execute_private_agreement_ix(&agreement_pk, &party_a, &party_b.pubkey(), true),
    )
    .await;
    assert!(
        execute_after.is_err(),
        "revoked agreement cannot be executed"
    );
}
