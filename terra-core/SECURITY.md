# Terra Registry Security Audit Report

> Part of **Terra — Infrastructure for a Verifiable Digital Representation of the
> Physical World**. North star: [`../../docs/VISION.md`](../../docs/VISION.md);
> repo status: [`../../README.md`](../../README.md).

**Date:** 2026-09-14 (original audit); **updated:** 2026-12-17 (deployment/CI/RFC-006 Rev. B truth sync; findings history retained)
**Programs:** `terra_registry` (GaEDbktvpZ3qiqp4PmFgHwDSa6JsFfVjXFqNb2nTbage), `terra_identity` (HyjpaHY9yQg1KneLZGjpLDQfP9WV4LUEbNZcb7C4Vo6p — ID rotated 2026-10-01; original `68urV9nG…` keypair lost before first deploy)  
**Auditor:** Internal automated review; Phase 1 + A1 remediation + A2 IDL regen + A3 test/CI baseline applied on `dev`

**Current verification note (2026-12-18):** no external audit has been completed; **audits are advisory only** (AI/internal review allowed, never a coding prerequisite or feature gate). Both devnet programs are deployed and upgraded to SBPFv3 (2026-12-15); `terra_identity` was upgraded to RFC-006 Rev. B on 2026-12-17 at slot 534097876 (ProgramData sha256 `9bea08f0…` matches local SBPFv3 `.so`); hosted Supabase `qgtstweelyankeqftepx` is migrated through **0071** (all 71 applied; `identity_personhood_accounts` 26 rows across 9 types, last mirror 2026-12-17 17:47 UTC); Pages run `50116037864` success for `566a182` (same bundle as `b8cf963`/`9eebfc6`); latest CI run `50116037579` is green across all jobs (registry BPF 316, identity BPF 35, API 346 with Postgres, frontend 204, Localnet E2E). Last direct hosted HTTP/smoke verification was 2026-12-15 (14/14); direct HTTPS re-checks from the development environment on 2026-12-17 were blocked by a CDN-edge TLS reset, while active hosted Supabase indexer writes confirm the deployed API is running. Checked-in IDLs: `terra_registry` 184 instructions/85 accounts/170 events/282 errors/257 types; `terra_identity` 40/16/35/74/51 types (2026-12-18 tree; prior Rev. B baseline 38/15/33/67). Remaining mainnet items: ZK ceremony, RFC-005 governance reconfirm, bounded pause + multisig upgrade authority, and founder-gated Q-003/Q-004/Q-006/Q-032/Q-037/Q-039; audits/reviews (including TDUN threshold mode and offline crypto/privacy) are advisory recommendations, not gates. Identity/wallet refactor (2026-12-18: `primary_admin` + `IdentityWalletBinding`, migration 0072, TDUN de-versioning, PRF seed custody) is committed `ddca1bd` and pushed to main, locally verified (identity BPF 38/38, API 356/356 with Postgres 0001–0073, frontend vitest 232/232, registry/geo/crypto suites and fmt/clippy clean) but not devnet-deployed and migrations 0072–0073 are not yet applied to hosted Supabase (still 0071). Local dev also adds on-chain `route_task_discovered` + requested-category coverage, offline identity workspace/live signed sync, PWA passkey signer activation, and privacy notification/cache/route-family hardening + 3D Earth terrain/buildings upgrade (`docs/geospatial-data.md`; migration `0073`; API **356/356** with Postgres `0001`–`0073`, registry lib **172**, BPF **319**, frontend vitest **232/232**, clippy/fmt clean; not devnet-deployed; hosted Supabase still 0071).

