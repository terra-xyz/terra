# Deployment runbook — devnet + free hosting

This is the operational companion to Sprint D (`059-sprint-d-devnet-hosting.md`)
and to `DEEP_AUDIT_REPORT.md`. It lists every credential-gated step so the
founder can complete them in order.

> **Status 2026-12-21 (`ee2c3d0`):** both programs are deployed/upgraded SBPFv3 on
> devnet and the **upgrade authority is the Q-006 Squads v4 2-of-3 multisig vault**
> `A8N9N3z8yBdd8cqGD9enJBZjXjPcT8CEYUrtcWFzUNt1` (multisig
> `5ZpFgGu4xCnQVvjFSWfWzauXfcXqiCvurNUrCcyBnj1y`, 72 h timelock; authority txs
> `2ndCiYN1…` identity / `3Smq47Sx…` registry, slot `535564028`,
> 2026-12-21T16:33:30Z). Pinned soak baseline: registry slot `533679132`
> (`.so` sha `c67c0cca…`), identity slot `534097876` (`.so` sha `9bea08f0…`);
> Q-006 soak open `2026-12-21 → 2027-01-20` with scheduled real-clock RFC-005
> dry-run `2026-12-22 → 2026-12-30` (`docs/book-of-intents/MAINNET_SOAK_LOG.md`).
> **Hosted state 2026-12-27 (`803cf48`):** Render auto-deploys `main`; service `terra` is live at `https://terra-gscx.onrender.com` with `/health` 200 (`database=up`, `osm_loaded=true`, `storage=s3-ipfs` durable 2 replicas, `vrf_oracle_configured=true`, `zk_mode=disabled`). Hosted Supabase `qgtstweelyankeqftepx` applied through **0083** (Render startup migrations; 119 public tables). Signed `GET /api/v1/documents/queue` 200, signed `POST /api/v1/evidence/storage/probe` 200 after S3 fixes, `/api/v1/reconstruction/*` live, `/geo/buildings`/`/geo/route` 200; `scripts/verify-production-provisioning.sh` 3/3 pass; Vercel production live with `/reconstruction` browser-verified (0 console errors). `TERRA_ZK_MODE=disabled` until Q-009 ceremony provides `TERRA_ZK_VERIFYING_KEY_PATH` (production mode fails boot without it).
> Remaining: Q-032 always-on maintenance/worker + uptime monitor (Render plan is
> free), authority funding split, browser-wallet E2E, R-034 key rotation,
> passkey pilot, and Q-009 production ceremony; deploy newer on-chain code via
> Squads only after re-pinning the Q-006 soak clock. Document-intake processing
> stays fail-closed (`503`) until a real isolated sandbox exists.

The code side is done: `deploy.sh` verifies deploy keypairs against
`declare_id!`, and `preflight-devnet.sh` reports the rent estimate, balance and
shortfall. Hosting is configured entirely through environment variables, never
committed secrets.

> **Q-005 gate:** the settlement rail pays for verified storage service only
> (`settlement_kind='service_fee'`). Do not add token, fractional-interest or
> profit-share fields to any deployment. The payout **asset** is operator data
> in `settlement_assets`, not a fixed constant: the default is native SOL, and
> USDC/EURC are opt-in rows. Adding another rail is an `INSERT`, not a
> redeploy.

---

## 1. Devnet program deployment (Q-001)

### 1.1 Fund the deployer

1. Create/choose the deployer keypair (`DEPLOY_KEYPAIR`, default
   `~/.config/solana/id.json`).
2. Back it up somewhere durable. Since 2026-12-21 the program upgrade authority is the Squads vault, not this key; keep the keypair safe for paying fees/ops and as one of the 2-of-3 multisig members.
3. Fund it from https://faucet.solana.com using this devnet address:

   ```
   AK3LmJmQijTJbsqj1PGt1hfXtdHirhNZybhPrYeRPvs3
   ```

   **Status:** funded and deployed 2026-12-15 (`AK3Lm...3` holds ~45.25 SOL
   devnet at 2026-12-15). For reference, the preflight prints any future
   shortfall; registry is the large artifact (~3.4 MB):

   ```bash
   cd terra-core
   ./preflight-devnet.sh
   ```

   Approximate devnet cost at the time of writing: **~15.7 SOL** for registry
   rent plus identity rent and transaction fees. Do not deploy before the
   preflight reports `Preflight PASSED`.

