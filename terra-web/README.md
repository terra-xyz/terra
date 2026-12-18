# Terra Web

React 19 + Vite frontend for Terra — the public atlas, claims and verification
surfaces, the scenario player, protocol consoles, and spatial stories.

> Part of Terra — read [`../docs/VISION.md`](../docs/VISION.md) (the north star)
> first, then the [root `../README.md`](../README.md) for repo status and
> [`../docs/book-of-intents/work/CURRENT.md`](../docs/book-of-intents/work/CURRENT.md)
> for active state.

**Live site:** <https://terra-xyz.github.io/terra/> — published by
`.github/workflows/deploy-pages.yml` on pushes to `dev` or `main` touching
`terra-web/**`. The Pages build points at the hosted API
`https://terra-gscx.onrender.com/api/v1` and the public devnet RPC; the site
stays usable without the API through the explicit **Demo data** mode and
honest empty/error states in **Live data** mode.

## Stack

- **React 19** + **TypeScript** + **Vite**
- **CesiumJS** 3D atlas with a keyless **2D Leaflet** fallback and a
  WebGL-free **Three.js** fallback (`components/map/`)
- **Solana wallet adapter** (`@solana/web3.js`, `@coral-xyz/anchor`)
- **Zustand** state, **React Router** (`BrowserRouter`, basename from
  `import.meta.env.BASE_URL`)
- **pnpm** package manager
- **No CSS framework** — `src/index.css` contains a hand-rolled utility stylesheet
  plus app styles; there is no Tailwind and none may be added

## Scripts

```bash
pnpm install --frozen-lockfile

pnpm dev         # Vite dev server (serves at /)
pnpm build       # tsc -b && vite build && postbuild (404.html + .nojekyll)
pnpm build:check # build + bundle-budget gate (R-012)
pnpm lint        # ESLint (CI gate)
pnpm test        # vitest run (204 tests)
pnpm preview     # Preview production build
```

If `pnpm` hangs resolving a version on your machine, call the local binaries
directly: `./node_modules/.bin/vite build` (type check via `./node_modules/.bin/tsc -b --noEmit`).

## Layout

```
terra-web/src/
├── App.tsx                 # Router shell (23 routes including aliases)
├── main.tsx                # Entry
├── pages/                  # route pages (Globe/Atlas, Demo, MvpFlow, Verifier, Portfolio, Workers, PQ, …)
├── components/
│   ├── layout/             # Navbar (data-mode switch), Sidenav
│   ├── claims/             # Claim evidence list with browser hash re-check
│   ├── map/                # AtlasMap shared wrapper → TerraGlobe (Cesium), LeafletMap (2D), ThreeAtlasFallback
│   ├── atlas/              # glass window system, inspector, layers, provenance, tour
│   ├── panels/             # parcel list/detail, registration, media, road planning
│   ├── console/            # ChainLifecyclePanel on-chain MVP lifecycle
│   ├── lab/                # protocol playground modules
│   ├── settlement/         # settlement center UI
│   └── story/              # story player / export
├── lib/                    # API clients, claims/evidenceUpload, dataMode, layers/LOD/perfTier, locale, wallet, runtime
├── store/                  # Zustand stores (appStore persists localParcels + dataMode)
├── idl/                    # terra_registry.json + terraIdentity.ts (synced from terra-core)
└── index.css               # hand-rolled utility classes + app styles
```

## Routes

