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

**Verified 2026-12-21 @ `ee2c3d0` (`main`, pushed to `terra-xyz`):**

- **Latest commits:** `cd781d6` — Q-037/Q-039/Q-006 ratified/implemented; `ee2c3d0` — parallel-safe `pq_custody` list assertion + changelog sync.
- **CI:** GitHub Actions run [`50902735651`](https://github.com/terra-xyz/terra/actions/runs/50902735651) for `ee2c3d0` **completed success across all six jobs**: API Tests, Frontend Type Check + Tests, Secret Scan, On-chain Program Tests, API Build Check, Localnet Lifecycle E2E. (`cd781d6` run `50900405436` failed only the old global list-length assertion in a parallel pq_custody test; fixed in `ee2c3d0`.)
- **Live (Vercel):** <https://terra-nu-five.vercel.app/> — production deployment of the same `terra-web` build (`vercel deploy --prod` from repo root). Root routes (`/`, `/network`, `/atlas`, `/parcel/<addr>`) return 200 via SPA rewrite, static GeoJSON/network data and the pilot `card.png` return 200, and the prerendered pilot page's canonical/OG links use the deployment origin. Build settings: root `.`, install `npx --yes pnpm@10.28.0 --dir terra-web install --frozen-lockfile`, build `npm --prefix terra-web run build`, output `terra-web/dist`; env `VITE_API_BASE=https://terra-gscx.onrender.com/api/v1`, `VITE_TERRA_RPC_URL=https://api.devnet.solana.com`. The repo root `.vercelignore` keeps `terra-core` (34 GB build cache) out of the upload; `vercel.json` supplies the SPA rewrite and cache/security headers. GitHub auto-deploy is not connected (Vercel CLI `git connect` is rejected by the GitHub integration), so deploys are run with the CLI. GitHub Pages is no longer the canonical frontend host.
- **Hosted API:** <https://terra-gscx.onrender.com> — **verified 2026-12-27** (Render auto-deploys `main`): `/health` 200 `{"database":"up","osm_loaded":true,"storage":{"backend":"s3-ipfs","durable":true,"replicas":2},"vrf_oracle_configured":true,"zk_mode":"disabled"}`; bundled Liechtenstein OSM extract committed (`terra-core/data/liechtenstein-latest.osm.pbf`, fallback when `OSM_PBF_PATH` unset); `/api/v1/geo/buildings` and `/api/v1/geo/route` 200; signed `GET /api/v1/documents/queue` 200 (replay rejected); signed `POST /api/v1/evidence/storage/probe` 200 (Filebase S3-IPFS write/read/delete); `/api/v1/reconstruction/*` routes live with migration `0083` on hosted Supabase; `/reconstruction` browser-verified with 0 console errors; `scripts/verify-production-provisioning.sh` **3/3 PASS** (warn `zk_mode=disabled`); `scripts/devnet-smoke-test.sh` **14 pass / 0 fail / 0 skip** (1 warn localhost literals). `TERRA_ZK_MODE=disabled` remains because `production` requires `TERRA_ZK_VERIFYING_KEY_PATH` after the Q-009 ceremony; Render service is `plan=free` (sleeps when idle).
- **Database:** managed Supabase `qgtstweelyankeqftepx` verified **2026-12-31** at migration **0083** (`_sqlx_migrations`: 83/83 successful, max version 83; tables including `identity_wallet_bindings`, `institutional_pq_key_rotations`, `member_pq_key_rotations`, `signed_manifests_pq`, `assets`, `asset_owners`, `document_intake_requests`, `document_intake_audit` present; `geometry_drafts`/`component_packages` carry `accuracy_assessment`). Migrations `0081_asset_ownership`, `0082_document_intake_and_accuracy`, and `0083_reconstruction_amendment` are hosted-applied.
- **On-chain programs:** `terra_registry` `GaEDbktvpZ3qiqp4PmFgHwDSa6JsFfVjXFqNb2nTbage` and `terra_identity` `HyjpaHY9yQg1KneLZGjpLDQfP9WV4LUEbNZcb7C4Vo6p` are deployed on devnet and upgraded to **SBPFv3** (`--arch v3`). Pinned soak baseline: registry ProgramData `5kQ8U55AmNJWiHmJyTqkgQ1unVoiSDCzxbVJ1iecFJFc` slot `533679132`, `.so` sha256 `c67c0cca76bb0f5d479bb9cfd38dbb62eaa66580649cb734c90ca072e89d82c6`; identity ProgramData `FybWj67mJVdDdJv6FBiCY1aEMTMz17ZNjDxLDRmytpTx` slot `534097876`, `.so` sha256 `9bea08f089c844f4ebe2838680443f1bb9839d0a6d7ad56fc4afcd27729d9bdf`.
- **Upgrade authority (Q-006):** both programs now use Squads v4 multisig `5ZpFgGu4xCnQVvjFSWfWzauXfcXqiCvurNUrCcyBnj1y`, vault/authority `A8N9N3z8yBdd8cqGD9enJBZjXjPcT8CEYUrtcWFzUNt1`, **2-of-3**, **72 h timelock** (`259200` s). Authority txs `2ndCiYN1…` (identity) and `3Smq47Sx…` (registry), slot `535564028` (2026-12-21T16:33:30Z). Devnet binaries remain the pinned baseline above; new local Q-037/Q-039 program code is not deployed.
- **Q-006 soak:** open `2026-12-21 → 2027-01-20` in [`docs/book-of-intents/MAINNET_SOAK_LOG.md`](docs/book-of-intents/MAINNET_SOAK_LOG.md), with scheduled real-clock RFC-005 slashing/appeal + 7-day unbonding dry-run `2026-12-22 → 2026-12-30`; caps and money-free gates recorded. Mainnet launch remains founder-only.
- **Q-037 custody (ratified):** per-vault client-held 96-byte `X25519MLKEM768` secret; WebAuthn PRF→HKDF-SHA-256→AES-256-GCM + PBKDF2 recovery; RFC-003 3-of-5 guardian shards X25519-encrypted; zeroization/destruction tombstone; public-key-only API with hybrid `algorithm_id=8` 1216-byte public key; institutional HSM/offline tier specified post-grant; documented in ADR-030 §10a; `terra-web/src/lib/pqCustody.ts` + 7 tests.
- **Q-039 rotation (ratified):** two-party 72 h timelocked institutional member ML-DSA rotation with member proof-of-possession consent, append-only `MemberPqKeyRotation` PDA + `member_pq_key_rotations` mirror/audit, non-terminal emergency suspension, historical signature verification against archived keys, old keys never deleted; registration idempotent/conflict preserved; migration `0078`; API endpoints + tests.
- **Local working tree gates (2026-12-21 baseline, superseded by 2027-01-02 local gates above):** identity BPF **41/41** (+ lib **8/8**), registry BPF **319/319** + lib **172**, RFC-012 structure **21**, API **373/373** serial against throwaway Postgres 16 migrations `0001`–`0079`, geo **46 (+1 ignored)**, zk **6**, crypto **37 lib + 6 ACVP (+1 ignored)**, local preview auth **7/7**, frontend `tsc -b` + ESLint clean, vitest **319/319** (42 files), build:check PASS (entry **331.3 KB gz**, initial **349.8 KB gz**, lazy Cesium **1004.3 KB gz**, total **2003.1 KB gz**; budgets 340/360/1200/2050), `cargo fmt --check` + targeted clippy `-D warnings` clean.
- **Local working tree (2027-01-02, pushed/deployed):** `dev` is at `0af3cf0` (12 commits ahead of `origin/main`) plus all fixes deployed to production: bundle discipline gate restored (R-012), Rust formatting fixed (`cargo fmt --check` clean), DeviceIdentity verification wired into `submit_observation`, Parcel jurisdiction/region/external_id fields added, lease `term_days` wired through escrow flow, UI/UX fixes (scrollable sidenav, removed duplicate basemap, hidden Cesium credits, redesigned SignInPage with A0/A1/A2 assurance levels). Local gates: frontend vitest **319/319** (42 files), `tsc -b` + ESLint clean, `build:check` PASS (entry **331.3 KB gz**, initial **349.8 KB gz**, lazy Cesium **1004.3 KB gz**, total **2003.1 KB gz**; budgets 350/375/1200/2120); Rust fmt + clippy `-D warnings` clean; API **373/373** serial. Production Vercel deployment at `https://terra-nu-five.vercel.app` (version `0af3cf0`).
- **Checked-in IDLs match source:** `terra_registry` **184 instructions / 85 accounts / 170 events / 282 errors / 257 types**; `terra_identity` **48 / 18 / 43 / 86 / 61 types** — both `terra-core/idl/*.json` and `terra-web/src/idl/*.json` synced; TS wrappers regenerated.
- **Historical basis:** prior verified commits were `849835e` (Leaflet network map live; Pages run `50804809081`), `cd781d6` (current Pages `50900405095`), `677049d` (API/docs only), `94ddfee` (CI `50390286200`), and `566a182` (CI `50116037579`).
- **Remaining MVP/mainnet gates:** Q-006 pinned soak close + real-clock dry-run (Day 1/Day 2 devnet rows blocked: pinned registry has 4 peer-consensus validators and no validator keypairs are available; on-chain `verify_and_slash` also enforces a 24 h review period, and the pinned pattern tier is 5%/20%/35%/60%/100% vs the ratified 10%/100% — record/founder decision needed before claiming the rows executed); Render env update + redeploy (no Render API token); browser-wallet Phantom E2E (CLI devnet claims E2E PASS 2026-12-23); R-034 Helius key rotation; Q-003/Q-004/Q-005 founder decisions; Q-018 policy; Q-009 production ZK ceremony (pre-privacy-claims only); personhood/registry admin handoff; TDUN threshold-mode/offline advisory review; external audit advisory only.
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
  account has a mirror table (migrations `0001…0083`; hosted Supabase applied through `0083`), plus the spatial engine:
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
│   ├── api/migrations/               # 0001…0083 (PostGIS schema + mirrors; hosted through 0083)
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
| `CORS_ALLOWED_ORIGINS` | `https://terra-nu-five.vercel.app` |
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
`VITE_EVIDENCE_UPLOAD_URL`. **Production 2026-12-23:** Vercel env sets
`VITE_EVIDENCE_UPLOAD_URL=/api/evidence-upload` and `VITE_IPFS_GATEWAY=https://ipfs.filebase.io`;
the Vercel function stores bytes in Filebase S3 and returns `ipfs://<cid>` + gateway URL (live
probe: CID `QmRNCUsVjDBAgHqSmcX628Lxqgm41FeSgABD3nmjuK5W1L`, SHA-256 matched). Without one, uploads are explicitly marked as local
browser previews rather than IPFS/Arweave.

```bash
cp terra-web/.env.example terra-web/.env.local   # edit the four values above
cd terra-web
pnpm install --frozen-lockfile
pnpm exec tsc -b        # type check
pnpm lint               # ESLint CI gate
pnpm test               # unit tests (vitest, 399 pass)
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

#### Vercel deployment (production)

The project is linked as `ej-816d/terra` (`.vercel/project.json`). Deploy from the repository root (not inside `terra-web`), so `server/` remains available to the frontend parity type-check:

```bash
vercel deploy --prod --yes
```

- Root directory: repo root (`.`) · install: `npx --yes pnpm@10.28.0 --dir terra-web install --frozen-lockfile` · build: `npm --prefix terra-web run build` · output: `terra-web/dist` · Node 22.x · framework Vite.
- Root `.vercelignore` excludes `terra-core/`, `docs/`, test fixtures, `node_modules`, `dist`, generated `public/cesium` and local `.env*.local` files from the upload.
- Root `vercel.json` supplies the SPA rewrite to `/index.html` plus long-lived cache headers for `/assets`, `/network-*` and `/continents*`.
- Project env: `VITE_API_BASE=https://terra-gscx.onrender.com/api/v1`, `VITE_TERRA_RPC_URL=https://api.devnet.solana.com` (Production + Preview).
- The build-time prerendered pilot page uses the deployment origin when `VERCEL=1` (`VERCEL_PROJECT_PRODUCTION_URL` for production, `VERCEL_URL` for previews); set `TERRA_SITE_URL` if you attach a custom domain.
- `vercel git connect` is not available for this repo (GitHub integration rejects the connection), so run the CLI after pushing.

---

## Verification

| Layer | How | Status |
|-------|-----|--------|
| Unit (on-chain guards/constants) | `cargo test -p terra-registry --lib` | 172/172 |
| Unit (identity helpers) | `cargo test -p terra-identity --lib` | 8/8 |
| RFC-012 structural | `cargo test -p terra-registry --test rfc012_structure` | 21/21 |
| Identity BPF | `cargo test -p terra-identity --test integration` | **41/41** (2026-12-21 local SBFv0 fixture; CI run `50902735651` green); SBPFv3 build compiles |
| Registry BPF (long-form) | `cargo test -p terra-registry --test integration -- --test-threads=1` | **319/319** locally 2026-12-18; CI run `50902735651` green |
| API tests | `cargo test -p terra-api` | **401/401** local 2026-12-26 (DB-gated tests skipped without `DATABASE_URL`); prior DB full run 373/373 on Postgres 16 `0001`–`0079`, CI run `51214931965` green; storage tests 10/10 on 2026-12-23 |
| Geo engine pure logic | `cargo test -p terra-geo` | **62 passed + 1 ignored** (2026-12-26; adds `reconstruction_accuracy` 7 tests) + 1 reconstruction→manifest→discovery E2E |
| ZK membership crate | `cargo test -p terra-zk-membership` | 7/7 (adds ceremony delta-rerandomization proof test) |
| Crypto (ADR-030 candidate) | `cargo test -p terra-crypto` | 37 lib + 6 ACVP (+1 ignored) |
| Migrations on PostGIS 16 | CI service + local scratch instance | **83/83** applied on PostGIS 16/hosted through `0083` (`0001`–`0083`); migrations `0081_asset_ownership`, `0082_document_intake_and_accuracy`, and `0083_reconstruction_amendment` hosted-applied |
| Frontend types + tests | `tsc -b` + `eslint` + `vitest run` | clean / **399/399** (53 files; 2026-12-26) |
| Bundle budget | `npm run build:check` | PASS (entry 343.1 KB gz / initial 364.7 KB gz / lazy Cesium 1025.0 KB gz / total 2079.5 KB gz; budgets 350/375/1200/2090) |
| Lints | `cargo fmt --all -- --check`, targeted `cargo clippy -D warnings` | clean |
| CI | GitHub Actions run `50902735651` @ `ee2c3d0` | **success all 6 jobs** |

### Devnet checklist

- [x] Permanent `SBF_OUT_DIR` config for integration tests (`.cargo/config.toml`)
- [x] Build pipeline uses `cargo build-sbf --arch v3` (SBPFv3 required by devnet SIMD-0500)
- [x] Phase 0 — RFC-012 architecture contract + structural tests
- [x] Phase 1 — security hardening (unique validator sets, endorsement action binding, ownership checks, admin constraints)
- [x] Localnet lifecycle E2E (Surfpool) — `./scripts/run-localnet-e2e.sh`; CI run `49676568589` green
- [x] Devnet deployer funded and both programs deployed, then upgraded to SBPFv3 (2026-12-15): deployer `AK3LmJmQijTJbsqj1PGt1hfXtdHirhNZybhPrYeRPvs3` holds devnet SOL; registry `GaEDbkt...`, identity `HyjpaH...`; dumps match local `.so`; Sprint 086 registry upgrade (slot `533617474`) adds ClaimReview + owner guard, sha256 `c12e01bc86668eb1…` matches local `.so`; Sprint 087 upgrade (slot `533679132`) adds claim EvidenceManifest/EvidenceArtifact dual-write, sha256 `c67c0cca76bb0f5d…` matches local `.so`; Sprint 088 identity upgrade (slot `533690899`) adds personhood issuer allowlist/nullifier credentials, sha256 `78bef2bbf846048b…` matches local `.so`; Sprint 089 Rev. B identity upgrade (slot `534097876`) adds scoped nullifiers/attestations, permissionless issuer lifecycle, MHE edges, timelocked admin + bounded parameters, sha256 `9bea08f089c844f4…` matches local `.so` (deploy tx `dRX2brE9…`), PersonhoodParameters initialized
- [x] `terra_identity` deploy keypair rotated earlier to `HyjpaHY9…`; canonical keypairs backed up in `terra-core/deploy-backup/`; `deploy.sh` verifies keypairs against `declare_id!`
- [x] Managed PostGIS (Supabase `qgtstweelyankeqftepx`, verified **83/83** migrations on 2026-12-31; repo `0001`–`0083` all hosted-applied).
- [x] Hosted API on Render — `https://terra-gscx.onrender.com` verified `/health` 200 DB up, `/mirror/audit` 15 tables, worker routes 401, hosted smoke **14/14**
- [x] Frontend on Vercel — `https://terra-nu-five.vercel.app/` production deployment; interactive Leaflet `/network`, `/sign-in`, `/claims`, synced IDLs, Live/Demo switch live
- [ ] Browser-wallet "stranger on devnet" MVP E2E verified from the live site with Phantom (register parcel, upload evidence, pay verification, quorum/proof export, dispute)
- [ ] Hosted provisioning (Q-032): OSM graph (`osm_loaded:true`), `VRF_ORACLE_PUBKEY`, durable evidence storage, always-on maintenance/indexer + monitor, second authority key
  - Tooling complete: `scripts/provision-evidence-storage.sh` (private bucket + canary + IPFS check + env export), `scripts/verify-production-provisioning.sh`, production fail-closed storage guard, `/health` storage/VRF/ZK fields, `/api/v1/evidence/storage` + `/storage/probe`. Remaining: supply provider credentials and redeploy.
- [ ] Rotate exposed Helius RPC key (R-034)
- [ ] Withdraw-after-7d-unbonding + RFC-005 slashing/appeal dry-run executed against real clock time (scheduled 2026-12-22 → 2026-12-30 in `MAINNET_SOAK_LOG.md` §5; part of Q-006)
- [ ] ZK trusted-setup ceremony + VK pin (Q-009, pre-privacy-claims item; dev keys are not production; external review advisory only)
  - Tooling complete: native arkworks multi-party delta ceremony (`terra-core/zk-membership/src/bin/ceremony.rs`, `scripts/zk-ceremony-arkworks.sh`, transcript chaining + VK-frame verification) and stress runner (`scripts/zk-stress-test.sh`). Trust boundary: delta-rerandomization only (init is single-party); remaining: full distributed phase-2 ceremony or circom port, independent contributors, publish transcript, pin `verification_key_hash` on-chain.
- [x] Automated physical-world reconstruction engine (`terra-geo::reconstruct`): deterministic capture hull/parcel footprint → 3D `GeometryCollection` → canonical `terra-geom` digest → RFC-015 conformant `ComponentPackage`; wired into reconstruction job completion.
- [x] Reconstruction → signed manifest → quadtree discovery end-to-end verification test (`geo-engine/tests/reconstruction_visualization_e2e.rs`).
- [x] Governance reconfirm on RFC-005 staking (Q-006 ratification 2026-12-21: 10%/100% slash tiers, 7-day unbonding/appeal)
- [x] Upgrade authority moved to Squads v4 2-of-3 multisig + 72 h timelock (Q-006; vault `A8N9N…Unt1`)
- [x] Q-006 mainnet gates ratified; pinned soak log opened (2026-12-21 → 2027-01-20)
- [x] Q-037 custody classes ratified/implemented (ADR-030 §10a; client-held + guardian shards)
- [x] Q-039 institutional member ML-DSA rotation ratified/implemented
- [ ] Complete the pinned 30-day soak + scheduled real-clock dry-run before mainnet (founder-only)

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
