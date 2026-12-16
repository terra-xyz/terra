# Sprint 083 — Centimetre map zoom, Terra Geometry Editor v1, IP/globe initial focus, single search, full parcel details, faster map boot

Date: 2026-12-16. Code commits `ef799e7` + follow-up `38abdd9`, docs sync `def6d3c` on `dev`/`main`
(frontend-only; no on-chain program, API route, or database migration changed).

## Request

Founder requested: centimetre-level map zoom in both 3D and 2D with matching
coordinate/height precision; fix map overlays hidden behind the floating nav
header (measure readout); live parcel registration wallet-gated while demo
registration stays local/demo-only; faster map loading in 3D and 2D; remove the
automatic `?c=0.00000,0.00000,14888` default and either geolocate from IP or
show the whole globe; show all parcel data on selection; remove the duplicate
floating search box and keep the sidebar search; implement a proper parcel
geometry editor (Blender/Polygonal-Lasso-inspired); and eliminate the Cesium
`RangeError: Too many properties to enumerate` polygon crash.

## Map precision and camera behaviour

- `terra-web/src/lib/lod.ts`: added LOD level 8 (`lodCentimeter` /
  `lodRevealCentimeter`, 1 cm), extended height break at 2 m and zoom mapping
  through zoom 26, plus `leafletZoomFromHeight` and `heightFromLeafletZoom`.
  Localized LOD labels/descriptions in en/fr/ru/zh.
- `terra-web/src/components/map/TerraGlobe.tsx`: Cesium `minimumZoomDistance`
  now `0.01` m (1 cm), zoom factor 2, perspective/orthographic near plane
  `0.001`; 2D↔3D morph restores the camera height down to `0.01` m instead of
  clamping to 100 m, re-applies the near plane, and reports the restored camera
  explicitly; intermediate morph camera positions are ignored; camera readout
  tolerance shrinks with height; keyboard/axis navigation scales to millimetre
  steps at close zoom. Follow-up commit `38abdd9`: rapid 2D/3D toggles complete any in-flight
  `scene.morph` before starting the next transition and skip restore when the
  captured cartographic is non-finite, eliminating the observed `DeveloperError:
  position has a NaN component` race in dev-server logs.
- `terra-web/src/pages/GlobePage.tsx`: status bar shows cm (`1.00 cm`) and 7
  decimal coordinates below 1 m; share links and `?c=` use the same
  height-aware precision (`formatCameraParam`).
- `terra-web/src/components/map/LeafletMap.tsx`: max zoom 26 with fractional
  zoom steps, `leafletZoomFromHeight` focus, camera reporting for the fallback
  status bar.

## Initial location, URL and globe fallback

- New `terra-web/src/lib/geolocate.ts` + `geolocate.test.ts`: keyless IP
  geolocation (get.geojs.io primary, ipwho.is fallback), session cache, parser
  validation, never throws. On first load with no `?c=`, no `?parcel=`, and no
  selected parcel, the page flies to the approximate IP city at 25 km; if that
  fails or the user has interacted, the neutral `GLOBE_OVERVIEW`
  (`{longitude: 0, latitude: 20, height: 20_000_000}`) remains.
- `terra-web/src/lib/constants.ts`: split `GLOBE_OVERVIEW`, `PILOT_FOCUS`
  (Soa demo helper) and `DEFAULT_FOCUS` alias; demo settlement/lab helpers use
  `PILOT_FOCUS`.
- `GlobePage.tsx`: page never writes `?c=` until there is real user map/camera
  interaction (pointer/wheel/touch/keyboard/search/goto/reset/zoom), so the
  auto-generated default camera query is gone. URL/share camera parameters
  preserve centimetre precision.

## Terra Geometry Editor v1 (Cesium + Leaflet fallback)

- `TerraGlobe.tsx`: shared draw overlay with translucent polygon fill from the
  third valid vertex, rubber-band dashed line to the live cursor, larger first
  vertex with close-ring hint, coloured vertex handles, midpoint insertion
  handles, connecting boundary, area label at the centroid, validation colours
  (draft orange-red, valid sky-blue/emerald, invalid red), close via first
  vertex / Finish / double-click, vertex dragging (with Cesium camera controls
  suppressed during drag), midpoint insert both while drawing and while editing
  a closed draft, and proper Entity-id resolution from `scene.pick`.
- `LeafletMap.tsx`: mirrored fill, rubber-band line, draggable vertex markers
  with midpoint insert, first-vertex close, labels, validation colours and
  geometry cleanup; canvas rendering remains enabled.
- `GlobePage.tsx` + `RegisterParcelPanel.tsx`: lifted `validateRing` into the
  page, live validity/area/centroid/label props, resume-drawing without
  discarding a closed draft, drag/midpoint hints, vertex list with remove and
  undo, and 7-decimal centroid display. Map clicks are quantized to `1e-7°`
  (~1 cm) by `snapPoint`, but remaining map-derived coordinates are still
  **proposed geometry**, not survey-grade physical measurement; registration
  still records a representation commitment, not legal title or verified
  reality.
- New `geo.test.ts` covers `sanitizeRing`; `lod.test.ts` expanded.

## Cesium polygon crash mitigation

- Root cause context: the map rendered bundled `continents.geojson` through
  `GeoJsonDataSource` plus parcel/building/runtime polygons. The crash was a
  Cesium polygon worker `RangeError: Too many properties to enumerate` inside
  `computeRhumbLineSubdivision`.
- Removed the `GeoJsonDataSource.load('continents.geojson')` basemap overlay;
  imagery renders the globe instead, and labeled Cesium named imports keep the
  bundle smaller.