### 1.2 Back up program keypairs

`target/deploy/*-keypair.json` determines the program address. The repository
already carries the expected addresses:
`GaEDbktvpZ3qiqp4PmFgHwDSa6JsFfVjXFqNb2nTbage` (registry) and
`HyjpaHY9yQg1KneLZGjpLDQfP9WV4LUEbNZcb7C4Vo6p` (identity). Copy both keypairs
to `terra-core/deploy-backup/` (and an offline secret store) before deploying.
`deploy.sh` fails fast if a keypair does not match `declare_id!`.

### 1.3 Deploy

Devnet has **SIMD-0500** active: deployments/upgrades of SBPFv0/v1/v2
programs are rejected (`Detected sbpf_version required by the executable which
are not enabled`). Since Agave 4.5, `cargo-build-sbf` is no longer bundled with
the Solana CLI; install the standalone toolchain and build for SBPFv3:

```bash
cargo install cargo-build-sbf --force --locked
cargo build-sbf --version   # needs >= 4.2.0, platform-tools >= v1.56
cd terra-core
./build.sh                  # uses --arch v3 for both programs
```

`build.sh` builds both artifacts for SBPFv3 (`readelf -h target/deploy/*.so`
must show `Flags: 0x3`). Use Agave CLI **4.5.0** for deploy (`agave-install
init 4.5.0`): 3.1.x CLIs reject the devnet SBPFv3 deploy feature check even
when the binary is valid. If an upgrade grows a program past the current
ProgramData allocation, extend it first (the loader requires at least 10,240
additional bytes):

```bash
solana program extend <PROGRAM_ID> 10240 --url https://api.devnet.solana.com
```

**Upgrades now require the Squads vault.** The old direct deployer upgrade path
(`--upgrade-authority deploy-backup/terra-deploy.json`) will be rejected because
the programs are owned by the Squads v4 vault `A8N9N3z8yBdd8cqGD9enJBZjXjPcT8CEYUrtcWFzUNt1`
(2-of-3, 72 h timelock). Prepare the upgraded `.so` with `./build.sh` (SBPFv3)
and route the upgrade through the Squads multisig (vault transaction / proposal
approved by 2-of-3, wait 72 h timelock, execute), then:
- record the new deploy transaction/slot and ProgramData `.so` SHA-256,
- **stop the Q-006 soak clock** and re-pin/restart the 30-day window in
  `MAINNET_SOAK_LOG.md` (an unrecorded upgrade invalidates the soak).

For reference, the historical initial deploy command is:

```bash
cd terra-core
./deploy.sh devnet
# initial deploy (pre-Squads authority):
solana program deploy --program-id HyjpaHY9yQg1KneLZGjpLDQfP9WV4LUEbNZcb7C4Vo6p \
  --upgrade-authority deploy-backup/terra-deploy.json \
  -k deploy-backup/terra-deploy.json --url https://api.devnet.solana.com \
  target/deploy/terra_identity.so
solana program deploy --program-id GaEDbktvpZ3qiqp4PmFgHwDSa6JsFfVjXFqNb2nTbage \
  --upgrade-authority deploy-backup/terra-deploy.json \
  -k deploy-backup/terra-deploy.json --url https://api.devnet.solana.com \
  target/deploy/terra_registry.so
```

Order matters: identity first, then registry (registry CPIs into identity).
Record transaction signatures and `solana program show <PROGRAM_ID> --url devnet`
in the sprint note (verify the dumped ProgramData hash matches the local `.so`).

### 1.4 Verify

```bash
solana program show GaEDbktvpZ3qiqp4PmFgHwDSa6JsFfVjXFqNb2nTbage --url devnet
solana program show HyjpaHY9yQg1KneLZGjpLDQfP9WV4LUEbNZcb7C4Vo6p --url devnet
solana program dump GaEDbktvpZ3qiqp4PmFgHwDSa6JsFfVjXFqNb2nTbage /tmp/registry.so --url devnet
sha256sum /tmp/registry.so target/deploy/terra_registry.so
```

Publish the Explorer links for both programs and one wallet-signed transaction
from the public site (Sprint D acceptance).

> **CI note:** the GitHub CI workflow still pins Solana 3.1.14 for the
> `solana-program-test` runtime (SBPFv0 artifacts for local tests). Deploying to
> devnet requires the SBPFv3 build above; migrating the CI test artifacts to
> v3 is tracked as a separate toolchain upgrade.

