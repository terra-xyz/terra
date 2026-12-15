# Sprint 077 — Wallet-signed worker mutations and canonical signed-request paths

Date: 2026-12-15.

Sprint 076 left `POST /workers` unauthenticated and noted the worker console
called it without signed headers. While closing that gap, two related defects
surfaced: worker routes were nested under `/workers` even though the module
documented `/workers/reap-stale` and top-level `/assignments/{job_id}/complete`
(so the frontend's completion URL could not match), and frontend signed-request
payloads built the signed path from `${API_BASE}` including the scheme/host
when `VITE_API_BASE` was an absolute hosted URL, while the API verifies the
pathname only.

## API — `api/src/routes/workers.rs`, `api/src/routes/mod.rs`

- `POST /workers` now requires a `SignedRequest` signed by the wallet being
  registered (`auth.verify_wallet(&req.wallet_address, "POST", uri.path())`).
  A mismatched signature is rejected with 401 before any DB write; same-wallet
  re-registration remains idempotent and conflicting-wallet re-registration
  still returns 409 while preserving the original row.
- `PUT /workers/{id}` and `POST /workers/{id}/heartbeat` load the registered
  wallet and accept a signature from that wallet or from the API authority
  (Ed25519 ML/PQ). Status updates are validated to `active|inactive|drained`
  before hitting the DB check constraint.
- `POST /workers/reap-stale` remains authority/PQ-only and is now mounted at
  the documented path (`/api/v1/workers/reap-stale`).
- `GET /workers/{id}/assignments` resolves the registration UUID to its wallet
  and slug, matching lease-created `job_assignments.worker_id` wallet rows (the
  previous query compared a UUID directly to the text column).
- `POST /assignments/{job_id}/complete` is mounted at the top level via
  absolute paths merged into `routes::router`; it authorizes the assignment's
  worker wallet (resolved through registration when the assignment stores a
  worker slug) or the API authority/PQ authority, updates only that worker's
  assignment, and keeps resource-receipt validation.
- Worker routes now use absolute paths merged at the API root, eliminating the
  extra `/workers` prefix and trailing-slash mismatch; a router-level test
  exercises the full `/api/v1` mounts with real signed headers.

## Frontend — `terra-web/src/lib/{signedRequest,runtime,api,evidence}.ts`, `pages/WorkerConsolePage.tsx`

- New `canonicalSignedPath(path)` resolves `${API_BASE}${path}` through
  `URL.pathname` (trailing slashes normalized), so signed payloads always use
  `/api/v1/...` whether `VITE_API_BASE` is relative or absolute.
- Applied canonical paths to worker helpers, `leaseDerivedJob`, evidence
  upload, and the signed identity / PQ rotation / PQ manifest helpers.
- `registerWorker(input, signMessage)`, `updateWorker(id, input, wallet,
  signMessage)`, `heartbeatWorker(id, wallet, signMessage)`, and
  `completeAssignment(jobId, input, wallet, signMessage)` attach
  `Authorization: Signature …`, `x-timestamp`, `x-body-hash`, and `x-wallet`;
  heartbeat signs the SHA-256 of the empty body.
- `WorkerConsolePage` requires the connected wallet signer for registration,
  heartbeat, and completion; registration binds the wallet field to the
  connected public key; selecting a worker uses the registration UUID so the
  assignments endpoint can resolve its wallet.

## Verification (executed locally 2026-12-15)

| Gate | Result |
| --- | --- |
| `cargo test -p terra-api routes::workers -- --test-threads=1` with `DATABASE_URL` | **6/6 passed** (same-wallet update, conflicting-wallet 409, wrong-wallet register rejection, heartbeat/update wallet guard, assignment listing + completion guard, router mount/canonical-path test) |
| `cargo test -p terra-api -- --test-threads=1` with throwaway Postgres 16 + PostGIS, migrations `0001`–`0070` | **337/337 passed** |
| `cargo fmt --all -- --check` | clean |
| `CARGO_INCREMENTAL=0 cargo clippy --workspace --all-targets -- -D warnings` | clean |
| `tsc -b --noEmit` / `eslint .` | clean / 0 problems |
| `vitest run` | **147/147 passed** (4 new signed-worker request tests) |
| `vite build` + `check-bundle` | PASS (entry 330.6 KB gz / initial total 337.7 KB gz ≤ 360; Cesium lazy 1072.0 KB gz ≤ 1200; total 1915.7 KB gz ≤ 1950) |

## Gaps / next

- Worker registration remains open to anyone with a wallet (by design: worker
  market is permissionless); the signature binds the worker id to wallet
  ownership and prevents takeover/replay, not Sybil registration.
- Assignment completion authorizes the assignment row's wallet; if multiple
  workers are assigned to the same `job_id`, each completion targets its own
  row.
- No deployment; migration state unchanged (`0066`–`0070` still unapplied on
  Supabase).
