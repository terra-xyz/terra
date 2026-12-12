# Sprint 069 — ADR-030 Phase 2: timelocked PQ rotation on-chain + identity mirror + manifest pinning

Date: 2026-12-12. Direction: fully post-quantum with cheap transactions
(founder instruction, this session). Implements Phase 2 of
`064-sprint-pq-migration-idl.md`: the on-chain `Identity` PQ keyset
commitment with a 72 h timelocked rotation, migration for legacy
accounts, IDL/decoder sync, the API identity mirror, and pinning of
`signed_manifests_pq.verified_at`. Steady-state on-chain cost is the
+40 B `Identity` append (~0.000203 SOL one-time rent); PQ signatures
never go on-chain. No commit was made (founder authorization required).

## What already existed

`Identity.pq_keyset_root`/`pq_keyset_epoch` fields and an *immediate*
`pq_keyset_rotate` instruction were already in `terra_identity` source
but absent from the checked-in IDL, with no tests, no API mirror, and
no migration path for pre-PQ accounts. The immediate rotate did not
meet ADR-030 (a compromised classical owner key could swap the root
instantly), so it is **replaced** by the timelocked trio below. No
frontend/API/test code referenced the removed instruction.

## Changes

| File | Change |
| --- | --- |
| `programs/terra_identity/src/constants.rs` | `PQ_ROTATION_DELAY_SECS = 72h`. |
| `programs/terra_identity/src/state.rs` | New temporary `PqRotation` PDA account (`identity`, `new_root`, `new_epoch`, `requested_at`, `effective_at`, `requested_by`; seeds `["pq_rotation", identity]`). Rent refunded on apply/cancel. |
| `programs/terra_identity/src/errors.rs` | Appended (6039–6041): `PqRotationNotReady`, `PqRotationEpochMismatch`, `PqRotationRootUnchanged`. |
| `programs/terra_identity/src/events.rs` | `PqKeysetRotated` replaced by `PqRotationRequested` / `Applied` / `Cancelled` (off-chain monitors alert on suspicious rotations). |
| `programs/terra_identity/src/instructions/pq_rotation.rs` | Rewritten: `request_pq_rotation(new_root, new_epoch)` (owner only; non-zero root ≠ current; epoch must be current+1; `effective_at = now + 72h`), `cancel_pq_rotation` (owner or recovery; close → authority), `apply_pq_rotation` (anyone after `effective_at`; writes root/epoch, close → caller), `migrate_identity_pq(identity_hash)` (owner-only; loads the account **unchecked** and validates discriminator + stored owner against the raw append-only prefix, tops up rent via system-transfer CPI, `resize`s to the new layout and zeroes the appended 40 B; idempotent). |
| `programs/terra_identity/src/lib.rs` | Four instructions + contexts replace `pq_keyset_rotate`/`PqRotateKeyset`; SDK capability string updated. |
| `programs/terra_identity/src/instructions/bind_identity.rs` | Explicit zero-init of pending-revocation and PQ fields (previously relied on fresh-account zeroing). |
| `programs/terra_identity/tests/integration.rs` | 4 new BPF tests: request→early-apply rejected (6039)→warp 72 h→apply OK + PDA closed; cancel by recovery OK; wrong epoch rejected (6040); legacy 163 B account planted via `set_account` migrates to 203 B with prefix preserved and 40 B zeroed. |
| `programs/terra_registry/src/validator_profile.rs` | Sprint 067 correction: `jurisdiction_of` now deserializes full account data (see 067 record). |
| `idl/terra_identity.json` (+ web copy), `terra-web/src/idl/terraIdentity.ts` | Hand-synced (Anchor CLI hangs in this environment): `Identity` +2 fields, `PqRotation` account/type, 4 instructions with PDA seeds, 3 events, errors to 6041. Discriminators recomputed from the Anchor formulas and verified against existing entries. |
| `api/src/indexer_decoders.rs` | Regenerated; `--check` green (new `PqRotation` decoder + Identity fields). |
| `api/migrations/0065_identity_pq_keyset_mirror.sql` | `identities.pq_keyset_root TEXT DEFAULT ''`, `pq_keyset_epoch BIGINT DEFAULT 0`, partial index. **Applied to the shared Supabase DB** (`sqlx migrate run`, 0065/pending → installed). |
| `api/src/routes/identities.rs` | `IdentityRow` carries the two mirror fields (all SELECT/RETURNING lists updated). New `POST /identities/{wallet}/pq-rotation` (`record_pq_rotation`): owner-wallet-signed mirror write; validates non-zero root + epoch ≥ 1; monotonic (`pq_keyset_epoch < new` else 409; unknown wallet 404). DB test added. |
| `api/src/routes/manifests.rs` | Store-time Phase 2 pin: pure `pq_pin_matches` (non-empty mirror root, case-insensitive root + exact epoch) evaluated against the identities mirror; `verified_at` set only when pinned **and** the caller authenticated as API authority (PQ-header-only stores stay unpinned). First-store semantics (`ON CONFLICT DO NOTHING` unchanged). DB pin test + pure predicate tests. |
| `terra-web/src/lib/api.ts` | `IdentityRow.pq_keyset_root/epoch` (optional), `RecordPqRotationInput`, owner-signed `recordPqRotation` client mirroring the API's signed-path format. |