---

## 2. Managed PostGIS (Supabase)

1. Create a free project on Supabase at https://supabase.com/dashboard/organizations
   (your project: `qgtstweelyankeqftepx`).
2. Open the SQL Editor at your project's SQL page and run:

   ```sql
   CREATE EXTENSION IF NOT EXISTS postgis;
   CREATE EXTENSION IF NOT EXISTS pgcrypto;
   ```

3. **Settings → Database** → copy the **Connection string (URI, pooled)** → append
   `?sslmode=require` if the provider does not already include it.

   That URI is your `DATABASE_URL`. Example format:

   ```
   postgres://postgres:<password>@db.<project>.supabase.co:5432/postgres?sslmode=require
   ```

4. Confirm hosted migrations are applied (or as Render's pre-deploy step). Hosted Supabase `qgtstweelyankeqftepx` is verified at **0082** (82/82 successful, 2026-12-26); repo has `0001`–`0082`; `0081_asset_ownership` and `0082_document_intake_and_accuracy` hosted-applied:

   ```bash
   cd terra-core
   DATABASE_URL='postgres://...' sqlx migrate run --source api/migrations
   ```

---

## 3. Render API (free web service)

Create a Web Service from the repository:

| Setting | Value |
|---|---|
| Root directory | `terra-core` |
| Build command | `cargo build --release -p terra-api` |
| Start command | `./target/release/terra-api` |
| Health check path | `/health` |

Render injects `PORT`; the API binds `HOST=0.0.0.0` and reads `PORT`.

**Current hosted verification (2026-12-15):** `https://terra-gscx.onrender.com/health`
returns 200 `{"database":"up","osm_loaded":false,"status":"ok"}`; `/api/v1/mirror/audit`
returns 200 with 15 tables; `/evidence`, `/providers`, `/stories`, `/workers` return
200; unauthenticated `POST /api/v1/workers/reap-stale` and
`POST /api/v1/assignments/demo-job/complete` return 401. Browser smoke is
`scripts/devnet-smoke-test.sh` (14/14 on 2026-12-15). The site exposes an
explicit persisted **Live data / Demo data** switch; live mode never silently
falls back to demo data.

### Environment variables

Set these in the Render dashboard (see
`terra-core/api/.env.example` for the full annotated list):

| Variable | Required | Notes |
|---|---|---|
| `DATABASE_URL` | yes | Managed PostGIS URL from Supabase + `?sslmode=require` |
| `TERRA_RPC_URL` | yes | Devnet Helius endpoint: `https://devnet.helius-rpc.com/?api-key=<KEY>&rebate-address=AK3LmJmQijTJbsqj1PGt1hfXtdHirhNZybhPrYeRPvs3` (use your own regenerated key — revoke the old one) |
| `API_AUTHORITY_PUBKEY` | yes for privileged routes | Base58 Ed25519 key; generate with `solana-keygen new --no-outfile`; absent = fail-closed |
| `CORS_ALLOWED_ORIGINS` | yes | `https://terra-nu-five.vercel.app` (comma-separated, no trailing slash; `*` only for local testing) |
| `VRF_ORACLE_PUBKEY` | yes for storage PoP | Base58 storage-PoP oracle key; absent = fail-closed (no challenges, `prove_replica` 503) |
| `API_SLH_DSA_AUTHORITY_PUBKEY` | at root ceremony | Hex SLH-DSA-SHA2-256s root authority (59,584-byte signatures, verify-only server-side) |
| `API_ROOT_ML_DSA_AUTHORITY_PUBKEY` | at root ceremony | Hex ML-DSA-87 root authority (2,592 bytes). When set, root checkpoints require **both** ML-DSA-87 and SLH-DSA signatures; absent keeps legacy single-signature checkpoints readable |
| `API_PQ_AUTHORITY_PUBKEY` | optional | Hex ML-DSA-65 authority for PQ-signed privileged requests |
| `TERRA_ZK_MODE` | optional | `disabled` (default), `development`, or `production`; dev proving is loopback-only |
| `TERRA_ZK_VERIFYING_KEY_PATH` | with ZK | Path to the Groth16 verifying key loaded at startup |
| `TERRA_ZK_PROVING_KEY_PATH` | development only | Path to the dev proving key; never deploy this |
| `S3_BUCKET` | recommended | Private bucket |
| `S3_ENDPOINT` | recommended | e.g. `https://s3.filebase.com` |
| `S3_ACCESS_KEY` | recommended | Bucket credential |
| `S3_SECRET_KEY` | recommended | Bucket credential |
| `S3_REGION` | optional | Default `us-east-1` |
| `RUST_LOG` | optional | `info` |

### Evidence durability

Render's disk is ephemeral. Production evidence storage is **Filebase
S3-IPFS** (`s3-ipfs`: every PUT is IPFS-pinned with a CID in
`x-amz-meta-cid`, two access paths: S3 + public gateway `https://ipfs.filebase.io`)
or Hybrid IPFS + S3/R2. The API fails closed at startup when
`TERRA_ENV=production`, `VERCEL_ENV=production` or `RENDER=true` and fewer than
two replicas are configured. Local disk (`BACKEND_URL=dev`) is development-only
and rejected in production. The provisioned bucket is `terra-evidence` at
`https://s3.filebase.com` (canary round-trip + gateway CID fetch verified
2026-12-23).

Provision and verify the bucket + optional IPFS endpoint:

```bash
# Requires awscli v2 and credentials for an S3-compatible provider.
S3_BUCKET=terra-evidence \
S3_ENDPOINT=https://s3.us-east-1.amazonaws.com \
S3_REGION=us-east-1 \
S3_ACCESS_KEY=... S3_SECRET_KEY=... \
IPFS_API_URL=http://127.0.0.1:5001 \
./scripts/provision-evidence-storage.sh --env-out .env.production.storage
```

The script creates/checks a private bucket, runs a write/read/delete canary,
checks IPFS reachability and writes the Render env exports (gitignored).
Operators can then check the live deployment:

```bash
./scripts/verify-production-provisioning.sh
```

`GET /health` now exposes `storage: {backend, replicas, durable}`,
`vrf_oracle_configured`, `zk_mode` and `osm_loaded` (no secrets). When
`OSM_PBF_PATH` is unset the API falls back to the bundled
`terra-core/data/liechtenstein-latest.osm.pbf` extract so `/health` reports
`osm_loaded:true` on a fresh deployment; set `OSM_PBF_PATH` to override.
`GET /api/v1/evidence/storage` returns the durability status and
`POST /api/v1/evidence/storage/probe` (API/PQ-authority signed) performs a
full write/read/delete round trip against the active backend.

### Zero-knowledge membership proofs

The on-chain verifier is always enabled; it accepts only a `proof_data` frame
whose 576-byte VK hash equals the value pinned per ownership root via
`update_verification_key_hash`.

- **Development / devnet demo:** run `make zk-dev-setup` in `terra-core/`. It
  writes `.zk/membership.{pk,vk}` and `.zk/env.sh` (gitignored), then prints the
  VK hash. `source .zk/env.sh`, restart the API, and pin the same hash on the
  zone root (`update_verification_key_hash`). `prepare`/`generate` are
  loopback-only; production mode never loads a proving key.
- **Production ceremony tooling (arkworks):** `scripts/zk-ceremony-arkworks.sh`
  drives the native `terra-zk-membership` ceremony binary:

  ```bash
  ./scripts/zk-ceremony-arkworks.sh init       --dir .zk-ceremony --label coordinator
  # Each participant runs contribute on an isolated machine with fresh entropy:
  ./scripts/zk-ceremony-arkworks.sh contribute --dir .zk-ceremony --label alice
  ./scripts/zk-ceremony-arkworks.sh contribute --dir .zk-ceremony --label bob
  ./scripts/zk-ceremony-arkworks.sh verify     --dir .zk-ceremony
  ./scripts/zk-ceremony-arkworks.sh finalize   --dir .zk-ceremony
  ```

  Each contribution multiplies the Groth16 `delta` trapdoor by fresh OS
  entropy and updates the delta-dependent proving queries; the transcript
  chains every contribution with SHA-256 and `verify`/`finalize` re-check key
  consistency, hashes and the 576-byte VK frame. `finalize` prints the
  `verification_key_hash` to pin with `update_verification_key_hash`.
  **Trust boundary (do not overstate):** `init` still runs a single-party
  arkworks `Groth16::setup` and therefore knows α/β/γ/t before contributions;
  chained delta contributions protect δ but do not distribute those other
  toxic-waste values. Production privacy claims still require a full
  distributed phase-2 ceremony (or a constraint-equivalent circom port with an
  R1CS equivalence test), independent contributors on isolated machines,
  destroyed entropy, a published transcript, pinned VK hash, and a recommended
  external audit (advisory, never a coding gate). See Q-009.
- Verify key identity with `make zk-info` (prints the frame and its SHA-256).
- Stress-test the crate and optional on-chain E2E with
  `./scripts/zk-stress-test.sh [iterations] [--e2e] [--background]` or
  `make zk-stress`.
- The agave `alt_bn128` pairing syscall does not perform G2 subgroup checks;
  treat this as a protocol-level risk until the toolchain enforces it.

### Maintenance loop

The API owns TTL purge and scheduled PoP challenges (Render has no cron). A
background task runs every 15 minutes and is safe to run on multiple replicas:
purging is idempotent and a pending PoP challenge is never replaced.

### UptimeRobot

Create an HTTP(s) monitor for:

```
https://<service>.onrender.com/health
```

`/health` touches the database (`SELECT true`), so it satisfies the
DB-touching ping requirement and also keeps the free dyno warm.

---

## 4. Frontend (Vercel production)

Canonical production host: **https://terra-nu-five.vercel.app/** (Vercel project
`terra`, rooted at the repository root). GitHub Pages is retired; the
`deploy-pages.yml` workflow was removed.

