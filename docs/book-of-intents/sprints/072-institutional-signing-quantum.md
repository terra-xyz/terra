# Sprint 072 — Institutional signing repaired + post-quantum (ADR-030 Phase 3 alignment)

Date: 2026-12-14. Direction: the founder asked for the next major quantum
task plus a full fix of institutional signing. The institutional module
already existed as source, but it was unusable: the handlers were duplicated
inline in `lib.rs` while `instructions/institutional_signing.rs` was dead
code, the IDL did not contain any of the eight instructions (so clients could
not call them), four account contexts derived their PDA from the account's
own key (self-referential and unsatisfiable), the signature record never
recorded which identity/action it belonged to, and the threshold was hard
capped at 1-of-1. The API ignored the signed request entirely (`let _ =
auth;`), returned fabricated zeros for reads, and had no tests. Phase 3 root
checkpoints were also SLH-DSA-only, not the ADR-030 Option B dual signature.

This sprint makes institutional signing real, multi-party and quantum-safe,
and completes the off-chain half of Option B. No deployment was performed.

## On-chain (`terra_identity`)

| File | Change |
| --- | --- |
| `src/lib.rs` | The seven institutional handlers now delegate to `instructions::institutional_signing` (single source of truth). Added `set_institutional_threshold`. |
| `src/lib.rs` (accounts) | Add/remove/suspend/revoke/verify/sign now seed `institutional_identity` with `identity_hash`, not its own key. `institutional_sign` uses `init_if_needed` so the first member creates the shared signature record and later members accumulate into it — previously the second signer always failed with "account already in use", making multi-signature impossible. |
| `src/instructions/institutional_signing.rs` | Creation stays 1-of-1; new authority-only `set_institutional_threshold` (1..=`member_count`, ACTIVE only). `institutional_sign` binds `institutional_identity` + `action_hash` into the record on first write and rejects a mismatch. `verify_institutional_signature` checks that binding before the threshold. |
| `src/events.rs`, `src/errors.rs` | `InstitutionalThresholdUpdated`; new `InvalidInstitutionalSignature` appended at the end of the error enum so existing codes (and every client mapping) stay stable. |

## API (`api/src/routes/institutional_signing.rs`)

| Change | Detail |
| --- | --- |
| Authentication | Every builder (create, add/remove member, set-threshold, suspend, revoke, sign) verifies the `SignedRequest` against the named authority/member wallet before emitting an instruction. |
| New builders | `set-threshold`, `suspend`, `revoke`, plus a PQ message helper and PQ signing route. |
| Post-quantum member signatures | `POST /institutional-identity/pq-key` binds an ML-DSA-44/65/87 public key to `(identity, member)`; `POST /institutional-sign/pq` verifies an ML-DSA signature over the canonical action message and records its digest; `GET /institutional-sign/pq/message/...` returns the exact pre-image. |
| PQ gate | Once a member registers a PQ key, `POST /institutional-sign` refuses to build the wallet instruction until a verified PQ signature exists for that exact action (fail-closed). Members without a PQ key keep the legacy path. |
| Read honesty | `GET /institutional-identity/{hash}` no longer returns fabricated zeros; it fails closed with the PDA and a "not mirrored" message. |
| Verify view | `GET /institutional-signature/verify/...` now also lists the off-chain PQ signatures verified for the action. |

Canonical signing bytes (frozen):

```text
"terra.institutional.action.pq.v1\0"
  || identity_hash (32) || member wallet (32) || action_hash (32)
  || keyset_epoch (8, little-endian)
```

Why off-chain: an ML-DSA-65 signature is 3,309 bytes and ML-DSA-87 is 4,627,
against Solana's 1,232-byte packet limit, so on-chain verification is
impossible (ADR-030 §10). The on-chain record stays the member wallet's
transaction; the PQ signature and digest are auditable off-chain.

## Root of trust — Option B dual signatures (ADR-030 §8)

| File | Change |
| --- | --- |
| `api/src/config.rs`, `state.rs`, `main.rs` | New `API_ROOT_ML_DSA_AUTHORITY_PUBKEY` (ML-DSA-87, length-checked) and `AppState.api_root_ml_dsa_authority`. |
| `api/src/pq_root.rs` | Checkpoints may carry `ml_dsa_signature`. When an ML-DSA-87 authority is configured, **both** ML-DSA-87 and SLH-DSA-SHA2-256s must verify over the same canonical message; a missing ML-DSA signature is rejected. Without the authority, legacy single-signature rows remain readable and are flagged `dual_signed = false`. An ML-DSA signature supplied without a configured authority is rejected rather than silently ignored. |
| `api/src/routes/pq.rs` | Submission passes both authorities; `GET /pq/root/status` reports `ml_dsa_configured` and `dual_signed_available`. |
| `api/migrations/0068_pq_root_dual_signatures.sql` | Additive columns `ml_dsa_signature`, `ml_dsa_public_key`, `dual_signed` (forward-only). |
| `api/migrations/0067_institutional_pq_signing.sql` | `institutional_pq_keys` (immutable ML-DSA key per institution/member) and `institutional_pq_signatures` (one verified signature per member/action, with message digest). |

