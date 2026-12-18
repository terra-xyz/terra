# Sprint 097 — RFC-016 privacy enforcement for remaining public route families and identity mirrors

**Date:** 2026-12-18 · **Status:** implemented locally on `dev`; committed and pushed
to `dev` + `main`; no on-chain/IDL or schema change (hosted Supabase remains at
`0071`; devnet programs not upgraded for this tree)

## Trigger

Sprint 094 / D41 wired `PublicReadAction` / `CallerAuth` into components,
evidence, parcels, stories, and manifests, and Sprint 093 added privacy cache
epochs plus the provider notification queue. The remaining parcel-derived public
read APIs (`/api/v1/spatial`, `/rights`, `/escrows`, `/disputes`,
`/spatial-accounts`) and identity reads (`/identities/{wallet}` plus the
identity/PQ/succession chain mirrors) still served rows without consulting
finalized protocol privacy states. This sprint closes that route-family gap and
records the residual coverage limits honestly.

## Implementation

### Shared privacy helpers (`terra-core/api/src/privacy.rs`)

- `normalize_subject` canonicalizes a valid 32-byte base58 account to lowercase
  hex (the on-chain/mirror subject form) while preserving opaque subjects as
  lowercased strings. `subject_variants` returns canonical hex plus legacy
  lowercased-base58 and base58 forms; `effective_many` queries all stored
  variants but folds results back to one canonical key, so canonical hex rows and
  legacy base58 rows resolve through the same lookup.
- `effective_many` keeps latest-version precedence, expired protocol restrictions
  as `PUBLIC`, and local-measure merge rules (a local measure may protect a
  public subject but never weakens a stricter protocol decision; max 7 days).
- `CallerAuth` / `caller_auth` verify a signed request once per request for the
  API authority, an `x-wallet` Ed25519 wallet signature, or PQ headers. Owner
  checks compare canonical subjects so base58 and hex forms match. `owns_any`
  supports multi-wallet authorization; replay reuse fails closed.
- Parcel context loaders resolve `parcels.id`, `onchain_id`, and current
  `parcel_ownership.holder` (by IDs or by base58/hex pubkey with canonical/legacy
  variants). `ParcelPrivacyContext::subjects` feeds all linked subjects into
  `effective_many` / `max_state_for_keys`.
- Identity context loader resolves the app `identities` row, the typed
  `identity_accounts` chain mirror, recovery/pending-admin wallets, and
  `identity_wallet_bindings` wallets/admins; zero accounts are ignored.
- Removed the unused `is_account_subject` helper.

### Route-family enforcement

All routes below build one `CallerAuth` per request, load linked parcel/identity
contexts, batch `effective_many` privacy states, apply
`public_read_action` (`Allow` / `Redact` / `NotFound`), and exempt the parcel
holder / identity primary admin / API authority (or relevant actor wallet where
documented). Redaction is at the response layer; no protocol state is invented.

- **`routes/spatial.rs`** — `near`, `parcel_stats`, `zone_stats`, and
  `zone_parcels` enforce parcel privacy. Anonymous public rows disclose holder
  only to the owner/authority; redacted rows return placeholders
  (`name`/`status` `redacted`, geometry/area/centroid/onchain/holder cleared);
  restricted/private/tombstoned rows disappear or 404. `zone_stats` recomputes
  counts and area per caller: redacted parcels remain countable placeholders but
  their area is excluded; hidden/tombstoned parcels are excluded entirely.
- **`routes/rights.rs`** — list/get/parcel-rights reads enforce privacy. Redacted
  rows return a placeholder (`notes`/`status` `redacted`, holder/granter/expiry
  cleared); restricted/private/tombstoned rows are hidden/404. Wallet fields are
  disclosed only to the authority or the matching wallet; ordinary anonymous
  public rows omit holder/granter.
- **`routes/escrows.rs`** — list/get reads enforce privacy with owner
  (parcel holder, seller, buyer) / authority exemptions. Redacted placeholders
  zero amounts and deadlines, set status `redacted`, and clear seller/buyer/vault
  and dispute case hash; wallet fields are disclosed only to authority or the
  matching wallet.
- **`routes/disputes.rs`** — list/get reads enforce privacy with owner (parcel
  holder, filer, new owner) / authority exemptions. Redacted rows replace
  case/status/outcome/validators with placeholders; restricted/private/
  tombstoned rows are hidden/404. Wallet fields are disclosed field-by-field;
  the validator set remains authority-only. Existing privileged write routes
  (`freeze`/`adjudicate`/`execute`/`cancel`) remain authority/actor-gated.
- **`routes/spatial_accounts.rs`** — all read routes enforce privacy through
  linked asset/parcel/authority/submitter/verifier/attestor subjects: asset
  list/get, geometry-version list, 3D-model list, snapshot list, and
  point-in-time history. Redacted assets/versions/models/snapshots return
  placeholders that clear hashes, storage references, geometry/height metadata
  and wallet fields; hidden/tombstoned rows are omitted (404 on single reads).
  History filters versions independently and redacts the snapshot view. Wallet
  fields are disclosed to owners/authority or matching wallet only.