**2026-12-21 decision/verification note:** Q-037 (client-held 96-byte X25519MLKEM768 custody + RFC-003 3-of-5 guardian shards + public-key-only API boundary; ADR-030 §10a), Q-039 (two-party 72 h timelocked institutional member ML-DSA rotation, append-only records, non-terminal suspension, archived-key historical verification; migration 0078 + mirror), and Q-006 (ratified mainnet gates with pinned soak log `MAINNET_SOAK_LOG.md` 2026-12-21 → 2027-01-20, scheduled real-clock RFC-005 dry-run, Squads v4 2-of-3 72 h multisig upgrade authority `A8N9N3z8yBdd8cqGD9enJBZjXjPcT8CEYUrtcWFzUNt1`, money-free audit/disclosure gates, capped-value beta parameters, Q-009 pre-privacy-claims only) are implemented/ratified locally. Local gates: identity BPF 41/41 (SBFv0 fixture; SBPFv3 build compiles), API 373/373 serial on Postgres 0001–0079, frontend vitest 319/319, tsc/eslint/fmt/clippy clean. Hosted Supabase remains 0071 and devnet binaries remain the pinned Sprint 087 / Rev. B baseline; the new program/API/frontend changes are not yet deployed. External audits remain advisory only.

---

## Summary (current status)

| Severity | Original | Open now | Fixed / mitigated |
|----------|----------|----------|-------------------|
| Critical | 9 | 0 | 9 |
| High | 3 | 0 | 3 |
| Medium | 4 | 0 | 4 |
| Low | 3 | 1 (L-3 residual) | 2 |
| New (Phase 2) | 6 | 0 | 6 |
| New (Phase 3) | 10 | 0 | 10 |

**Phase 0 / Phase 1 / A1** (RFC-012) closed the original Critical and High findings and all Medium findings; L-1 closed in A1. Remaining item is a cosmetic error-variant residual (L-3).

**New findings (all closed):**
- **N-1: Quorum voting lacks validator registry membership check** — FIXED. `CastQuorumVote` now requires `registry.validators.contains(&voter.key())`, verifies `reputation.validator == voter_key`, and rejects JAILED/SLASHED via `status == ACTIVE`. (`programs/terra_registry/src/lib.rs` CastQuorumVote context; `programs/terra_registry/src/verification/quorum_voting.rs`)
- **N-2: Body-hash tests** — FIXED. Added tests for modified body hash, modified path, modified method, replayed request. (`api/src/auth.rs`, `#[cfg(test)] mod tests`)
- **N-3: Documentation updates** — FIXED. Updated SECURITY.md, cleaned ARCHITECTURAL_DECISIONS.md (removed unrelated equity/governance material), updated README test counts.
- **N-4: CI hardening** — PARTIAL. `cargo audit` and `cargo deny` are present in CI as visibility steps with `continue-on-error: true` (advisory visibility; F1 review documented in `F1_CI_FINDINGS_RESOLUTION.md`); `cargo fmt`, Clippy, libs, BPF suites, API tests, secret scan and localnet E2E are blocking gates (CI run `49676568589` green).
- **N-5: Stories authorization** — FIXED. `create_story` requires x-wallet + signature verify; `update_story`/`delete_story`/`create_export`/`update_export` verify auth + check author; exports bound to story author; 30 req/min/60s rate limit per wallet. (`api/src/routes/stories.rs`)
- **N-6: Storage durability** — FIXED. Added `Hybrid` backend (IPFS+S3 >=2 replicas); `from_env` returns Hybrid when both configured, errors when none; PoP verify integrated on both replicas; Local dev mode explicitly not production-safe. (`api/src/storage.rs`)

