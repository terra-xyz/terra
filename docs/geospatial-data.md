# Terra Geospatial Data Sources, Licences & Accuracy Limits

**Last updated:** 2026-12-18
**Applies to:** the Cesium/Leaflet/Three 3D Earth upgrade
**Related:** [`3d-earth-upgrade-assessment.md`](3d-earth-upgrade-assessment.md),
[`VISION.md`](VISION.md), [RFC-012](rfc-012-global-physical-digital-trust-architecture.md),
[RFC-013](rfc-013-spatial-intelligence-pipeline.md), Chapter 13.

Terra's 3D view is a visualization of open data and protocol records — it is
**not** a survey instrument and **not** evidence that a physical object matches
its rendered representation. Estimated, observed, evidence-backed and
validator-verified geometry remain distinct in Terra's data model and panels.

---

## 1. Terrain / elevation

### 1.1 Live global keyless terrain (default on Medium/High/Ultra)

- **Endpoint:** `https://terrain.reearth.land/cesium-mesh/ellipsoid`
- **Format:** Cesium quantized-mesh 1.0, TMS/geographic, max zoom **14**,
  vertex normals + water mask extensions. Layer metadata: Mapterhorn-merged
  global DEM blended with EGM2008 geoid undulations.
- **Attribution shown by the provider:**
  [Re:Earth Terrain](https://terrain.reearth.land/), [Mapterhorn](https://mapterhorn.com/),
  [EGM2008 (NGA)](https://earth-info.nga.mil/), [Protomaps](https://protomaps.com/),
  © [OpenStreetMap](https://www.openstreetmap.org/copyright) contributors.
- **Licence:** Mapterhorn states it adds no licence of its own and aggregates
  permissively licensed open sources (attribution list at
  `https://mapterhorn.com/attribution`).
- **Limits:** third-party community endpoint with no SLA or guaranteed uptime;
  requests are on-demand by Cesium tile LOD; `429/502/503/504` are retried with
  exponential backoff + shared cooldown and `Retry-After`; failed tiles fall
  back to parent/upsampled meshes. At zoom 14 a tile is still regional detail,
  not a city survey. Source mix varies by region.
- **UI status:** `RELIEF` badge in the atlas status bar; tooltip includes source
  and limitation note.

### 1.2 Copernicus DEM GLO-30 static pilot (Yaoundé + Zurich)

- **Source:** Copernicus DEM GLO-30 Public (2021 release), 1 arc-second ≈ 30 m,
  Cloud Optimized GeoTIFF 1°×1° tiles from the free
  [AWS Open Data bucket](https://registry.opendata.aws/copernicus-dem/)
  (`copernicus-dem-30m.s3.amazonaws.com`), no key or paid account.
- **Product type:** **Digital Surface Model (DSM)** representing the surface
  including buildings, infrastructure and vegetation. It is **not** a
  bare-earth terrain model and **not** centimetre-accurate survey data.
- **Licence / attribution:** Copernicus DEM Licence — free basis for the
  general public with attribution:
  **“Copernicus DEM GLO-30 Public © DLR e.V. and © Airbus Defence and Space
  GmbH, provided under COPERNICUS by the European Union and ESA.”**
- **Pilot files:** `terra-web/public/terrain/pilot/`
  - `index.json` — schema, source, licence, attribution, tile bounds, stats and
    SHA-256 checksums.
  - `yaounde.bin` — 256×256 int16 little-endian metres, row-major north→south,
    west→east (~131 KB).
  - `zurich.bin` — same format (~131 KB).
- **Pipeline:** `terra-web/scripts/build-terrain-pilot.py` downloads/caches the
  two source COGs and downsamples them to 256×256 (~390 m spacing within each
  1° tile). The output is committed so the app has a **zero-network fallback**
  in the two pilot regions; it is deliberately not global preprocessing.
- **Runtime:** a Cesium `CustomHeightmapTerrainProvider` subclass samples the
  grids bilinearly only for Cesium geographic tiles intersecting the pilot
  bounds up to level 12. Level 0–1 tiles stay flat so a distant view does not
  download both city files; outside the pilot tiles the heightmap is flat.
  Failed/missing files return flat tiles rather than breaking the scene.
- **UI status:** `PILOT RELIEF` badge; Terrain source selector (`Auto`, `Global
  keyless`, `Copernicus pilot`, `Flat (fast)`); note “DSM elevation (~30 m) —
  not survey data.”

### 1.3 Optional Cesium ion path

`loadIonToken()`/`saveIonToken()` and the ion terrain resolver remain available
only when a user explicitly stores a token in their own browser. Terra ships no
token, never requires an account or subscription, and the default zero-budget
path never calls ion. The token is stored only in `localStorage`.

### 1.4 NASA SRTM alternative (not bundled)

NASA SRTM 1-arc-second (SRTMGL1 v003) is a free/public-domain alternative with
near-global coverage (56°S–60°N). It is radar-derived, strongly vegetation/
surface-biased, void-filled, and some gateways require a free Earthdata login;
it is documented as a fallback dataset rather than silently introduced. AWS
Terrain Tiles (`elevation-tiles-prod` Terrarium PNGs) is another keyless
raster option if a second live provider is needed later.

### 1.5 Terrain accuracy statement

- 30 m DSM data must not be described as centimetre-accurate, bare-earth or
  surveyed terrain.
- Static pilot grids are downsampled further for preview (~390 m cells), so
  they show regional relief, not building-level ground truth.
- Renderer does not currently simulate shadows/ambient occlusion; visual
  lighting is descriptive, not measured.
- Heights in the UI are camera ellipsoid altitudes; LOD thresholds use sampled
  height above local terrain when relief is active, and zooming is clamped so
  the camera stays above the sampled surface.

---

## 2. Buildings (OpenStreetMap)

- **Source:** OSM PBF loaded by `OSM_PBF_PATH` into `terra-geo` and exposed by
  `GET /api/v1/geo/buildings?minx=&miny=&maxx=&maxy=&limit=&offset=`.
- **Licence / attribution:** © OpenStreetMap contributors, ODbL 1.0
  (attribution required; share-alike applies to derived databases).
- **Extracted attributes:** `building`, `building:part`, `height`,
  `building:levels`, `roof:shape`, `roof:height`, `building:material`,
  `building:colour`/`building:color`, `roof:material`,
  `roof:colour`/`roof:color`, `name`. API fields are optional and bounded
  strings; malformed/empty tag values are omitted.
- **Height provenance shown in UI:**
  1. `mapped` — `height=*` from OSM (labelled “not surveyed”);
  2. `levels` — `building:levels × 3.2 m + 1.5 m` approximation, shown with `~`;
  3. `estimated` — building-type fallback (e.g. `house` 6 m, `office` 16 m),
     shown with `~` and labelled estimated.
- **Roofs:** `roof:shape` is normalised into flat/gabled/hipped/pyramidal
  (with documented approximations for gambrel/mansard/dome/skillion values).
  Missing shapes default to flat, or approximate gable for small house-like
  types. `roof:height` is used where mapped, otherwise a bounded visual
  estimate. Shaped roof faces are an **approximate reconstruction from a 2D
  footprint plus tags**, not measured roof geometry.
- **Appearance:** `building:colour` (validated hex/named palette) and
  `building:material` palette drive wall colour; `roof:colour`/`roof:material`
  or a darkened wall tone drives roof colour. Invalid/unrecognised values fall
  back deterministically and are never injected as raw CSS.
- **Progressive rendering:** viewport-bounded queries start only when the
  camera is within ~8 km AGL (550 ms debounce, grid-cell dedupe, stale response
  token), remain tier-capped (`120/600/1200/2000`), draw within 6 km, and only
  High/Ultra allocate shaped roof faces (first `220/360` buildings). Medium/Low
  get flat-coloured extrusions; players can still inspect height/roof/colour
  source in the building panel. `building:part` ways are stored and labelled;
  they are not yet merged into parent-building assemblies.

### Pilot building sample (small OSM bbox checks, 2026-12-18)

| Pilot | Building ways | `height` | `building:levels` | `roof:shape` | `building:material` | `building:colour` |
|---|---:|---:|---:|---:|---:|---:|
| Yaoundé centre (3.835–3.865°N, 11.490–11.520°E) | ~1,527 | 0 | 3 | 3 | 2 | 0 |
| Zurich centre (47.369–47.378°N, 8.535–8.548°E) | ~1,436 | 11 | 328 | 73 | 3 | 10 |

Yaoundé demonstrates the common case where almost all heights are missing and
the UI correctly shows estimates; Zurich demonstrates richer mapped attribute
coverage with a sharply different landscape (Alpine relief, tile 296–2,684 m
DSM vs Yaoundé tile 374–1,207 m).

---

## 3. Context basemaps (existing, unchanged)

| Layer | Endpoint | Attribution / note |
|---|---|---|
| Satellite (default) | Esri World Imagery | Esri, Maxar, Earthstar Geographics, GIS User Community; keyless; provider terms apply |
| Streets | OpenStreetMap tile server | © OpenStreetMap contributors; obey OSM tile usage policy, do not bulk-download |
| Terrain map | OpenTopoMap | © OpenTopoMap contributors, SRTM, © OpenStreetMap contributors |

Basemap imagery is context only, not boundary or elevation evidence.

---

## 4. Attribution surfaces in the app

- Cesium credit display receives provider credits for basemaps and terrain.
- Atlas status bar shows terrain provider badge (`RELIEF`, `PILOT RELIEF`,
  `ION TERRAIN`) with a tooltip naming the source and limitation note.
- Building panel shows the OSM footprint disclaimer, height provenance,
  approximate roof form and wall colour swatch; list rows prefix estimated
  heights with `~`.
- Full static data manifest (`index.json`) embeds source, licence, attribution
  and checksums for the pilot grids.
- This document and the technical assessment are the authoritative data/limit
  record alongside RFC-013.

---

## 5. Known limits & future work

- Global keyless terrain has no uptime guarantee; a self-hosted/static
  quantized-mesh pipeline (e.g. preprocess Copernicus/SRTM tiles with GDAL or
  `cesium-terrain-builder` into object storage/CDN) is the path to production
  resilience and needs budget/storage decisions before global preprocessing.
- Static pilot grids contain two 1° tiles only; they are a fallback/evaluation
  asset, not global coverage.
- No cadastral/legal claim is made for OSM footprints or heights; Terra's
  SpatialAsset/GeometryVersion/EvidenceManifest/validator verification flow
  remains the authority for verified geometry.
- Roof material/colour are palette visualizations, not textures or validated
  surface properties; no shadow/ambient-occlusion or facade reconstruction is
  attempted.
