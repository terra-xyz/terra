# Sprint 094 — PWA end-to-end closure, privacy route-family coverage, offline sync merge UX

**Date:** 2026-12-18 · **Status:** implemented locally on `dev` (committed and pushed to `main`; real hardware-passkey browser pilot remains manual)

## Scope delivered

### 1. PWA/passkey end-to-end
- **Installable shell:** `public/manifest.webmanifest`, `public/sw.js` (same-origin GET app-shell cache; network-first navigations; skips `/api/` and cross-origin), `public/icons/icon-192.png` + `icon-512.png`, `index.html` manifest/theme/apple-touch links, production SW registration in `main.tsx`, `pwa.test.ts`.
- **Signer flow:** `lib/passkeySigner.ts` owns the in-memory `Keypair` store + subscription + `signPasskeyTransaction` / `signPasskeyAllTransactions` / `signPasskeyMessage`; `wallet.tsx` uses it for local signing/sending; `passkeySigner.test.ts` verifies PRF-envelope unlock → active signer → Solana transaction/signature verification → subscription/clear.
- **Passkey create/unlock flow test:** `walletKey.test.ts` mocks WebAuthn PRF create/get credentials and verifies `createPrfProtectedWalletWithRecovery` → PRF decrypt → recovery envelope decrypt → `unlockPrfProtectedWallet` all yield the same public key/seed.

### 2. Privacy enforcement coverage (A35/A36)
- `privacy.rs`: `PublicReadAction` / `public_read_action[_for]`, `CallerAuth` / `caller_auth` (authority/wallet/PQ signed request verification once per request).
- Route verdicts:
  - **Components** (existing): redaction/owner/artifact no-store.
  - **Evidence**: list/get redaction placeholders; verification/file 403 on redacted; tombstoned/hidden 404 unless owner/authority; `private, no-store` on file responses.
  - **Parcels**: list/get redaction/omission with holder/authority disclosure.
  - **Stories**: list/get/replay/geojson redaction/omission with author/authority auth.
  - **Manifests**: list/get redaction + hidden/tombstone omission; signed/signed-PQ list/get filtering (suppressed bodies).
- Tests: unit tests for redaction/action mapping + DB-backed evidence privacy assertions; existing API suite passes.

### 3. Offline sync UX
- `GET /api/v1/offline/sync/{wallet}` includes stored `payload` (API test asserts payload).
- `offlineWorkspace.offlineSyncRowsToItems` maps server rows; `/offline` fetch loads them into the remote queue JSON and merges with local queue using append-only conflict detection, displaying conflicts.
- Frontend mapping test updated.

## Gates (local)
- API: **355/355** serial against throwaway Postgres 16 with migrations `0001`–`0073`; `cargo fmt` + `cargo clippy -p terra-api --all-targets -- -D warnings` clean.
- Frontend: `tsc -b --noEmit` + `eslint .` clean; vitest **221/221** (29 files); `tsc -b` + `vite build` + `postbuild` + `check-bundle` PASS (entry **338.8 KB gz**, initial **346.2 KB gz**, lazy Cesium **1002.0 KB gz**, total **1984.6 KB gz**; ceilings 340/360/1200/2000). Built `dist/` includes manifest, service worker, icons.
- No on-chain/IDL changes; hosted Supabase remains at 0071 (`0072`–`0073` pending apply).

## Remaining (manual/ops)
- Real browser + hardware passkey authenticator pilot on `/passkey`; live offline sync browser round-trip.
- Hosted Supabase migration `0072`/`0073` apply and devnet program upgrades.
