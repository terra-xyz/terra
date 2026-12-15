# Sprint 081 — Main merge, Rust 1.100 Clippy repair, hosted Render recovery

Date: 2026-12-15. Status: merged and pushed to `terra-xyz`; CI run
`49663347603` **completed success (all jobs, including Localnet Lifecycle
E2E)**. No schema migration or on-chain instruction layout changed.

## Divergent `main` merge

`main` (`7d6dd61`) and `dev` (`1af6951`) had diverged. Merging `main` into
`dev` with `git merge --no-commit main` completed without conflicts and
preserved both sides:

- `main`-only frontend routes restored: `/disputes`, `/escrow-flow`,
  `/parcels-map`, `/zk-identity` (`terra-web/src/App.tsx`, 8 lines).
- `main` CSS additions restored: `terra-web/src/index.css`, +1,288 lines
  (3 deletions relative to `dev`'s merged file).
- `.github/workflows/deploy-pages.yml` trigger restored to `[dev, main]`.
- All Sprint 075–080 backend, program, migration, and frontend work retained.

Pre-merge local gates: `cargo fmt --all -- --check` clean; registry lib
170/170, identity lib 7/7, geo 45 passed + 1 ignored, zk-membership 6/6,
terra-crypto 37 lib + 6 ACVP + 1 ignored; API **344/344** serial against a
throwaway Postgres 16 + PostGIS with migrations `0001`–`0070`; frontend
`tsc -b --noEmit` and `eslint .` clean, vitest **150/150**; build +
`check-bundle.mjs` PASS.

Post-merge frontend gates re-run: `tsc -b --noEmit` and `eslint .` clean,
vitest **150/150**, production build + bundle check PASS (entry **331.2 KB
gz**, Cesium lazy **1072.0 KB gz**, total **1928.7 KB gz**; budgets 360/1200/1950).

Merge commit `141e6ac` was committed on `dev`, `main` fast-forwarded to it,
and both branches were pushed to `terra-xyz` (`dev` and `main` identical).

## CI: Rust 1.100 Clippy repair

First CI run on `141e6ac` (`49657771053`) passed API Build Check, API Tests,
Frontend Type Check + Tests, and Secret Scan, but failed only the
`On-chain Program Tests` Clippy step. The workspace's local toolchain was
still Rust 1.99.0; CI `dtolnay/rust-toolchain@stable` had moved to Rust
**1.100.1**, whose `clippy::needless_range_loop` lint flagged four loops in
`terra-core/programs/terra_identity/src/instructions/institutional_signing.rs`.

Fix commit `88982ba`:

- `add_institutional_member`, `remove_institutional_member`,
  `institutional_sign`: replaced range-index loops over fixed
  `[Pubkey; MAX_VALIDATORS]` arrays with slice `contains` / `position`
  checks (identical membership and duplicate error semantics, bounds still
  derived from `member_count` / `signer_count`).
- Removed the unused `thiserror = "2"` dependency from
  `terra-core/zk-membership/Cargo.toml` (Cargo 1.100 manifest warning; lock
  file updated).
- Verified locally on Rust 1.100.1: `cargo fmt --all -- --check` clean and
  `cargo clippy -- -D warnings` in `terra-core` finished cleanly (only
  non-fatal cargo manifest warnings remain).

`88982ba` was fast-forwarded onto `dev` and `main` and pushed to `terra-xyz`;
both branches now point at `88982ba`.

CI run **`49663347603`** for `88982ba` completed **success** across all jobs:
Frontend Type Check + Tests, On-chain Program Tests (formatting, Clippy,
registry/identity lib tests, SBF artifacts, RFC-016/RFC-012/geo/BPF
integration suites), API Build Check, API Tests, Secret Scan (full history),
and Localnet Lifecycle E2E (Surfpool).

## Pages verification

- `Deploy frontend to GitHub Pages` run `49657771007` completed successfully
  for `141e6ac`.
- Fetched `https://terra-xyz.github.io/terra/` (HTTP 200), located the live
  entry bundle `assets/index-BELYCQUj.js`, and verified it contains all four
  restored routes (`/disputes`, `/escrow-flow`, `/parcels-map`,
  `/zk-identity`) and no `api-key` literal.

## Hosted Render API recovery

`https://terra-gscx.onrender.com` returned Render's 503 "Application loading"
interstitial earlier in the day and direct HTTPS timed out from this
workspace. After the merge/push it became reachable again; the hosted API was
verified directly on 2026-12-15:

- `GET /health` → HTTP 200, `{"database":"up","osm_loaded":false,"status":"ok"}`.
- `GET /api/v1/mirror/audit` → HTTP 200, 2,551 bytes, **15 tables**:
  `parcels`, `rights`, `spatial_assets_onchain`, `geometry_versions_onchain`,
  `three_d_models_onchain`, `spatial_snapshots_onchain`,
  `verification_attestations_onchain`, `claims_onchain`, `chain_accounts`,
  `parcel_geometry_artifacts`, `institutional_identities`,
  `institutional_signatures`, `identity_accounts`, `pq_rotations`,
  `succession_accounts` — confirming the hosted API includes the Sprint
  069/073/075 identity mirrors.
- `GET /api/v1/evidence`, `/providers`, `/stories`, `/workers` → 200.
- Unauthenticated `POST /api/v1/workers/reap-stale` and
  `POST /api/v1/assignments/demo-job/complete` → 401, confirming the Sprint
  077 wallet-signed worker route mounts are active in the hosted build.
- `scripts/devnet-smoke-test.sh` against the live Render API, live Pages,
  and devnet: **PASS=14 FAIL=0 SKIP=0** (health, DB up, mirror audit,
  parcels, stories, providers, settlement assets, Pages root, bundle API
  origin, registry program ID, devnet RPC host, no localhost issue only
  warning, wallet balance **45.254377885 SOL**, registry and identity
  programs deployed).

Hosted provisioning gaps remain founder-gated (Q-032): `/health` still
reports `osm_loaded:false`, `VRF_ORACLE_PUBKEY` is unset, evidence storage is
not on a durable object store, and free-tier sleep stops the API-owned
maintenance/indexer loop. Browser-wallet E2E was not executable from this
CLI environment. The exposed Helius key still requires rotation (R-034).

## Book updates

- `work/CURRENT.md`: roadmap D evidence, Sprint 081 delivered bullet, known
  blockers/next-up, and Render/Pages evidence updated.
- `IMPLEMENTATION_STATUS.md`: 2026-12-15 deltas, B6/B19/B24/B25/C9 rows, and
  verification baselines updated with hosted Render/smoke and post-merge
  frontend evidence.
- `CHANGELOG.md`: Sprint 081 entry appended.