Deploy with the Vercel CLI from the repo root (GitHub auto-deploy is not
connected — `vercel git connect` is rejected by the GitHub integration):

```bash
vercel deploy --prod --yes
```

Build settings live in `vercel.json` + root `package.json`: install
`npx --yes pnpm@10 --dir terra-web install --frozen-lockfile`, build
`npm run build --workspace=terra-web`, output `terra-web/dist`. API functions
in `api/` (including `/api/world-sources`) run on Vercel's Node.js runtime;
`/api/v1/*` proxies forward to `RENDER_API_URL` (default
`https://terra-gscx.onrender.com`).

Set secrets with `vercel env add <NAME> --environment production,preview,development
--force --sensitive` (never commit them): `API_AUTHORITY_PUBKEY`,
`CORS_ALLOWED_ORIGINS=*`, `DATABASE_URL`, `IPFS_GATEWAY_URL`, `RUST_LOG`,
`S3_*`, `TERRA_ENV`, `TERRA_RPC_URL`, `TERRA_ZK_MODE`, `VRF_ORACLE_PUBKEY`.
Keep keyed RPC URLs server-side only (`TERRA_RPC_URL`); `VITE_TERRA_RPC_URL`
ships in the browser bundle and `lib/constants.ts` blocks embedded keys in
production unless `VITE_ALLOW_EMBEDDED_RPC_KEY=1`.

