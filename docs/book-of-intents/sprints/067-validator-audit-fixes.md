# Sprint 067 — Validator-onboarding audit fixes (conditional rights stored, escrow drain, treasury guard, same-country nomination, IDL resync)

Date: 2026-12-11. Direction: fully post-quantum + cheap transactions
(founder instruction, this session); this sprint closes the verified
items from the pasted validator/program audit list. Every audit claim
was triaged against the code before fixing — several list items were
stale (already fixed in earlier sprints) and three were deferred.
No commit was made (founder authorization required per AGENT_GUIDE).

## Intent

Fix the defects that audit verification confirmed in the code:

1. Conditional-rights (`grant_conditional_right`) silently dropped the
   deadline/description it was passed.
2. Expired escrows never swept their vault PDA rent (stranded lamports).
3. Reward distribution had no treasury-balance guard.
4. Appealed disciplinary cases could never be upheld
   (`verify_and_slash` accepted neither `PENDING` past review nor
   `APPEALED` past deadline).
5. Cross-border jurisdiction checks never verified actual validator
   membership.
6. Guardianship revocation allowed the revoker to assign ownership to
   themselves.
7. Validator nomination ignored declared country/jurisdiction entirely
   (the sequential model existed; same-country was never enforced).
8. Checked-in IDLs/decoders had drifted from program source.

## Changes

| File | Change |
| --- | --- |
| `programs/terra_registry/src/lib.rs` | `Rights` gains `condition_deadline: i64` + `condition_desc: String(128)` (appended; `grant_right` zeroes both). New `TerraError::InsufficientTreasury` (6275, appended). `CancelDispute.dispute` gets `close = signer` (rent refunded to the cancelling signer). `ExpireEscrow` gains `escrow_vault` system account. |
| `programs/terra_registry/src/time_bound.rs` | `grant_conditional_right` stores deadline + description on-chain (was validated then dropped). |
| `programs/terra_registry/src/subdivision.rs` | `migrate_rights` copies both condition fields; `sub_ownership` zeroes them. |
| `programs/terra_registry/src/cross_border.rs` | `verify_jurisdiction_membership` now requires the wallet to be in `registry.validators` (`NotValidator` otherwise). |
| `programs/terra_registry/src/staking.rs` | `verify_and_slash` accepts `PENDING` once `now >= filed_at + REVIEW_PERIOD_SECS` and `APPEALED` once `now >= appeal_deadline` (appeals can be upheld). `distribute_rewards` fails with `InsufficientTreasury` when `treasury < period_reward`. |
| `programs/terra_registry/src/dispute.rs` | Comments corrected to reality: dispute bond lamports are *recorded* (`bond_lamports`) but never collected into a vault; no refund/slash behaviour is claimed. No fictional settlement invented. |
| `programs/terra_registry/src/escrow.rs` | `expire_escrow` drains all vault lamports to the caller via signed system transfer before resetting the parcel (settle/cancel/mutual paths already drained). |
| `programs/terra_identity/src/errors.rs` | Appended `IdentityError::RecoveryCannotSelfAssign` (no existing code renumbered). |
| `programs/terra_identity/src/instructions/guardianship.rs` | `revoke_guardianship` requires `new_owner != revoker`. |
| `programs/terra_registry/src/validator_profile.rs` | New `jurisdiction_of(info, wallet)` helper deriving + validating the profile PDA and returning its declared jurisdiction. **Correction (Sprint 069 runtime exercise):** the first implementation passed `&data[8..]` to `ValidatorProfile::try_deserialize`, which checks the Anchor discriminator — every profile failed to parse, the nomination pool was always empty, and `nominate_validator` failed with `NoValidators` (6015). Fixed to pass full account data (`&data[..]`, the pattern used elsewhere in the codebase); `nominate_and_confirm_validator` then passes end-to-end on a fresh `.so`. |
| `programs/terra_registry/src/validator_registry.rs` | Same-country enforcement in the nomination path only: `bootstrap_self_proclaim` validates a non-zero country pair (not stored — no registry field exists); `nominate_validator` pool restricted (via `remaining_accounts` profiles) to non-sponsor profiles whose declared jurisdiction equals the sponsor's; `confirm_nomination` requires the confirmer's own profile (`remaining_accounts[0]`) to declare `nomination.country_code`, else `JurisdictionMismatch`. Sponsor/introducer unrestricted. Legacy `add_validator` retained (dual-path; founder decision pending — many integration tests depend on it). |
| `programs/terra_registry/tests/integration.rs` | `nominate_and_confirm_validator` funds nominators and initializes jurisdiction profiles (`phase10_set_jurisdiction(..., *b"US")`), passing profile PDAs as remaining accounts; both `expire_escrow` tests pass the new `escrow_vault` account. |
| `idl/terra_registry.json`, `idl/terra_identity.json`, `terra-web/src/idl/*.{json,ts}` | Hand-synced (Anchor CLI hangs in this environment; checked-in IDL is the source CI pins): Rights condition fields, error 6275, `expireEscrow.escrow_vault`, identity errors resynced from source (6000–6038). |
| `api/src/indexer_decoders.rs` | Regenerated via `scripts/generate-indexer-decoders.py`; `--check` green. |
| `api/src/indexer.rs` | `ParsedRights` literals in tests gained the two condition fields (deadline/desc asserted round-trip). No rights-mirror migration added (would break local serial tests against the shared DB). |