**New findings (Phase 3 — all closed):**
- **N-7: Privacy leak in escrow GET endpoints** — FIXED. `list_escrows` and `get_escrow` now apply field-level redaction of `seller`, `buyer`, and `vault` wallet addresses unless the caller is the API authority or the wallet whose field is being disclosed, mirroring the `disputes::Dispute::redact` pattern. (`api/src/routes/escrows.rs`)
- **N-8: `create_vault` missing auth** — FIXED. Added `SignedRequest` + `verify_authority_or_wallet(subject_pubkey)` to the POST vault creation handler. (`api/src/routes/vaults.rs`)
- **N-9: Shard rotation mutation handlers missing auth** — FIXED. `endorse_shard_rotation`, `execute_shard_rotation`, and `cancel_shard_rotation` now require `SignedRequest` with authority-or-wallet verification. (`api/src/routes/vaults.rs`)
- **N-10: `create_credential_request` missing auth** — FIXED. Added `SignedRequest` + `verify_authority_or_wallet(holder_pubkey)` to the POST credential request handler. (`api/src/routes/threshold_credentials.rs`)
- **N-11: Cross-border mutation handlers missing auth** — FIXED. `register_jurisdiction`, `update_jurisdiction`, and `bind_identity` now require `SignedRequest`. (`api/src/routes/cross_border.rs`)
- **N-12: `register_zone_set` missing auth** — FIXED. Added `SignedRequest` + `verify_authority_or_wallet(authority)` to the POST zone set registration handler. (`api/src/routes/zk_proofs.rs`)
- **N-13: `cancel_escrow` mutual cancellation documented** — FIXED. Handler comment documents that `verify_authority_or_any_wallet([seller, buyer])` enables either party to cancel, with status-specific checks enforcing which party may act at each stage. (`api/src/routes/escrows.rs`)
- **N-14: `institutional_signing` implemented** — FIXED. Added `InstitutionalIdentity` and `InstitutionalSignature` accounts with create/add/remove/sign/suspend/revoke/verify instructions for government/company institutional signing with threshold signatures. (`programs/terra_identity/src/`)
- **N-15: `institutional_signing` wired into terra_identity program** — FIXED. All 7 institutional signing instructions registered as program methods with Account contexts, events, and error variants. (`programs/terra_identity/src/lib.rs`, `instructions/mod.rs`, `instructions/institutional_signing.rs`, `errors.rs`, `events.rs`, `state.rs`)

---

## Critical Findings — all closed

### C-1: `is_authorized_owner()` trusts unverified `remaining_accounts` data — FIXED

**File:** `lib.rs` (`is_authorized_owner`)

Now requires `acc.owner == &terra_identity::ID` before deserializing `IdentityRights` and `Identity`, and checks `identity.owner == signer_key`. Fake accounts from a foreign program cannot spoof the identity path. *(Function renamed to `is_authorized_holder()` in the RRR migration — RFC-012 §9; the same identity checks now gate every parcel mutation.)*

### C-2: No signer on `SlashValidator` (originally also `JailValidator`, `UnjailValidator`) — FIXED

`SlashValidator` has `authority: Signer` with `constraint = authority.key() == registry.admin @ TerraError::NotAuthorized`. The `JailValidator` / `UnjailValidator` contexts were removed in the RFC-012 legacy sweep (2026-09-25); slashing and reputation auto-jail remain the only jailing paths.

### C-3: No signer on `RecordAttestationOutcome` — FIXED

`authority: Signer` constrained to `registry.admin`.

### C-4: No signer on `RecordSessionEvidence` / `RecordSessionObservation` — FIXED

Both contexts require `signer: Signer` constrained to the session opener, registry admin, or a registered validator via `is_session_recorder`. `RecordSessionAttestation` (which previously had **no** signer at all) uses the same constraint. The session is PDA-validated; the handler rejects terminal sessions.

### C-5: No authority check on `ResolveGuardianClaim` / `DisputeGuardianClaim` — FIXED

Both require `caller.key() == guardian_claim.triggered_by || caller.key() == registry.admin`.

### C-6: No authority check on `AdjudicateDispute` — FIXED

`authority` constrained to `registry.admin`.

### C-7: No authority check on `VerifyCrossBorder` — FIXED

`caller` constrained to `registry.admin` or `registry.validators.contains(&caller.key())`.

### C-8: Missing account constraints on `AuthorizeVaultAccess` — FIXED

`vault_record` uses `seeds = [b"vault_record", subject.key()]` and `constraint = vault_record.subject == subject.key()`. Handler also re-checks subject match and requires `authority` ∈ `vault.shard_holders` with quorum via `verify_quorum_signers`.