Ensure:

- `CORS_ALLOWED_ORIGINS` on the Render API includes `https://terra-nu-five.vercel.app`.
- The URL is HTTPS (wallet adapters require a secure context).
- No `localhost` appears in the built bundle — `pnpm build:check` gates this.

---

## 5. Settlement rail operations

The rail is asset-agnostic. `settlement_assets` lists enabled payout assets and
their unit counts; exactly one row is the default.

| Asset | Kind | Decimals | Starting rate | Issuer |
|---|---|---|---|---|
| `SOL` | native | 9 (lamports) | 666,667 / GB | none |
| `USDC` | stablecoin | 6 | 100,000 / GB | Circle |
| `EURC` | stablecoin | 6 | 100,000 / GB | Circle |

`SOL` is the default because it has no issuer and no country behind it. USDC and
EURC are available for providers that prefer a stable unit of account; the
issuer can freeze addresses, so they are a convenience rail, not a
censorship-resistance claim. Add any other asset with:

```sql
INSERT INTO settlement_assets
    (currency, display_name, decimals, kind, default_rate_micro_units_per_gb)
VALUES ('XYZ', 'Example asset', 6, 'other', 100000);
```

Retiring a rail is a data change too, but do it in order: reassign its
providers first, then disable it. Otherwise those providers have an effective
currency that can no longer be closed.

```sql
UPDATE storage_providers SET payout_currency = NULL WHERE payout_currency = 'XYZ';
UPDATE settlement_assets SET is_enabled = false WHERE currency = 'XYZ';
```

Keep exactly one enabled row with `is_default = true`; if none is enabled, epoch
closes that omit `currency` fail closed with a 400.

