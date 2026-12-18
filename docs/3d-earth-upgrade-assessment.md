# Terra 3D Earth Experience — Technical Assessment

**Date:** 2026-12-18
**Scope:** Frontend visualization, geospatial data integration and navigation upgrade.
**Constraints:** zero budget, no replacement of Cesium/Leaflet/Three, no new paid APIs or
accounts, preserve map routes, Live/Demo isolation, provenance vocabulary and bundle budgets.
**Related:** [`VISION.md`](VISION.md), [RFC-012](rfc-012-global-physical-digital-trust-architecture.md),
[RFC-013](rfc-013-spatial-intelligence-pipeline.md), Chapter 13
(`docs/book-of-intents/chapters/13-global-spatial-data-delivery-and-progressive-visualization.md`).

---

## 1. Current state (verified before changes)

### What already works

- **Engine:** `TerraGlobe.tsx` uses an engine-only `CesiumWidget` (no Viewer widget
  chrome) to keep the lazy map chunk smaller; `LeafletMap` is the 2D editor/fallback and
  `ThreeAtlasFallback` covers WebGL loss. `AtlasMap` wraps the single implementation.
- **Imagery:** keyless Esri World Imagery (default), OpenStreetMap and OpenTopoMap
  providers with attribution strings and tier-capped maximum levels.
- **Rendering economics:** `requestRenderMode` with `maximumRenderTimeChange = Infinity`
  on Low/Medium, resolution scaling, MSAA by tier, FPS watchdog with automatic tier
  step-down, GPU/software-renderer detection, and a lazy Cesium chunk behind a Leaflet
  boot preview.
- **Camera and navigation:** smooth focus fly-to, custom wheel zoom preserving the
  cursor ground point, one-finger orbit and two-finger pan/pinch, a 3D navigation HUD
  with orbit/free/ground/object modes, presets, keyboard movement and a gizmo.
- **Progressive LOD:** 9-level `LOD_LEVELS` height ladder; parcels, roads, POIs and
  buildings enter only after threshold heights; viewport-bounded OSM building queries
  capped by graphics tier (`120 / 600 / 1200 / 2000`).
- **Rendering metadata hooks:** parcels, buildings, runtime scene nodes, fetched GLB
  assets and optional 3D Tiles already render in the same Cesium scene.
- **Bundle discipline:** Cesium is a lazy route chunk; budgets are entry `≤340 KB gz`,
  initial `≤360 KB gz`, Cesium `≤1200 KB gz`, total `≤2000 KB gz`. Measured baseline
  before this upgrade: entry `338.8`, initial `346.2`, Cesium `1002.0`, total
  `1984.6 KB gz` — **~15 KB total gzip headroom**, and only ~1.2 KB on the entry chunk.

### What is missing or weak

1. **Terrain is effectively disabled.** `TIER_SETTINGS.*.terrain` is `false` for every
   tier, so `resolveTerrain()` never runs and the globe always uses
   `EllipsoidTerrainProvider`. The keyless quantized-mesh source already in
   `cesiumTerrain.ts` (`terrain.reearth.land`, Mapterhorn/EGM2008) is not reachable in
   the UI, and there is no local/static pilot terrain, no terrain attribution surfacing
   and no terrain accuracy/model-type disclosure.
2. **Visual Earth reads as a 2D map on a flat ball.** `skyAtmosphere`,
   `showGroundAtmosphere` and scene fog are disabled; lighting is always off. Elevation
   differences, atmospheric depth and horizon perspective are absent.
3. **Buildings are uniform extrusions.** The OSM parser only extracts `height` and
   `building:levels`; `building:part`, `roof:shape`, `roof:height`,
   `building:material` and `building:colour` are discarded. Every building renders with
   the same blue-grey material, a flat roof and a hard-coded fallback height. The
   building panel's "Height (est.)" is derived from footprint area rather than the
   actual extrusion height.
4. **Provenance is not visible per building.** Estimated fallback heights, levels-derived
   heights and mapped heights are indistinguishable on the globe and in the panel. This
   conflicts with the Terra rule that visual realism must not imply verified reality.
