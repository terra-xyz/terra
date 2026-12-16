use anchor_lang::AccountDeserialize;
use solana_program_test::{ProgramTest, ProgramTestContext, tokio};
use solana_sdk::{
    clock::Clock,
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
        Identity, InstitutionalIdentity, InstitutionalSignature, PersonhoodAttestation,
        PersonhoodIssuer, PersonhoodNullifier, PersonhoodRegistry, Succession,
    },
};

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

fn identity_pda(identity_hash: &[u8; 32]) -> (Pubkey, u8) {
    Pubkey::find_program_address(&[b"identity".as_ref(), identity_hash.as_ref()], &PROGRAM_ID)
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

fn personhood_attestation_pda(identity: &Pubkey) -> (Pubkey, u8) {
    Pubkey::find_program_address(&[b"personhood_attestation", identity.as_ref()], &PROGRAM_ID)
}

fn personhood_nullifier_pda(nullifier: &[u8; 32]) -> (Pubkey, u8) {
    Pubkey::find_program_address(&[b"personhood_nullifier", nullifier.as_ref()], &PROGRAM_ID)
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
    let mut data = discriminator("global", "bind_identity").to_vec();
    data.extend_from_slice(identity_hash);
    data.extend_from_slice(&recovery.to_bytes());
    Instruction {
        program_id: PROGRAM_ID,
        accounts: vec![
            AccountMeta::new(pk, false),
            AccountMeta::new(*owner, true),
            AccountMeta::new_readonly(system_program_id(), false),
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
    new_owner: &Pubkey,
    revoker: &Pubkey,
) -> Instruction {
    let mut data = discriminator("global", "revoke_guardianship").to_vec();
    data.extend_from_slice(&new_owner.to_bytes());
    Instruction {
        program_id: PROGRAM_ID,
        accounts: vec![
            AccountMeta::new(*identity, false),
            AccountMeta::new(*revoker, true),
            AccountMeta::new(*new_owner, false),
        ],
        data,
    }
}

fn execute_revoke_guardianship_ix(identity: &Pubkey, new_owner: &Keypair) -> Instruction {
    let data = discriminator("global", "execute_revoke_guardianship").to_vec();
    Instruction {
        program_id: PROGRAM_ID,
        accounts: vec![
            AccountMeta::new(*identity, false),
            AccountMeta::new(new_owner.pubkey(), true),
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
    assert_eq!(id.owner, payer.pubkey());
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
    assert_eq!(id_after.owner, successor.pubkey());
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
    let new_owner = Keypair::new();
    process(
        &mut ctx,
        &payer,
        fund_ix(&payer.pubkey(), &new_owner.pubkey(), 10_000_000),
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
            &new_owner.pubkey(),
            &recovery.pubkey(),
        ),
    )
    .await
    .expect("revoke_guardianship failed");

    let id_after_revoke: Identity = read_account(&ctx, identity_pk).await;
    assert!(id_after_revoke.pending_revocation);
    assert_eq!(id_after_revoke.pending_new_owner, new_owner.pubkey());

    // Execute before timelock — should fail.
    let result = process_with(
        &mut ctx,
        &payer,
        &[&new_owner],
        execute_revoke_guardianship_ix(&identity_pk, &new_owner),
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
        &[&new_owner],
        execute_revoke_guardianship_ix(&identity_pk, &new_owner),
    )
    .await
    .expect("execute_revoke_guardianship failed");

    let id_final: Identity = read_account(&ctx, identity_pk).await;
    assert_eq!(id_final.owner, new_owner.pubkey());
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
        Instruction {
            program_id: PROGRAM_ID,
            accounts: vec![
                AccountMeta::new(id_pda, false),
                AccountMeta::new(payer.pubkey(), true),
                AccountMeta::new_readonly(system_program_id(), false),
            ],
            data: {
                let mut d = discriminator("global", "bind_identity").to_vec();
                d.extend_from_slice(&identity_hash);
                d.extend_from_slice(&recovery.pubkey().to_bytes());
                d
            },
        },
    )
    .await
    .expect("bind_identity failed");

    let id: Identity = read_account(&ctx, id_pda).await;
    assert_eq!(id.owner, payer.pubkey());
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
        Instruction {
            program_id: PROGRAM_ID,
            accounts: vec![
                AccountMeta::new(id_pda, false),
                AccountMeta::new(payer.pubkey(), true),
                AccountMeta::new_readonly(system_program_id(), false),
            ],
            data: {
                let mut d = discriminator("global", "bind_identity").to_vec();
                d.extend_from_slice(&identity_hash);
                d.extend_from_slice(&recovery.pubkey().to_bytes());
                d
            },
        },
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
        Instruction {
            program_id: PROGRAM_ID,
            accounts: vec![
                AccountMeta::new(id_pda, false),
                AccountMeta::new(payer.pubkey(), true),
                AccountMeta::new_readonly(system_program_id(), false),
            ],
            data: {
                let mut d = discriminator("global", "bind_identity").to_vec();
                d.extend_from_slice(&identity_hash);
                d.extend_from_slice(&recovery.pubkey().to_bytes());
                d
            },
        },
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
    legacy.extend_from_slice(&Pubkey::default().to_bytes()); // pending_new_owner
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
    assert_eq!(raw.data.len(), 203);
    assert_eq!(&raw.data[8..40], &id_hash);
    assert_eq!(&raw.data[40..72], &payer.pubkey().to_bytes());
    assert_eq!(&raw.data[163..203], &[0u8; 40]);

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

// ===========================================================================
// Integration tests — personhood / nullifier credentials (MVP)
// ===========================================================================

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

fn register_personhood_issuer_ix(
    issuer: &Pubkey,
    name: &str,
    jurisdiction: [u8; 2],
    admin: &Pubkey,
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
            AccountMeta::new(*admin, true),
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
            AccountMeta::new(*admin, true),
        ],
        data,
    }
}

fn attest_personhood_ix(
    identity: &Pubkey,
    issuer: &Pubkey,
    owner: &Pubkey,
    nullifier: [u8; 32],
    credential_hash: [u8; 32],
    expires_at: i64,
) -> Instruction {
    let (issuer_account, _) = personhood_issuer_pda(issuer);
    let (attestation, _) = personhood_attestation_pda(identity);
    let (nullifier_account, _) = personhood_nullifier_pda(&nullifier);
    let mut data = discriminator("global", "attest_personhood").to_vec();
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
    credential_hash: [u8; 32],
    expires_at: i64,
) -> Instruction {
    let (issuer_account, _) = personhood_issuer_pda(issuer);
    let (attestation, _) = personhood_attestation_pda(identity);
    let mut data = discriminator("global", "renew_personhood_attestation").to_vec();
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

fn revoke_personhood_attestation_ix(identity: &Pubkey, authority: &Pubkey) -> Instruction {
    let (attestation, _) = personhood_attestation_pda(identity);
    Instruction {
        program_id: PROGRAM_ID,
        accounts: vec![
            AccountMeta::new_readonly(*identity, false),
            AccountMeta::new(attestation, false),
            AccountMeta::new_readonly(*authority, true),
        ],
        data: discriminator("global", "revoke_personhood_attestation").to_vec(),
    }
}

fn verify_personhood_ix(identity: &Pubkey, issuer: &Pubkey, nullifier: &[u8; 32]) -> Instruction {
    let (issuer_account, _) = personhood_issuer_pda(issuer);
    let (attestation, _) = personhood_attestation_pda(identity);
    let (nullifier_account, _) = personhood_nullifier_pda(nullifier);
    Instruction {
        program_id: PROGRAM_ID,
        accounts: vec![
            AccountMeta::new_readonly(issuer_account, false),
            AccountMeta::new_readonly(*identity, false),
            AccountMeta::new_readonly(attestation, false),
            AccountMeta::new_readonly(nullifier_account, false),
        ],
        data: discriminator("global", "verify_personhood").to_vec(),
    }
}

#[tokio::test]
async fn personhood_attestation_binds_global_nullifier_and_revocation() {
    let (mut ctx, payer) = setup().await;

    // Bind two identities owned by two separate wallets.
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

    // Registry + active issuer allowlisting.
    process(
        &mut ctx,
        &payer,
        init_personhood_registry_ix(&payer.pubkey()),
    )
    .await
    .expect("init personhood registry");
    let issuer = Keypair::new();
    process(
        &mut ctx,
        &payer,
        register_personhood_issuer_ix(
            &issuer.pubkey(),
            "Pilot University",
            *b"CM",
            &payer.pubkey(),
        ),
    )
    .await
    .expect("register issuer");
    let (registry_pk, _) = personhood_registry_pda();
    let registry: PersonhoodRegistry = read_account(&ctx, registry_pk).await;
    assert_eq!(registry.admin, payer.pubkey());
    assert_eq!(registry.issuer_count, 1);
    let (issuer_account_pk, _) = personhood_issuer_pda(&issuer.pubkey());
    let issuer_account: PersonhoodIssuer = read_account(&ctx, issuer_account_pk).await;
    assert_eq!(issuer_account.issuer, issuer.pubkey());
    assert_eq!(issuer_account.status, personhood_issuer_status::ACTIVE);
    assert_eq!(issuer_account.name, "Pilot University");

    // Attest identity A with nullifier N.
    let nullifier = [7u8; 32];
    let credential_hash = [8u8; 32];
    process_with(
        &mut ctx,
        &payer,
        &[&issuer],
        attest_personhood_ix(
            &identity_a,
            &issuer.pubkey(),
            &payer.pubkey(),
            nullifier,
            credential_hash,
            0,
        ),
    )
    .await
    .expect("attest personhood A");

    let (attestation_pk, _) = personhood_attestation_pda(&identity_a);
    let attestation: PersonhoodAttestation = read_account(&ctx, attestation_pk).await;
    assert_eq!(attestation.identity, identity_a);
    assert_eq!(attestation.issuer, issuer.pubkey());
    assert_eq!(attestation.nullifier, nullifier);
    assert_eq!(attestation.credential_hash, credential_hash);
    assert_eq!(attestation.revoked_at, 0);
    let (nullifier_pk, _) = personhood_nullifier_pda(&nullifier);
    let nullifier_account: PersonhoodNullifier = read_account(&ctx, nullifier_pk).await;
    assert_eq!(nullifier_account.identity, identity_a);
    assert_eq!(nullifier_account.issuer, issuer.pubkey());

    // Read-only verification succeeds.
    process(
        &mut ctx,
        &payer,
        verify_personhood_ix(&identity_a, &issuer.pubkey(), &nullifier),
    )
    .await
    .expect("verify personhood A");

    // Global nullifier uniqueness: identity B cannot reuse the same nullifier.
    let duplicate = process_with(
        &mut ctx,
        &owner_b,
        &[&issuer],
        attest_personhood_ix(
            &identity_b,
            &issuer.pubkey(),
            &owner_b.pubkey(),
            nullifier,
            [9u8; 32],
            0,
        ),
    )
    .await;
    assert!(duplicate.is_err(), "duplicate nullifier must be rejected");
    let (attestation_b, _) = personhood_attestation_pda(&identity_b);
    assert!(
        ctx.banks_client
            .get_account(attestation_b)
            .await
            .unwrap()
            .is_none(),
        "failed duplicate attestation must roll back account creation"
    );

    // Active attestation cannot be overwritten with another nullifier.
    let already = process_with(
        &mut ctx,
        &payer,
        &[&issuer],
        attest_personhood_ix(
            &identity_a,
            &issuer.pubkey(),
            &payer.pubkey(),
            [10u8; 32],
            [11u8; 32],
            0,
        ),
    )
    .await;
    assert!(
        already.is_err(),
        "active attestation must not be overwritten"
    );

    // Owner can revoke; verification then fails closed; nullifier stays bound.
    process(
        &mut ctx,
        &payer,
        revoke_personhood_attestation_ix(&identity_a, &payer.pubkey()),
    )
    .await
    .expect("owner revoke attestation");
    let revoked: PersonhoodAttestation = read_account(&ctx, attestation_pk).await;
    assert_ne!(revoked.revoked_at, 0);
    let verify_revoked = process(
        &mut ctx,
        &payer,
        verify_personhood_ix(&identity_a, &issuer.pubkey(), &nullifier),
    )
    .await;
    assert!(
        verify_revoked.is_err(),
        "revoked attestation must fail verify"
    );

    // Re-attestation of the same identity with the same nullifier works.
    process_with(
        &mut ctx,
        &payer,
        &[&issuer],
        attest_personhood_ix(
            &identity_a,
            &issuer.pubkey(),
            &payer.pubkey(),
            nullifier,
            [12u8; 32],
            0,
        ),
    )
    .await
    .expect("re-attest personhood A");
    let renewed: PersonhoodAttestation = read_account(&ctx, attestation_pk).await;
    assert_eq!(renewed.revoked_at, 0);
    assert_eq!(renewed.credential_hash, [12u8; 32]);
    process(
        &mut ctx,
        &payer,
        verify_personhood_ix(&identity_a, &issuer.pubkey(), &nullifier),
    )
    .await
    .expect("verify re-attested personhood");

    // Suspended/revoked issuers cannot mint new attestations; revoked is terminal.
    process(
        &mut ctx,
        &payer,
        set_personhood_issuer_status_ix(&issuer.pubkey(), 1, &payer.pubkey()),
    )
    .await
    .expect("suspend issuer");
    let suspended = process_with(
        &mut ctx,
        &owner_b,
        &[&issuer],
        attest_personhood_ix(
            &identity_b,
            &issuer.pubkey(),
            &owner_b.pubkey(),
            [13u8; 32],
            [14u8; 32],
            0,
        ),
    )
    .await;
    assert!(suspended.is_err(), "suspended issuer must be rejected");
    process(
        &mut ctx,
        &payer,
        set_personhood_issuer_status_ix(&issuer.pubkey(), 2, &payer.pubkey()),
    )
    .await
    .expect("revoke issuer");
    let reactivate = process(
        &mut ctx,
        &payer,
        set_personhood_issuer_status_ix(&issuer.pubkey(), 0, &payer.pubkey()),
    )
    .await;
    assert!(reactivate.is_err(), "revoked issuer must not reactivate");
}

#[tokio::test]
async fn personhood_renewal_admin_guards_and_expiry() {
    let (mut ctx, payer) = setup().await;
    let id_hash = [212u8; 32];
    let (identity, _) = identity_pda(&id_hash);
    let recovery = Keypair::new();
    process(
        &mut ctx,
        &payer,
        bind_identity_ix(&id_hash, &recovery.pubkey(), &payer.pubkey()),
    )
    .await
    .expect("bind identity");

    let outsider = Keypair::new();
    process(
        &mut ctx,
        &payer,
        fund_ix(&payer.pubkey(), &outsider.pubkey(), 10_000_000),
    )
    .await
    .unwrap();
    // Non-admin cannot register an issuer.
    let denied = process_with(
        &mut ctx,
        &payer,
        &[&outsider],
        register_personhood_issuer_ix(&outsider.pubkey(), "Rogue", *b"XX", &outsider.pubkey()),
    )
    .await;
    assert!(denied.is_err(), "non-admin issuer registration must fail");

    process(
        &mut ctx,
        &payer,
        init_personhood_registry_ix(&payer.pubkey()),
    )
    .await
    .expect("init registry");
    // Duplicate registry init fails.
    let dup_registry = process(
        &mut ctx,
        &payer,
        init_personhood_registry_ix(&payer.pubkey()),
    )
    .await;
    assert!(dup_registry.is_err(), "registry init must be one-time");

    let issuer = Keypair::new();
    process(
        &mut ctx,
        &payer,
        register_personhood_issuer_ix(&issuer.pubkey(), "Pilot Notary", *b"CM", &payer.pubkey()),
    )
    .await
    .expect("register issuer");

    let nullifier = [21u8; 32];
    // Past expiry is rejected.
    let bad_expiry = process_with(
        &mut ctx,
        &payer,
        &[&issuer],
        attest_personhood_ix(
            &identity,
            &issuer.pubkey(),
            &payer.pubkey(),
            nullifier,
            [22u8; 32],
            1,
        ),
    )
    .await;
    assert!(bad_expiry.is_err(), "past expiry must be rejected");

    let now = ctx
        .banks_client
        .get_sysvar::<Clock>()
        .await
        .unwrap()
        .unix_timestamp;
    let expires_at = now + 3600;
    process_with(
        &mut ctx,
        &payer,
        &[&issuer],
        attest_personhood_ix(
            &identity,
            &issuer.pubkey(),
            &payer.pubkey(),
            nullifier,
            [22u8; 32],
            expires_at,
        ),
    )
    .await
    .expect("attest with expiry");
    process_with(
        &mut ctx,
        &payer,
        &[&issuer],
        renew_personhood_attestation_ix(&identity, &issuer.pubkey(), [23u8; 32], 0),
    )
    .await
    .expect("renew attestation");
    let (attestation_pk, _) = personhood_attestation_pda(&identity);
    let attestation: PersonhoodAttestation = read_account(&ctx, attestation_pk).await;
    assert_eq!(attestation.credential_hash, [23u8; 32]);
    assert_eq!(attestation.expires_at, 0);

    // A different issuer cannot renew another issuer's attestation.
    let other_issuer = Keypair::new();
    process(
        &mut ctx,
        &payer,
        register_personhood_issuer_ix(
            &other_issuer.pubkey(),
            "Other Issuer",
            *b"CM",
            &payer.pubkey(),
        ),
    )
    .await
    .expect("register other issuer");
    let wrong_renew = process_with(
        &mut ctx,
        &payer,
        &[&other_issuer],
        renew_personhood_attestation_ix(&identity, &other_issuer.pubkey(), [24u8; 32], 0),
    )
    .await;
    assert!(wrong_renew.is_err(), "wrong issuer renewal must fail");

    // Outsider cannot revoke the attestation.
    let wrong_revoke = process_with(
        &mut ctx,
        &payer,
        &[&outsider],
        revoke_personhood_attestation_ix(&identity, &outsider.pubkey()),
    )
    .await;
    assert!(wrong_revoke.is_err(), "unauthorized revocation must fail");
}