1. List assets: `GET /api/v1/providers/settlement/assets`.
2. Query epochs: `GET /api/v1/providers/settlement/epochs`.
3. Close an epoch (signed by `API_AUTHORITY_PUBKEY`):

   ```http
   POST /api/v1/providers/settlement/epochs
   {"currency": "SOL", "rate_micro_units_per_gb": 666667, "min_payout_micro_units": 0}
   ```

   Omit `currency` to use the default asset. Omit the rate to use the asset's
   `default_rate_micro_units_per_gb`. The response includes each provider leaf
   and the Merkle root.

   An epoch only includes providers whose **effective** currency matches:
   their `payout_currency`, or the registry default when it is unset. Closing a
   non-default asset therefore never pays a provider who did not opt in. To pay
   everyone in SOL and a subset in USDC, close twice: once with `"currency":
   "SOL"` and once with `"currency": "USDC"`.

4. A provider chooses its rail at
   `POST /api/v1/providers/{id}/payout-currency` (signed by its registered
   wallet), or at registration with `payout_currency`. `null` resets to the
   default.
5. A provider fetches its proof at
   `GET /api/v1/providers/settlement/epochs/{epoch_id}/leaves/{provider_id}/proof`
   and claims at `POST /api/v1/providers/settlement/claims` with its registered
   wallet. Claims settle exactly once and the epoch flips to `settled` when all
   leaves are claimed.

Run epoch close on whatever cadence the payout process uses (manual or an
external scheduler). Payout execution remains an operational transfer on the
chosen rail; the API records the reference, it does not move funds. Because the
claim is a signed, Merkle-provable obligation, a frozen address does not erase
the debt: it can be honoured over another rail without changing the proof.

---

## 6. Go-live checklist

Status as of 2026-12-21:

- [x] `./preflight-devnet.sh` reported `Preflight PASSED`; deployer `AK3Lm...3` funded (~45.25 SOL devnet)
- [x] Both programs deployed and upgraded to **SBPFv3** (2026-12-15): registry `GaEDbktvpZ3qiqp4PmFgHwDSa6JsFfVjXFqNb2nTbage`, identity `HyjpaHY9yQg1KneLZGjpLDQfP9WV4LUEbNZcb7C4Vo6p`; ProgramData dumps match local `.so`, `e_flags=3`
- [x] Migrations applied to managed PostGIS (Supabase `qgtstweelyankeqftepx`, verified **0071** 2026-12-17 and **0082** 2026-12-26: 82/82 successful; repo now `0001`–`0082`, `0081`/`0082` hosted-applied)
- [x] Render `/health` returns 200 `{"status":"ok","database":"up","osm_loaded":false}`; `/mirror/audit` 15 tables; read routes 200; worker routes 401
- [x] `CORS_ALLOWED_ORIGINS` matches Vercel origin (`https://terra-nu-five.vercel.app`)
- [x] Vercel bundle verified (run `50900405095` success for `cd781d6`; live HTML serves `assets/index-CN52gun5.js` verified 2026-12-21; no embedded `api-key`/credential)
- [x] Hosted smoke **14/14** with live Render API + Pages + devnet (2026-12-15)
- [ ] OSM graph loaded (`/health` → `osm_loaded:true`; `GET /geo/route` working) — Q-032
- [ ] `VRF_ORACLE_PUBKEY` configured (fail-closed today: no challenges, `prove_replica` 503) — Q-032
- [ ] S3-compatible bucket configured; evidence survives Render restart (credentials outstanding) — Q-032
- [ ] Always-on maintenance/indexer loop + uptime monitor; epoch-close scheduler — Q-032
- [ ] Second funded authority key with handoff plan — Q-032
- [ ] Browser-wallet E2E: connect Phantom on live Pages, register parcel/evidence/verify/export proof/open dispute (needs browser-wallet pass)
- [x] CI green for current `main` @ `ee2c3d0` (run `50902735651` across all six jobs); Pages run `50900405095` success for `cd781d6`
- [x] Upgrade authority is Squads v4 2-of-3 multisig + 72 h timelock (`A8N9N3z8yBdd8cqGD9enJBZjXjPcT8CEYUrtcWFzUNt1`)
- [x] Q-037/Q-039/Q-006 ratified/implemented; soak log opened; real-clock RFC-005 dry-run scheduled 2026-12-22 → 2026-12-30
- [ ] Apply migrations `0072`–`0079` + deploy current code through Squads after re-pinning soak
- [ ] Complete pinned 30-day soak (2027-01-20) + scheduled RFC-005 dry-run before mainnet
