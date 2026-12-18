# Sprint 096 — Localnet Lifecycle E2E alignment with ClaimObservation rename (CI repair)

**Date:** 2026-12-18 · **Status:** fixed and reproduced locally on `dev`; committed and
pushed to `dev` + `main` (CI run recorded in `work/CURRENT.md`); no program, IDL,
API, or frontend code change

## Trigger

`main` CI run `50226776216` for `54ea641` (and prior runs for `63638f9`/`a9f1ea0`)
failed only the `Localnet Lifecycle E2E (Surfpool)` job at step `Run lifecycle smoke`.
All other jobs were green (On-chain Program Tests, API Build Check, API Tests,
Frontend Type Check + Tests, Secret Scan). Job logs require repository admin
rights (`403 Must have admin rights to Repository`), so the failure was reproduced
locally with Surfpool `1.7.0` and fresh Solana `3.1.14` SBF artifacts built through
`cargo build-sbf` (matching the CI artifact job).

## Root cause

Sprint 091 / commit `ddca1bd` renamed the legacy claim-bound observation chain:

- instruction `submit_observation` → `submit_claim_observation`;
- account type `Observation` → `ClaimObservation`;
- PDA seeds `["observation", claim, validator]` → `["claim_observation", claim, validator]`;
- the multi-source task observation took the canonical `submit_observation` /
  `["observation", task_id, nonce]` name.

`terra-core/tests/localnet_e2e.ts` still derived claim observation PDAs with
`["observation", claimPda, validator]`, called the 5-argument
`program.methods.submitObservation(...)` (now the 12-argument task-bound
instruction with different accounts), and fetched `accts.observation` instead of
`accts.claimObservation`. Before the fix the smoke produced 7 passing / 2 failing:

1. `creates a claim, anchors evidence, and records two independent observations`:
   `Account `observation` not provided.` at `submitObservation`;
2. `collects two attestations and verifies the claim by quorum`:
   `AccountNotInitialized` (3012) because `submit_verification_attestation`
   reads the renamed `claim_observation` PDA that was never created.

## Fix

Updated only `terra-core/tests/localnet_e2e.ts`:

- `observationPda` derives `["claim_observation", claimPda, validator]`;
- claim observation calls `submitClaimObservation(location, method, findingsHash, confidence, signatureHash)`;
- account assertion fetches `accts.claimObservation.fetch(...)`.

The four existing assertion/account fields (`validator`, `confidence`,
`observationCount`) remain valid against the renamed account and instruction.
No on-chain program, IDL, API, frontend, or deployment change was needed.

## Verification

- Local reproduction before fix with `SURFPOOL_BIN=/tmp/opencode/surfpool ./scripts/run-localnet-e2e.sh`
  (fresh `terra_registry.so` / `terra_identity.so` built by `cargo build-sbf`
  3.1.14): **7 passing, 2 failing**, matching the two root-cause errors above.
- After fix, same script: **9 passing (11s)** on Surfpool `1.7.0` offline,
  deployment instant, `surfnet_timeTravel` settlement and 2-validator dispute
  freeze included.
- CI: pending push of this fix; record the new run result in `work/CURRENT.md`.

## Limits

The test still exercises the localnet lifecycle only; devnet upgrade for
`route_task_discovered`/current programs, hosted migration `0072`/`0073`, and
browser/hardware passkey pilot remain founder/operator-gated follow-ups listed
in `work/CURRENT.md`.