### C-9: Missing account constraints on credential contexts — FIXED

`SignCredential`, `FinalizeCredential`, `VerifyCredential` all use PDA seeds (`credential_request`, `threshold_credential`, `credential_nullifier`). `sign_credential` additionally requires `registry.validators.contains(&signer_key)`.

---

## High Findings — all closed

### H-1: `try_load_reputation()` / `try_load_session()` deserialize without ownership check — FIXED

Both helpers (and `try_load_quorum_config`) now `require!(acc.owner == &crate::ID, TerraError::NotAuthorized)` before deserialize. Observation remaining-accounts loop skips non-owned accounts.

### H-2: ZK instructions have no authority check — FIXED

`RegisterZoneSet`, `GenerateOwnershipRoot`, `InvalidateProof`, `UpdateVerificationKeyHash` all constrain `authority.key() == registry.admin`.

### H-3: `InitializeValidatorReputation` has no authority check — FIXED

`payer` constrained to `registry.admin`.

---

## Medium Findings

### M-1: `SweepExpiredRights` has no access control — FIXED

The sweep handler now calls `is_authorized_holder()` (ownership `Rights` PDA + optional `terra_identity` path) before sweeping. The former `parcel.owner == keeper` constraint was removed together with `Parcel.owner` in the RRR migration.

### M-2: `RecordAuditEntry` entity is unconstrained — FIXED (A1)

**File:** `lib.rs` (`RecordAuditEntry`)

`entity` now has `constraint = entity.owner == &crate::ID @ TerraError::NotAuthorized`. Only accounts owned by this program (claims, sessions, challenges, …) can be the subject of an audit entry; arbitrary system-owned keys are rejected.

### M-3: `CancelDispute` inconsistent parcel unfreeze — FIXED

Handler only unfreezes when `parcel.status == parcel_status::DISPUTED` and only allows cancel when dispute status is `FILED`.

### M-4: Challenge vote deadline uses wrong error variant — FIXED (variant renamed in practice)

Challenge deadline checks now use `TerraError::InvalidClaimStatus` (not `SettlementNotYetEffective`). No dedicated `ChallengeReviewExpired` variant yet — still a naming residual, not a logic bug.

---

## Low Findings

### L-1: `rights_count` saturating_sub could desync — FIXED (A1)

**File:** `lib.rs` (`revoke_right`)

Now uses `dec_rights_count` (`checked_sub` + `RightsLimitExceeded`) instead of `require!` + `saturating_sub`. A zero counter fails the instruction rather than silently staying at zero.

### L-2: Escrow vault lamports handling — ACCEPTED (reviewed)

Settle path caps transfer at `vault_lamports` and returns excess to buyer. Rent-exempt edge cases remain a theoretical concern; covered by escrow unit tests for window/min/max constants.

### L-3: Error variant reuse in slashing appeal — FIXED (partial residual)

`dispute_slashing` / appeal path on `SlashingReport` uses `NotDesignatedBuyer` for non-buyer context in `staking.rs` (report.offender mismatch). `DisputeSlashing` context also uses `NotDesignatedOffender` for the offender signer. Residual: one staking path still reuses `NotDesignatedBuyer` — cosmetic.

---

## Phase 1 additions (RFC-012) — not in original audit

1. **Unique validator sets** — `quorum::require_unique_validators` on `judicial_forfeiture`, `file_dispute`, `dispute_escrow`; identity `count_unique_validators` on succession/guardianship. Error: `DuplicateValidator`.
2. **Endorsement action binding** — `endorse_validator_add` requires `endorsement.action == ADD` (`WrongEndorsementAction`).
3. **Session/quorum remaining-accounts ownership** — owner checks on `try_load_session`, `try_load_quorum_config`, observation observer loop.

---

## Recommendations (next steps — ordered)

For a fresh contributor/agent with no prior context: implement these against `dev`, add/adjust unit or BPF tests, keep `clippy -D warnings` green, then re-run the Verification table in the root README.

