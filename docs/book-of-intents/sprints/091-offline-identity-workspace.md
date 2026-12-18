# Sprint 091 — Offline identity workspace UI (`/offline`)

**Date:** 2026-12-18 · **Status:** implemented locally (committed on `dev`, pushed to `main`; not browser-piloted)

## Trigger

RFC-006 §1.B.8 delivered the offline presentation/sync primitives (`offlineBundle.ts`, API `/api/v1/offline/sync` queue) but Book status still listed “offline client UI/pilot” as remaining. The next unblocked Book feature after Sprint 090 was exposing those primitives in a local, zero-network workspace and exercising the append-only conflict model.

## Scope delivered

- **`terra-web/src/lib/offlineWorkspace.ts`:**
  - `createOfflineDemoPresentation` — creates local issuer and holder Ed25519 keys, issues an offline credential, and signs a presentation with nonce/device counter/GNSS demo data; returns editable JSON, presentation hash, issuer public key and holder public key.
  - `parseOfflinePresentationJson` / `parseOfflineSyncQueueJson` — strict shape validation with user-facing errors (empty/malformed/missing fields/wrong version/invalid queue items).
  - `mergeOfflineQueueJson` — parses both queues and runs the existing append-only `mergeOfflineSyncQueues` conflict detector.
  - `offlineConflictExample` — deterministic example containing a same-nonce content mismatch and a double-enrollment conflict (different nonces, same domain/scope/nullifier bound to another identity), preserving both conflict records without silent overwrite.
- **`terra-web/src/pages/OfflineIdentityPage.tsx` (`/offline`):**
  - Local-only credential/presentation builder form (issuer, domain, jurisdiction, assurance A0–A3, optional scope hex, expiry hours), editable presentation JSON, copy/download actions, and hash/issuer/holder key facts.
  - Local verifier policy controls: low/medium/high status freshness sensitivity (defaults 7d/24h/1h), time offset simulation, strict active-issuer option, replay seen-nonce option, valid/invalid status with reasons and credential/status/issuer/revocation facts.
  - Sync queue merge workspace: local and remote queue JSON textareas, conflict-example loader, merge button, conflict count banner, merged queue JSON output.
  - No API or chain calls; works in isolation from the live API.
- **Shell integration:** lazy `/offline` route + document title in `App.tsx`; `Offline` nav item (`WifiOff`) in `Navbar.tsx`; English locale keys (other locales fall back to English per existing policy); CSS for `.pq-alert.ok`, offline textareas/pre/reasons.
- **Docs:** RFC-006 §1.B.8/status map, `IMPLEMENTATION_STATUS` D33/D36 + baselines, `REQUIREMENTS_TRACEABILITY` REQ-073/status note, `CURRENT.md`, `CHANGELOG.md`, `ROADMAP.md`, root/core/web READMEs, `SECURITY.md`, `VISION.md`, `BOOK_OF_INTENTS.md`, this sprint record.

## Tests/gates

- New `terra-web/src/lib/offlineWorkspace.test.ts` (3 tests): build + verify + JSON round-trip, malformed presentation rejection, sync queue parsing + conflict merge (nonce mismatch and double-enrollment both detected without overwrite).
- `tsc -b --noEmit` + `eslint .` clean; `vitest run` **213/213** (26 files).
- `tsc -b` + `vite build` + `postbuild.mjs` + `check-bundle.mjs` PASS: entry **337.2 KB gz**, initial **344.6 KB gz**, lazy Cesium **1002.5 KB gz**, total **1978.1 KB gz** (limits 340/360/1200/2000).
- No Rust/API/on-chain changes in this sprint.

## Remaining

Browser/pilot verification of `/offline`; optional PWA wallet-seed onboarding UI integration using `walletKey.ts`; offline sync API E2E UI wiring; no devnet change needed for the local workspace.
