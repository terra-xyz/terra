# Terra

Solana/Anchor core of **Terra — Infrastructure for a Verifiable Digital
Representation of the Physical World** (land is the first domain).

> Start with [`../../docs/VISION.md`](../../docs/VISION.md) (north star), then the
> [root `../../README.md`](../../README.md) (repo status).

## Overview

Terra is a multi-program Solana system for managing spatial parcels, rights, escrow, staking, verification, and cross-border governance. It consists of two on-chain programs and supporting infrastructure: PostGIS mirror API + OSM geo-engine.

### Programs

| Program | ID | Purpose |
|---------|-----|---------|
| `terra_registry` | `GaEDbktvpZ3qiqp4PmFgHwDSa6JsFfVjXFqNb2nTbage` | Core spatial registry, escrow, staking, verification |
| `terra_identity` | `HyjpaHY9yQg1KneLZGjpLDQfP9WV4LUEbNZcb7C4Vo6p` | Identity management, succession, guardianship |

### Architecture

```
┌─────────────────────────────────────────────────────────┐
│                     terra_registry                       │
├─────────────┬──────────────┬──────────────┬─────────────┤
│   Parcel    │   Escrow     │   Staking    │ Verification│
│  Registry   │   System     │   System     │   System    │
├─────────────┼──────────────┼──────────────┼─────────────┤
│  Vault &    │   Dispute    │  Cross-Border│  World      │
│  Shard Mgmt │   System     │  Bridge      │  Registry   │
├─────────────┼──────────────┼──────────────┼─────────────┤
│  ZK         │  Time-Bound  │  Quorum      │  Audit      │
│  Ownership  │  Rights      │  Voting      │  Trail      │
└──────┬──────┴──────────────┴──────────────┴──────┬──────┘
       │                                           │
       └──────────── CPI ──────────────────────────┘
                          │
              ┌───────────▼───────────┐
              │     terra_identity    │
              │  (Identity, Rights,   │
              │   Succession,         │
              │   Guardianship)       │
              └───────────────────────┘
```

See [docs/architecture.md](docs/architecture.md) for detailed module descriptions.

## Prerequisites