Deviations from the 064 plan text, deliberate: migration is
**owner-paid self-service**, not admin-only (there is no program admin
for `terra_identity`; the owner is the only party who should pay rent
for their account, and the handler verifies stored-owner == signer);
the immediate-rotate instruction was removed rather than kept
alongside the trio (never shipped in IDL, no callers).

## Verification (executed locally 2026-12-12, edition 2024)

| Gate | Result |
| --- | --- |
| `cargo build-sbf` (both programs, direct — `anchor build` produced only `terra_registry.so` before exiting 0 in this environment; direct `cargo build-sbf --manifest-path …` via the Agave toolchain builds both) | `terra_identity.so` + `terra_registry.so` built (exit 0). Known warning: `ml_dsa_87_sign_from_seed` stack-frame advisory from SBF analysis — the helper is an off-chain publisher tool; it must not be called from on-chain code (feature-gating it out of on-chain builds is Phase 3 hygiene). |
| `cargo test -p terra-identity --test integration` | **27/27 passed** incl. the 4 new PQ tests (first migrate run caught `ExternalAccountLamportSpend` on direct lamport debit → fixed to system-transfer CPI). |
| `cargo test -p terra-registry --test integration expire_escrow` | 2/2 passed |
| `cargo test -p terra-registry --test integration nominate_and_confirm_validator` | passed (after the `jurisdiction_of` discriminator fix) |
| `cargo test -p terra-identity --lib` / `-p terra-registry --lib` | 7/7, 169/169 |
| `python3 scripts/generate-indexer-decoders.py --check` | decoders match IDL |
| `pnpm exec tsc -b` / `vitest run` (terra-web) | clean / **143/143 passed** |
| `cargo test -p terra-api record_pq_rotation_mirrors` (DB) | passed (mirror write + stale-epoch rejection) |
| `cargo test -p terra-api pq_signed_manifest_pins_verified_at_with_identity_mirror` (DB) | passed (`verified_at` pinned by matching mirror) |
| `cargo test -p terra-api -- --test-threads=1` vs shared Supabase | **300/300 passed** (412.6 s). NOTE: earlier background-chain serial runs (262–263 passed, 35–37 DB failures) were invalidated by a shell-layering bug that mangled the extracted `DATABASE_URL` (`sslmode=require` → `sslmode=equie`); with a Python-extracted URL the full suite passes locally. |
| `cargo clippy --workspace -- -D warnings` | clean (exit 0) |
| `cargo test -p terra-crypto` | 29 unit + 5 ML-DSA ACVP + 1 SLH-DSA ACVP passed, 1 ignored (SLH-256s debug-slow) |

## Gaps / next

- **Not deployed.** No devnet upgrade/rehearsal was run (needs funded
  deployer + upgrade authority; same blocker class as Sprint D Q-001).
  `migrate_identity_pq` is exercised only in `solana-program-test`.
  Mainnet-readiness per 064 §5 still requires: devnet rehearsal over
  all accounts, rotation drill (request→wait→apply, request→cancel),
  gas/rent regression, independent audit (F1) and CI `cargo audit`/`deny`.
- **Mirror is client-reported.** `record_pq_rotation` records what the
  owner wallet claims after the on-chain apply; there is no indexer
  path for `Identity` accounts yet (the existing identities mirror is
  route-written — 069 follows that pattern). On-chain remains source
  of truth; a lying mirror can only mis-pin manifests whose envelopes
  also cryptographically verify against that root.
- **Pinning is first-store only.** A manifest stored before the mirror
  update stays `verified_at = NULL` even if re-stored after; natural
  order (rotate on-chain → mirror → publish) pins correctly.
- **On-chain authorization remains classical** (R-051): the timelock +
  recovery-cancel window is the mitigation, not elimination. Phase 3
  (founder dual-sign ceremony) and Phase 4 (confidentiality) unchanged.
