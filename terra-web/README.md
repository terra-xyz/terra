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
pnpm test        # vitest run (154 tests)
pnpm preview     # Preview production build
```

If `pnpm` hangs resolving a version on your machine, call the local binaries
directly: `./node_modules/.bin/vite build` (type check via `./node_modules/.bin/tsc -b --noEmit`).

## Layout

```
terra-web/src/
├── App.tsx                 # Router shell (21 routes including aliases)
├── main.tsx                # Entry
├── pages/                  # route pages (Globe/Atlas, Demo, MvpFlow, Verifier, Portfolio, Workers, PQ, …)
├── components/
│   ├── layout/             # Navbar (data-mode switch), Sidenav
│   ├── map/                # TerraGlobe (Cesium), LeafletMap (2D), ThreeAtlasFallback, LodLadder
│   ├── atlas/              # glass window system, inspector, layers, provenance, tour
│   ├── panels/             # parcel list/detail, registration, media, road planning
│   ├── console/            # ChainLifecyclePanel on-chain MVP lifecycle
│   ├── lab/                # protocol playground modules
│   ├── settlement/         # settlement center UI
│   └── story/              # story player / export
├── lib/                    # API clients, dataMode, layers/LOD/perfTier, locale, wallet, runtime
├── store/                  # Zustand stores (appStore persists localParcels + dataMode)
├── idl/                    # terra_registry.json + terraIdentity.ts (synced from terra-core)
└── index.css               # hand-rolled utility classes + app styles
```

## Routes

| Route | Page | Purpose |
|-------|------|---------|
| `/` | → `/welcome` | Redirect |
| `/welcome` | `WelcomePage` | Landing page with atlas preview and live/demo data status |
| `/atlas` | `GlobePage` → lazy `TerraGlobe` | Immersive atlas: full-viewport map, floating chrome, single sidebar portfolio search, tool rail, cm-precision coordinates/height status bar (3D + 2D), keyless OSM / Esri World Imagery / OpenTopoMap basemaps, 2D↔3D camera preservation, LOD layer loading (planet → 1 cm), parcel/building selection with full off-chain/on-chain details, Terra Geometry Editor v1 (filled preview, rubber band, vertex drag, midpoint insert, validation), IP-based initial focus with whole-globe fallback, fast Leaflet boot preview while Cesium downloads, collapsible WASDQE/X-Y-Z navigation pad. Deep links: `?parcel=…`, `?c=lon,lat,height`. Falls back to Leaflet (2D) or Three.js when WebGL/Cesium fails |
| `/lab` | `LabPage` | Interactive experiments (`components/lab/`); deep links `?tab=vault\|pipeline\|crossborder\|playground` |
| `/lab/land` | `LandDetailPage` | Parcel record detail / viewer |
| `/demo` | `DemoPage` | Seeded scenario player (parcel registration, verification, cross-border, dispute, validator routing, spatial update, fraud review, recovery); deterministic browser preview when the scenario API is offline. Clearly labelled demo |
| `/mvp` | `MvpFlowPage` | Intent-5 flow: surveyor attestation, W3C VC, dual-signed residency, verifier |
| `/verify` | `VerifierPage` | Public VC / residency verification surface |
| `/network` | `NetworkPage` | Validator/worker network view (illustrative showcase labelled) |
| `/portfolio` | `PortfolioPage` | Wallet holdings, identity linking, spatial assets (demo notes in demo mode) |
| `/status` | `StatusPage` | Protocol + API + devnet status |
| `/transactions` | `TransactionsPage` | Demo chain explorer: simulated tx feed, failure injection, wallet-signed txs, land-version timeline |
| `/console` | `ProtocolConsolePage` | Protocol operation / API workbench |
| `/worker` | `WorkerConsolePage` | Wallet-signed worker registration, assignments and derived jobs |
| `/pq` | `PqPage` | PQ root status, checkpoints, keyset-root calculation, privacy state |
| `/stories` | `StoriesPage` | Spatial story catalogue (bundled offline demos + saved stories) |
| `/story/:storyId` | `StoryPage` | Story playback, geometry history, replay/export |
| `/disputes` | `DisputeGovernancePage` | Dispute quorum voting UI (restored from `main`) |
| `/escrow-flow` | `EscrowFlowPage` | Escrow 4-step flow UI (restored from `main`) |
| `/parcels-map` | `ParcelsMapPage` | Leaflet parcel cluster map honoring Live/Demo data mode (restored from `main`) |
| `/zk-identity` | `ZKIdentityPage` | ZK identity / proof UI (restored from `main`) |

Unknown paths and `/terra/<route>` deep links resolve through `404.html`
(SPA fallback) and redirect to `/welcome` when unmatched.

## Data modes: Live data vs Demo data

The header carries a persisted two-state switch (`terra.demo` store key
`dataMode`, implemented in `src/lib/dataMode.ts`):

- **Live data** (default): shows only records returned by the off-chain API.
  Empty responses stay empty; API failures surface errors and a "Switch to Demo
  data" action. There is no silent fallback to bundled sample data.
- **Demo data**: shows bundled illustrative parcels/roads/POIs/buildings/stats
  plus locally-created demo parcels (localStorage). It performs **no API
  writes** and no chain writes; demo labels/banners stay visible on the map,
  parcel list, parcels map and portfolio.

`RegisterParcelPanel` requires a wallet in Live mode (on-chain registration);
in Demo mode the offline draw is stored locally only. `WelcomePage` activity
shows demo events only in Demo mode. `/demo`, `/lab` playground and `/stories`
remain explicitly labelled demo/simulation surfaces regardless of map data mode.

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
- **Bundle budgets:** entry 335.8 KB gz (initial 343.1 KB gz, lazy Cesium
  1002.4 KB gz, total 1943.3 KB gz) within `scripts/check-bundle.mjs` ceilings;
  Cesium is never in the initial graph.

## IDL

`src/idl/terra_registry.json` and `src/idl/terra_identity.json` are synced from
`terra-core/idl/`; TS type helpers are generated alongside them.

**Synced (2026-12-15):** registry **181 instructions / 84 accounts / 169 events /
278 errors**; identity **20 instructions / 5 accounts / 18 events / 43 errors**.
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
`VITE_TERRA_RPC_URL`, optional `VITE_TERRA_E2E_SECRET_KEY` (local E2E only) and
`VITE_TERRA_VRF_ORACLE_SECRET` (local lifecycle demo only; required on
mainnet-beta). Program IDs are listed in the root README and
`terra-core/Anchor.toml`.

## Current status

- Build, lint, tsc, 154 vitest tests and bundle budget are green (local
  2026-12-16; CI run `49663347603` for the previous code commit).
- Live/Demo data mode and map render-on-demand shipped in Sprint 082.
- Known limitations: browser-wallet E2E is still manual; hosted provisioning
  (`osm_loaded:false`, VRF oracle key, durable evidence storage, always-on
  maintenance) is Q-032; `ThreeAtlasFallback` lacks the full Cesium nav
  HUD/flight-pad parity.