| Route | Page | Purpose |
|-------|------|---------|
| `/` | → `/welcome` | Redirect |
| `/welcome` | `WelcomePage` | Landing page with atlas preview and live/demo data status |
| `/atlas` | `GlobePage` → lazy `AtlasMap` → `TerraGlobe` | Immersive atlas: shared Atlas map element, floating chrome, single sidebar portfolio search, tool rail with default-hidden 3D/navigation logo (opens the 3D HUD only on the main 3D map; mobile hides map controls while open), deterministic cm-precision zoom/status bar (`1.00 cm` exact max), keyless OSM / Esri World Imagery / OpenTopoMap basemaps, 2D↔3D camera preservation, LOD layer loading (planet → 1 cm), parcel/building selection with full off-chain/on-chain details, Terra Geometry Editor v1, IP-based initial focus, fast Leaflet boot preview. Deep links: `?parcel=…`, `?c=lon,lat,height`. Falls back to Leaflet (2D) or Three.js when WebGL/Cesium fails |
| `/lab` | `LabPage` | Interactive experiments (`components/lab/`); deep links `?tab=vault\|pipeline\|crossborder\|playground` |
| `/lab/land` | `LandDetailPage` | Parcel record detail / viewer |
| `/demo` | `DemoPage` | Fully local Demo data mode scenario player (forces Demo mode): deterministic browser previews with zero API/chain writes, shared Atlas map element without 3D navigation HUD, bundled demo parcels |
| `/mvp` | `MvpFlowPage` | Intent-5 flow: surveyor attestation, W3C VC, dual-signed residency, verifier |
| `/verify` | `VerifierPage` | Public VC / residency verification surface |
| `/network` | `NetworkPage` | Live API jurisdictions/registries in Live mode; demo validator/routing simulator only in Demo mode |
| `/portfolio` | `PortfolioPage` | Wallet holdings, identity linking, spatial assets (demo notes in demo mode) |
| `/status` | `StatusPage` | Protocol + API + devnet status |
| `/transactions` | `TransactionsPage` | Demo chain explorer: simulated tx feed, failure injection, wallet-signed txs, land-version timeline |
| `/console` | `ProtocolConsolePage` | Protocol operation / API workbench |
| `/worker` | `WorkerConsolePage` | Wallet-signed worker registration, assignments and derived jobs |
| `/pq` | `PqPage` | PQ root status, checkpoints, keyset-root calculation, privacy state |
| `/offline` | `OfflineIdentityPage` | RFC-006 local presentation builder/verifier + append-only queue merge; Live-mode signed sync push/fetch to `/api/v1/offline/sync` (Demo mode makes no API calls) |
| `/passkey` | `PasskeyWalletPage` | PWA-first passkey wallet custody workspace: WebAuthn PRF-seeded envelope create/unlock, PBKDF2 recovery fallback, encrypted bundle import/export, and active in-memory signer connection via `wallet.tsx` (no seed display/persistence, no network calls) |
| `/stories` | `StoriesPage` | Spatial story catalogue: bundled offline demos only in Demo mode; saved API stories + creator only in Live mode |
| `/story/:storyId` | `StoryPage` | Story playback, geometry history, replay/export |
| `/disputes` | `DisputeGovernancePage` | Dispute quorum voting UI (restored from `main`) |
| `/escrow-flow` | `EscrowFlowPage` | Escrow 4-step flow UI (restored from `main`) |
| `/parcels-map` | `ParcelsMapPage` | Parcel map using the shared Atlas map element (no separate Leaflet-only map); honors Live/Demo data mode |
| `/claims` | `ClaimsBoardPage` | Wallet-gated devnet claims board: only **My claims** and **Validator queue** views; create claim on shared Atlas polygon map, browser SHA-256 evidence upload + on-chain Evidence anchor, hash re-check, approve/observation/attestation/quorum flow, owner review lock, honest program-schema notices |
| `/parcel/:address` | `ParcelPublicPage` | Public no-wallet readback of a Claim PDA: status/quorum, parcel, evidence SHA-256 + URL + re-check, validator addresses, and Solana Explorer links for every indexed tx |
| `/zk-identity` | `ZKIdentityPage` | ZK identity / proof UI (restored from `main`) |

Unknown paths and `/terra/<route>` deep links resolve through `404.html`
(SPA fallback) and redirect to `/welcome` when unmatched.

## Data modes: Live data vs Demo data

The header carries a persisted two-state switch (`terra.demo` store key
`dataMode`, implemented in `src/lib/dataMode.ts`). Modes are fully isolated:

