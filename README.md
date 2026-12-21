# Terra — Infrastructure for a Verifiable Digital Representation of the Physical World

[![CI](https://github.com/terra-xyz/terra/actions/workflows/ci.yml/badge.svg)](https://github.com/terra-xyz/terra/actions/workflows/ci.yml)

> **Terra is an open physical-world trust and spatial infrastructure protocol that
> gives real-world entities persistent spatial identity and verifiable history by
> connecting observations, evidence, independent validation, rights and transactions
> across time and jurisdictions. Land is the first domain.**

**Start here: [`docs/VISION.md`](docs/VISION.md)** — the north-star document (what
Terra is, the 10 domains, development stages 0–10, where we are today). Read it
before anything else.

**Architectural rule:** Terra never treats a single AI model, sensor, person,
company, government, oracle or database as absolute truth. The canonical transition
is `observation → evidence → validation → consensus → state`.

**Program ID:** `GaEDbktvpZ3qiqp4PmFgHwDSa6JsFfVjXFqNb2nTbage` (devnet / localnet)

---

## What Terra Is

Terra is a **claim/verification/evidence network** for land and property — the
first domain of the wider vision above:

- Anyone can create a claim about any parcel. Validators independently evaluate evidence. The protocol records attestations and builds immutable history. Claims ≠ Facts — the protocol verifies claims, not legal ownership.

**Core data model:**

```
People → Claims → Evidence → Validators → Attestations → Consensus → Immutable History
```

Physical world observation is a first-class layer, not an afterthought. Validators can observe, photograph, and attest to the physical state of land, binding digital records to physical reality.

---

## Status

**Verified 2026-12-17 (`dev` and `main` aligned on `terra-xyz` at `566a182`; any later docs-only commit does not change code/tests):**

- **Hosted devnet product is live:** frontend <https://terra-xyz.github.io/terra/> (latest Pages run `50116037864` success for `566a182`; same frontend bundle as `b8cf963`/`9eebfc6` because `80101c7` and `566a182` are API/docs-only; verified serving `index-CJTmMI0w.js` + `PortfolioPage-Ck76PEEG.js` + `ClaimsBoardPage-BPNIHs4L.js` + `ClaimEvidenceList-52TalpEV.js` with scoped personhood UI and no `api-key=` in the bundle), API <https://terra-gscx.onrender.com> (last direct verification 2026-12-15: `/health` 200 `{"database":"up","osm_loaded":false,"status":"ok"}`; `/mirror/audit` 200 with 15 tables; `/evidence`, `/providers`, `/stories`, `/workers` 200; unauthenticated worker mutations 401; `scripts/devnet-smoke-test.sh` **14/14 PASS**). Direct HTTPS re-checks from the development environment on 2026-12-17 were blocked by a CDN-edge TLS reset for both Pages and Render; hosted Supabase indexer writes at 2026-12-17 17:47 UTC confirm the deployed API is running.
- **On-chain programs:** `terra_registry` `GaEDbktvpZ3qiqp4PmFgHwDSa6JsFfVjXFqNb2nTbage` and `terra_identity` `HyjpaHY9yQg1KneLZGjpLDQfP9WV4LUEbNZcb7C4Vo6p` are deployed on devnet and upgraded to **SBPFv3** (`--arch v3`, 2026-12-15; ProgramData dumps match local `.so` with `e_flags=3`).
- **Database:** managed Supabase `qgtstweelyankeqftepx` migrated through **0071** (all 71 migrations applied; migration 0071 recorded success `2026-12-17 14:56 UTC`; hosted indexer mirrored 26 devnet personhood/MHE accounts across all 9 new/legacy account types into `identity_personhood_accounts`, last write `2026-12-17 17:47 UTC`; `offline_sync_queue` present with 0 pending rows). Repo now also contains migrations **0072** (`identity_wallet_bindings`) and **0073** (`privacy_notifications_cache_epochs`), locally applied and tested; they are **not yet applied to hosted Supabase**.
- **Local working tree (2026-12-18):** de-versioning + identity↔wallet binding + PRF custody + TDUN non-biometric preimage refactor committed `ddca1bd`; on-chain `route_task_discovered` + requested-category coverage pushed to `main` (`994cc6d`/`7523d5a`); local `dev` adds offline identity workspace/live signed sync, PWA passkey custody + active in-memory signer wiring, privacy notification/cache hardening (A35/A36, migration `0073`), RFC-016 privacy route-family enforcement for spatial/rights/escrows/disputes/spatial-accounts reads + identity/PQ/succession mirrors (Sprint 097, `x-wallet` on signed identity writes), and the 3D Earth Experience Upgrade (modular keyless + static Copernicus GLO-30 pilot terrain, DSM/attribution badges, atmosphere, OSM roof/material/colour provenance and progressive roofs, terrain-aware navigation/LOD, faster viewport building loading), pushed to `main`; not devnet-deployed. Final Sprint 097 commit `94ddfee` CI run `50390286200` completed success across all jobs; Pages run `50372696315` for `a2a0a15` succeeded and live Pages serves `assets/index-DC7xSsYt.js` (no Pages run for docs/API-only `94ddfee`). Local gates: identity BPF **38/38** (+ lib **8/8**), registry **172** lib + **319** integration + **21** rfc012, API **366/366** with throwaway Postgres 16 and migrations `0001`–`0073` (serial), geo **46 (+1 ignored)**, crypto **37 lib + 6 ACVP (+1 ignored)**, frontend tsc/eslint clean, vitest **234/234** (31 files), build+bundle PASS (entry 339.1 KB gz, initial 346.5 KB gz, lazy Cesium 1002.0 KB gz, total 1990.7 KB gz), `cargo fmt` + targeted clippy `-D warnings` clean. Devnet programs not upgraded for the 2026-12-18 tree and hosted Supabase remains at 0071. 3D data sources/licences/accuracy: `docs/geospatial-data.md`; assessment: `docs/3d-earth-upgrade-assessment.md`.
- **CI:** GitHub Actions run `50116037579` `green` across all jobs for `566a182` (docs-only after code `80101c7`; registry BPF 316/316, identity BPF **35/35**, API Build Check, API Tests **346/346** with Postgres incl. migration 0071, Frontend Type Check + Tests **204/204**, Secret Scan, Localnet Lifecycle E2E); prior run `50114061132` green for `80101c7`, `50083037351` green for `61d2e77`, `49788876292` green for `e238a25`.
- **Frontend data modes & 3D Earth (2026-12-18):** the header switch `Live data` / `Demo data` is explicit and persisted. Live mode shows API records only (no silent demo fallback); demo mode shows bundled/local records labelled as demo and performs no API writes. Map rendering uses Cesium request-on-demand (`maximumRenderTimeChange = Infinity`), progressive LOD/tier caps, throttled camera readouts, and Leaflet canvas rendering. 3D upgrade: modular keyless quantized-mesh terrain + static Copernicus GLO-30 pilot (Yaoundé/Zurich) + flat fallback, DSM/attribution UI badges, tiered atmosphere/fog, OSM building height/roof/material/colour provenance with approximate shaped roofs on High/Ultra, terrain-aware picking/zoom clamping/AGL LOD, and faster viewport building loading.
- **Sprint 085 frontend:** removed the demo banner text; unified the Atlas map element (`components/map/AtlasMap.tsx`) across `/atlas`, `/demo`, `/parcels-map` and the claims-board polygon editor; 3D navigation is hidden by default behind a rail logo (main 3D Atlas only), hides mobile map controls while open, and never appears in 2D/embedded maps; wheel/pinch/button/LOD zoom deterministically clamp to `1.00 cm`; Demo/Live modes are fully isolated (demo routes force Demo data, `/demo` and stories run local previews with no API calls, live hides demo content). New `/claims` wallet-gated board (My claims / Validator queue, create claim, browser SHA-256 evidence upload, hash re-check, approvals/quorum) and public `/parcel/:address` readback (no wallet). Program source adds owner-independence guards in `submit_observation`/`submit_attestation`.
- **RFC-006 Rev. B identity (2026-12-18 de-versioning + identity/wallet refactor):** identity↔wallet decoupling: `Identity.primary_admin` / `pending_new_admin` / `wallet_count`, `IdentityWalletBinding` PDAs (`PRIMARY_ADMIN`/`OPERATOR`/`READ_ONLY`, expiry, revocation, cap 16, stale-admin checks), `add_identity_wallet` / `revoke_identity_wallet`, registry authorization via `is_identity_authority`, API migration `0072_identity_wallet_bindings.sql` + identity routes/wallet listing, frontend rename; PWA-first WebAuthn PRF seed custody (`walletKey.ts`: random Ed25519 seed + HKDF-SHA-256/AES-256-GCM envelope + PBKDF2 recovery); TDUN federated/threshold modes (biometrics never preimage; high-entropy document/chip+holder secret; threat model documented); de-versioned canonical names (`Observation`, `terra-geom`, `pq`, `tdun`); audits are advisory only (never a coding prerequisite). Sprint 089/Rev. B also delivered identity core/lifecycle, A0–A3 assurance matrix, MHE Introduction/Endorsement/Verification actions, issuer lifecycle, scoped nullifiers, recovery, offline-first layer, governance, threat model and acceptance tests. `terra_identity` now writes scoped `ScopedPersonhoodAttestation` + `ScopedNullifier` (`["nullifier", domain, scope, N]`), keeps Sprint 088 accounts readable/verifiable as legacy domain `d0`, registers issuers permissionlessly, makes issuer suspension/revocation non-terminal (historical credentials still verify; admin can reactivate after review), redacts nullifiers from events/UI, adds 72 h timelocked admin transfer + bounded MHE parameters, and adds distinct MHE relationship edges with per-identity epoch caps/expiry/rejection/revocation (Rev. B baseline **38 instructions / 15 accounts / 33 events / 67 errors**; 2026-12-18 tree adds wallet bindings → **40 / 16 / 35 / 74 / 51 types**). Devnet identity upgraded at slot **534097876** for the Rev. B baseline (2026-12-18 tree not yet upgraded) (ProgramData dump sha256 `9bea08f089c844f4…` matches local SBPFv3 `.so`; deploy tx `dRX2brE9…`); personhood E2E PASS on devnet (scoped duplicate rejected, scope isolation, suspend/revoke historical verify, reactivation, MHE actions). Frontend `lib/personhood.ts` reads scoped status (legacy d0 fallback) and no longer displays nullifiers; Portfolio shows scoped credential status/issuer. New `lib/assurance.ts` (A0–A3 matrix + MHE scorer), `lib/tdun.ts` (TDUN federated composition + threshold OPRF over ristretto255 with DLEQ + threshold Ed25519 reference; advisory audit only, not a ship gate) and `lib/offlineBundle.ts` (offline presentation/status TTL/sync conflict detection). API migration `0071` adds generic identity personhood/MHE provenance mirror + signed offline sync queue (`/api/v1/offline/sync`); hosted Supabase migration 0071 is applied and `identity_personhood_accounts` mirrors 26 devnet personhood/MHE accounts (all account types). Tests: identity BPF **38/38** (incl. wallet-binding lifecycle/authority/staleness + legacy d0 verify), lib **8/8**, API **366/366** with Postgres and migrations `0001`–`0073` (incl. offline sync conflict + wallet-binding mirror + privacy notification/route-family + OSM building view tests), vitest **234/234** (31 files, incl. walletKey/offline/passkey/PWA + terrain/buildings + owner-header tests); bundle total **1990.7 KB gz**. Rev. B baseline was identity BPF 35/35, API 346/346 with Postgres, vitest 204/204, bundle 1971.2 KB gz.
- **Sprint 088 personhood/nullifier credentials (MVP):** `terra_identity` adds an admin-allowlisted issuer registry and privacy-preserving personhood attestations: `PersonhoodRegistry`, `PersonhoodIssuer`, `PersonhoodAttestation`, `PersonhoodNullifier`; instructions `init_personhood_registry`, `transfer_personhood_admin`, `register_personhood_issuer`, `set_personhood_issuer_status`, `attest_personhood`, `renew_personhood_attestation`, `revoke_personhood_attestation`, `verify_personhood`. Owner + issuer both sign; a global nullifier PDA binds one identity per nullifier; revoked issuers are terminal; no PII/biometrics stored (credential hash + nullifier only). Identity upgraded on devnet at slot **533690899** (ProgramData sha256 `78bef2bbf846048b…` matches local SBPFv3 `.so`; deploy tx `4VPaJHw1…`); `PersonhoodRegistry` initialized on devnet admin = deployer. New `scripts/personhood-e2e.sh` / `tests/personhood_e2e.ts` / `make personhood-e2e` PASS on devnet (registry `HJJLF6Vw…`, duplicate nullifier rejected, revoked verify fails, re-attest succeeds, revoked issuer terminal). Frontend `lib/personhood.ts` reads status and Portfolio binds identity on-chain before API mirror and shows personhood status/nullifier. IDL identity **28 instructions / 9 accounts / 25 events / 55 errors**; vitest **190/190** (21 files); bundle total **1969.5 KB gz**.
- **Sprint 087 claim evidence classification:** new `add_claim_evidence` instruction dual-writes the legacy claim `Evidence` PDA plus claim-bound `EvidenceManifest` (`["claim_evidence_manifest", claim, submitter, evidence_nonce]`) and `EvidenceArtifact` (`["evidence_artifact", manifest, 0]`) PDAs with hash + storage URL in one transaction; `terra_registry` upgraded on devnet at slot **533679132** (ProgramData dump sha256 `c67c0cca76bb0f5d…` matches local SBPFv3 `.so`; deploy tx `4Bs43i5o…`). IDL synced to **183 instructions / 85 accounts / 170 events / 281 errors**; frontend board/public pages show Evidence/Manifest/Artifact PDA explorer links and mark pre-existing evidence as `Legacy Evidence PDA`. Devnet E2E PASS with fresh clone (`874965d`, claim `EREbQqPp…`, 2/2) and mock IPFS (claim `4mtwcEFL…`, manifest `FcQKSHeK…`, artifact `6kFVTSsw…`; public browser verified hash re-check, Manifest/Artifact links, 4 tx links, no console errors/API key). Targeted BPF test passed (1 passed; 315 filtered); registry lib **171**; vitest **188/188**; bundle total **1962.4 KB gz**.
- **Sprint 086 follow-up:** `evidenceUpload.test.ts` adds 7 adapter tests (browser SHA-256, local-preview/tamper, mock Kubo-compatible IPFS upload + gateway re-check/error paths, Arweave, generic endpoint, fetch failure) → vitest **188/188**; board and public evidence cards now label local references `Local preview — not publicly resolvable` and tag IPFS/Arweave/Public URL providers; claim selection resets stale upload/review state. Fresh-clone README E2E verified on devnet (`scripts/claims-e2e.sh` auto-installed deps, claim `U7sArhZR…`, 2/2 VERIFIED) and a mock IPFS E2E/browser path anchored `ipfs://` evidence (`8pHz8e4G…`; live hash re-check matched fetched bytes, `IPFS` badge + gateway link, no console errors, no API key).
- **Sprint 086 program + E2E:** `terra_registry` upgraded on devnet (slot **533617474**, local/remote ProgramData sha256 `c12e01bc86668eb1…` matches) with owner-independence guards and the new `submit_claim_review`/`ClaimReview` instruction+account (approve/reject + 128-byte reason, non-owner enforced on-chain, 2 distinct approvals → `VERIFIED` atomically, rejections stored but never counted). New `terra-core/scripts/claims-e2e.sh` generates three fresh keypairs, creates a parcel+claim, hashes/anchors evidence, verifies owner self-review rejection and two-approval quorum on devnet, and prints addresses/signatures/Explorer links. Frontend `/claims` and `/parcel/:address` now read/write ClaimReview directly (decision/reason on-chain).
- **Tests (2026-12-18 local dev working tree):** `terra-registry` lib **172**, `terra-identity` lib **8**, RFC-012 structural **21**, registry BPF integration **319**, identity BPF **38**, API **366** (with Postgres migrations `0001`–`0073`, serial), geo **46 (+1 ignored)**, zk-membership **6**, crypto **37 lib + 6 ACVP (+1 ignored)**, frontend vitest **234/234** (31 files); bundle check PASS (entry 339.1 KB gz, initial 346.5 KB gz, Cesium 1002.0 KB gz lazy, total 1990.7 KB gz; total ceiling 2000 KB). Last CI-verified commit is `94ddfee` (CI run `50390286200` success across all jobs); live Pages serves `assets/index-DC7xSsYt.js` (Pages run `50372696315` for `a2a0a15`); prior code baseline `566a182` had identity 35, API 346, vitest 204, bundle 1971.2 KB gz.
- **Checked-in IDLs match source (2026-12-18 local dev tree):** `terra_registry` **184 instructions / 85 accounts / 170 events / 282 errors / 257 types**; `terra_identity` **40 / 16 / 35 / 74 / 51 types** — both `terra-core/idl/*.json` and `terra-web/src/idl/*.json` are synced, and `terraIdentity.ts`/`terraRegistry.ts` regenerated.
- **Remaining MVP gates:** Q-032 hosted provisioning (`osm_loaded:false`, `VRF_ORACLE_PUBKEY` unset, durable object store, always-on maintenance/indexer), browser-wallet E2E from the live site, personhood pilot governance (deployer admin must move to Squads/timelocked council; issuer registry is permissionless with admin status curation), TDUN threshold-mode piloting (advisory audit only; not a coding gate), offline identity UI + passkey signer browser pilot testing, exposed Helius key rotation (R-034), and founder-gated Q-003/Q-004/Q-005 (Q-006 gates ratified 2026-12-21 with pinned soak clock open; Q-037/Q-039 implemented). Protocol/RFC-016 live-cluster verification and external audit remain open as tracked in the Book.
- All Rust workspace crates are on **edition 2024**.

### How to continue (handoff)

This repo is self-describing for a new contributor or agent — read in order:

1. **[`docs/VISION.md`](docs/VISION.md)** — the north star: what Terra is, the 10 domains, stages 0–10, where we are today. Never work against this document.
2. **This file** — Status, Protocol Catalog, Verification table, Devnet checklist, Roadmap.
3. [`terra-core/SECURITY.md`](terra-core/SECURITY.md) — internal security audit (no external audit completed): RFC-012 Phases 0–10, A1–A3, P0/ZK/security hardening; current deployment/CI baseline and remaining mainnet items (external audit advisory, ZK ceremony pre-privacy-claims, Q-003/Q-004/Q-005/Q-032; Q-006 ratified, RFC-005 reconfirmed, Squads multisig handoff live, Q-037/Q-039 implemented).
4. [`terra-core/README.md`](terra-core/README.md) — Current Status + numbered next steps; workspace build/test commands.
5. [`terra-core/docs/architecture.md`](terra-core/docs/architecture.md) — module map, PDAs, constants, source counts.
6. [`docs/rfc-012-global-physical-digital-trust-architecture.md`](docs/rfc-012-global-physical-digital-trust-architecture.md) — Phases 0–10 done; start at §8.1 Handoff (devnet deployed; remaining browser-wallet E2E/Q-032), then §9 Migration Map and §10 PDA sketch.
7. [`docs/rfc-013-spatial-intelligence-pipeline.md`](docs/rfc-013-spatial-intelligence-pipeline.md) — spatial intelligence (Vision Stage 3): Phases A–E delivered (SpatialAsset/GeometryVersion, evidence-linked geometry, 3D models, snapshots, API mirror); hosted devnet verification pending.
8. Individual specs `docs/rfc-003`…`rfc-011` each end with a **Handoff — status & next steps** footer (implementation location, open items, when to run which tests / `make idl`).

Do not invent instruction/account/event/error counts or test totals — regenerate
from source (`rg`, `cargo test`, `make idl`) or trust the tables above (verified
2026-12-16). Prefer small incremental commits on `dev`; keep tests green before
merging to `main`.

## Branching Strategy

| Branch | Purpose | Stability |
|--------|---------|-----------|
| **`main`** | Production-ready code. Only fully reviewed, tested, and approved protocols ship here. | Stable |
| **`dev`** | Active development. New protocols, features, and experiments land here first. Merged to `main` after review. | Unstable |

---

## Protocol Catalog

One-line principle: **the blockchain records who attested to what. It never
records how to do it, and it never touches key material.**

| RFC | Protocol | On-chain module(s) | Instructions |
|-----|----------|--------------------|--------------|
| RFC-003 | Vault shard protocol (Shamir-shared encrypted recovery vaults) | `vault.rs` | create/authorize/rotate/endorse/execute/cancel/ping |
| RFC-004 | Escrow settlement (native-SOL vault, seller/buyer guards) | `escrow.rs` | create/deposit/accept/settle/cancel/dispute/expire |
| RFC-005 | Validator staking & slashing (graduated 10%/100% slash, 7-day unbonding + appeal) | `staking.rs` | pool/deposit/unbond/withdraw/report/slash/claim/distribute/dispute/dismiss |
| RFC-006 | Cross-border identity bridge (jurisdictions, ZK bindings, nullifiers) | `cross_border.rs` | register/update/bind/verify/revoke/rebind |
| RFC-007 | Dispute resolution & parcel freeze | `dispute.rs` | file/freeze/adjudicate/execute/cancel |
| RFC-008 | Parcel subdivision & amalgamation (lineage records) | `subdivision.rs` | subdivide/amalgamate/migrate-rights |
| RFC-009 | Time-bound credentials (expiry, grace, renewal, sweep) | `time_bound.rs` | renew/sweep/conditional-grant |
| RFC-010 | Guardian & Recovery Council (policy layer on Succession: ≥3 validators, ≥90-day grace, court `case_hash`, revocation) | `terra_identity` `guardianship.rs` + registry `guardian_claim` | request-court-guardianship/revoke-guardianship |
| RFC-011 | Zero-knowledge ownership proofs (zone Merkle roots, nullifier first-use; framed Groth16 `proof_data` v1) | `zk/` (mod + groth16) | register-zone/generate-root/verify-proof/invalidate |
| RFC-012 | Global physical-digital trust architecture (Phases 0–10) | design contract + Phase 1 hardening across modules | see `docs/rfc-012-…` |
| RFC-013 | Spatial intelligence pipeline (Vision Stage 3) | `spatial_asset.rs` | init-spatial-asset/append-geometry-version/verify-geometry-version |

Supporting modules: `validator_registry.rs` (validator registry, bootstrap →
peer-consensus), `quorum.rs` (unique-validator + signer dedup), `verification/*`
(claims, sessions, challenges, reputation).
Full specs live in [`docs/`](docs/) as `rfc-003…rfc-013`.

Source counts (regenerate IDL after changes): **184 instructions · 85 account
types · 170 events · 282 `TerraError` codes** in `terra_registry`; **40
instructions · 16 accounts · 35 events · 74 `IdentityError` codes** in
`terra_identity`. Both `terra-core/idl/*.json` and
`terra-web/src/idl/*.json` match source; re-run `make idl` after program edits.

---

## Architecture Overview

Three layers, organized around **ISO 19152 (LADM)** concepts:

- **On-chain (Solana/Anchor)** — `terra-core/programs/terra_registry`: parcel
  identity, claims, evidence, validator attestations, and **hashes** of
  off-chain validation. Minimal state, quorum primitives reused everywhere,
  region-scoped trust. No authority provider prerequisite.
- **Off-chain mirror (PostGIS + Axum)** — `terra-core/api`: every on-chain
  account has a mirror table (migrations `0001…0073`; hosted Supabase applied through `0071`), plus the spatial engine:
  maintained parcel centroids, geometry write-guards, `parcel_spatial_stats`
  and `zone_parcel_counts` views, `/spatial/*` radius/zone endpoints.
- **Geo engine** — `terra-core/geo-engine` (`terra-geo`): pure-Rust OSM road
  graph + Dijkstra/BFS reachability + domain-separated canonical digests
  anchored on-chain — `access_hash` (road reachability) and the `terra-geom`
  geometry digest ([`docs/canonical-geometry-digest.md`](docs/canonical-geometry-digest.md)).
- **Frontend** — `terra-web`: React 19 + Vite + CesiumJS globe + Leaflet map, pnpm,
  typed API client (`src/lib/api.ts`) covering backend routes.

```
browser ──▶ terra-web ──▶ terra-core/api ───┬─▶ PostGIS (mirror + spatial)
                                            └──▶ Solana (source of truth)
```

### Canonical Mental Model

```
                    ┌──────────────────────────────────────┐
                    │           Physical World             │
                    │  (land, boundaries, structures,      │
                    │   observations, photographs)         │
                    └──────────────┬───────────────────────┘
                                   │
                    ┌──────────────▼───────────────────────┐
                    │         Claims & Evidence            │
                    │  (anyone can create, propose,        │
                    │   dispute, or corroborate)           │
                    └──────────────┬───────────────────────┘
                                   │
                    ┌──────────────▼───────────────────────┐
                    │        Validator Network             │
                    │  (progressive levels 0-3,            │
                    │   evidence-based reputation)         │
                    └──────────────┬───────────────────────┘
                                   │
                    ┌──────────────▼───────────────────────┐
                    │       Attestations & Consensus       │
                    │  (quorum rules, stake-weighted,      │
                    │   evidence-anchored)                 │
                    └──────────────┬───────────────────────┘
                                   │
                    ┌──────────────▼───────────────────────┐
                    │     Immutable History (Solana)       │
                    │  (append-only, tamper-evident,       │
                    │   zone-scoped, timestamped)          │
                    └──────────────────────────────────────┘
```

### Validator Capability Levels

| Level | Capability | Description |
|-------|------------|-------------|
| 0 | Wallet only | Can create claims and manage their own parcels |
| 1 | Basic validator | Can attest to claims, sign transactions |
| 2 | Specialized validator | Can attest to specific claim types (survey, legal, physical) |
| 3 | High-trust validator | Can co-sign disputes, manage vault shards, adjudicate |

### Key Design Principles

1. **Anyone can claim.** No authority provider is a prerequisite for parcels to exist.
2. **Claims ≠ Facts.** The protocol verifies claims, not legal ownership.
3. **Evidence is first-class.** Physical observation is a core layer, not an afterthought.
4. **Validator reputation is evidence-based.** Driven by evidence history, not scores.
5. **Free basic participation.** Creating claims and basic validation is free; storage and expensive operations are paid.
6. **Self-correcting trust.** Random audits + triggered audits for continuous verification.
7. **Progressive decentralization.** Start with fewer validators, grow to more. Never require an authority provider.

---

## Monorepo Structure

```
terra/
├── terra-web/                        # React 19 + Vite + Cesium/Leaflet frontend (pnpm)
│   ├── src/idl/                      # terra_registry.json + terraRegistry.ts
│   └── src/lib/api.ts                # typed client for API routes
├── terra-core/                       # Rust workspace (terra-registry, terra-identity, terra-api, terra-geo)
│   ├── programs/terra_registry/src/  # lib.rs + protocol modules + verification/
│   ├── programs/terra_identity/src/  # identity, succession, guardianship
│   ├── api/src/routes/               # 38 route modules (parcels, staking, zk_proofs, spatial, …)
│   ├── api/migrations/               # 0001…0073 (PostGIS schema + mirrors; hosted through 0071)
│   ├── crates/terra-crypto/          # PQ adapters + hybrid envelope (ADR-030 candidate)
│   ├── geo-engine/                   # OSM graph + reachability (terra-geo)
│   └── zk-membership/                # Groth16 membership circuit
├── docs/                             # VISION.md (north star) + rfc-003 … rfc-013
└── .github/workflows/ci.yml          # fmt, clippy, lib/api tests (PostGIS svc), tsc
```

---

## Running Locally

Prerequisites: Rust stable, Node 22 + pnpm 10, PostgreSQL 16 + PostGIS 3,
Solana CLI (for `solana-test-validator`), `cargo-build-sbf` + platform tools
for BPF builds.

### 1. Database

Any PostgreSQL 16 with PostGIS works — a scratch instance needs no root:

```bash
export PATH=/usr/lib/postgresql/16/bin:$PATH
initdb -D /tmp/pgdata -U terra --auth=trust
pg_ctl -D /tmp/pgdata -o "-p 5433" -l /tmp/pg.log start
createdb -h localhost -p 5433 -U terra terra_dev
```

(The API auto-applies migrations on boot via `sqlx::migrate!()`.)

### 2. Backend

```bash
cd terra-core
cargo check -p terra-registry            # on-chain program (native)
cargo test -p terra-registry --lib       # 170 unit tests
cargo test -p terra-identity --lib       # 7 unit tests
cargo test -p terra-api                  # 346 API tests (DB-backed cases need DATABASE_URL)
DATABASE_URL=postgres://terra@127.0.0.1:5433/terra_dev PORT=18080 \
  cargo run -p terra-api                 # serves /api/v1 (migrations auto-applied)
```

#### Render free web service (production deploy)

| Setting | Value |
|---------|-------|
| Root directory | `terra-core` |
| Build command | `cargo build --release -p terra-api` |
| Start command | `./target/release/terra-api` |
| Health check path | `/health` |

**Do not** use `cargo run --release` as the start command — build once, then run the binary.

Set these in the Render dashboard (see `terra-core/api/.env.example`):

| Variable | Example value |
|----------|---------------|
| `DATABASE_URL` | `<your Supabase pooled URI>?sslmode=require` |
| `TERRA_RPC_URL` | `https://devnet.helius-rpc.com/?api-key=<KEY>&rebate-address=AK3LmJmQijTJbsqj1PGt1hfXtdHirhNZybhPrYeRPvs3` |
| `API_AUTHORITY_PUBKEY` | `<base58 from solana-keygen new --no-outfile>` |
| `CORS_ALLOWED_ORIGINS` | `https://terra-xyz.github.io` |
| `PORT` | `8080` |
| `TERRA_ZK_MODE` | `disabled` |

### 3. On-chain program (BPF) + integration tests

Build the BPF program (manifest parsing issue in Anchor requires direct
`cargo build-sbf`):

```bash
cd terra-core
cargo build-sbf --manifest-path programs/terra_registry/Cargo.toml
cargo build-sbf --manifest-path programs/terra_identity/Cargo.toml
# Long-form registry BPF suite (319 tests, ~7 min; needs built SBF):
cargo test -p terra-registry --test integration -- --test-threads=1
# Identity BPF suite (35 tests):
cargo test -p terra-identity --test integration
```

`SBF_OUT_DIR` is pre-configured in `.cargo/config.toml` — no environment
setup needed.

### 4. Frontend

**Prerequisites:** Node 22+ and pnpm 10; a browser with WebGL for the 3D atlas
(Leaflet fallback works without it); Phantom or another Wallet Standard wallet
for Live-mode claim writes; a Solana devnet RPC endpoint. Postgres 16 + PostGIS 3
is only needed for the off-chain API, not for reading/writing claims on devnet.

**The four values a new contributor must set:**

| Value | Where | Example / default |
|-------|-------|-------------------|
| RPC URL | `terra-web/.env.local` → `VITE_TERRA_RPC_URL` | `https://api.devnet.solana.com` |
| Database URL | shell/API env → `DATABASE_URL` | `postgres://terra@127.0.0.1:5433/terra_dev` |
| API base | `terra-web/.env.local` → `VITE_API_BASE` | `http://localhost:8080/api/v1` |
| Program id | `terra-web/.env.local` → `VITE_TERRA_PROGRAM_ID` (or built-in default) | `GaEDbktvpZ3qiqp4PmFgHwDSa6JsFfVjXFqNb2nTbage` |

Optional claims-board public evidence storage: `VITE_IPFS_API_URL` (Kubo-compatible
`/api/v0/add`), `VITE_IPFS_GATEWAY`, `VITE_ARWEAVE_UPLOAD_URL` or
`VITE_EVIDENCE_UPLOAD_URL`. Without one, uploads are explicitly marked as local
browser previews rather than IPFS/Arweave.

```bash
cp terra-web/.env.example terra-web/.env.local   # edit the four values above
cd terra-web
pnpm install --frozen-lockfile
pnpm exec tsc -b        # type check
pnpm lint               # ESLint CI gate
pnpm test               # unit tests (vitest, 181 pass)
pnpm build:check        # bundle budget + SPA fallback (v0.1.0)
pnpm dev                # open http://localhost:5173/claims or /parcel/<claim-address>
```

For the complete local stack in two more shells:

```bash
# API (migrations auto-apply)
cd terra-core
DATABASE_URL=postgres://terra@127.0.0.1:5433/terra_dev PORT=8080 \
  cargo run -p terra-api

# API-backed live/demo gates
cargo test -p terra-registry --lib  # 170 unit tests
cargo test -p terra-api             # 346 tests (DB-backed cases need DATABASE_URL)
```

The new public read page `http://localhost:5173/parcel/<claim-address>` needs
no wallet. The wallet-gated `/claims` page needs Phantom (or the development-only
`VITE_TERRA_E2E_SECRET_KEY` test signer); a fresh keypair shows empty `My
claims` and `Validator queue` views.

**One-command P0 claims E2E** (fresh 3 keypairs: owner + 2 validators; creates a
claim, hashes/anchors one evidence item, proves owner self-review rejection and
2-approval quorum, prints addresses/signatures/Explorer links; never prints
secret keys):

```bash
cd terra-core
npm install --no-audit --no-fund             # only once; installs ts-node + Anchor client
TERRA_RPC_URL=https://api.devnet.solana.com \
TERRA_PAYER_KEYPAIR=/path/to/funded-devnet-keypair.json \
  ./scripts/claims-e2e.sh
# or: make claims-e2e
```

The payer funds the generated owner/validators (~0.45 SOL total on devnet).
Set `IPFS_API_URL` to a Kubo-compatible `/api/v0/add` endpoint to upload the
evidence bytes to IPFS; without it the script prints an explicit local-preview
notice. The script requires Node 22+ (`fetch`/`FormData`) and the deployed
`terra_registry` program. On devnet deployment, use Agave CLI **4.5.0** (older
3.1.x CLIs reject the SBPFv3 deploy feature check) plus standalone
`cargo-build-sbf` 4.6.0 / platform-tools 1.58.

**Personhood / MHE E2E** (scoped nullifier `[nullifier, domain, scope, N]`,
issuer lifecycle, timelocked governance/parameters, MHE actions; funded admin
keypair required; also `make personhood-e2e`):

```bash
cd terra-core
TERRA_RPC_URL=https://api.devnet.solana.com \
TERRA_ADMIN_KEYPAIR=/path/to/funded-devnet-keypair.json \
  ./scripts/personhood-e2e.sh
```

---

## Verification

| Layer | How | Status |
|-------|-----|--------|
| Unit (on-chain guards/constants) | `cargo test -p terra-registry --lib` | 172/172 |
| Unit (identity helpers) | `cargo test -p terra-identity --lib` | 8/8 (re-run 2026-12-17) |
| RFC-012 structural | `cargo test -p terra-registry --test rfc012_structure` | 21/21 |
| Identity BPF | `cargo test -p terra-identity --test integration` | 38/38 locally (2026-12-18: adds wallet-binding lifecycle/authority/staleness; prior Rev.B CI baseline 35/35) |
| Registry BPF (long-form) | `cargo test -p terra-registry --test integration -- --test-threads=1` | 319 tests locally 2026-12-18 against fresh SBPFv3 `.so` (adds 3 `route_task_discovered` tests; prior CI baseline 316) |
| Unit (API validation logic) | `cargo test -p terra-api` | 366/366 with `DATABASE_URL` locally against throwaway Postgres 16 with migrations `0001`–`0073` (serial); prior CI baseline 356/356 for `ec1c022` |
| Geo engine pure logic | `cargo test -p terra-geo` | 46/46 (+1 ignored) |
| ZK membership crate | `cargo test -p terra-zk-membership` | 6/6 |
| Crypto (ADR-030 candidate) | `cargo test -p terra-crypto` | 37 lib + 6 ACVP (+1 ignored) |
| Migrations on real PostGIS 16 | CI service + local scratch instance | 72/72 apply locally (including `0072_identity_wallet_bindings.sql`; hosted Supabase remains at 0071) |
| Frontend types + tests | `pnpm exec tsc -b` + `pnpm lint` + `pnpm test` | clean / 232 pass (31 files; bundle 1990.7 KB gz total) |
| Bundle budget | `pnpm build:check` | PASS (entry 339.1 KB gz, initial 346.5 KB gz, lazy Cesium 1002.0 KB gz, total 1990.7 KB gz) |
| Lints | `cargo fmt --check`, `cargo clippy -- -D warnings` | clean (Rust 1.100.1) |

### Devnet checklist

- [x] Permanent `SBF_OUT_DIR` config for integration tests (`.cargo/config.toml`)
- [x] Build pipeline uses `cargo build-sbf --arch v3` (SBPFv3 required by devnet SIMD-0500)
- [x] Phase 0 — RFC-012 architecture contract + structural tests
- [x] Phase 1 — security hardening (unique validator sets, endorsement action binding, ownership checks, admin constraints)
- [x] Localnet lifecycle E2E (Surfpool) — `./scripts/run-localnet-e2e.sh`; CI run `49676568589` green
- [x] Devnet deployer funded and both programs deployed, then upgraded to SBPFv3 (2026-12-15): deployer `AK3LmJmQijTJbsqj1PGt1hfXtdHirhNZybhPrYeRPvs3` holds devnet SOL; registry `GaEDbkt...`, identity `HyjpaH...`; dumps match local `.so`; Sprint 086 registry upgrade (slot `533617474`) adds ClaimReview + owner guard, sha256 `c12e01bc86668eb1…` matches local `.so`; Sprint 087 upgrade (slot `533679132`) adds claim EvidenceManifest/EvidenceArtifact dual-write, sha256 `c67c0cca76bb0f5d…` matches local `.so`; Sprint 088 identity upgrade (slot `533690899`) adds personhood issuer allowlist/nullifier credentials, sha256 `78bef2bbf846048b…` matches local `.so`; Sprint 089 Rev. B identity upgrade (slot `534097876`) adds scoped nullifiers/attestations, permissionless issuer lifecycle, MHE edges, timelocked admin + bounded parameters, sha256 `9bea08f089c844f4…` matches local `.so` (deploy tx `dRX2brE9…`), PersonhoodParameters initialized
- [x] `terra_identity` deploy keypair rotated earlier to `HyjpaHY9…`; canonical keypairs backed up in `terra-core/deploy-backup/`; `deploy.sh` verifies keypairs against `declare_id!`
- [x] Managed PostGIS (Supabase `qgtstweelyankeqftepx`, migrations through **0071**; hosted personhood/MHE mirror verified with 26 devnet accounts)
- [x] Hosted API on Render — `https://terra-gscx.onrender.com` verified `/health` 200 DB up, `/mirror/audit` 15 tables, worker routes 401, hosted smoke **14/14**
- [x] Frontend on GitHub Pages — `https://terra-xyz.github.io/terra/` verified with hosted API + devnet RPC + synced IDLs; Live/Demo data switch shipped (Sprint 082)
- [ ] Browser-wallet "stranger on devnet" MVP E2E verified from the live site with Phantom (register parcel, upload evidence, pay verification, quorum/proof export, dispute)
- [ ] Hosted provisioning (Q-032): OSM graph (`osm_loaded:true`), `VRF_ORACLE_PUBKEY`, durable evidence storage, always-on maintenance/indexer + monitor, second authority key
- [ ] Rotate exposed Helius RPC key (R-034)
- [ ] Withdraw-after-7d-unbonding executed against real clock time
- [ ] ZK trusted-setup ceremony + external circuit audit (Q-009); dev keys are not production
- [ ] Governance decision on RFC-005 staking before mainnet

---

## Roadmap
## Roadmap

The stage map (0–10) and long-term direction live in
[`docs/VISION.md`](docs/VISION.md); this is the repository-level checklist.

**Proven through 2026-09-26:**

- [x] Architecture research — LADM, comparable repos, data-source legal review
- [x] Country-agnostic core model (Parcel / Rights / Owner / infra flags)
- [x] Phase 1 — parcel registry, transfers, rights, Cesium globe
- [x] Phase 2 — PostGIS fusion, OSM ingestion, geo-engine
- [x] Phase 3 — road-access validation + on-chain digest anchor
- [x] Phase 4 — attestations, Identity, Succession, rotation, forfeiture
- [x] RFC-003…RFC-011 protocol suite (vault, escrow, staking, cross-border, disputes, subdivision, time-bound)
- [x] RFC-010 guardianship + RFC-011 ZK proofs + PostGIS spatial architecture
- [x] Full verification (BPF execution, live-DB smoke, contract cross-checks)
- [x] RFC-012 Phase 0 — architecture contract + structural tests
- [x] RFC-012 Phase 1 — security hardening (unique validator sets, endorsement binding, ownership checks, admin constraints)
- [x] Tier A1–A3 — security residuals, IDL regen, test/CI baseline (2026-09-24)
- [x] RFC-012 Phase 2 — generalized validator PDAs (2026-09-24): profile/presence/availability/capability/relationship-edge, IDL 128/49/115/169
- [x] RFC-012 Phase 3 — verification tasks (2026-09-24): VerificationTask/TaskRequirement/TaskAssignment PDAs + 6 instructions, IDL 134/52/120/182
- [x] RFC-012 Phase 4 — multi-source observations (2026-09-24): canonical `Observation` PDA + `submit_observation`, IDL 135/53/121/184
- [x] RFC-012 Phase 5 — evidence provenance (2026-09-24): EvidenceManifest/EvidenceArtifact PDAs + submit_evidence_manifest/add_evidence_artifact, IDL 137/55/123/187
- [x] RFC-012 Phase 6 — dynamic routing (2026-09-24): routing.rs multi-factor eligibility + route_task + TaskRouted, errors 6187–6190, IDL 138/55/124/191
- [x] RFC-012 Phase 7 — reputation governance (2026-09-24): fraud_governance.rs fraud report → random committee → capability demotion (no jail) → appeal → rehab; errors 6191–6205, IDL 147/59/133/206
- [x] RFC-012 Phase 8 — economic/resource layer (2026-09-24): task_economics.rs quote → task escrow → reward + coverage subsidy → refund; FeePolicy/CoverageIncentive/ResourceQuote/TaskEscrow/RewardAllocation PDAs; errors 6206–6219, IDL 153/64/139/220
- [x] RFC-012 legacy sweep — removed legacy account/instruction surface, IDL 146/62/134/220 (2026-09-25)
- [x] B6 program-boundary split — `terra_identity` program isolation, IDL 147/62/135/220 (2026-09-25)
- [x] P0-2 removal-endorsement path — `endorse_validator_removal`, IDL **148/62/135/220** (2026-09-25)
- [x] Frontend investor demo — `/progress` page, hand-rolled utility CSS, vision/architecture/scenarios sections (2026-09-25; **page removed 2026-09-30** — superseded by `/lab` + `/transactions`, content folded into this README)
- [x] Frontend resilience — graceful WebGL failure + automatic **2D Leaflet fallback** (zero new deps, 2026-09-25)
- [x] RFC-012 Phase 9 — physical infrastructure (2026-09-26): device_identity.rs `DeviceIdentity` PDA + register/update/rotate/status/calibration/verify; errors 6220–6224, IDL **154/63/141/225**
- [x] RFC-012 Phase 10 — cross-border + privacy (2026-09-28): `ValidatorProfile.jurisdiction` + `set_validator_jurisdiction`; `CrossBorderBinding` PDA (dual-authority treaty sign, ACTIVE/SUSPENDED/REVOKED); `CrossBorderSpanRecord` (permissionless auditable span); `route_task` jurisdiction gate (trailing binding slot in stride); errors 6225–6230, IDL **158/65/145/231**
- [x] Vision Stage 3 Phase A — spatial intelligence foundations (2026-09-28): `spatial_asset.rs` `SpatialAsset` + `GeometryVersion` PDAs; `init_spatial_asset` / `append_geometry_version` / `verify_geometry_version`; errors 6231–6236; RFC-013 written; IDL **161/67/148/237**
- [x] Frontend demo layer (2026-09-29): `/lab` interactive experiments (geometry vault with live `sha256` digits + borsh byte inspector mirroring the on-chain layout, verification pipeline lifecycle with authentic event log & error codes, cross-border gate), offline demo-data globe (wallet-less, API-less), local demo parcel registration, responsive/mobile layout fixes
- [x] **P0 audit (2026-09-29/30)** — P0-TEST-01 RRR E2E TS tests (`make test-ts`); P0-INVARIANTS; P0-REMAINING remaining-accounts audit with findings **F1–F8 all fixed** (`docs/remaining-accounts-matrix.md`, incl. full UncheckedAccount census); P0-ZK real Ed25519 precompile verification (RFC-011 status updated); registry bindings F3/F4/F5; suites green: registry BPF 302, registry lib 131, identity 6+23, rfc012 21, api 68, geo 4; tooling: `make ci` (CI mirror), `make prune` (disk), stale-`.so` guards, `deploy.sh` keypair verification
- [x] Frontend transactions explorer (2026-09-30): `/transactions` simulated chain feed (base58 signatures, accounts, Anchor-style logs, exact error codes), broadcast composer with failure injection, toasts, **land-version timeline** (anchored → verified states with per-version WebGL-free SVG isometric 3D skeletons), wallet-signed txs marked `LIVE` with devnet status + Solana Explorer link, realtime validator-API/devnet pills; **WebGL-free 3D land skeleton** added to `/lab` Geometry Vault; `/progress` page removed
- [x] **P0-ZK-01 framed Groth16 verification (2026-10-01)** — `proof_data` is now the mandatory 901-byte frame of RFC-011 §6.3.1 (`TG16` magic + version + Ed25519 statement signature + 576-byte hash-pinned VK + 256-byte Groth16 proof); on-chain pairing via `solana-bn254`/`alt_bn128` syscalls (public input `SHA-256(statement) mod r`, ≈99k CU full verify); `update_verification_key_hash` pin required before any proof; all proof-layer failures → `InvalidProofData` (6087), guard error codes preserved; new test `zk_groth16_verification_rejections` + framed happy path; test harness `send_tx` kills banks signature-dedup phantom results (root cause of previously flaky double-vote/replay negatives); suites green: registry BPF 303, registry lib 136, identity 6+23, rfc012 21, api 68, geo 4; IDL re-synced **161/67/148/237** (doc-comment only)
- [x] **Vision Stage 3 Phase B — evidence-linked geometry (2026-10-01)** — RFC-013 §7 row B: `append_geometry_version_from_evidence` (version anchored to an `EvidenceManifest`, task open + non-empty guards, self-derived PDA seeds), `elevation_source` enum with 5 provenance invariants (NONE ⇔ flat D2, NONE ⇒ zero envelope, envelope ⊆ asset box), validator-quorum verification (`attestors`[8] / `attest_count` / `required` snapshotted from global `QuorumConfig (0,[0,0])`, fallback 2; `GeometryVersionAttested` event per attest), errors 6237–6240; +1 ix, +1 event; tests: spatial_asset 11 unit, `stage3_evidence_linked_geometry` + `stage3_geometry_quorum_config` new, quorum flow in verification test, 4 elevation guard cases in lifecycle — suites green: registry BPF **305**, registry lib **142**, identity 6+23, rfc012 21, api 68, geo 4; IDL re-synced **162/67/149/241**; identity test harness `process`/`process_with` adopted the `send_tx` signature-dedup fix (killed a latent duplicate-endorsement flake)

- [x] **Groth16 ownership-proof flow + Track A audit (2026-10-03)** — framed Groth16 proofs wired end-to-end: `ZkPanel` live/dev proving via API `zk/status` + dev prover (fail-closed when disabled, production mode never proves), fixed-width purpose statement + 248-bit public input cross-checked program↔circuit (`ownership_statement_matches_groth16_circuit_encoding`), API verifies with VK frame+hash pinning and `FOR UPDATE` root lookup; identity binding creation now requires owner-wallet signature; demo discipline audited (local demo labelled local, console writes gated by `APPLY`/`EXECUTE`, no demo-as-chain anywhere); fixes: duplicate migration renamed `0027_zk_verification_key_pinning`, api test `AppState` compile (`zk: None`), `build.sh` emits the real `@coral-xyz/anchor` import; suites green: registry BPF **305**, registry lib **143**, identity **6+23**, rfc012 21, api **86**, geo 4, zk-membership **5**, `make ci` clean; `dev` pushed

- [x] **Terra demonstration engine — Sprints 1–4 (2026-10-04)** — `/demo` evolved into the flagship narrative layer instead of a new page: a 9-stage protocol state machine (`protocolStages.ts`) derived from the scenario event stream drives an animated pipeline, validator-network SVG (routed → reviewing → attested, honest counts, `SIMULATION` labelled), a plain-language human timeline, an `EVENTS ⇄ VISUALIZATION` toggle over the same events, and a stage-synced spatial-state badge + pulse on the scene map; all 8 scenarios verified headless (API + local engines), 0 console errors; `tsc`/`eslint`/`vite build` clean

- [x] **Atlas progressive zoom — Sprint 5 (2026-10-05)** — `/atlas` gained an 8-level LOD ladder (Planet → Country → Region → City → Neighborhood → Parcel → Asset → Evidence) driven by Cesium camera height (Leaflet zoom on the 2D fallback); each rung names what the zoom reveals, and disclosure is real: parcel name labels appear only from LOD 4 inward; verified headless (default LOD 4 → zoom-in LOD 5 → zoom-out LOD 1, 0 console errors); `tsc`/`eslint`/`vite build` clean

- [x] **Always-on narration — Sprint 6 (2026-10-05)** — the plain-English "what is happening" sentence is no longer trapped in the VISUALIZATION tab: a stage-coloured `NarrationBar` (headline + human copy + STEP n/N + raw event kind, `role="status"`) sits under the scene-map header for every view and under the timeline header while in EVENTS; VIZ keeps its inline caption (no duplication); verified headless across tab switches with live playback updates, 0 console errors; `tsc`/`eslint`/`vite build` clean

**Next (in order):**

- [ ] Hosted provisioning (Q-032) and browser-wallet E2E on the live devnet deployment
- [ ] Mainnet readiness: pinned 30-day soak close (2027-01-20), real-clock RFC-005 dry-run, Q-032 provisioning, Q-009 pre-privacy-claims ceremony, advisory audits (not code gates); RFC-005 reconfirm done, Squads 2-of-3 authority done, Q-006 ratified
- [ ] Product layers — Vision Stage 3 Phases C–E are deployed in code; remaining work is live-cluster verification, regional expansion and vision Stages 5–10

---

## Contributing

Open-source and community-governed as it grows. Contribution guidelines and
governance will be published past the devnet pilot.

## License

Source code is licensed under the [Apache License 2.0](LICENSE). See
[TRADEMARKS.md](TRADEMARKS.md) for the name/logo policy — the code license
does not cover the marks.

Data licenses are separate from the code license: OpenStreetMap data is
© OpenStreetMap contributors (ODL/ODbL), Esri basemap tiles are subject to
Esri's terms, Cesium ion assets are subject to ion's terms, and evidence
files uploaded by users remain the property of their uploaders.

## Disclaimer

Terra is technical infrastructure for creating and verifying claims about land.
It is not a legal registry and does not itself confer legal title. Ownership
remains governed by applicable national law; Terra makes locally-recognized
rights more verifiable, portable, and fraud-resistant.