- Added `sanitizeRing` in `lib/geo.ts` (filters non-finite/out-of-range points,
  drops consecutive duplicates and the closing point, requires ≥3 points) and
  applied it to Cesium parcels/buildings/runtime extents and draw fills, and to
  Leaflet parcel/building rings. Invalid fills are omitted defensively.

## Header overlay, single search, full parcel details, demo isolation

- `index.css`: measure readout sits below the floating header
  (`top: header + 70px`, z-index 1160 under header 1200); mobile rule mirrors
  it. Floating search-pill CSS removed.
- Deleted `AtlasSearchPill.tsx` and its render/imports; only the sidebar
  "Your portfolio" search remains.
- `OffChainParcelPanel.tsx` and `ParcelPanel.tsx`: full record details (area,
  perimeter, vertices, created/updated, holder, geometry centroid/bbox/sha256,
  parcel PDA, full geometry hash, status/rights/infrastructure, actions).
  `GlobePage.tsx` links on-chain ↔ off-chain records by `onchain_id` or
  holder+name in both directions and adds an "Open verification media" action.
- `RegisterParcelPanel.tsx`: live mode requires a connected wallet and
  registers on-chain (button disabled without wallet, explicit message); demo
  mode stores locally only with a demo label; no API write in demo mode.
  `GlobePage.tsx` skips runtime manifest/quadtree API calls and disables manual
  manifest creation in demo mode.

## Faster map boot

- Replaced `Viewer` with engine-only `CesiumWidget` (no Viewer widget chrome),
  reducing the lazy Cesium chunk from ~1072 to **1002.4 KB gz**.
- Route-split the Cesium globe from `GlobePage`; the atlas shell renders
  immediately and a lightweight non-interactive Leaflet preview shows tiles
  while Cesium downloads. Leaflet/Three fallbacks remain lazy; preconnects for
  Esri/OSM/OpenTopoMap added; removed the bundled continents request.
- Under a simulated throttled network (400 KB/s, 150 ms latency), the atlas
  shell appeared and the Leaflet preview (24 tiles) rendered before Cesium
  finished loading.

## Validation

- Frontend gates (2026-12-16): `tsc -b --noEmit` clean; `eslint .` clean;
  `vitest run` **161/161** (17 files; +3 geolocate tests, +2 sanitizeRing tests,
  extended LOD tests); `tsc -b && vite build && postbuild && check-bundle`
  PASS — entry **333.4 KB gz**, initial **340.8 KB gz**, lazy Cesium
  **1002.4 KB gz**, total **1934.1 KB gz**.
- Browser-verified on local dev/preview (Chrome/CDP):
  - Cesium 3D and 2D `0.01 m` height readout `3.8661000°, 11.5154000°`,
    `1.00 cm`, `Zoom detail 8`; 2D↔3D toggle preserved the cm camera and near
    plane; no console exceptions.
  - Geometry editor: 3-vertex polygon showed `draw-fill`, `draw-line`,
    `draw-rubber`, `draw-mid-*`, `draw-label`, valid status and area; midpoint
    click inserted a 4th vertex; closing by first vertex stopped drawing; drag
    moved vertex #2 with the camera fixed; demo mode showed 12 parcels + 12
    buildings without the Cesium RangeError.
  - WebGL-disabled fallback (CDP with all WebGL contexts forced null) rendered
    Leaflet tiles, drew a 3-vertex polygon with label, and closed on the first
    marker without exceptions.
  - Measure bar measured at `y=80` (header bottom `y=68`), z-index 1160 vs
    header 1200; no `.atlas-search-pill` in DOM; single sidebar search.
  - IP geolocation flew to Yaoundé (`3.8661°, 11.5154°`, 25 km) with no `?c=`
    query in the URL; globe fallback remains when unavailable.
  - Parcel selection in demo showed full off-chain detail (area, perimeter,
    vertices, created/updated, holder, geometry centroid/bbox/sha256, actions).
  - Demo registration added a 13th local parcel and showed the local-only
    confirmation; no `POST /api/v1/parcels` observed; live register button was
    disabled without a wallet.
- No backend/on-chain changes; prior hosted smoke 14/14 applies unchanged.

## Publication and CI/Pages verification

- Pushed `dev` and fast-forwarded `main` to `def6d3c` on `terra-xyz`; follow-up
  morph guard `38abdd9` was committed and pushed on top.
- GitHub Actions **CI run `49688333182` completed success** for `def6d3c`
  (all jobs, including Frontend Type Check + Tests, API Build/Tests, On-chain
  Program Tests incl. BPF + Localnet Lifecycle E2E, and Secret Scan).
- GitHub Actions **Deploy frontend to GitHub Pages run `49688333147` completed
  success** for `def6d3c`. The live bundle at
  <https://terra-xyz.github.io/terra/assets/index-D8WQayt0.js> contains the
  Sprint 083 strings (`Geometry editor`, `Continue drawing`,
  `Centimetre (1 cm)`, `Reset to global view`); live `/atlas` browser smoke
  rendered the Cesium canvas at the IP-focused Yaoundé view (`3.8661°,
  11.5154°`, 25 km, Zoom detail 4) with no `?c=` query, one sidebar search
  input, zero `.atlas-search-pill` elements, and only the pre-existing live
  API 401/400 responses (`/manifests`, `/geo/buildings`) in the console.

## Limits / follow-up

- IP location is approximate city-level and keyless; failure silently keeps
  the whole-globe view.
- Map picking remains geographic/reference-derived, not survey-grade; the
  editor preserves the distinction between proposed geometry, evidence, and a
  validated registry record.
- Browser-wallet live registration from hosted Pages remains pending founder
  browser E2E (unchanged).