- **Live data** (default): shows only records returned by the off-chain API /
  chain, never bundled demo rows/buildings/activity/stories; empty responses
  stay empty and failures surface errors. Demo-labelled banners were removed
  from the UI and locales.
- **Demo data**: routes linked to demo (`/demo`, `/story/demo-*`, `?demo=1`)
  force Demo mode. `/demo` runs only the deterministic local scenario engine
  (zero API calls, zero chain writes), uses bundled demo parcels, hides saved
  API stories/network profiles, and shows demo activity only. Demo mode's map,
  parcels map, parcel list, registration, portfolio, welcome, activity feed,
  stories and network views show demo/local content only.
- `RegisterParcelPanel` requires a wallet in Live mode (on-chain registration);
  in Demo mode the offline draw is stored locally only. `/claims` and
  `/parcel/:address` refuse to touch the chain in Demo mode and offer a direct
  switch to Live data. In Live mode `/claims` is wallet-gated; `/parcel/:address`
  needs no wallet and reads the public RPC directly.

## Atlas data, basemaps and performance

- Basemaps are **keyless**: Streets → OpenStreetMap, Satellite → Esri World
  Imagery, Terrain → OpenTopoMap. Cesium Ion stays disabled
  (`Cesium.Ion.defaultAccessToken = ''`); an optional token can be set per
  browser in localStorage for world terrain.
- **Render-on-demand:** low/medium tiers set `scene.requestRenderMode = true`
  and `scene.maximumRenderTimeChange = Infinity`, so Cesium sleeps while the
  camera is idle (measured ~48–60 fps idle rAF vs ~15–18 fps before the fix on
  the Intel HD 510 test host) instead of redrawing every frame. Manual renders
  are requested on data changes, selection, terrain, tilesets and camera
  commands; WASD/QE navigation runs its own rAF loop so it works under
  request-on-demand.
- **Progressive disclosure and budgets:** `lib/lod.ts` and `lib/perfTier.ts`
  gate parcels/roads/POIs/buildings by camera height and graphics tier; the
  FPS watchdog only auto-steps the tier down in `Auto` mode. Camera readouts are
  throttled to 100 ms to reduce full-page React renders. Flat tiers keep globe
  lighting off. Demo GLB houses load only in Demo mode, within 4 km, capped and
  single-flight. The 2D Leaflet fallback uses canvas rendering (`preferCanvas`).
- Demo mode derives its rows from `lib/demoData.ts`; live mode never substitutes
  demo buildings/roads/houses.
- **One Atlas element:** `components/map/AtlasMap.tsx` wraps the single
  `TerraGlobe` implementation and is used by `/atlas`, `/demo`, `/parcels-map`
  and the `/claims` polygon editor. The 3D navigation HUD is opt-in
  (`enableNavigation`) only on the main Atlas 3D map, defaults hidden behind the
  left-rail 3D/navigation logo, and is never rendered in 2D or embedded maps.
  On small screens opening it hides `.map-controls`; the rail stays reachable.
- **Deterministic centimetre zoom:** `lib/lod.ts` exports `MIN_ZOOM_HEIGHT =
  0.01`, `MAX_ZOOM_HEIGHT = 50_000_000`, `clampZoomHeight` and
  `zoomHeightByFactor`; `TerraGlobe` captures wheel events before Cesium,
  scales camera position along the ground-target ray with an exact height snap,
  and uses the same exact clamp for touch pinch, buttons and LOD jumps. Repeated
  max-zoom attempts always read `1.00 cm` (`0.01 m`).
- **Bundle budgets:** entry 336.2 KB gz (initial 343.6 KB gz, lazy Cesium
  1003.6 KB gz, total 1971.2 KB gz; total ceiling raised 1950 → 2000 KB for the
  lazy claims board/public readback routes) within `scripts/check-bundle.mjs`;
  Cesium is never in the initial graph.

## IDL