5. **Camera/orbit picking is ellipsoid-only.** Wheel/target/orbit center picks use
   `camera.pickEllipsoid`, so once real terrain is active the orbit target can sit below
   the surface and zoom/pan feel detached from the ground.
6. **Building fetching waits 2.2 s** after the last camera tick and is not cancellable;
   terrain tile fetching has retry/cooldown but no credit registration or status badge.
7. **No explicit pilot data/verification.** There is no small, offline-safe elevation
   pilot and no documented accuracy/source/licence record for the two pilot cities.

### Reference comparison (interaction ideas only)

`littleearth.web.app` is a Three.js city twin with a dark, cinematic shell, a globe
city selector, bundled static city GLB assets and a staged "streaming 3D" progress
screen. Its city scenes look dense because geometry and textures are pre-authored per
city; it is not a general arbitrary-place data pipeline.

Ideas worth adapting to Terra (without copying its stack):

- Staged, honest loading feedback (what is streaming: imagery / terrain / buildings).
- A globe that reads as an atmosphere-wrapped planet at overview scales, then hands off
  to a street-scale scene with a preserved camera target.
- Strong visual hierarchy: distant cities stay light, close buildings get material
  variety and roof detail only on demand.
- Simple, always-available orientation/zoom controls with gentle inertial motion.

Terra's advantage is arbitrary-place live data and protocol provenance; the upgrade must
keep that rather than become a pre-baked city showcase.

---

## 2. Free dataset assessment

| Dataset | Role | Model / resolution | Coverage & access | Licence / attribution | Key limitations |
|---|---|---|---|---|---|
| **Copernicus DEM GLO-30 Public** | Pilot static relief (implemented for Yaoundé + Zurich) | **DSM** (buildings, infrastructure, vegetation included), 1 arc-second ≈ 30 m source, 1°×1° COG tiles | Global land minus a small set of not-yet-public countries; AWS Open Data `copernicus-dem-30m` S3, no key | Copernicus DEM Licence — free, worldwide, commercial/non-commercial with attribution: © DLR e.V. / Airbus Defence and Space GmbH, provided under COPERNICUS by the EU and ESA | Not bare-earth; ~metre vertical accuracy at best, not centimetre surveying; water gaps; downsampled pilot grids are for visualization only |
| **NASA SRTM 1-arc-second (SRTMGL1 v003)** | Alternative / reference | Radar-derived near-DSM/aspect/vegetation-biased, ≈30 m | Near-global 56°S–60°N (void-filled); distributed by NASA/USGS (some gateways require free Earthdata login) | Public domain (NASA/USGS); attribution expected | Mission-era surface (buildings/vegetation bias), voids in steep terrain, no polar coverage, not a survey datum |
| **Mapterhorn / Re:Earth quantized mesh** | Live global keyless terrain (existing URL enabled) | Quantized-mesh 1.0, vertex normals + water mask; blended Mapterhorn DEM with EGM2008 geoid undulations; level 0–14 | Global `https://terrain.reearth.land/cesium-mesh/ellipsoid`; keyless; community/best-effort endpoint | Re:Earth Terrain + Mapterhorn + EGM2008 (NGA) + Protomaps + OpenStreetMap; Mapterhorn aggregates permissively licensed open sources and adds no own licence | Third-party endpoint: no SLA, shared service can rate-limit (429) or disappear; max zoom 14; DSM/source mix varies by region; retry + fallback required |
| **AWS Terrain Tiles (Terrarium PNG)** | Future fallback / pipeline input | Raster heightmaps, SRTM/GMTED/ETOPO etc. blended, zoom 0–15 | Keyless S3 `elevation-tiles-prod`, AWS Open Data | Elevation data attribution per AWS registry; mixed open sources | Raster, heavier than quantized mesh, Web Mercator tiling; not wired in this sprint |
| **OpenStreetMap buildings** | Existing footprints + attributes | Vector footprints; optional `height`, `building:levels`, `building:part`, `roof:shape`, `roof:height`, `building:material`, `building:colour` | Extracted from configured PBF (`OSM_PBF_PATH`) into the API; arbitrary bbox query | © OpenStreetMap contributors, ODbL 1.0 (attribution + share-alike on derived databases) | User-contributed; coverage/attribute completeness varies dramatically by city; missing heights are common and must be labelled estimates |
| Existing Esri World Imagery / OSM / OpenTopoMap tiles | Context basemaps | Raster XYZ | Keyless endpoints already in `TerraGlobe` | Provider attribution shown in Cesium credits | Esri terms are not open data; OSM tile servers have usage policy/rate limits; keep request-on-demand and fallback |

