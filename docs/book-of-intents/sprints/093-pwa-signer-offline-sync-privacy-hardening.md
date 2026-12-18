# Sprint 093 — PWA signer activation, offline sync live wiring, privacy hardening (A35/A36)

**Date:** 2026-12-18 · **Status:** implemented locally on `dev` (committed and pushed to `main`; browser/passkey sync pilot pending)

## Trigger

Book `Next up` follow-ons after `/offline` and `/passkey`: connect the unlocked PWA seed to the real signer flow, wire offline queue sync to the existing signed API, and harden RFC-016 A35/A36 privacy enforcement (global cache policy, cache invalidation, provider notifications).

## Scope delivered

### 1. PWA passkey signer activation
- `terra-web/src/lib/wallet.tsx`:
  - in-memory `passkeyKeypair` store with `activatePasskeySigner(seed)` / `clearPasskeySigner()` and `useSyncExternalStore`; never persisted/displayed;
  - local signer priority over adapter/E2E fallback for `publicKey`, `anchorWallet`, `signTransaction`/`signAllTransactions`, `send`, and `signMessage`;
  - `WalletView.isLocalSigner` + `disconnect()`; Navbar uses custom disconnect for local signer.
- `PasskeyWalletPage.tsx`: activates seed after PRF create/unlock and PBKDF2 recovery; shows active signer status/disconnect; seed not serialized into bundle JSON.
- `custodyWorkspace.ts`: `recoverWalletSeedFromJson`.
- `custodyWorkspace.test.ts`: seed ↔ `Keypair.fromSeed` public-key parity test.

### 2. Offline sync queue live wiring
- `terra-web/src/lib/api.ts`: `OfflineSyncItemInput`/batch/result/row types, `signedOfflineSyncRequest` (Ed25519 signed `POST /api/v1/offline/sync`), `api.offlineSync`, `api.offlineSyncQueue`.
- `OfflineIdentityPage.tsx`: Live-mode-only section to push parsed local queue items and fetch server queue; accepted/conflict counters, server conflict JSON, wallet/demo guards (Demo mode never makes API calls).
- `offlineWorkspace.ts`: `offlineSyncItemsToInputs` + mapping assertion in existing test.

### 3. Privacy enforcement hardening (A35/A36)
- Migration `0073_privacy_notifications_cache_epochs.sql`: `privacy_cache_epochs` + `privacy_provider_notifications` (provider FK nullable broadcast, action check, cache epoch, acknowledged_at/by_hash, indexes).
- `api/src/privacy.rs`: global default `Cache-Control: no-store` middleware (`enforce_privacy_cache_headers`/`apply_default_privacy_cache_headers`), `notification_action`, `notify_state_change` (cache epoch + per-active-provider queue rows + audit; broadcast row when no provider), `cache_epoch`, `list_notifications`, `acknowledge_notification`; local measure create/lift enqueue restrict/restore notifications and bump epoch.
- `api/src/main.rs`: middleware applied globally.
- `api/src/indexer.rs`: protocol `PrivacyState` version/state changes enqueue notifications.
- `api/src/routes/privacy.rs`: subject state response includes `cache_epoch`; `GET /privacy/notifications`, `POST /privacy/notifications/{id}/ack` (authority); `GET/POST /privacy/providers/{provider_id}/notifications[/{id}/ack]` (API authority or provider wallet address).
- `api/src/routes/components.rs`: public artifacts now `Cache-Control: public, max-age=0, must-revalidate` with conditional ETag 304; non-public remains `no-store`; global middleware preserves explicit headers.
- Tests: `privacy::tests` state-action/cache-header units; DB test `routes::privacy::tests::local_measure_emits_notifications_cache_epochs_and_ack`.

## Gates
- Rust: `cargo fmt --all -- --check` clean; `cargo clippy -p terra-api --all-targets -- -D warnings` clean.
- API: **350/350** serial against throwaway Postgres 16 with migrations `0001`–`0073` (0073 applied cleanly).
- Frontend: `tsc -b --noEmit` + `eslint .` clean; vitest **217/217** (27 files); `tsc -b` + `vite build` + `postbuild` + `check-bundle` PASS (entry **338.7 KB gz**, initial **346.1 KB gz**, lazy Cesium **1002.0 KB gz**, total **1984.4 KB gz**; ceilings 340/360/1200/2000).
- No on-chain/IDL changes. Hosted Supabase remains at 0071 (0072–0073 pending apply).

## Remaining
- Browser/passkey live pilot (create/unlock/sign transaction via `/passkey`), live offline sync browser round-trip.
- Provider notification delivery is poll/ack only (no outbound webhook or automatic storage object hard-delete); verdict enforcement outside component routes needs route-family subject resolvers.
- Hosted migration `0072`/`0073` apply and devnet program upgrades.
