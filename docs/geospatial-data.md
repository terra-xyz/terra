# Terra Geospatial Data Sources, Licences & Accuracy Limits

**Last updated:** 2026-12-28
**Applies to:** the Cesium/Leaflet/Three 3D Earth upgrade and the read-only
open-data demo mode (`demo-open`)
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

## 3. Administrative boundaries (/network map)

**Sources:** [Natural Earth](https://www.naturalearthdata.com/) vector data
(public domain, no requirements) and optional live
[geoBoundaries](https://www.geoboundaries.org/) gbOpen ADM1 (Open Data Commons
Open Database License 1.0, CORS enabled, OSM-derived) for selected countries.

| Asset | Source | Output | Notes |
|---|---|---|---|
| Country boundaries (world view) | `ne_50m_admin_0_countries.geojson` (1:50m, 0.02° DP) | `terra-web/public/countries.geojson` | 242 features with `code` (ISO alpha-2 where available, otherwise `ADM0_A3`), `name`, `continent`, `iso3`; ~999 KB |
| High-resolution country outlines | `ne_10m_admin_0_countries.geojson` (1:10m, 0.001° DP) | `terra-web/public/network-countries-hr/<code>.json` | 242 lazy per-country files (~8.9 MB total); drawn as a detailed outline overlay for the selected country |
| Sub-jurisdictions (admin-1, all countries) | `ne_10m_admin_1_states_provinces.geojson` (1:10m, 0.005° DP) | `terra-web/public/network-subjurisdictions/<code>.json` | 241 lazy per-country files covering 4,596 state/province polygons for every country in Natural Earth (e.g. Mongolia 22, Nigeria 37); ~11.5 MB total on disk, only one country file fetched per selection |
| Live high-detail admin-1 | geoBoundaries API `gbOpen/{ISO3}/ADM1/` → `gjDownloadURL` | normalized in browser (`normalizeGeoBoundariesAdm1`) | Optional enhancement fetched after the bundled fallback; replaces admin-1 geometry when available, preserves local codes/cities/profile overrides by `shapeISO`/name and appends illustrative communities; cached per session; falls back silently offline or on rate limit |
| Validator jurisdiction membership | derived (point-in-polygon over presence) | `terra-web/public/network-validators.json` | Adds `subJurisdictionCode`, `subJurisdictionName`, `subJurisdictionCentroid` to each demo validator |

**Reproducible build:** `terra-web/scripts/build-network-geo.mjs` downloads
(caches under `node_modules/.cache/terra-network-geo/`), simplifies, and writes
all bundled files. Coordinates are rounded to 4 decimals; simplification uses
Douglas-Peucker (0.02° world countries, 0.001° high-res country outlines,
0.005° admin-1). The earlier 1:110m country dataset (~10.7k points) was replaced
with 1:50m (~53k points) and per-country 1:10m outlines so borders follow real
delimitation far more closely.

**Nested jurisdiction model:** each `network-subjurisdictions/<code>.json` is a
GeoJSON FeatureCollection. Feature properties carry `code`, `countryCode`,
`name`, `type`, `level` (`state` for admin-1; `community` for nested levels),
`parentCode` (country code for states, state code for communities), `centroid`
`[lon, lat]`, `bounds`, matched demo `cities`, optional `profileOverride`, and
`source` when replaced by geoBoundaries. The map renders admin-1 polygons when
a country is selected and recurses through `parentCode` so community-level
entries can nest under any state. Three community entries (`NG-LA-LEKKI`,
`NG-LA-IKEJA`, `KE-110-KIBERA`) are **illustrative demo records** with no
polygon (`illustrative: true`) that prove the hierarchy; they are not evidence
of community boundaries.

**Jurisdiction profiles:** `network-jurisdictions.json` carries an illustrative
`profile` per demo country (validation notice days, approvals/signatories,
tenure/freehold, tax cadence, required documents, illegal-without-documents
flag), and sub-jurisdiction entries may carry `profileOverride` (e.g. Lagos
notice/signatories, Nairobi, illustrative communities). The sidebar merges
parent → child profiles for the selected scope and labels them **illustrative
demo** — not legal advice or an authoritative statement of law.

**Validator placement privacy:** at build time each demo validator's presence
point is matched to an admin-1 polygon, producing a jurisdiction membership and
centroid. When a country file is loaded, membership is re-checked live with
point-in-polygon against the detailed geometry. The `/network` map draws
validator markers at the jurisdiction centroid (spread on a small ring when
several share one) rather than at the presence coordinates, so the map shows
*which jurisdiction* a validator belongs to and never exact GPS. (The demo
dataset still contains synthetic presence coordinates needed by the geo
eligibility simulator; do not publish real validator coordinates in production.)

**Precision & zoom limits:** the Leaflet map supports zoom 2–19 with a metric
scale control and lazy high-detail geometry, and shows approximate area and
perimeter computed from the displayed polygon. No free open dataset provides
centimetre-accurate legal country/jurisdiction boundaries — Natural Earth and
geoBoundaries are generalised cartographic/OSM-derived outlines. Terra's
centimetre-level precision (Atlas geometry editor, 1 cm zoom) applies to
proposed/verified parcel geometry, not to sovereign delimitation. These
outlines are visualization context, not survey measurements, cadastral parcels
or a legal delimitation opinion; names, codes and disputed-boundary
representations follow the providers' default viewpoints.

---

## 4. Context basemaps (existing, unchanged)

| Layer | Endpoint | Attribution / note |
|---|---|---|
| Satellite (default) | Esri World Imagery | Esri, Maxar, Earthstar Geographics, GIS User Community; keyless; provider terms apply |
| Streets | OpenStreetMap tile server | © OpenStreetMap contributors; obey OSM tile usage policy, do not bulk-download |
| Terrain map | OpenTopoMap | © OpenTopoMap contributors, SRTM, © OpenStreetMap contributors |

Basemap imagery is context only, not boundary or elevation evidence.

---

## 5. Attribution surfaces in the app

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

## 6. Known limits & future work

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

---

## 7. Live open-data demo mode (`demo-open`, implemented 2026-12-28)

This mode is a **read-only external observation** layer. It does not write to
the Terra API or database, does not create runtime manifests, does not create
claims or chain transactions, and never upgrades external geometry to
evidence, verification, consensus, ownership or legal recognition. Every
observed feature carries its source, licence, attribution, retrieved timestamp,
adapter/schema version, cache status and payload/feature SHA-256 digests
(payload integrity only, not authenticated truth).

### 7.1 Parcel source — IGN Apicarto Cadastre (France)

- **Endpoint:** `https://apicarto.ign.fr/api/cadastre/parcelle?geom=<GeoJSON
  Polygon>&_limit=200` (bbox as GeoJSON `Polygon`, bounded viewport).
- **Adapter version:** `ign-cadastre-v3`; coverage gate is France only.
- **Fields:** cadastral reference (`idu`), section, number, containment/area
  and other provider properties preserved as a sidecar attribute map. Geometry
  is parsed through shared `geo.ts` helpers so every Polygon/MultiPolygon part
  and hole is retained in maps, metrics and spatial joins.
- **Licence / attribution:** IGN Apicarto open data — BD Parcellaire (Licence
  Ouverte / Etalab), **“IGN Apicarto — BD Parcellaire © Etat français”**.
- **Limits:** external observation, not surveyed or Terra-verified geometry;
  no cadastral parcel adapter exists for Cameroon (Yaoundé/Douala) and none is
  fabricated.

### 7.2 Building source — OpenStreetMap Overpass (worldwide)

- **Endpoints (in order):** canonical
  `https://overpass-api.de/api/interpreter`, community mirror
  `https://overpass.private.coffee/api/interpreter`, OSM France
  `https://overpass.openstreetmap.fr/api/interpreter`, and VK Maps
  `https://maps.vk.com/osm/tools/overpass/api/interpreter`; bounded viewport
  QL for `way["building"]` / `way["building:part"]`; requests use
  `referrerPolicy: 'no-referrer'` (Overpass returns HTTP 406 when a browser
  sends a cross-site `Referer`) and a `User-Agent: TerraOpenDataDemo/1.0`
  header where the runtime allows it (browsers use their own UA). Public
  Overpass instances can be overloaded or temporarily unreachable; the adapter
  falls through the ordered mirrors and the bundled snapshot / static Yaoundé
  fallbacks remain the offline safety net.
- **Adapter version:** `overpass-buildings-v3`.
- **Licence / attribution:** OpenStreetMap (ODbL) — **© OpenStreetMap
  contributors**.
- **Height provenance:** `mapped` (`height=*`), `levels`
  (`building:levels × 3.2 m + 1.5 m`, shown with `~`), `estimated`
  (building-type fallback, shown with `~`); none are surveyed measurements.
- **Provider tags** are preserved as a sidecar; OSM element identity is kept
  as `osm:<type>/<id>`. No parcel, owner or Terra verification is inferred
  from a building.

### 7.3 Spatial join

Building centroids are tested against parcel polygon parts (with holes
respected) entirely in the browser (`spatialJoin.ts`). Result is explicitly
`high` (one containing parcel), `ambiguous` (multiple containing parcels) or
`unassigned`; it is described in UI as a client-side spatial join, never a
legal boundary determination or ownership link.

### 7.4 Bundled AOI snapshot fallback

- Manifest: `terra-web/public/open-data/index.json` (`schemaVersion: 1`) lists
  artifacts with provider, kind, bbox, retrieved timestamp, licence,
  attribution, adapter version, exact SHA-256 and feature count.
- Committed central Paris AOI (`2.344,48.85` → `2.361,48.863`):
  `paris-ign-parcels.json` (200 features, 192 KB) and
  `paris-overpass-buildings.json` (2984 features, 2.7 MB), generated by
  `scripts/generate-open-data-snapshot.mjs`. These are static public assets,
  **not JavaScript bundle assets** (excluded from the R-012 JS gzip gate).
- Runtime verifies the manifest schema, bbox containment, artifact SHA-256 and
  artifact schema before use; results are labelled `bundled-fallback` (never
  `live`) and verification failure is reported as `OPEN_DATA_SOURCE_ERROR`.
- Only the Paris AOI is bundled; other AOIs rely on live IGN/Overpass.

### 7.5 Yaoundé / Douala honest fallback

- IGN does not cover Cameroon, so non-France viewports emit
  `OPEN_DATA_NO_PARCEL_SOURCE`; buildings still load from Overpass worldwide.
- When Overpass is unavailable or returns zero buildings for a viewport
  intersecting the Yaoundé pilot bbox (`11.48,3.83` → `11.52,3.86`), a bundled
  static 15-footprint Yaoundé sample (`yaounde-sample`, `estimated`,
  `bundled-fallback`, illustrative attribution) is shown instead of an empty
  map. Douala has no equivalent static sample.
- Drawing a parcel in `demo-open` stores it only in browser localStorage as
  `ILLUSTRATIVE PARCEL — NOT OFFICIAL CADASTRE`
  (`holder: illustrative:local`, `status: illustrative`, `cacheStatus: local`,
  geometry/feature digest), with no API or chain call. It is never an official
  cadastral parcel, not surveyed, and not Terra-verified.

### 7.6 3DBAG 3D Tiles showcase (Netherlands)

- **Pinned tileset:** `https://data.3dbag.nl/v20261215/cesium3dtiles/lod22/tileset.json`
  (release pin `BAG_TILESET_VERSION = v20261215`).
- **Licence / attribution:** CC BY 4.0 — **3DBAG © 3D geoinformation TU Delft /
  3DGI — CC BY 4.0** (`https://creativecommons.org/licenses/by/4.0/`,
  docs `https://docs.3dbag.nl/en/viewer/`).
- **Scope:** independent `tiles3d` layer, default off; coverage gate
  (conservative Netherlands bbox `3.2,50.7` → `7.3,53.6`); only loaded inside
  coverage. Tiles remain a visualization showcase, not Terra parcel/building
  identity. Picking exposes provider metadata only (bounded/truncated, prototype
  keys skipped) with an explicit note that no parcel, owner or Terra
  verification is inferred.
- **Limits:** one pinned LoD 2.2 release and Netherlands only; not global 3D
  coverage, not historical release browsing, no server-side tile cache.

### 7.7 Client cache, retries and concurrency

`src/lib/openData/cache.ts` implements a session-memory viewport cache keyed by
provider, kind, adapter/schema version and 6-decimal-rounded bbox:

- positive fresh TTL **5 min**, stale-while-revalidate window **30 min** (stale
  served immediately, background refresh deduplicated per key, stale kept if
  refresh fails);
- negative empty-cell TTL **2 min**;
- bounded retries with exponential backoff on HTTP 429/5xx/network/timeout,
  honoring `Retry-After`; combined external abort + request timeout (IGN 20 s,
  Overpass 25 s, snapshot 10–15 s); aborted requests stop promptly;
- per-provider concurrency limits (`ign` 2, `overpass` 1, `snapshot` 4,
  default 2) with abort-aware queue removal;
- cache is in-memory only (not persisted across reloads; no server proxy).

### 7.8 Story events, UI and isolation

- `OpenDataStoryEvent` extends the existing `DemoScenarioEvent` shape with
  `source: 'open-data' | 'simulated'` and optional `duration_ms`, `count`,
  `stage`, `runId`. `protocolStages.ts` maps `OPEN_DATA_*` kinds onto the
  existing **nine** stages; no tenth stage or new RFC/protocol number exists.
- `/parcels-map` exposes a large map canvas: desktop container
  `clamp(520px, 68vh, 760px)` (about 668 px at a 986 px-high viewport) and
  mobile `clamp(380px, 58vh, 560px)` so parcel/building selection is usable.
  Because Cesium is lazy-loaded, the focus camera effect retries briefly if a
  viewport focus arrives before the viewer exists, so direct links still frame
  the loaded parcels instead of staying on the whole-globe overview.
- Parcel panel tabs: **Zone / Assets / Rights / Parties / Evidence / History**.
  Rights and parties are explicitly simulation/illustrative, not real
  ownership or legal rights. Building panel shows OSM tags, height provenance
  and client-side parcel association.
- `ActivityFeed` and source-activity/history views distinguish `open-data`,
  `open-data-sim`, `demo` and `api`; API polling is disabled in `demo` and
  `demo-open` (and live effects on direct `?mode=demo-open` arrival are gated
  until the URL mode is applied on both `/atlas` and `/parcels-map`).
- Attribution appears in atlas attribution line, 3DBAG controls/overlay/pick,
  parcel/building evidence panels, and snapshot metadata.

### 7.9 Honest status classification

| Area | Status |
| --- | --- |
| IGN cadastre adapter (France), Overpass buildings adapter (worldwide), shared multipart/hole geometry, spatial join, evidence/provenance UI, local illustrative parcels, 3DBAG pinned NL showcase, cache/SWR/negative/backoff/concurrency, read-only isolation, story/activity events, Paris AOI snapshot fallback (digest verified), Yaoundé static fallback | **Implemented** (code + tests + local browser verification; see Sprint 100) |
| Official parcel feed for Cameroon/Yaoundé/Douala; Douala static fallback; bundled snapshots for AOIs other than Paris; persistent/offline cache or server-side ingestion cache; 3DBAG coverage/releases beyond pinned NL LoD 2.2; automated snapshot refresh; production monitoring/SLA for public IGN/Overpass/3DBAG endpoints | **Specified-only / not yet built** (not faked in UI or data) |
| External observations treated as Terra evidence/verification/ownership/legal recognition; live API writes/manifests/claims/chain transactions from `demo-open` | **Intentionally not built** (forbidden by read-only invariant) |