- **`routes/identities.rs`** — `get_identity_by_wallet`, the typed identity chain
  mirror, wallet-binding list, PQ-rotation mirror, and succession list now accept
  optional signed auth plus `HeaderMap`/`OriginalUri`. Reads load the linked
  identity context, apply `Allow`/`Redact`/`NotFound`, and field-level hide
  wallets/PII: sensitive identity fields (primary admin, recovery, display name,
  national ID, phone, pending admin) are disclosed only to the API authority or
  identity primary admin; bindings hide admin/wallet fields unless owned or
  authority; PQ rotations hide `requested_by` unless owner/authority/matching
  wallet; successions hide successors/validators/endorsers unless
  owner/authority or the relevant wallet. Redacted rows return placeholders;
  restricted/tombstoned rows disappear/404. Existing mirror writes still require
  their original signatures.

### Frontend signed identity requests

`terra-web/src/lib/api.ts` now sends `x-wallet` on signed identity writes:
`bindIdentity` uses `input.primary_admin`; `recordPqRotation` uses the route
`wallet`. This lets the API verify the owner wallet against the signed request
and avoids anonymous/owner ambiguity on follow-up reads. `api.test.ts` adds two
tests asserting the header, signed payload path, and body hash.

### Test support

`routes/mod.rs` adds `#[cfg(test)] test_support` for DB-backed route privacy
tests: pool/app-state setup, wallet signing with `x-wallet`, authority signing,
URI helpers, parcel/privacy-state seeding, and cleanup. Each new route test
creates isolated rows and cleans them up (including spatial mirror rows) so the
serial suite leaves the test database empty.

## Verification (local, 2026-12-18)

- `cargo test -p terra-api -- --test-threads=1` against throwaway Postgres 16
  with migrations `0001`–`0073`: **366/366 passed**, and the default parallel
  `cargo test -p terra-api` also passed **366/366** on a clean database (route
  tests use run-unique spatial coordinates and avoid global count assumptions;
  `notify_state_change` locks active provider rows while enqueueing, and the
  privacy notification test pins an isolated provider). New coverage includes:
  `privacy::tests` (canonical/legacy subject resolution, state precedence/expiry/
  local measures, `CallerAuth` wallet+authority replay safety), route regression
  tests for rights/escrows/disputes/spatial/spatial_accounts/identities, and the
  updated owner-signed identity chain mirror test.
- `cargo fmt --all -- --check` and
  `cargo clippy -p terra-api --all-targets -- -D warnings`: clean.
- Frontend: `npm run lint` clean; `npm test` **234/234** (31 files; +2
  `api.test.ts` owner-header tests); `npm run build && node scripts/check-bundle.mjs`
  PASS (entry **339.1 KB gz**, initial **346.5 KB gz**, lazy Cesium
  **1002.0 KB gz**, total **1990.7 KB gz**, within 340/360/1200/2000 budgets).
- Sprint 097 commits `a2a0a15` + `94ddfee` were pushed to `dev` + `main`; final
  CI run `50390286200` for `94ddfee` completed success across all jobs (earlier
  `a2a0a15` run `50372696291` failed only API Tests from parallel spatial zone
  interference, fixed in `94ddfee`). Pages run `50372696315` for `a2a0a15`
  succeeded and live Pages serves `assets/index-DC7xSsYt.js` (no Pages run for
  docs/API-only `94ddfee`).

## Residual gaps (explicit)

- Enforcement remains route-specific. Covered families are components, evidence,
  parcels, stories, manifests, privacy controls/notifications, spatial reads,
  rights, escrows, disputes, spatial accounts, and identity reads/chain mirrors.
  Other public route modules (`activity`, `assemblies`, `authority_registry`,
  `cross_border`, `demo_scenarios`, `derived`, `fusion`, `geo`, `health`,
  `institutional_signing`, `mirror`, `offline`, `pilot_zones`, `pq`, `providers`,
  `reconstruction`, `recovery`, `runtime`, `settlement`, `staking`,
  `subdivision`, `threshold_credentials`, `vaults`, `workers`, `world_registry`,
  `zk_proofs`) still rely on their existing authorization/public-read rules and
  are not yet wired through privacy subject resolvers.
- Redaction operates at API response serialization; stored bytes/DB rows are not
  automatically deleted, and clients that already fetched protected data are not
  retroactively scrubbed. Provider notification is poll/ack only (no outbound
  webhook integration).
- Hosted Supabase migration `0072`/`0073` apply, devnet program upgrades, real
  browser/hardware passkey pilot, and hosted provisioning (Q-032) remain
  founder/operator-gated.