The founder ceremony (key generation and dual-signing) is still founder-gated;
this sprint makes the verification path real and fail-closed.

## On-chain root anchor (ADR-030 §8)

| File | Change |
| --- | --- |
| `programs/terra_registry/src/world_registry.rs` | New `PqRootAnchor` PDA (`["pq_root_anchor"]`): 32-byte keyset root + monotonic epoch + publisher + timestamp. `publish_pq_root_anchor` is `WorldRegistry`-admin-only, rejects a zero root/epoch and any non-increasing epoch, and emits `PqRootAnchorPublished`. |
| `programs/terra_registry/src/lib.rs` | New instruction + context + event; errors appended at the end of `TerraError` (`PqRootRequired`, `PqRootEpochNotIncreasing`) so existing codes stay stable. |
| BPF test | `publish_pq_root_anchor_is_admin_only_and_monotonic`: non-admin rejected (6010), zero root rejected (6276), epoch 1 stored, same epoch rejected (6277), epoch 2 advances. |
| API | `POST /pq/root/anchor-instruction` builds the unsigned publication from the latest **dual-signed** checkpoint (refuses a single-signed row with 409). It returns the anchor/world PDAs, epoch and root; the admin's transaction signature is what publishes. |

This is the "48-byte commitment" half of Option B: the full ML-DSA-87 and
SLH-DSA signatures stay off-chain, while the root and epoch are visible on
chain and cannot regress.

## IDL / clients

`anchor idl build` (anchor 1.1.2) regenerated `idl/terra_identity.json` and
`terra-web/src/idl/terraIdentity.ts`: 20 instructions (was 12), 5 accounts
(was 3), 18 events. The eight institutional instructions and both
institutional account types are now real client surfaces.

For `terra_registry`, the Anchor 1.1.x-schema IDL delta (`publish_pq_root_anchor`,
the `PqRootAnchor` account/type, the event, and error codes 6276–6277) was
injected directly into `idl/terra_registry.json` because the local
`anchor idl build` harness compile was repeatedly interrupted; discriminators
are `sha256("global|account|event:<name>")` and are proven by the passing BPF
instruction call, the account read, and the generated decoder acceptance test.
`scripts/generate-indexer-decoders.py` regenerated the decoders (84 account
types, `--check` green) and `terra-web/src/idl/terraRegistry.ts` was rewritten
from the IDL. Registry IDL: 181 instructions / 84 accounts / 169 events. The event **body type** is also added to `types`; without it Anchor's `BorshEventCoder` rejects the IDL at client construction (`Event not found`), which the localnet smoke caught.

## Verification (executed locally 2026-12-14)

| Gate | Result |
| --- | --- |
| `cargo test -p terra-identity --test integration` | **30/30 passed** (3 new: 2-of-2 threshold + duplicate/below-threshold, threshold authority/bounds, non-member rejection) |
| `cargo test -p terra-identity --lib` | 7/7 |
| `cargo test -p terra-api -- --test-threads=1` (local Postgres 16, migrations `0001`–`0068`) | **315/315 passed** (anchor-instruction builder + regenerated 84-type decoder acceptance) |
| `cargo test -p terra-api` (no DB) | 315/315 (DB-gated cases skip) |
| `cargo test -p terra-registry --test integration` | **314/314** (includes the new anchor test) |
| `cargo clippy --workspace -- -D warnings` / `cargo fmt --check` | clean |
| `./scripts/run-localnet-e2e.sh` (Surfpool 1.7.0) | **9/9 phases passed** against the rebuilt programs and the regenerated registry/identity IDLs |
| `anchor idl build` (identity) / `tsc -b` / `vitest run` | identity IDL regenerated; registry IDL delta injected and validated with `new BorshCoder`; TypeScript clean; vitest **143/143** |

## Gaps / next

- **Not deployed.** The on-chain changes need the next program upgrade
  (authority `AK3LmJmQ…`, funded 20.08 SOL; upgrade authorization still
  founder-gated).
- **PQ key rotation is undecided (Q-039).** Keys are immutable per
  institution/member; replacing one requires remove + re-add (visible on
  chain) until a rotation policy exists.
- **No API chain mirror for institutional identities.** Reads fail closed
  instead of fabricating state; a mirror/indexer projection is future work.
  Consequently the API cannot prove that a PQ-key registrant is an on-chain
  member: the row is audit metadata, and the on-chain `institutional_sign`
  still rejects non-members.
- **Institutional credentials (REQ-020) remain gated** by Q-003/Q-004. This
  sprint fixes the signing primitives, not credential semantics.
- **PQ signatures are off-chain by construction**; the on-chain wallet
  transaction remains classical. On-chain PQ verification requires a Solana
  precompile (ADR-030 §10).
- **Root ceremony still pending** (`PHASE3_FOUNDER_CEREMONY_SCHEDULE.md`): no
  real ML-DSA-87/SLH-DSA keypair has been generated or dual-signed; the API
  verification path is ready for it.
