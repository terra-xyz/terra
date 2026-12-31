# Sprint 101 — Shared World Assets Layer & Vercel Production as Sole Frontend Host

**Date:** 2026-12-31 · **Branch:** `main` · **Protocol scope:** no new RFC or protocol stage. External observation is not evidence, verification, consensus, ownership or legal recognition (`OBSERVATION ≠ EVIDENCE ≠ VERIFICATION ≠ CONSENSUS ≠ LEGAL RECOGNITION`).

## Intent

The app queries free worldwide geospatial databases to render real 3D buildings. Make those **same 3D houses/buildings available in every route** while in the external-data mode (`demo-open`), with provenance, height source, licence and attribution preserved, and make **Vercel** the sole canonical frontend host (retiring the legacy GitHub Pages host and its workflow).

## Delivered

### 1. World Assets Layer (`terra-web/src/lib/worldAssets/`)

- `types.ts` — `WorldBuildingAsset` (extends `ObservedBuilding` with canonical `osm:way/<id>` id, `kind`, `centroid`, `bbox`, `sources[]`, `heightQuality`, optional `modelUrl`/`tilesetUrl`), `WorldCatalogEntry`, `WorldTilesetLayer`, `WorldSourceStatus`, `WorldAssetsFetchResult`.
- `sources.ts` — built-in free catalog, coverage/priority helpers, optional token resolution for worldwide 3D Tiles providers.
- `backend.ts` — backend catalog + cached proxy client (direct upstream fallback).
- `engine.ts` — `fetchWorldAssets` / `WorldAssetsEngine` (debounced, abortable, generation-guarded viewport federation; emits `OpenDataStoryEvent` telemetry).
- `normalize.ts` — pure shoelace centroid, footprint bbox, canonical id, best-height-provenance merge with source union.
- `store.ts` — `useWorldAssetsStore`, `setWorldViewport`, `worldViewportFromCamera`, `initialWorldViewport`, `useWorldAssetsBridge` (single engine mounted once in `App.tsx`).
- `index.ts` — public exports.

Free composable sources: Overpass/OSM footprints worldwide (4-endpoint failover + SHA-256 bundled snapshot fallback), IGN Apicarto French parcels, 3DBAG LoD 2.2 NL 3D Tiles (pinned `v20261215`), plus optional worldwide 3D Tiles when the user supplies a free Cesium ion token (`terra-ion-token`) or Google Maps key (`terra-google-3d-key` / `VITE_GOOGLE_3D_TILES_KEY`). Additional `overpass`/`geojson` providers can be registered server-side via `WORLD_SOURCES_JSON`.

### 2. Cross-route integration

- `App.tsx` mounts `useWorldAssetsBridge()` once and renders the compact `<WorldAssetsStatus />` dock on every route while the mode is active.
- `GlobePage.tsx` publishes its camera-derived viewport via `setWorldViewport` and consumes shared `useWorldAssetsStore.tilesets` (its duplicate local `OpenDataFetcher` was removed).
- `ParcelsMapPage.tsx` publishes its focus-derived viewport.
- `useWorldAssetsStore.ingest` mirrors accumulated assets/parcels/links/rights/parties/evidence/attribution into `useAppStore.openData*` and `saveOpenDataSessionSnapshot`, so all existing `demo-open` routes (`/buildings`, `/building/:id`, `/assets`, `/asset/:id`, `/parcel/:address`, `/claims`, `/demo`, `/stories`) share the exact same assets without per-route refetching.
- Reusable components: `components/world/WorldAssetsStatus.tsx` and `WorldBuildingPreview.tsx` (3D building preview with height/source provenance caption for demos/social clips).

### 3. Backend catalog & cached federated proxy

- `api/world-sources.ts` (self-contained Vercel Function; local Express preview re-exports from `server/worldSources.ts`):
  - `GET /api/world-sources` — catalog + endpoint descriptors.
  - `GET /api/world-sources/tilesets?bbox=` — active tileset layers.
  - `GET /api/world-sources/buildings?bbox=` — 5 min positive cache + 30 min SWR, 4-endpoint Overpass failover, SHA-256 payload digest, attribution/cache headers.
- Wired into `server.ts` (`/api/v1/world-sources/*`), `vercel.json` rewrites.

### 4. Vercel production as sole canonical host

- Canonical live URL: **https://terra-nu-five.vercel.app/**.
- Removed `.github/workflows/deploy-pages.yml` and replaced all legacy GitHub Pages URL references across docs, READMEs, runbook and source comments with the Vercel origin. The negative origin regression assertion in `terra-web/scripts/prerender-shares.test.mjs` remains as a guard against old-origin leakage. Historical CI run IDs in the Book remain factual history; canonical host statements now point to Vercel.
- Set encrypted Vercel Secrets (`production,preview,development`): `API_AUTHORITY_PUBKEY`, `CORS_ALLOWED_ORIGINS`, `DATABASE_URL`, `GITHUB_TOKEN`, `IPFS_GATEWAY_URL`, `RUST_LOG`, `S3_*`, `TERRA_ENV`, `TERRA_RPC_URL`, `TERRA_ZK_MODE`, `VRF_ORACLE_PUBKEY`. Keyed RPC URLs stay server-side only (`TERRA_RPC_URL`); `VITE_TERRA_RPC_URL` remains public devnet. Three hyphen-named Render-side keys (`terra-deploy`, `terra-render-api`, `terra-vrf-oracle`) are not valid Vercel env var names and were not stored there.
- Updated `docs/deployment-runbook.md` §4 and `terra-web/README.md` Deployment to Vercel CLI workflow.

## Verification

- Frontend `tsc -b` clean; vitest **503/503** (65 files, incl. 6 new `worldAssets/normalize.test.ts` cases); `npm run build` PASS. Pre-existing ESLint debt in untouched pages unchanged.
- Live Vercel production (`terra-ld66rz7hz-ej-816d` → `https://terra-nu-five.vercel.app`):
  - `/api/world-sources` → 5-source catalog 200; `/api/world-sources/tilesets?bbox=4.8,52.3,4.9,52.4` → 3DBAG NL tileset 200; `/api/world-sources/buildings?bbox=2.350,48.855,2.353,48.857` → live OSM building features 200; `/api/health` → healthy (`render_api` healthy, `render_osm: true`, `render_storage: s3-ipfs`); `/atlas?mode=demo-open` → SPA 200.
- Deploy fixes made along the way: Vercel's per-function bundler needed `api/world-sources.ts` self-contained (shared logic now lives there and is re-exported for local dev), and rewritten subpaths must be parsed from `req.url` because `_path` is not populated reliably.

## Honest boundaries

- Worldwide 3D buildings are procedural extrusions of live OSM footprints plus coverage-gated 3DBAG NL 3D Tiles; global photogrammetric/3D Tiles meshes require a user-provided free Cesium ion token or Google key.
- No official worldwide cadastral parcel source; outside IGN France, parcels drawn in `demo-open` remain illustrative (`SIMULATION`), never legal ownership.
- Public Overpass instances can rate-limit/504; client cache (5 min + 30 min SWR) and server cache mitigate but do not guarantee an SLA.
- Vercel Functions env vars are set; hosted Render env was not modified in this sprint (no Render CLI available).