- [Rust](https://rustup.rs/) (stable)
- [Solana CLI](https://docs.solanalabs.com/cli/install) v3.0.0+
- [Anchor CLI](https://www.anchor-lang.com/docs/installation) v0.31.0+ (CI uses Anchor 1.1.2 / Solana 3.1.14 for local `solana-program-test`)
- Standalone `cargo-build-sbf` >= 4.2 + platform-tools >= v1.56 for devnet SBPFv3 builds (Agave 4.5 no longer bundles it); devnet program upgrades use Agave CLI **4.5.0** (3.1.x CLIs reject the SBPFv3 deploy feature check).

## Quick Start

```bash
# Clone
git clone https://github.com/terra-xyz/terra.git
cd terra/terra-core

# Build
make build

# Test
make test

# Lint
make lint
```

## Development

### Build

```bash
# Build all programs + IDL
./build.sh
# or
make build

# Programs only (no IDL) — devnet now requires SBPFv3 (SIMD-0500); install
# standalone `cargo-build-sbf` >= 4.2 (Agave 4.5 no longer bundles it).
cargo build-sbf --arch v3 --manifest-path programs/terra_registry/Cargo.toml
cargo build-sbf --arch v3 --manifest-path programs/terra_identity/Cargo.toml

# IDL only
make idl
```

### Test

```bash
# Registry unit tests (guards, quorum, staking, …)
cargo test -p terra-registry --lib

# Identity unit tests
cargo test -p terra-identity --lib

# RFC-012 structural tests
cargo test -p terra-registry --test rfc012_structure

# Identity BPF integration tests (35 tests; requires SBF build)
cargo test -p terra-identity --test integration

# Registry BPF integration tests (319 tests, ~7 min; requires a fresh
# `anchor build --skip-lint` — setup() refuses stale target/deploy/*.so)
cargo test -p terra-registry --test integration -- --test-threads=1

# API unit tests (needs DATABASE_URL for PostGIS-backed cases)
cargo test -p terra-api

# Geo engine
cargo test -p terra-geo

# Via Make (integration only)
make test

# P0 claims E2E (3 fresh keypairs; funded payer required; works on devnet/localnet)
TERRA_RPC_URL=https://api.devnet.solana.com \
TERRA_PAYER_KEYPAIR=/path/to/funded-keypair.json \
  ./scripts/claims-e2e.sh

# Personhood/nullifier E2E (issuer allowlist + global nullifier; funded admin required)
TERRA_RPC_URL=https://api.devnet.solana.com \
TERRA_ADMIN_KEYPAIR=/path/to/funded-keypair.json \
  ./scripts/personhood-e2e.sh

# Full CI mirror — run before pushing to dev/main
make ci

# Reclaim several GB of regenerable debug artifacts (stale test
# binaries, incremental caches); keeps target/deploy and target/idl
make prune
```

### Lint

```bash
# Check formatting and clippy -D warnings across all targets (incl. tests)
make lint

# Auto-fix
make fix
```

## Deployment

See [deploy.sh](deploy.sh) for deployment scripts. Before building,
`deploy.sh` verifies that each `target/deploy/*-keypair.json` matches its
program's `declare_id!` (and that `Anchor.toml` agrees) — a regenerated or
stale keypair aborts instead of installing the program at a wrong address.
Both program keypairs are kept in `deploy-backup/`. (2026-10-01: the
`terra_identity` program ID was rotated from `68urV9nG…` to
`HyjpaHY9…` after the original keypair was lost — the program had
never been deployed, so nothing was broken.)

```bash
# Deploy to devnet
./deploy.sh devnet

# Deploy to localnet (requires solana-test-validator)
./deploy.sh localnet

# Deploy to mainnet (requires confirmation)
CONFIRM_MAINNET=yes ./deploy.sh mainnet
```

## Project Structure

```
terra-core/
├── Anchor.toml                 # Anchor configuration (program IDs, cluster)
├── Cargo.toml                  # Workspace root
├── Makefile                    # Build/test/deploy shortcuts
├── build.sh                    # Build script (cargo build-sbf + anchor build)
├── deploy.sh                   # Deployment script
├── SECURITY.md                 # Security audit status (Phase 1 closed)
├── programs/
│   ├── terra_registry/         # Core registry program
│   │   ├── src/
│   │   │   ├── lib.rs          # Entry point, contexts, 281 error codes
│   │   │   ├── cross_border.rs # Cross-border identity bridge + jurisdiction bindings (Phase 10)
│   │   │   ├── device_identity.rs # Device identity registry (Phase 9)
│   │   │   ├── dispute.rs      # Parcel dispute system
│   │   │   ├── escrow.rs       # Parcel escrow (buy/sell)
│   │   │   ├── staking.rs      # Validator staking
│   │   │   ├── vault.rs        # Encrypted vault & shard rotation
│   │   │   ├── zk/           # ZK ownership proofs (mod.rs + groth16.rs framing/verifier)
│   │   │   ├── quorum.rs       # Quorum + unique-validator utilities
│   │   │   ├── validator_registry.rs # Peer-consensus endorsements
│   │   │   ├── world_registry.rs # Country allocation & genesis
│   │   │   └── verification/   # Claims, ClaimReview, sessions, challenges, …
│   │   └── tests/
│   │       ├── integration.rs  # 319 BPF integration tests
│   │       └── rfc012_structure.rs # 21 structural tests
│   └── terra_identity/         # Identity program
│       ├── src/
│       │   ├── helpers.rs      # count_unique_validators + tests
│       │   └── instructions/   # bind, succession, guardianship
│       └── tests/integration.rs # 30 BPF tests
├── api/                        # REST API backend (Axum + Postgres)
│   ├── src/routes/             # 38 route modules (incl. identity indexer/mirror, evidence intake, worker routes)
│   ├── src/indexer.rs          # chain mirror + identity_indexer.rs + generated decoders
│   └── migrations/             # 0001…0079 (PostGIS + mirrors; hosted through 0071)
├── geo-engine/                 # OSM data processing engine (terra-geo)
├── crates/terra-crypto/        # PQ adapters + hybrid envelope (ADR-030 candidate)
├── zk-membership/              # Groth16 membership circuit
├── docs/                       # Documentation
│   └── architecture.md         # Detailed architecture
└── .github/workflows/ci.yml   # CI/CD pipeline
```

## Modules

### Parcel Registry
Register, transfer, and manage land parcels with infrastructure flags and access control.

### Escrow System
Buy/sell parcels with SOL escrow, dispute resolution, and settlement flows.

### Staking
Validator staking with deposit, unbonding, reward distribution, and slashing.

### Verification
Claims, observations, attestations, quorum voting, challenges, and guardian claims.

### Vault & Shard Management
Encrypted vaults with threshold shard holders, rotation, and ping mechanisms.

### ZK Ownership
Zero-knowledge proofs for parcel ownership without revealing identity.

### Cross-Border Bridge
Jurisdiction binding, verification, and revocation for cross-border identity.

### World Registry
Country allocation, genesis requests, and confirmer diversity checks.

### Dispute System
File disputes, freeze parcels, adjudicate, and execute judgments.

### Quorum Voting
Configurable quorum-based voting with confirm/dispute choices.

### Time-Bound Rights
Grant, renew, revoke, and sweep time-limited parcel rights.

### Audit Trail
Immutable audit entries for tracking system events.

## Test Coverage (verified 2026-12-21 @ `ee2c3d0`)

| Suite | Count | Notes |
|-------|------:|-------|
| terra-registry lib | 172 | Guards, quorum, staking, subdivision, zk, tasks, observations, fraud governance, task economics, device identities, cross-border bindings, spatial/elevation quorum, vault algorithms, PQ root anchor, protocol discovery, … |
| terra-identity lib | 8 | Unique-validator helpers + SDK metadata |
| rfc012_structure | 21 | RFC document structural checks |
| terra-identity integration | **41** | BPF happy paths/guard rails + institutional signing + wallet bindings + Q-039 idempotent/conflict register, consent+72 h+append-only rotation, suspended-key historical verify |
| terra-registry integration | 319 | Full instruction matrix (~7 min, single-threaded) |
| terra-api | **373** | Route validation, storage, indexer/identity mirrors, Q-037 public-key-only custody boundary, Q-039 rotation/suspension/history, privacy notifications/cache/route-family coverage, evidence intake/verification, workers; DB cases need `DATABASE_URL` (tested on Postgres `0001`–`0079`) |
| terra-geo | 46 (+1 ignored) | Reachability + `terra-geom` canonical digest + OSM building-tag cleaning |
| terra-zk-membership | 6 | Membership circuit / frame tests |
| terra-crypto | 37 lib + 6 ACVP (+1 ignored) | ML-DSA/ML-KEM/SLH-DSA adapters + hybrid envelope |
| terra-web | **319** (42 files) | Frontend vitest (includes 7 `pqCustody.test.ts` Q-037 tests); tsc/ESLint clean; bundle check PASS total 2003.1 KB gz (budget 2050) |

Verified locally and in CI run **`50902735651`** (`green` across all six jobs for
`ee2c3d0`; parent `cd781d6` = Q-037/Q-039/Q-006 ratification/implementation).
Pages Deploy run `50900405095` succeeded for `cd781d6`; live HTML serves
`assets/index-CN52gun5.js` (verified 2026-12-21). `cargo fmt --all -- --check` +
targeted `cargo clippy --all-targets -- -D warnings` clean. Checked-in IDLs match source:
`terra_registry` **184 instructions / 85 accounts / 170 events / 282 errors / 257 types**,
`terra_identity` **48 / 18 / 43 / 86 / 61 types** (`terra-core/idl/*.json` and
`terra-web/src/idl/*.json` synced; TS wrappers regenerated). CI pins Solana 3.1.14 / SBPFv0 for the
`solana-program-test` runtime; devnet deployment requires SBPFv3
(`./build.sh` uses `--arch v3`).

## Current Status (as of 2026-12-21 @ `ee2c3d0`)

**Live on devnet (pinned Q-006 soak baseline):** `terra_registry`
(`GaEDbktvpZ3qiqp4PmFgHwDSa6JsFfVjXFqNb2nTbage`, ProgramData
`5kQ8U55AmNJWiHmJyTqkgQ1unVoiSDCzxbVJ1iecFJFc`, slot `533679132`, `.so` sha256
`c67c0cca76bb0f5d479bb9cfd38dbb62eaa66580649cb734c90ca072e89d82c6`) and
`terra_identity` (`HyjpaHY9yQg1KneLZGjpLDQfP9WV4LUEbNZcb7C4Vo6p`, ProgramData
`FybWj67mJVdDdJv6FBiCY1aEMTMz17ZNjDxLDRmytpTx`, slot `534097876`, `.so` sha256
`9bea08f089c844f4ebe2838680443f1bb9839d0a6d7ad56fc4afcd27729d9bdf`) are both
SBPFv3. **Upgrade authority is the Squads v4 2-of-3 multisig vault**
`A8N9N3z8yBdd8cqGD9enJBZjXjPcT8CEYUrtcWFzUNt1` (multisig
`5ZpFgGu4xCnQVvjFSWfWzauXfcXqiCvurNUrCcyBnj1y`, 72 h timelock; authority txs
`2ndCiYN1…`/`3Smq47Sx…`, slot `535564028`, 2026-12-21T16:33:30Z). Pinned soak
clock is open `2026-12-21 → 2027-01-20` (`docs/book-of-intents/MAINNET_SOAK_LOG.md`);
scheduled real-clock RFC-005 slashing/appeal + 7-day unbonding dry-run runs
`2026-12-22 → 2026-12-30`. New local Q-037/Q-039 program code is **not**
deployed; any upgrade requires Squads 2-of-3 + 72 h timelock and stops/re-pins
the soak clock. Hosted API (`https://terra-gscx.onrender.com` last verified
2026-12-15: health DB up, `/mirror/audit` 15 tables, smoke **14/14**) runs
against Supabase `qgtstweelyankeqftepx` migrated through **0071**; repo
contains migrations **`0001`–`0079`** (`0072`–`0079` locally tested, not
hosted-applied; `0078` Q-039 rotation/history/mirror, `0079` Q-037 hybrid
custody public key).

**Implemented on-chain (RFC-003 … RFC-016 core):** parcel registry + RRR rights
(PDAs), vault shard protocol (incl. ADR-030 hybrid envelope algorithm id 8 and
rotation upgrade), escrow, staking/slashing, disputes, cross-border identity,
time-bound credentials/rights, world registry, spatial assets/versioned
geometry/3D models/snapshots, subdivision/amalgamation/succession/forfeiture,
identity/succession/guardianship/wallet bindings, institutional signing + Q-039
two-party 72 h member ML-DSA rotation with append-only record/non-terminal
suspension, RFC-006 Rev. B personhood scoped-nullifier credentials + MHE edges +
timelocked governance, Groth16 ZK ownership proofs, RFC-016 security/privacy
governance PDAs, `PqRootAnchor`, and protocol-discovered routing
(`route_task_discovered` + requested-category coverage). Q-037 client-held
96-byte X25519MLKEM768 custody + RFC-003 3-of-5 guardian shards is implemented
in `terra-web/src/lib/pqCustody.ts` with a public-key-only API boundary.
IDLs: registry **184/85/170/282/257**, identity **48/18/43/86/61**.

**Known gaps / founder-gated:** Q-006 soak close + scheduled dry-run; deploy
migrations `0072`–`0079` and current code via Squads after re-pin; Q-032 hosted
provisioning (`osm_loaded:false`, no `VRF_ORACLE_PUBKEY`, durable object-store
creds outstanding, free-tier sleep stops maintenance/indexer, authority funding
split); browser-wallet E2E; R-034 Helius key rotation; Q-003/Q-004/Q-005
founder decisions; Q-018 provider policy; Q-009 production ZK ceremony + VK pin
(pre-privacy-claims only; external audit advisory, never a coding gate);
registry/personhood admin handoff; TDUN threshold-mode/offline advisory review.
Mainnet remains founder-authorized only; never claim external audit completion.

Recommended pre-push gates: `make ci` / `make test-fast`, `cargo fmt --check`,
`cargo clippy -- -D warnings`, and the terra-web gates. Do not invent counts —
regenerate with tests or `make idl`.

## Error Codes

- **terra_registry:** 282 custom error codes (`TerraError` in `lib.rs`).
- **terra_identity:** 86 custom error codes (`IdentityError` in `errors.rs`, 6000+).

## License

Apache License 2.0 — see the repository root [LICENSE](../LICENSE). See
[TRADEMARKS.md](../TRADEMARKS.md) for the name/logo policy. Data licensing
(OSM, Esri, ion, uploaded evidence) is separate from the code license.
