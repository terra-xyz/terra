# World Assets Layer — shared worldwide 3D buildings across all routes

## Goal

Real-world 3D houses and buildings loaded **for free, in realtime, as the user
navigates**, with honest provenance (source, license, height/mapped/estimated,
SHA-256 payload digest, cache status), available as **one shared set of assets
in every route** when the app is in the external-data mode (`demo-open`). The
same asset can be shown on the 3D globe, a building detail page, a demo
scenario, a proof card or a social-media clip without refetching or inventing
identity/ownership.

## Carrier mode

`demo-open` (`?mode=demo-open`) is the carrier mode. It is already global,
URL-synced and persisted (`terra.demo`). `live` and bundled `demo` stay
unchanged; users can opt into World Assets in `demo` mode via the status strip
checkbox if they want scripted demos with real-world geometry.

## Data sources (free, composable, worldwide)

The catalog lives in `server/worldSources.ts` (backend) and
`terra-web/src/lib/worldAssets/sources.ts` (frontend defaults). Backend catalog
wins when reachable, so new databases can be added via `WORLD_SOURCES_JSON`
without a frontend redeploy.

| Source | Coverage | Kind | Auth | Notes |
|---|---|---|---|---|
| Overpass / OpenStreetMap | Worldwide | Footprints + `height`, `building:levels`, `roof:*`, `material`, `colour` | None | 4-endpoint failover, bundled SHA-256 snapshot fallback |
| IGN Apicarto | France | Cadastral parcels | None | Joined to buildings client-side |
| 3DBAG LoD 2.2 | Netherlands | 3D Tiles mesh | None | Pinned `v20261215`, coverage-gated |
| Cesium OSM Buildings | Worldwide | 3D Tiles mesh | Free Cesium ion token (`terra-ion-token`) | Optional; enabled when token is set |
| Google Photorealistic 3D Tiles | Worldwide | Photogrammetry mesh | Free Google Maps key (`terra-google-3d-key` / `VITE_GOOGLE_3D_TILES_KEY`) | Optional; enabled when key is set |

Additional `geojson` or `overpass` providers can be registered in
`WORLD_SOURCES_JSON` and served through `/api/world-sources/buildings`.

## Architecture

```
Any route / map ── setWorldViewport(bbox) ──> window 'terra:world-viewport'
                                                       │
                                    useWorldAssetsBridge() (App.tsx)
                                                       │
                                           WorldAssetsEngine (debounced,
                                           abortable, generation-guarded)
                                                       │
                ┌──────────────────────────────────────┼──────────────────────┐
                │                                      │                      │
       fetchOpenData (direct)              /api/world-sources/*      resolveTilesets
       Overpass + IGN + snapshots          backend cache/failover    3DBAG + optional
                │                                      │              global tiles
                └──────────────┬───────────────────────┘                      │
                               ▼                                              │
                    normalize + mergeWorldAssets                              │
                    (canonical osm:way/<id>, best height                      │
                     provenance, unioned sources)                              │
                               │                                              │
                               ▼                                              │
                    useWorldAssetsStore ──mirror──> useAppStore.openData*      │
                                  │                 (all existing routes)     │
                                  └──────────────> tilesets /atlas            │
```

### Key modules

- `terra-web/src/lib/worldAssets/types.ts` — `WorldBuildingAsset`,
  `WorldCatalogEntry`, `WorldTilesetLayer`, `WorldSourceStatus`,
  `WorldAssetsFetchResult`.
- `terra-web/src/lib/worldAssets/sources.ts` — built-in catalog, coverage,
  priority, token resolution, tileset URL construction.
- `terra-web/src/lib/worldAssets/backend.ts` — catalog + cached proxy client.
- `terra-web/src/lib/worldAssets/engine.ts` — federated fetch, provenance
  events, `WorldAssetsEngine` debounce/cancel.
- `terra-web/src/lib/worldAssets/normalize.ts` — pure centroid/bbox/id/merge.
- `terra-web/src/lib/worldAssets/store.ts` — `useWorldAssetsStore`,
  `setWorldViewport`, `worldViewportFromCamera`, `useWorldAssetsBridge`.
- `terra-web/src/components/world/WorldAssetsStatus.tsx` — global compact dock
  and optional route-level status/attribution strip.
- `terra-web/src/components/world/WorldBuildingPreview.tsx` — reusable 3D
  building preview with provenance caption for any route.
- `server/worldSources.ts` + `api/world-sources.ts` + `server.ts` + `vercel.json`
  — backend catalog and server-side cached federated proxy.

## Route integration

- `App.tsx` mounts `useWorldAssetsBridge()` once and renders the compact
  `<WorldAssetsStatus />` dock on every route while the mode is active.
- `/atlas` (`GlobePage`) publishes its camera-derived viewport and consumes
  `useWorldAssetsStore.tilesets` (highest-priority active 3D Tiles layer).
- `/parcels-map` publishes its focus-derived viewport.
- All existing `demo-open` routes (`/buildings`, `/building/:id`, `/assets`,
  `/asset/:id`, `/parcel/:address`, `/claims`, ...) read the mirrored
  `useAppStore.openDataBuildings` / `openDataParcels` / `openDataAttribution`,
  so they render the exact same assets with no per-route refetch.
- To add a new 3D showcase anywhere: `<WorldBuildingPreview osmId={...} />`.
- To have a new map/viewer drive the shared layer: call
  `setWorldViewport(bbox, '/your-route')` on camera movement.

## Provenance and honesty rules

- Geometry, heights, roof forms and materials come from the source tags;
  missing heights are explicitly labelled `estimated`.
- Parcel/ownership links remain illustrative `SIMULATION` in this mode; 3DBAG
  and tileset picks return provider metadata only.
- Attribution/license lines from every active source are surfaced in the status
  strip and `/atlas` attribution text.
- Assets accumulate across viewports in the session (bounded to 1200) and are
  mirrored into the existing `sessionStorage` snapshot for instant hydration.