### Pilot data check (before implementation)

Small OSM bbox samples around the two pilot centres:

- **Yaoundé (3.835–3.865°N, 11.490–11.520°E):** ~1,527 building ways; **0** `height`
  tags, **3** `building:levels`, **3** `roof:shape`, **2** `building:material`; mostly
  `building=yes`. Fallback geometry/labels are essential here.
- **Zurich (47.369–47.378°N, 8.535–8.548°E):** ~1,436 building ways; **11** `height`,
  **328** `building:levels`, **73** `roof:shape`, **10** `building:colour`,
  **5** `roof:material/colour`. Good attribute coverage but still mostly non-surveyed.

Elevation check from Copernicus GLO-30 COG tiles (`N03_00_E011_00` and
`N47_00_E008_00`): Yaoundé tile range ≈ **374–1,207 m** (city centre ≈ 707 m); Zurich
tile range ≈ **296–2,684 m** (city centre ≈ 409 m, nearby Uetliberg/Albis relief much
higher). Both tiles are DSM, not bare-earth.

---

## 3. Implementation plan (incremental, no engine replacement)

### Phase 1 — Modular terrain with a free default and pilot fallback

- Refactor `cesiumTerrain.ts` into a provider registry with explicit metadata
  (`id`, label, model type, resolution, attribution, licence, notes):
  - `keyless` global quantized mesh (Re:Earth/Mapterhorn) — primary for Medium+.
  - `copernicus-pilot` — lightweight static Copernicus GLO-30 heightmap grids for
    Yaoundé and Zurich under `public/terrain/pilot/`, sampled by a Cesium
    `CustomHeightmapTerrainProvider` restricted to pilot tiles; flat outside.
  - Optional existing Ion token path retained only as an explicit, user-configured
    upgrade (never subscribed/required).
- Enable terrain on Medium/High/Ultra; Low stays flat for weak devices. Fallback chain:
  Ion (only if user supplied a token) → keyless global → Copernicus pilot → flat
  ellipsoid; failed tiles degrade to parent/upsampled tiles.
- Add terrain provider selection (Auto / Global keyless / Copernicus pilot / Flat) with
  persisted preference, attribution metadata and hard rate-limit/cooldown notes.
- Register terrain credits in Cesium's credit display and surface terrain status +
  “DSM · not a survey” wording in the atlas status/controls.

### Phase 2 — OSM building attributes, materials and progressive roofs

- Extend `terra-geo` OSM extraction and `/geo/buildings` API with optional
  `roof_shape`, `roof_height_m`, `material`, `colour`, `roof_material`, `roof_colour`
  and `building_part` (ways with `building:part` accepted), with parsing bounds.
- Frontend building model helpers: height provenance (`mapped` / `levels` /
  `estimated`), roof height, sanitized colour/material palette, deterministic fallback
  appearance. Never present fallback/levels-derived heights as surveyed.
- Render attribute-based wall/roof colours, flat roofs by default, and real roof faces
  (gabled / hipped / pyramidal approximation) only for close, higher-tier buildings
  (progressive roof budget). Keep terrain-relative placement and selection picking.
- Fix `BuildingPanel` to show actual height plus source/provenance wording (mapped OSM
  tag vs levels-derived vs estimated; OSM is not a survey).

### Phase 3 — Visual atmosphere, navigation and loading efficiency

- Add deep-space background, sky/ground atmosphere and subtle fog on capable tiers;
  preserve readable night/contrast and leave Low tier lightweight.