`src/idl/terra_registry.json` and `src/idl/terra_identity.json` are synced from
`terra-core/idl/`; TS type helpers are generated alongside them.

**Synced (2026-12-17):** registry **183 instructions / 85 accounts / 170 events /
281 errors**; identity **38 instructions / 15 accounts / 33 events / 67 errors**.
After changing programs, regenerate from `terra-core` (`make idl` / `./build.sh`)
and copy both JSON IDLs into `terra-web/src/idl/`.

## Deployment (GitHub Pages)

- `vite.config.ts` reads `TERRA_BASE_PATH` (the deploy workflow sets `/terra/`);
  local `pnpm dev` / `pnpm preview` stay at `/`.
- `index.html` derives `CESIUM_BASE_URL` from `%BASE_URL%`, and runtime assets go
  through `lib/assets.ts`.
- `scripts/postbuild.mjs` copies `index.html` to `404.html` (SPA deep links) and
  writes `.nojekyll`.
- `.github/workflows/deploy-pages.yml` builds `terra-web` on pushes to `dev` or
  `main` touching `terra-web/**`, with
  `VITE_API_BASE=https://terra-gscx.onrender.com/api/v1` and
  `VITE_TERRA_RPC_URL=https://api.devnet.solana.com`.

Production bundles are public, so `lib/constants.ts` drops loopback API bases
and keyed RPC URLs unless `DEV=true` or
`VITE_ALLOW_EMBEDDED_RPC_KEY=1` is explicitly set. `scripts/check-bundle.mjs`
fails the build if either survives into `dist/`; the Pages workflow never passes
a secret.

## Environment

Configured via Vite env vars (see `.env.example`): `VITE_API_BASE`,
`VITE_TERRA_RPC_URL`, `VITE_TERRA_PROGRAM_ID` (defaults to the devnet program),
optional evidence storage (`VITE_IPFS_API_URL`, `VITE_IPFS_GATEWAY`,
`VITE_ARWEAVE_UPLOAD_URL`, `VITE_EVIDENCE_UPLOAD_URL`), optional
`VITE_TERRA_E2E_SECRET_KEY` (local E2E only) and `VITE_TERRA_VRF_ORACLE_SECRET`
(local lifecycle demo only; required on mainnet-beta). Program IDs are listed in
the root README and `terra-core/Anchor.toml`.

## Current status

- Build, lint, tsc, **221/221** vitest tests (29 files) and bundle budget are
  green locally (2026-12-18 working tree; entry 338.8 KB gz, initial 346.2 KB gz,
  lazy Cesium 1002.0 KB gz, total 1984.6 KB gz; total budget 2000; includes
  `walletKey.test.ts` WebAuthn PRF flow + PBKDF2 recovery tests,
  `passkeySigner.test.ts` local signer/tx/message tests, `pwa.test.ts` manifest/SW
  tests, `custodyWorkspace.test.ts` passkey bundle/recovery + Solana Keypair parity
  helpers, `offlineWorkspace.test.ts` presentation/queue + sync mapping helpers,
  and renamed TDUN/personhood tests). Last committed baseline: Sprint 089 code `b8cf963` /
  `9eebfc6` + API-only `80101c7` + docs `566a182`, vitest **204/204** (24 files),
  bundle 1971.2 KB gz, CI run `50116037579` `green` and Pages run `50116037864` success.
- Shared Atlas map element, rail-opened 3D-only navigation HUD, deterministic
  1 cm max zoom, full Demo/Live isolation, `/claims` claims board and public
  `/parcel/:address` readback shipped in Sprint 085.
- Sprint 086 shipped the devnet `terra_registry` upgrade (slot `533617474`,
  ProgramData sha256 `c12e01bc86668eb1…` matches local `.so`) and ClaimReview
  flow: `/claims` and `/parcel/:address` read/write on-chain approve/reject
  decisions + 128-byte reasons, non-owner enforced in the program, with
  2-approval quorum auto-verification. `./scripts/claims-e2e.sh` is the
  one-command 3-keypair E2E flow.