## Verification (executed locally 2026-12-11/12, edition 2024)

| Gate | Result |
| --- | --- |
| `cargo fmt --all` | applied clean |
| `cargo test -p terra-registry --lib` | **169/169 passed** |
| `cargo test -p terra-identity --lib` | **7/7 passed** |
| `cargo test -p terra-registry --test integration --no-run` | compiles (execution needs built `.so` files; `anchor build` hangs locally — see Sprint 069 for the direct `cargo build-sbf` path) |
| `python3 scripts/generate-indexer-decoders.py --check` | decoders match IDL |
| `cargo clippy --workspace -- -D warnings` | clean (exit 0) |
| `pnpm exec tsc -b` (terra-web) | clean |
| `pnpm exec vitest run` (terra-web) | **143/143 passed** |
| `cargo test -p terra-api -- --test-threads=1` vs shared Supabase (background-chain runs) | 262 passed, 35 DB-backed failed (of 297 incl. Sprint 068 tests). **Root cause found later (Sprint 069):** the background shell mangled the extracted `DATABASE_URL` (`tr -d '"\r'` lost the CR and deleted literal `r` chars, turning `sslmode=require` into `sslmode=equie`), so every DB test failed at pool connect with `unknown value "equie" for ssl_mode`. The same tests pass individually with a correctly extracted URL (verified: settlement, manifests, PQ pin, pq-rotation route). A corrected full-serial run is recorded in Sprint 069. CI's ephemeral migrated DB remains authoritative. |

## Deferred / not changed (honest gaps)

- **Dispute bonds are still not collected.** `bond_lamports` is recorded
  on the dispute but no vault PDA holds it; there is nothing to refund or
  slash. Closing this needs a bond-escrow design decision (amount source,
  slashing destination), not a comment fix.
- **Conditional-rights enforcement does not exist.** Deadline/description
  are now stored (never silently dropped), but no sweep/expiry lifecycle
  acts on them; `grant_conditional_right` behaviour is otherwise unchanged.
- **Legacy `add_validator` onboarding retained** alongside the sequential
  nomination path. Disabling it is a founder decision (breaks existing
  integration tests and possibly live tooling).
- **Same-country is self-declared.** Jurisdiction comes from
  `ValidatorProfile.jurisdiction`, which a validator sets itself; false
  declarations are a governance/fraud matter, not cryptographically
  enforced. Three same-country confirmations are required (pool +
  physical + remote), stricter than the audit's stated two.
- Audit items **#22–#24 deferred** to a later hardening pass (no
  behaviour changed for them here); items #7/#10/#11/#16/#21/#25 were
  verified stale against current code.

## Follow-up (2026-12-14)

The reputation-gated `cast_quorum_vote` and the `CancelDispute`
close-on-cancel change left eight stale BPF fixtures (seven quorum/finalize
tests, plus a test reading the now-closed dispute account), so the local
suite reported 305/313 while CI stayed authoritative. Sprint 071 repaired
the fixtures rather than weakening the program: the vote tests now pass the
validator registry and a `ValidatorReputation` PDA, and the cancel test
asserts the account is closed. Full local suite is 313/313.