- Use terrain-aware ground picking for wheel zoom, orbit target and touch pan; smooth
  focus fly durations capped to avoid long swoops; keep request-on-demand and inertia.
- Reduce building fetch latency after camera motion (debounced ~0.5 s, stale-request
  abort/ignore) while preserving viewport bounds and tier caps.
- Surface terrain model/attribution and building height provenance without weakening
  Live/Demo isolation or existing route behavior.

### Phase 4 — Verification and documentation

- Unit tests for terrain provider metadata/fallback ordering, pilot heightmap sampling,
  OSM attribute parsing, building provenance/colour/roof math, and existing
  lod/navigation/search suites.
- Pilot evaluation of Yaoundé and Zurich: terrain elevation, building footprint/height
  coverage, rendered result, camera navigation, load behavior.
- Frontend `tsc -b --noEmit`, `eslint .`, `vitest run`, production build + bundle check;
  Rust `fmt`/clippy/tests for geo-engine + API changes.
- Update Book/CHANGELOG/README with sources, licences, attribution and accuracy limits.

---

## 4. Performance and bundle risks

| Risk | Mitigation |
|---|---|
| Total bundle headroom ~15 KB gz; entry chunk ~1.2 KB | No new dependencies; compact provider/building helpers in lazy map chunk; minimal entry/locale additions; verify `check-bundle` after each step |
| Terrain GPU/CPU cost on weak devices | Low tier flat; Medium+ only; requestRenderMode on Medium; retries/cooldown on keyless tile 429s; static pilot grids lazily fetched per city, 256×256 int16 ≈ 128 KB each |
| Building draw calls explode near dense cities | Existing tier cap + viewport bbox; roof faces only for a small nearest subset on High/Ultra; distance display conditions; flat simplified extrusions below that |
| OSM API latency/load | Keep debounce/grid dedupe, only query near (<40 km), ignore stale responses; no full-world load |
| External tile endpoint availability or policy changes | Modular providers with fallback to local Copernicus pilot then flat; document no SLA and attribution; no paid dependency introduced |
| Visual effects hurt low-end GPUs | Atmosphere/fog gated by tier; no shadows or post-processing; keep MSAA/resolution scaling tier-driven |
| Provenance ambiguity | Every height carries its source classification; OSM/DSM labels and "not a survey" limits documented and shown in UI |

---

## 5. Pilot acceptance checklist

- [ ] Yaoundé and Zurich show real relief from the pilot/global provider; flat fallback
      still works offline.
- [ ] Buildings render with attribute colours/materials where mapped; missing heights
      are visibly labelled as estimates.
- [ ] Roof shapes use mapped `roof:shape` where available, otherwise clearly
      approximate geometry.
- [ ] Planet → city transitions stay smooth; wheel/drag/touch orbit and zoom remain
      stable; terrain target picking does not jump.
- [ ] Existing atlas, demo, claims, parcel, wallet, offline and passkey routes remain
      intact; Live/Demo isolation preserved.
- [ ] Frontend checks and production build/bundle pass; Rust tests for changed API/geo
      code pass; docs record sources, licences, attribution and limitations.

---

## 6. Attribution & accuracy statement (to carry into UI/docs)

- **Terrain:** Copernicus DEM GLO-30 Public © DLR e.V. / Airbus Defence and Space GmbH,
  provided under COPERNICUS by the European Union and ESA; DSM includes buildings and
  vegetation; ~30 m source spacing, not centimetre-accurate surveying data. Global
  keyless mesh: Re:Earth Terrain / Mapterhorn / EGM2008 (NGA) / Protomaps /
  OpenStreetMap. Static pilot grids are downsampled for interactive preview only.
- **Buildings:** © OpenStreetMap contributors, ODbL 1.0. Footprints and tags are
  user-contributed and may be incomplete or approximate; heights derived from
  `building:levels` or type fallbacks are estimates, not measurements or verified
  geometry.
- **Provenance:** visual realism is not evidence of physical verification. Terra's
  estimated / observed / evidence-backed / validator-verified geometry states remain the
  authority for any spatial record.
