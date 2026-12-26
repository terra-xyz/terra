# Devnet / Hosted Smoke Test

Local checklist for the Terra devnet demo environment. Last full hosted smoke **2026-12-15** (Render + Pages + devnet, **14/14 PASS**). As of **2026-12-21** (`ee2c3d0`), online Pages Deploy run `50900405095` succeeded for `cd781d6` and live HTML serves `assets/index-CN52gun5.js` (verified); CI run `50902735651` is green across all six jobs; hosted Supabase is verified at migration **0082** (82/82 successful, 2026-12-26; migrations `0081_asset_ownership` and `0082_document_intake_and_accuracy` hosted-applied). Render API is live at `https://terra-gscx.onrender.com` — `/health` returns 200, `GET /api/v1/documents/queue` and `POST /api/v1/documents/upload` return 401 for unsigned requests (routes registered, auth required). Fix: set `TERRA_ZK_MODE=disabled`. Both program upgrade authorities are the Squads v4 2-of-3 vault `A8N9N3z8yBdd8cqGD9enJBZjXjPcT8CEYUrtcWFzUNt1` (72 h timelock). Re-run the smoke from a network with direct HTTPS access; the dev environment previously hit a CDN-edge TLS reset on 2026-12-17.

## Quick run

```bash
./scripts/devnet-smoke-test.sh
```

Expected: all automated checks pass (`FAIL=0`). Requires `curl`; on-chain checks also require `solana` CLI.

## Environment under test

| Item | Value |
|---|---|
| Frontend (Vercel) | https://terra-nu-five.vercel.app/ |
| API (Render) | https://terra-gscx.onrender.com |
| API health | https://terra-gscx.onrender.com/health |
| Supabase project | `qgtstweelyankeqftepx` |
| Devnet RPC | Public `https://api.devnet.solana.com` in the Pages bundle and CLI smoke (Helius key is provisioned only for backend use where configured; never embed secrets in the public bundle) |
| Dev wallet / deployer | `AK3LmJmQijTJbsqj1PGt1hfXtdHirhNZybhPrYeRPvs3` |
| Upgrade authority (both programs) | Squads v4 vault `A8N9N3z8yBdd8cqGD9enJBZjXjPcT8CEYUrtcWFzUNt1` (multisig `5ZpFgGu4xCnQVvjFSWfWzauXfcXqiCvurNUrCcyBnj1y`, 2-of-3, 72 h timelock) |
| Pinned soak baseline | registry slot `533679132` `.so` sha `c67c0cca…`; identity slot `534097876` `.so` sha `9bea08f0…` (unchanged during soak) |
| Registry program | `GaEDbktvpZ3qiqp4PmFgHwDSa6JsFfVjXFqNb2nTbage` |
| Identity program | `HyjpaHY9yQg1KneLZGjpLDQfP9WV4LUEbNZcb7C4Vo6p` |

## Automated smoke checks

| Check | Command / URL | Expected |
|---|---|---|
| API health | `curl -sS https://terra-gscx.onrender.com/health` | `{"status":"ok","database":"up",...}` |
| Mirror audit | `curl -sS https://terra-gscx.onrender.com/api/v1/mirror/audit` | HTTP 200, JSON audit payload (15 tables incl. identity mirrors) |
| Parcels | `curl -sS https://terra-gscx.onrender.com/api/v1/parcels` | HTTP 200, JSON array |
| Stories | `curl -sS https://terra-gscx.onrender.com/api/v1/stories` | HTTP 200, JSON array |
| Providers | `curl -sS https://terra-gscx.onrender.com/api/v1/providers` | HTTP 200, JSON array |
| Settlement assets | `curl -sS https://terra-gscx.onrender.com/api/v1/providers/settlement/assets` | HTTP 200, includes SOL default asset |
| Vercel | `curl -I https://terra-nu-five.vercel.app/` | HTTP 200 |
| Bundle config | Inspect Pages JS bundle | Contains API base, devnet RPC, registry program ID |
| Wallet balance | `solana balance AK3LmJmQijTJbsqj1PGt1hfXtdHirhNZybhPrYeRPvs3 --url devnet` | > 0 SOL (top up before heavy demo) |
| Registry program | `solana program show GaEDbktvpZ3qiqp4PmFgHwDSa6JsFfVjXFqNb2nTbage --url devnet` | Program exists, executable; Authority = Squads vault `A8N9…Unt1` |
| Identity program | `solana program show HyjpaHY9yQg1KneLZGjpLDQfP9WV4LUEbNZcb7C4Vo6p --url devnet` | Program exists, executable; Authority = Squads vault `A8N9…Unt1` |