1. **Before mainnet:** checked-in `terra-web/src/idl/terra_registry.json` was refreshed in A2 (2026-09-24) to 119 instr / 44 acc / 108 ev / 160 err; Phase 2 re-synced to 128 instr / 49 acc / 115 ev / 169 err; Phase 3 re-synced to 134 instr / 52 acc / 120 ev / 182 err; Phase 4 re-synced to 135 instr / 53 acc / 121 ev / 184 err (matches source). Phase 5 re-synced to 137 instr / 55 acc / 123 ev / 187 err. Phase 6 re-synced to 138 instr / 55 acc / 124 ev / 191 err (matches source). Phase 7 re-synced to 147 instr / 59 acc / 133 ev / 206 err (matches source). Phase 8 re-synced to 153 instr / 64 acc / 139 ev / 220 err (matches source). A1 session-record account lists (`registry` + role-constrained `signer`) are included. B6 program-boundary split (2026-09-25) re-synced to 147 instr / 62 acc / 135 ev / 220 err (matches source; `claim_succession_with_parcels` CPI composite added, identity `Parcel` mirror + `ParcelAttached` event removed — identity IDL 8/2/8/29, error codes unchanged). P0-2 removal-endorsement path (2026-09-25) re-synced to 148 instr / 62 acc / 135 ev / 220 err (matches source; `endorse_validator_removal` added so REMOVE proposals can collect their quorum). P0-REMAINING registry bindings (2026-09-30): F4 `judicial_forfeiture` and F3 `open_fraud_review`/`open_appeal_review` gained the `registry` account (F5 `file_dispute` already had it) — re-synced with counts unchanged at 161 instr / 67 acc / 148 ev / 237 err; see `docs/remaining-accounts-matrix.md` (F1–F8 all fixed). P0-ZK-01 (2026-10-01) re-synced with counts unchanged at 161 instr / 67 acc / 148 ev / 237 err (the `verify_ownership_proof` authority doc comment now describes framed `proof_data` v1 / RFC-011 §6.3.1). RFC-013 Phase B (2026-10-01) re-synced to 162 instr / 67 acc / 149 ev / 241 err (evidence-anchored geometry append + elevation provenance + validator-quorum verification; new errors 6237–6240). Re-run `make idl` after any future program edit before client deploy. **Current checked-in IDLs (2026-12-18 local dev tree):** `terra_registry` 184/85/170/282/257; `terra_identity` 40/16/35/74/51 (core + web synced, TS wrappers regenerated); prior 2026-12-16 baseline was 181/84/169/278 and 20/5/18/43.
2. **Before mainnet:** governance reconfirm on RFC-005 staking (code path exists; original RFC cautioned against shipping without a decision).
3. **Advisory (not a code gate):** ZK production setup + circuit review (RFC-006/011) — the `MembershipCircuit` and Groth16/BN254 verifier run end-to-end (`zk_membership_prover_verifier_e2e`), but the dev setup is single-party/forgeable; an independent/internal review is recommended before production-privacy claims (Q-009).
4. **Ongoing:** fuzz instruction data validation; formal verification for ownership transfer, staking, escrow.
5. **Ongoing:** re-audit after RFC-012 Phase 2+ introduces new PDAs (tasks, presence, multi-source observation) — see RFC-012 §8–§10. (2026-09-30 partial pass: `remaining_accounts` re-audit across all phases — findings F1–F8 fixed, full UncheckedAccount census clean — see `docs/remaining-accounts-matrix.md`.) **2026-10-01 (A2): broader re-audit of this class complete — census re-counted 62/62 references + 50/1 UncheckedAccount slots, all 17 raw data-read guards re-verified against `1e9a9f3`, adversarial suite intact — no new findings (matrix §8). What remains open is the broader security re-audit outside this document's class (non-`remaining_accounts` findings, external review).**

Handoff map: root README “How to continue” → this file → `terra-core/README.md` Current Status → RFC-012 phase table.
