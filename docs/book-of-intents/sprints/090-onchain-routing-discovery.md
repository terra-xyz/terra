# Sprint 090 — On-chain protocol-side candidate discovery + requested-category coverage

**Date:** 2026-12-18 · **Status:** implemented locally (committed on `dev` and pushed to `main`; not devnet-deployed)

## Trigger

Book `Next up` #3 / Sprint E remainder: `route_task` accepted a requester-supplied candidate list, so a requester could still submit a curated shortlist. The routing helper `discover_candidates` existed only for off-chain use and `route_task_discovered` was documented as future work; the existing `InsufficientCategoryCoverage` guard also lacked direct BPF and routing unit coverage for protocol discovery.

## Scope delivered

- **`route_task_discovered`** (`terra_registry/src/routing.rs`, `lib.rs`):
  - candidate pool derived on-chain from `ValidatorRegistry.validators` + `route_seed(task_id, vrf_randomness, slot)` via `select_discovered_pool` (deterministic, order-independent, bounded to `MAX_ROUTE_CANDIDATES = 8`, sorted canonical account order);
  - no candidate-list or winner instruction argument: `chosen` is an account anchor only and must equal the VRF/slot-computed winner (`NotRouteWinner` otherwise);
  - canonical PDA validation for profile, availability, reputation, presence, capability and capability-restriction slots; missing onboarding accounts make a candidate ineligible rather than aborting, while substituted/wrong keys return `RouteAccountMismatch`;
  - requires at least 2 eligible validators and, for a requested capability, `InsufficientCategoryCoverage` when fewer than 2 eligible capability holders remain;
  - same VRF oracle allowlist, Ed25519 precompile attestation, task/requirement checks, assignment bookkeeping and `TaskRouted` event as `route_task`;
  - appended error `InsufficientRouteCandidates` (6281) for a discovery pool/eligible set smaller than 2.
- **IDL/TS/API:** registry IDL synced to **184 instructions / 85 accounts / 170 events / 282 errors / 257 types** in `terra-core/idl` and `terra-web/src/idl`; `terraRegistry.ts` regenerated; `api/src/indexer_decoders.rs` regenerated and `generate-indexer-decoders.py --check` clean.
- **Tests:**
  - routing unit `discovered_pool_is_deterministic_bounded_and_order_independent` (determinism, order independence, bounded subset, duplicate collapse, seed sensitivity);
  - BPF `phase6_route_discovered_requires_registered_pool` (registry with <2 validators rejected `InsufficientRouteCandidates`);
  - BPF `phase6_route_discovered_selects_protocol_winner_and_creates_assignment` (protocol-selected winner + assignment fields; different `chosen` account rejected `NotRouteWinner`);
  - BPF `phase6_route_discovered_enforces_category_coverage_and_accounts` (single capability holder rejected `InsufficientCategoryCoverage`; substituted bundle and missing bundles rejected `RouteAccountMismatch`; second verified capability holder succeeds).
- **Docs:** `IMPLEMENTATION_STATUS.md` A11/D35 + baselines, `REQUIREMENTS_TRACEABILITY.md` REQ-057, `intents/INT-003`, `work/CURRENT.md` Sprint E row + Next up, `ROADMAP.md`, `CHANGELOG.md`, root/core READMEs, `SECURITY.md`, `VISION.md`, `BOOK_OF_INTENTS.md`, `docs/remaining-accounts-matrix.md`, `terra-core/docs/architecture.md`, `sprints/060` completion note.

## Gates (local 2026-12-18)

- SBPFv3 `.so` rebuilt for both programs (freshness check).
- `cargo fmt --all -- --check` clean; `cargo clippy -p terra-registry --all-targets -- -D warnings` and API clippy clean.
- `cargo test -p terra-registry --lib`: **172/172** (routing module 9/9); `--test integration`: **319/319**; `--test rfc012_structure`: **21/21**.
- API serial suite with throwaway Postgres 16 / migrations `0001`–`0072`: **347/347**.
- Frontend `tsc -b --noEmit` clean (IDL type sync); no frontend runtime changes.

## Remaining

Devnet program upgrade and deployment; staging-bond sizing (Q-022); live-cluster route verification; hosted Supabase migration `0072` still pending from the prior 2026-12-18 tree.