- Rev. B identity modules: `lib/personhood.ts` uses scoped `ScopedPersonhoodAttestation`/`ScopedNullifier` PDAs (`["nullifier", domain, scope, N]`) with legacy domain `d0` fallback and never displays nullifiers; `lib/assurance.ts` implements A0–A3 assurance + verifier operation matrix + MHE edge scorer; `lib/tdun.ts` implements TDUN federated mode (`composeFederatedUniqueness`) and threshold-mode OPRF (ristretto255 + DLEQ) + threshold Ed25519 reference (advisory audit only; never a coding prerequisite); `lib/walletKey.ts` implements PWA-first random Ed25519 seed custody wrapped by HKDF-SHA-256(WebAuthn PRF) → AES-256-GCM with a PBKDF2 recovery envelope; `lib/offlineBundle.ts` implements signed offline presentations with cached-key/status TTLs and append-only sync conflict detection (nonce mismatch/double-enrollment flagged, never overwritten); `/offline` (`OfflineIdentityPage.tsx` + `lib/offlineWorkspace.ts`) exposes local presentation build/verify and queue merge plus Live-mode signed sync push/fetch (`api.offlineSync`/`offlineSyncQueue`) with server payload merge (`offlineSyncRowsToItems`); `/passkey` (`PasskeyWalletPage.tsx` + `lib/custodyWorkspace.ts` + `passkeySigner.ts`) exposes PWA-first passkey wallet creation/unlock with independent PBKDF2 recovery fallback and activates the unlocked seed as the in-memory `useWallet()` signer (seed never displayed/persisted). Installable PWA shell: `public/manifest.webmanifest`, `public/sw.js` (app-shell cache bypassing `/api/` + cross-origin), 192/512 PNG icons, production registration in `main.tsx`.
- Identity/personhood UI: `lib/personhood.ts` reads `PersonhoodAttestation` /
  `PersonhoodIssuer` over RPC and derives the personhood PDAs; Portfolio binds
  the identity PDA on-chain (`bind_identity`) before the API mirror and shows
  `Personhood verified` / no-attestation / revoked states with a pseudonymous
  nullifier (no PII on-chain). Program: issuer allowlist + global
  `PersonhoodNullifier` PDA (`one identity per nullifier`), issuer + owner
  signatures, renewal/revocation/verify. Pilot caveat: registry admin is the
  bootstrap deployer key and cross-issuer shared-nullifier derivation/issuer
  independence are not yet piloted; advisory review is recommended, not a gate.
- Evidence adapters are tested (`evidenceUpload.test.ts`, 7 tests: local
  preview, IPFS, Arweave, generic endpoint, hash re-check/errors) and evidence
  cards tag providers; unconfigured local references are explicitly labelled
  `Local preview — not publicly resolvable`. Fresh-clone README E2E and a mock
  Kubo-compatible IPFS upload + gateway re-check path were verified on devnet.
- Claim evidence writes the claim-bound `Evidence` PDA **and** claim-bound
  `EvidenceManifest` (`["claim_evidence_manifest", claim, submitter, nonce]`)
  + `EvidenceArtifact` (`["evidence_artifact", manifest, 0]`) PDAs with hash
  and URL in one `add_claim_evidence` transaction; board/public evidence cards
  show Manifest/Artifact explorer links and mark pre-existing evidence as
  `Legacy Evidence PDA`. Task-bound manifests for VerificationTask flows are
  separate. Public IPFS/Arweave endpoints are still not configured in Pages,
  so uploads remain labelled local preview unless env-configured; live-site
  Phantom extension flow remains to be run manually.
- Existing limitations: browser-wallet E2E is still manual; hosted provisioning
  (`osm_loaded:false`, VRF oracle key, durable evidence storage, always-on
  maintenance) is Q-032; `ThreeAtlasFallback` lacks the full Cesium nav
  HUD/flight-pad parity.
