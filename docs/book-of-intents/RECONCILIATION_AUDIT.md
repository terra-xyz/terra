# TERRA Repository Reconciliation Audit

**Branch:** originally authored on `reconcile/spatial-governance-hosted` (that
branch was deliberately NOT recreated; its recovered commits were applied
directly to `main`)  
**Baseline commit at audit:** `5ac1df00aa30802340a411bc093660974ff37cc8`  
**Date:** 2026-12-23  
**Reconciliation note (2026-12-26):** this document is a point-in-time audit of
the old baseline; the audit's stale local test results (identity BPF needing a
rebuilt `.so`, vitest 346/346) are superseded. Current `main` is
`ec1bac3` plus local identity/document/TDUN work (frontend **399/399**,
API **401** with DB-gated tests skipped without `DATABASE_URL`, geo
**62 + 1 ignored + 1 integration**). The findings below remain the design
rationale; the recovered security fixes (C-1, C-2, H-2, M-4) are already in the
`main` history.

---

## 1. Spatial Architecture: Multiple 3D Units per Parcel

### Original concern
`SpatialAsset` PDA is derived from `["spatial_asset", parcel]` — one SpatialAsset per Parcel. This cannot represent complex properties with multiple independently identifiable spatial units (underground infrastructure, multiple buildings, addressable floors, elevated structures, airspace volumes, vertically separated areas).

### What exists before
- `terra_registry/src/spatial_asset.rs` — SpatialAsset PDA keyed by parcel key only.
- RFC-013 and architecture docs describe spatial intelligence pipeline.
- Spatial history API at `terra-core/api/src/routes/spatial_accounts.rs` already exposes versioned geometry history.

### What was actually missing
- No `SpatialRoot` / `SpatialUnit` / `GeometryVersion` hierarchy.
- No elevation envelope per unit.
- No per-unit validation state independent of parcel-level rights.
- No backward-compatible migration path from single-SpatialAsset-per-parcel to multi-unit model.

### What was changed
None — this is a design proposal area. No implementation started.

### What was deliberately not changed
SpatialAsset PDA remains unchanged; no breaking migration attempted pending design review.

### Relevant source files
- `terra_registry/src/spatial_asset.rs`
- `terra-core/api/src/routes/spatial_accounts.rs`
- `docs/rfc-013-spatial-intelligence-pipeline.md`

### Recommended next step
Review and approve the preferred model (`Parcel → SpatialRoot → SpatialUnits → GeometryVersions`) before implementing any PDA changes.

---

## 2. Validator Routing: Eliminate Requester-Controlled Premium Routing

### Original concern
`route_task` takes an explicit requester-supplied candidate list. For capability-restricted tasks, merely requiring two validators with the requested capability does not guarantee independence — a requester could select a small group of colluding validators.

### What exists before
- `route_task` requires `candidates.len() >= 2`.
- When `capability_code != CAPABILITY_ANY`, requires ≥2 eligible validators carrying that capability (`InsufficientCategoryCoverage`).
- VRF randomness from an allowlisted oracle (admin-set `VrfAuthority` PDA).
- `discover_candidates()` provides protocol-side candidate discovery when list is empty.
- Randomized selection among eligible candidates using `route_seed(task_id, vrf_randomness, slot)`.
- Oracle independence: oracle cannot be winner, candidate, or requester.
- Random admission gate based on `competitor_count`.

### What was actually missing
- No stake-weighted eligibility.
- No validator diversity / geographic dispersion enforcement.
- No issuer/organization concentration limits.
- No protection against collusion where both candidates pass eligibility but are colluding.

### What was changed
None — routing already has anti-collusion guards (min 2 candidates, min 2 capability holders, VRF entropy, random admission gate).

### What was deliberately not changed
No changes — protocol-discovered selection exists and requester-supplied lists are filtered through eligibility. Additional protections (stake-weighting, diversity) would introduce unreviewed complexity and require governance review.

### Relevant source files
- `terra_registry/src/routing.rs` (route_task at line 514, discover_candidates at line 318)

### Recommended next step
Document current routing security properties; flag collusion-by-two-candidates as residual risk in RISK_REGISTER.md.

---

## 3. Staking and Slashing: Resolve Governance Discrepancy

### Original concern
Two parameter sets exist:
- Ratified: 10% first offense / 100% repeat offense.
- Pattern-based implementation: 5% / 20% / 35% / 60% / 100% tiers.

### What exists before
**Ratified constants** (unused at slash time):
- `FIRST_OFFENSE_SLASH_BPS = 1000` (10%)
- `REPEAT_OFFENSE_SLASH_BPS = 10000` (100%)

**Pattern-based implementation** (used at slash time via `compute_pattern_slash_bps`):
- Tier 5: First offense → 5% (500 bps)
- Tier 4: Repeat of same type → 20% (2000 bps)
- Tier 3: 2+ different offense types → 35% (3500 bps)
- Tier 2: 3+ of same type → 60% (6000 bps)
- Tier 1: 4+ total OR 3+ distinct types → 100% (10000 bps)