## Latest automated run (2026-12-15)

Result: **14/14 PASS, 0 FAIL, 0 SKIP** via `./scripts/devnet-smoke-test.sh`
against live Render API, live Pages, and devnet:

- API `/health`: 200, `{"database":"up","osm_loaded":false,"status":"ok"}`
- Mirror audit (15 tables)/parcels/stories/providers/settlement assets: 200
- New worker routes unauthenticated: 401 (`/api/v1/workers/reap-stale`, `/api/v1/assignments/demo-job/complete`)
- Pages: 200; bundle contains hosted API base, devnet RPC, registry program ID; no `api-key`
- Wallet: **45.254377885 SOL** on devnet
- Registry/identity programs: deployed and SBPFv3-upgraded (2026-12-15)

**Note:** the smoke script prints a warning for benign `localhost` literals from third-party library defaults; `scripts/check-bundle.mjs` passes and the production bundle strips configured loopback API bases/keys. Inspect any new occurrence before publish.

## Manual browser-wallet MVP checklist (required)

These cannot be fully verified from CLI. Run on https://terra-nu-five.vercel.app/ with Phantom set to **Devnet**.

- [ ] Page loads without console config errors; no `localhost` in network requests.
- [ ] Connect Phantom (Devnet) wallet.
- [ ] Register identity/profile if required by flow.
- [ ] Register a parcel / claim flow completes with wallet signature.
- [ ] Upload evidence; evidence appears in UI/API as expected.
- [ ] Pay for verification / fund required escrow or task flow.
- [ ] Validator routing/quorum status surfaces (no "SIMULATION" chip on real MVP path).
- [ ] Geometry/proof export available after verification.
- [ ] Open a dispute on a parcel/flow and confirm UI/status update.
- [ ] Check Explorer links for wallet-signed devnet transactions.

## Additional online tests to run before demo

- [ ] **CORS**: confirm Pages origin can call API from browser (no CORS error in console).
- [ ] **Render cold start**: hit `/health` after idle period; confirm recovery < ~60s or UptimeRobot keeps warm.
- [ ] **Evidence durability**: configure S3-compatible storage first (Q-032), then upload evidence, restart/redeploy Render, confirm bytes survive.
- [ ] **DB migrations/schema**: `mirror/audit` has no drift/unanchored unexpected rows after test actions.
- [ ] **Write/read round trip**: create a small record through UI/API and confirm it appears in list endpoints.
- [ ] **Wallet balance guard**: ensure demo wallet has enough SOL for all planned txs; top up via faucet if needed.
- [ ] **Program ID/config drift**: Pages bundle program IDs match deployed devnet programs.
- [ ] **Mobile/responsive sanity**: open Pages on phone-sized viewport; key CTA/connect flows usable.
- [ ] **Error states**: disconnect wallet / reject signature / bad input; UI shows actionable errors.

## Known constraints

- Full E2E requires a real browser wallet; CLI smoke only proves services/programs are reachable.
- Dev wallet was funded at ~45 SOL on 2026-12-15; upgrade authority is now the Squads 2-of-3 vault (`A8N9N3z8yBdd8cqGD9enJBZjXjPcT8CEYUrtcWFzUNt1`). Keep a faucet top-up plan and fund/rotate separate operational authority keys (Q-032).
- Hosted Supabase is at migration **0082** (82/82 successful, verified 2026-12-26; `0081_asset_ownership`, `0082_document_intake_and_accuracy` hosted-applied). Vercel production now serves public evidence uploads via `/api/evidence-upload` → Filebase S3/IPFS (`ipfs://<cid>` + gateway URL) and the new TDUN/document/validator UI (live at `https://terra-nu-five.vercel.app`). Render API is live at `https://terra-gscx.onrender.com` (`/health` 200, document routes 401 for unsigned requests). Fix: set `TERRA_ZK_MODE=disabled`. Document-intake processing fails closed `503` until a real isolated sandbox exists.
- Do not commit `.env` files.