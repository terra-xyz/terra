# Sprint 080 — Online demo rollout: hosted migrations, SBPFv3 devnet upgrades, Pages verification

Date: 2026-12-15. Operational rollout requested by the founder ("apply all
update on online demo test"). No on-chain instruction layout or API schema
changed in this sprint; the work brings the hosted demo infrastructure to the
committed Sprint 066–079 code and records the exact verification evidence.
Secrets are intentionally omitted from this note.

## Hosted Supabase migrations

- Applied `0066`–`0070` to the hosted Supabase project
  `qgtstweelyankeqftepx` with `sqlx migrate run --source terra-core/api/migrations`.
- Verified `_sqlx_migrations`: versions `66`–`70` all `success = true`
  (`vault pq rotation`, `institutional pq signing`, `pq root dual signatures`,
  `institutional identity mirror`, `identity accounts mirror`); 70 migrations
  installed in total.
- Verified the new tables exist: `vault_shard_rotations`,
  `institutional_pq_keys`, `institutional_pq_signatures`,
  `institutional_identities`, `institutional_signatures`, `identity_accounts`,
  `pq_rotations`, `succession_accounts`, `pq_root_checkpoints`,
  `signed_manifests_pq`.

## Devnet program upgrades (SBPFv3 / SIMD-0500)

Devnet has **SIMD-0500 active** (`Disable deployment of SBPF v0, v1 and v2
programs`, activated at epoch 1224), and Agave 4.5 no longer bundles
`cargo-build-sbf`. The first v0/v1/v2 deploy attempts were rejected with
`Detected sbpf_version required by the executable which are not enabled`.

- Installed standalone `cargo-build-sbf 4.6.0` (`cargo install
  cargo-build-sbf --force --locked`) and platform-tools **v1.58** (downloaded
  manually after the built-in downloader timed out).
- Rebuilt both programs with `cargo-build-sbf --arch v3` (`e_flags = 3`).
- Restored the canonical program keypairs from `terra-core/deploy-backup/`
  into `target/deploy/` (the generated files there did not match `declare_id!`).
- Upgraded with the canonical upgrade authority `AK3Lm...3`:
  - `terra_identity` `HyjpaHY9yQg1KneLZGjpLDQfP9WV4LUEbNZcb7C4Vo6p`:
    data length **352,096 B**, last deploy slot **533475646**, signature
    `3iKLkufvksLBp8ZoT2D6AddRTw9brmgYVi6UNQgZ1WkqeQp2rJEGPVmQ4ZR2odCNSZa4NbEGu3BhWwuwtrJN8dYo`,
    dump sha256 `996585cd0b9d93ca0507c3d074532ad033ddb7844743b842e4fbb3cbf44a3b80`
    (matches local `target/deploy/terra_identity.so`).
  - `terra_registry` `GaEDbktvpZ3qiqp4PmFgHwDSa6JsFfVjXFqNb2nTbage`:
    data length **2,989,368 B**, last deploy slot **533475873**, signature
    `521nyqZJsBTiX6eWskLumjwUAUS1er46WqQfCWy6tLigJ26iDtidMbedLaEoYHYb7popC5yrnLscRBpntDsPfKBd`,
    dump sha256 `e433e2838da76aff35302c02905a62d3c4c81fdda6966b33c2fae1b5b2903d8d`
    (matches local `target/deploy/terra_registry.so`).
- Confirmed both ProgramData accounts carry `e_flags = 3` and the same
  upgrade authority. The new binaries are smaller than the previous
  allocations, so no further extension was needed after an earlier
  `extend 10240` on identity.

## GitHub Pages frontend

- `Deploy frontend to GitHub Pages` run **49598262197** completed successfully
  for commit `d85b186` (Sprint 079); served `https://terra-xyz.github.io/terra/`
  returned HTTP 200.
- Fetched the live `index.html` + chunks and verified the new bundle includes
  the evidence verification/quarantine UI strings (`Quarantined`, `Verified ·`)
  and the constants chunk contains
  `https://terra-gscx.onrender.com/api/v1` and
  `https://api.devnet.solana.com` with no `api-key=` credential.
- Direct SPA routes (`/terra/verify`, etc.) serve the SPA fallback HTML (HTTP
  404 from Pages fallback with the index body, as configured by `404.html`).
- Fixed `scripts/devnet-smoke-test.sh`: derive the bundle origin from
  `TERRA_WEB_URL` instead of the stale `mrobadiahej.github.io`, raise
  configurable HTTP timeout for cold starts, and redact `api-key` from the
  printed RPC URL.

## Tooling / docs updated

- `terra-core/build.sh`: both `cargo build-sbf` invocations now pass
  `--arch v3`.
- `terra-core/README.md`: program build commands use `--arch v3` with the
  standalone toolchain requirement.
- `docs/deployment-runbook.md`: documents SIMD-0500, standalone
  `cargo-build-sbf` >= 4.2 / platform-tools >= v1.56 installation, canonical
  keypair restoration, `solana program extend`, upgrade commands, ProgramData
  hash verification, corrected Pages CORS origin, and the CI v3 toolchain gap.

## Hosted verification and current blocker

- Built the current API from `HEAD` and ran it locally against the **hosted
  Supabase database** (and `.env` S3/RPC settings) as a current-code schema
  check:
  - `/health` → `{"database":"up","osm_loaded":false,"status":"ok"}`
  - `/api/v1/mirror/audit` → 200 (2,551-byte audit payload across mirrored
    tables)
  - `/api/v1/evidence`, `/api/v1/providers`, `/api/v1/stories`,
    `/api/v1/workers` → 200
  - `POST /api/v1/workers/reap-stale` and
    `POST /api/v1/assignments/demo-job/complete` without auth → 401 (new
    worker route auth/mounts active)
- Ran the updated
  `scripts/devnet-smoke-test.sh` with `TERRA_API_BASE` pointed at that local
  API, the live Pages site, and devnet: **14/14 PASS** (health, DB, mirror
  audit, parcels, stories, providers, settlement assets, Pages root, bundle
  config checks, wallet balance, both programs deployed). The local API was
  used for API checks because the **hosted Render API is currently not
  reachable**.
- **Blocker — hosted Render API:** `https://terra-gscx.onrender.com/health`
  returns Render's 503 “Application loading / Service waking up” interstitial
  through public proxies, and direct HTTPS to the Render Cloudflare IPs times
  out from this host. No Render API key / deploy hook is available in this
  workspace, so the new API build/env could not be deployed or verified on
  Render. Required next step: deploy the current `dev` build to Render (or
  provide a Render API key/deploy hook) with the supplied environment values
  (`DATABASE_URL`, `API_AUTHORITY_PUBKEY`, `CORS_ALLOWED_ORIGINS=*`,
  `TERRA_RPC_URL`, S3 credentials, `RUST_LOG=info`, `TERRA_ZK_MODE=disabled`),
  then re-run `scripts/devnet-smoke-test.sh` against
  `https://terra-gscx.onrender.com`.
- The GitHub REST API rejected the supplied token as `401 Bad credentials`,
  but the scoped `git push` to `terra-xyz dev` succeeded; the tooling/doc
  updates are published on `dev` (`f3eda32` plus the Book correction commit).

## Housekeeping

- Per founder instruction, removed the unrelated `~/Documents/programs/btp_ongono`
  repo and install/build caches from other projects (`akok/node_modules`,
  `akok/.next`, `MC LIVE TECH/tools/__pycache__`) plus `~/.cache/{nteract,uv,rattler,pnpm}`
  and `~/.npm`, freeing disk for platform-tools/toolchain installation.
