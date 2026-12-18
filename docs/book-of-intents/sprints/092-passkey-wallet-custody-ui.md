# Sprint 092 — PWA passkey wallet custody workspace (`/passkey`)

**Date:** 2026-12-18 · **Status:** implemented locally (committed on `dev`, pushed to `main`; not browser-passkey-piloted)

## Trigger

RFC-006 Rev. B made PWA-first passkey seed custody a permanent rule: random Ed25519 seed wrapped by HKDF-SHA-256(WebAuthn PRF) → AES-256-GCM with an independent PBKDF2 recovery envelope. `walletKey.ts` implemented the primitives but had no user-facing onboarding/custody workspace and no combined PRF + recovery create flow.

## Scope delivered

- **`terra-web/src/lib/walletKey.ts`:**
  - extracted shared `createPasskeyPrfOutput` helper from `createPrfProtectedWallet` (no behavior change);
  - new `createPrfProtectedWalletWithRecovery` returning `PrfProtectedWalletWithRecovery` (PRF envelope + independent PBKDF2-SHA-256 recovery envelope over the same random Ed25519 seed; seed never derived from PRF or biometrics).
- **`terra-web/src/lib/custodyWorkspace.ts`:**
  - strict `parsePrfWalletBundleJson` (credential ID, 32-byte public key, PRF envelope, optional recovery envelope);
  - `parseRecoveryEnvelopeJson`, `createRecoveryOnlyWallet` (random seed + PBKDF2 envelope), `recoverWalletPublicKeyFromJson` (decrypts seed and returns public key), `randomHex`.
- **`terra-web/src/pages/PasskeyWalletPage.tsx` (`/passkey`):**
  - capability readout (`detectWebAuthnPrf`: WebAuthn, platform authenticator, PRF extension);
  - create passkey wallet form (passkey/display name, recovery secret + confirmation) → encrypted bundle JSON with copy/download; displays public key, credential ID, recovery envelope scheme and explicitly states raw seed is never shown/stored;
  - unlock form requiring fresh user-verified passkey assertion via `unlockPrfProtectedWallet`; checks unlocked public key equals bundle public key before reporting success;
  - recovery-only fallback create + recover flow using PBKDF2 envelopes for browsers/authenticators without PRF;
  - no API or chain calls; no seed persisted in localStorage.
- **Shell/docs:** lazy `/passkey` route + title in `App.tsx`; link from Portfolio wallet card (`PortfolioPage.tsx`); English locale keys (other locales fallback); RFC-006 status/implementation map; `IMPLEMENTATION_STATUS` D33/D37 + baselines, `REQUIREMENTS_TRACEABILITY` REQ-073/status note, `CURRENT.md`, `CHANGELOG.md`, READMEs/SECURITY/VISION/BOOK_OF_INTENTS, this sprint record.

## Tests/gates

- New `custodyWorkspace.test.ts` (3 tests): recovery-only round-trip + wrong-secret rejection, PRF bundle validation/malformed rejection, malformed recovery envelope rejection.
- `tsc -b --noEmit` + `eslint .` clean; vitest **216/216** (27 files); `tsc -b` + `vite build` + `postbuild.mjs` + `check-bundle.mjs` PASS: entry **338.1 KB gz**, initial **345.5 KB gz**, lazy Cesium **1002.5 KB gz**, total **1983.6 KB gz** (ceilings 340/360/1200/2000).
- No Rust/API/on-chain changes; live browser + passkey authenticator pilot remains.

## Remaining

Live browser passkey create/unlock pilot on a PRF-capable authenticator; wiring an unlocked local signer into the wallet adapter/E2E flow; hosted deploy of the new frontend bundle.