### What was actually missing
- The `FIRST_OFFENSE_SLASH_BPS` / `REPEAT_OFFENSE_SLASH_BPS` constants are declared but never called by any slash execution path.
- `scripts/rfc005-dry-run.mjs` confirms: 5/7 scenarios diverge between simple model and pattern model; cumulative stake difference ~19.05B lamports.

### What was changed
None — cannot make governance decision independently.

### What was deliberately not changed
No policy change — RFC-005 reconciliation report pending founder/governance decision.

### Relevant source files
- `terra_registry/src/staking.rs` (lines 17-20, 23-44, 80-156)
- `scripts/rfc005-dry-run.mjs`

### Recommended next step
Founder/governance must decide: retain graduated tiers (amend RFC-005 + README) or revert to ratified 10%/100% (remove `compute_pattern_slash_bps` usage, wire simple constants). Until decided, document discrepancy in RISK_REGISTER.md.

---

## 4. Zero-Knowledge: Ceremony and Production-Claim Boundaries

### Original concern
Determine what remains before Terra can make production-grade privacy claims.

### What exists before
- RFC-011: ZK implementation (Groth16/BN254 precompile verification, framed `proof_data` v1, on-chain verification).
- Q-009: ZK production ceremony tracking.
- `BETA_PRIVACY_CLAIMS=false` until distributed phase-2 ceremony completes.
- `TERRA_ZK_MODE=disabled` in hosted deployment.
- On-chain Groth16/BN254 verification live (hash-pinned VK, alt_bn128 syscalls).

### What was actually missing
- Distributed phase-2 ceremony not complete.
- No independent participants documented.
- No transcript integrity/reproducibility instructions.
- Production circuit and trusted setup remain recommended verification work.
- External audit is advisory only, not a prerequisite.

### What was changed
None.

### What was deliberately not changed
No ZK changes — production claims remain labeled experimental/prototype until ceremony complete.

### Relevant source files
- `docs/rfc-011-zero-knowledge-ownership-proof-protocol.md`
- `docs/book-of-intents/OPEN_QUESTIONS.md` (Q-009)

### Recommended next step
Complete Q-009 distributed phase-2 ceremony checklist before setting `TERRA_ZK_MODE=production`.

---

## 5. Hosted API, OSM, VRF and Storage Provisioning

### Original concern
Compare current default branch with hosted deployment; verify OSM loading, VRF config, storage.

### What exists before
- `terra-core/api` — Axum backend with health endpoint at `/health`.
- Hosted deployment: `terra-gscx.onrender.com`.

### What exists (deployed)
- `/health` returns 200: database=up, osm_loaded=false, status=ok, storage=s3-ipfs (2 replicas, durable), vrf_oracle_configured=true, zk_mode=disabled.

### What was actually missing
- `osm_loaded: false` — OSM Liechtenstein extract not loaded (documented as issue).
- `zk_mode: disabled` — ZK production not active.

### What was changed
None.

### What was deliberately not changed
No deployment changes without explicit authorization.

### Relevant source files
- `terra-core/api/src/routes/health.rs`
- `terra-core/api/src/main.rs`

### Recommended next step
Verify OSM loading code path, document smallest viable regional dataset for Cameroon/Zambia pilot, check VRF request/response flow.

---

## 6. Spatial History API: Verify Existing Implementation

### Original concern
Verify `/assets`, `/assets/{pubkey}`, `/assets/{pubkey}/versions`, `/assets/{pubkey}/models`, `/assets/{pubkey}/snapshots`, `/assets/{pubkey}/history` routes.

### What exists before
- `terra-core/api/src/routes/spatial_accounts.rs` — full history API with VersionRow including geometry_hash, source, dimension, storage_reference, evidence_manifest, elevation_min_mm, elevation_max_mm, elevation_source, required, attest_count, attestors.
- Router mounted at `/spatial-accounts` in `terra-core/api/src/routes/mod.rs` line 68.

### What was actually missing
- No verification that endpoints are reachable in hosted deployment.
- No verification that indexer populates all required mirror tables.

### What was changed
None.

### What was deliberately not changed
No changes — implementation exists and is mounted.

### Relevant source files
- `terra-core/api/src/routes/spatial_accounts.rs`
- `terra-core/api/src/routes/mod.rs` line 68

### Recommended next step
Integration test against devnet records; verify indexer populates mirror tables.

---

## Cross-Cutting: Documentation and Tests

### What was changed
- Private Agreements protocol implemented (create/accept/revoke/execute) in `terra_identity/src/instructions/private_agreement.rs`.
- State, errors, events, constants, lib.rs wiring added.
- RFCs read for Phase 1 audit (003, 004, 005, 006, 007, 009, 010, 011, 016, 017, 018).

### What was deliberately not changed
- No breaking migrations.
- No production deployment changes.
- No pinned mainnet baseline changes.

### Test results
- `cargo test -p terra-identity`: 5 passed / 36 failed (failures due to stale `.so` binary — need `anchor build --skip-lint`)
- `cargo test -p terra-identity --lib`: 8 passed / 0 failed
- `npm run build` (terra-web): PASS
- `npm run test` (terra-web): 346 passed / 0 failed

