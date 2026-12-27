# RFC-015 — Spatial Component Package (Vision Stage 4 boundary)

- **Status:** `IMPLEMENTED, NOT FULLY VERIFIED` — the schema is specified here and
  the conformance validator is implemented (`terra-core/geo-engine/src/component_package.rs`,
  `validate()` + `ComponentPackage`); the API surface is implemented
  (`api/src/routes/components.rs` + migrations 0035/0041), extended by the
  2026-12-26 amendment (`api/migrations/0083_reconstruction_amendment.sql`,
  `api/src/routes/reconstruction_amendment.rs`). The amendment is implemented
  locally and tested; it is **not** applied to the hosted database (hosted
  Supabase remains at 0082), not exercised against a live cluster, and the
  first conventional reconstruction engine (COLMAP) is specified-only — no
  COLMAP adapter is built. See §5.2.
- **Depends on:** RFC-012 (architecture contract), RFC-013 (spatial intelligence
  pipeline, `terra-geom` digest), Chapter 11 (distributed reconstruction &
  assembly), Chapter 12 (world runtime & synchronized rendering),
  Chapter 13 (global spatial data delivery & progressive visualization).
- **Implements:** REQ-026 (distributed spatial component package & assembly).
- **Related:** `docs/canonical-geometry-digest.md` (`terra-geom`; v1 removed),
- **Amended:** 2026-12-25 — accuracy/resolution/uncertainty separation,
  independent-validation discipline, contribution/access principle (reference
  policy `terra-web/src/lib/reconstructionAccuracy.ts`; now wired into the
  Rust validator via `accuracy_input`); **2026-12-26** — consolidated
  reconstruction amendment: region-level evidence support map and explicit
  `unknown`/`unavailable`, canonical measurement vs presentation-only assets,
  three distinct digest identities, processing manifest, human-authored
  CAD/BIM ingestion with conversion loss and scoped change sets, stale-base
  conflict preservation, verifier-side tolerance profiles and validation-state
  predicates, content-addressed package identity with UUID alias (§3.2–3.5,
  §4.2, §4.6, §10). RFC-015 keeps its number and package-schema ownership;
  compute-market economics stay in RFC-014 §16 / Chapter 11 §11.10.
  `docs/book-of-intents/chapters/11-distributed-spatial-reconstruction-and-assembly.md`,
  `docs/book-of-intents/chapters/12-world-runtime-and-synchronized-rendering.md`.

---

## 0. Core invariant

A Spatial Component Package is a **description of a spatial representation**,
not a claim that the representation matches physical reality. The package
carries provenance, accuracy, uncertainty, and validation state so consumers
can distinguish measured geometry from inferred or AI-generated geometry. Only
a registered validator's verification turns a component into a verified fact —
this RFC never short-circuits the evidence stack (RFC-013 §0, RFC-012 §0).

---

## 1. Why

Terra's on-chain model (`SpatialAsset`, `GeometryVersion`, `ThreeDModel`)
anchors geometry hashes and model references, but it has **no schema for the
off-chain component file itself**. Today:

- `ThreeDModel` records a `uri` and `content_hash` but no coordinate frame,
  elevation reference, transform, engine identity, accuracy, uncertainty, or
  dependency information.
- The reconstruction API produces `geometry_drafts` with a SHA-256 hash over
  exact GeoJSON bytes, but no versioned package that multiple independent
  workers can exchange.
- There is no conformance test, so any engine exporting GLB or GeoJSON would
  be indistinguishable from a Terra-compatible engine.

Independent reconstruction workers cannot interoperate without a common package
schema. RFC-015 defines that schema and its conformance rules.

---

## 2. Target pipeline

```
Worker A (photogrammetry)   Worker B (LiDAR)           Worker C (CAD/BIM)
─────────────────           ───────────                ────────────────
component package           component package          component package
(RFC-015 schema)            (RFC-015 schema)           (RFC-015 schema)
         │                       │                       │
         └───────────┬───────────┴───────────┬───────────┘
                     ▼                       ▼
            Component Registry (RFC-015 conformance)
                     │
                     ▼
            Assembly System (Chapter 11)
              registration + alignment
                     │
                     ▼
            Assembly Manifest (versioned)
                     │
                     ▼
            World Representation Manifest (Chapter 12)
                     │
                     ▼
            Runtime: discover → fetch → verify → transform → render (Chapter 12/13)
```

---

## 3. Spatial Component Package schema

Every independently produced component must be delivered as a versioned
package. The package is a JSON document with the following fields:

| Field | Type | Required | Description |
|---|---|---|---|
| `component_id` | string (UUID) | yes | Stable identifier of this component |
| `physical_entity_id` | string (UUID) | yes | Stable identifier of the real-world object (parcel, building, terrain tile) |
| `parent_id` | string (UUID) | no | Parent component/object in the relationship graph |
| `related_ids` | string[] | no | Related component/object IDs (adjacency, intersection, connection) |
| `component_type` | string | yes | `footprint`, `roof`, `facade`, `terrain`, `interior`, `utility`, `vegetation`, `water` |
| `geometry_artifact` | string (URI) | yes | Off-chain model file URI (mesh, point cloud, BIM footprint) |
| `format` | string | yes | MIME/type + version, e.g. `model/gltf-binary;version=2.0`, `application/vnd.cesium+json;version=1.0` |
| `format_version` | string | yes | Format schema version |
| `geometry_digest` | string (hex-64) | yes | `terra-geom` (3D) canonical digest; v1 values are historical only |
| `digest_algorithm_version` | string | yes | `terra-geom` (v1 removed Sprint 053) |
| `crs` | string | yes | Horizontal CRS, normalized to `EPSG:4326` (RFC 7946 / CRS 84 aliases accepted) |
| `elevation_ref` | string | yes | `EGM2008` (geoid MSL), `WGS84-ELLIPSOID` (GNSS ellipsoid height), `local` (site-relative), `unknown` |
| `vertical_units` | string | yes | `m` (metres) or `ft` (feet) |
| `local_frame` | object | no | Local ENU frame: `{ origin: [lon, lat], rotation_deg, scale }` |
| `global_transform` | array[16] | no | Column-major 4x4 local→global transform matrix |
| `bounding_volume` | object | yes | `{ min: [lon, lat, z], max: [lon, lat, z] }` in declared CRS + vertical units |
| `spatial_extent` | object | yes | GeoJSON Geometry describing the component's footprint |
| `resolution` | number | yes | Nominal ground sample distance in `vertical_units` |
| `lod` | integer | yes | Level of detail (0 = coarsest, higher = finer) |
| `source_evidence_refs` | string[] | yes | References to source evidence (capture sessions, survey records, GIS imports) |
| `reconstruction_engine_id` | string | yes | Identity of the reconstruction engine that produced this component |
| `reconstruction_engine_version` | string | yes | Engine version |
| `processing_configuration` | object | no | Engine-specific processing parameters (for reproducibility) |
| `creation_timestamp` | string (ISO-8601) | yes | When the component was produced |
| `resource_usage_receipt` | object | no | Metered CPU/GPU/memory/storage/bandwidth + cost (Chapter 10 §37) |
| `accuracy` | number | no | Expected geometric error in `vertical_units` |
| `uncertainty` | number | no | Uncertainty bound in `vertical_units` |
| `coverage` | object | no | `{ area_m2, completeness_pct }` |
| `confidence` | number | no | Engine-reported confidence in [0,1] — description, not verification |
| `provenance_classification` | string | yes | `imported`, `observed`, `surveyed`, `reconstructed`, `inferred`, `manually_corrected` |
| `dependencies` | string[] | no | Component IDs this component depends on |
| `overlap_ids` | string[] | no | Component IDs whose geometry overlaps this one |
| `privacy_classification` | string | yes | `public`, `restricted`, `private` |
| `access_policy` | object | yes | Capability-based access rules (Chapter 13 §13.8 / Chapter 10 §44) |
| `validation_state` | string | yes | `pending`, `technically_valid`, `independently_valid`, `rejected` |
| `version_lineage` | object | yes | `{ previous_version_id, superseded_by, assembly_version }` |
| `evidence_support_map` | object `{regions: [{region_id, component_type, provenance_class, uncertainty:{value,units,method,status}, source_digests[], processing_manifest_ref, human_review_ref?}]}` | no | Region-level (semantic object / surface patch v1) evidence support; entries may state `status:"unavailable"` when no adequate evidence exists (§4.1). Empty array is rejected (missing support is not validation). |
| `source_artifact_digest` | hex-64 | no | `source_artifact_digest` — integrity of original source artifact(s) (images/video/LiDAR/CAD) |
| `processing_manifest_digest` | hex-64 | no | `processing_manifest_digest` — integrity of declared recipe + execution identity (engine/model/runtime/config/seed) |
| `asset_kind` | string | no | `canonical_measurement` vs presentation-only (`presentation_only`, `splat`, `neural_field`, `lod_visual`, `textures`). Presentation-only cannot claim `independently_valid` without conversion+validation (§3.2). |
| `tolerance_profile_ref` | string | no | Reference to the tolerance profile + validation-state transition predicates for the claim/use class (§10.3/§10.4). |

### 3.1 Provenance vocabulary (§3.3/§3.4/§3.5.3)

The `provenance_classification` controlled vocabulary now includes, compatibly:
`imported`, `observed`, `surveyed`, `reconstructed`, `inferred`,
`manually_corrected`, **`human_authored`**, **`unknown`**.
`human_authored` = geometry originated through direct human design/modeling;
`manually_corrected` = human modified an existing representation; `unknown` =
not sufficiently supported (§3.4). These do not imply physical truth.

### 3.2 Canonical measurement vs presentation-only assets (2026-12-26 amendment)

`asset_kind` separates a geometry asset that may carry a measurement claim from
a visual/presentation asset:

- **Canonical measurement kinds:** `canonical_measurement`, `measurement`,
  `measurement_mesh`, `measurement_point_cloud`. Only these may enter a
  measurement tolerance profile and progress through measurement validation.
- **Presentation-only kinds:** `presentation_only`, `splat`, `neural_field`,
  `lod_visual`, `textures`. A Gaussian splat, NeRF, decorative LOD mesh or
  texture set is a rendering asset. It **cannot inherit** measurement or
  validation status from the geometry it was rendered from, and it cannot
  claim `technically_valid` or `independently_valid` without an explicit
  conversion to canonical geometry followed by normal validation.
- **First conventional engine:** the first conventional reconstruction engine
  for Terra is **COLMAP** (image-based SfM/MVS producing canonical measurement
  geometry). This is a target/engineering decision, not an implemented adapter:
  the current deterministic engine is `terra-geo-reconstruct`
  (`geo-engine/src/reconstruct.rs`), which produces a footprint/hull package.
  A COLMAP adapter and presentation-asset ingestion path remain
  specified-only. No code may label a splat/NeRF/LOD asset as validated
  measurement.
- **Conformance guard:** `validate()` rejects unknown `asset_kind` values and
  rejects any presentation-only asset claiming `technically_valid` or
  `independently_valid` (`ConformanceError::PresentationAsMeasurement`).
  `tolerance::predicate_allows_transition` and `adversarial::run_adversarial_checks`
  enforce the same boundary on transitions and adversarial review (§10.3–10.4).

### 3.3 Provenance vocabulary semantics

The controlled vocabulary is `imported`, `observed`, `surveyed`,
`reconstructed`, `inferred`, `manually_corrected`, `human_authored`, `unknown`.
The package validator and API reject values outside the vocabulary.

- `human_authored` — geometry created by direct human design/modeling (for
  example an IFC/CAD building model or parcel design). It is a design claim,
  not a physical observation; see §3.5.
- `manually_corrected` — a human edited an existing representation (for
  example correcting a reconstructed roof or boundary). It records the edit,
  not the physical correctness of the edit.
- `observed` / `surveyed` — captured or surveyed evidence with declared method
  and uncertainty; still not automatically validated.
- `reconstructed` / `inferred` — derived geometry; AI-assisted paths must
  declare engine identity/version and keep model confidence descriptive.
- `imported` — third-party/GIS input with declared source and conversion loss.
- `unknown` — provenance is not adequately established; used explicitly rather
  than guessing a more flattering class (§3.4).

### 3.4 `unknown` and missing evidence support

Missing evidence must be representable, not hidden:

- `provenance_classification = "unknown"` is valid and explicit. Packages with
  unknown provenance cannot pass measurement tolerance profiles that forbid
  unknown regions; if a validation state is claimed for a hidden gap,
  adversarial checks report it (blocking).
- A region in `evidence_support_map` may carry
  `uncertainty.status = "unavailable"` or `"not_estimated"` when no adequate
  measurement exists. Measurement profiles reject those statuses; design-only
  profile may tolerate them but still never grants measurement validation.
- An **empty** support map is rejected (`EvidenceSupportMapEmpty`): missing
  support is not a default value, average, or successful validation.
- Conflicting geometry is preserved and versioned, never silently averaged or
  overwritten (see §10.2; RFC-007 dispute path remains separate).

### 3.5 Human-authored CAD/BIM ingestion and incremental authoring (2026-12-26 amendment)

Independent CAD/BIM is a first-class contribution pathway. The canonical
implementation is `geo-engine/src/cad_bim.rs` and the API routes under
`/api/v1/reconstruction/cad/*`.

#### 3.5.1 Source identity, units, CRS, transforms and conversion loss

`CadSourceSubmission` records the original source artifact identity separately
from canonical geometry:

- `source_artifact_digest` — SHA-256 of the original source artifact (or
  supplied original digest), preserved independently of `geometry_digest`.
- `source_format` / `source_schema_version`, `authoring_tool` /
  `authoring_tool_version`, `author`, `adapter_id` / `adapter_version`.
- `units` (`m`/`ft`), `crs` (must normalize to `EPSG:4326` for the resulting
  package), `vertical_ref`, and `global_transform` where supplied.
- `semantic_hierarchy` (site → building → floor → room → element) and
  `semantic_relationships` retained in source/conversion metadata.
- `conversion_loss`, `warnings`, `dropped_properties`: explicit report of what
  could not be represented. Conversion loss is recorded, never silently
  discarded.
- The resulting processing manifest records adapter, authoring tool/version,
  conversion settings, source digest and design-only status; the manifest
  digest is distinct from the source and canonical geometry digests (§4.2).

#### 3.5.2 Scoped change sets and stale-base conflict preservation

`ComponentChangeSet` names a target asset, base package version, and scoped
`added` / `changed` / `removed` component identifiers:

- `apply_component_change` touches only the listed components. Unrelated
  components are left byte-for-byte unchanged and reported as unchanged.
- If the submitted base version is stale relative to the current base, the
  change is **not** applied. It returns `ConflictStaleBase` and preserves the
  competing submission as a conflict record for explicit resolution
  (`/api/v1/reconstruction/cad/conflicts`, `.../resolve`).
- The engine never silently averages, merges, overwrites, or deletes
  conflicting geometry; presets and conflicts stay versioned and auditable.
- Incremental downstream recomputation is scoped to affected dependencies
  (`compute_market::incremental_scope`), not the whole region.

#### 3.5.3 Design-only publication and provenance

`build_cad_package` emits a package with:

- `provenance_classification = "human_authored"` (new design) or
  `manually_corrected` when editing an existing representation
  (`authored_geometry_provenance`).
- `validation_state = "pending"` and `tolerance_profile_ref = "design-only/v1"`:
  a design model is publishable as a design contribution/candidate **without
  claiming physical verification**.
- An explicit region-level support map entry describing design-only status
  (`uncertainty.status = "not_estimated"`, method
  `design_only_no_physical_correspondence`) and the source digest.
- The original source digest, canonical geometry digest and conversion manifest
  digest remain three distinct identities.

Legal, cadastral or engineering use requires applicable survey/observation
evidence and a measurement acceptance profile; design-only publication is not
such a claim. `geo-engine` tests cover design-only pending packages and the
stale-base conflict path; hosted/live CAD compatibility is not claimed.

---

## 4. Conformance rules

An engine is **not** Terra-compatible merely because it exports a GLB or
GeoJSON file. A package passes conformance only if:

1. **Digest integrity:** `geometry_digest` equals the canonical digest
   (`terra-geom`; v1 was removed) computed over the geometry in
   `geometry_artifact`, using the declared `digest_algorithm_version`.
2. **CRS validity:** `crs` normalizes to `EPSG:4326`; other horizontal CRSes are
   rejected.
3. **Elevation reference:** `elevation_ref` is one of `EGM2008`,
   `WGS84-ELLIPSOID`, `local`, `unknown`. Mixing ellipsoid and MSL heights is
   detectable and flagged.
4. **Vertical units:** `vertical_units` is `m` or `ft`; horizontal units are
   fixed degrees by the CRS.
5. **Position validity:** X/Y quantized to `1e-7` degrees; Z finite and
   `|z| ≤ 100000` in `vertical_units`; positions carry 2 or 3 ordinates only.
6. **Bounding volume consistency:** `bounding_volume` encloses
   `spatial_extent`; transform (if present) maps local frame to global frame
   within declared tolerance.
7. **Provenance completeness:** AI-kind packages (`provenance_classification == reconstructed` with AI engine) must declare `reconstruction_engine_id`, `reconstruction_engine_version`, and `confidence` ∈ [0,1]. Deterministic packages must not carry AI model metadata.
8. **Privacy:** `privacy_classification` and `access_policy` are present and internally consistent.
9. **Evidence support map (§4.1):** if present, non-empty with each region carrying a provenance_class and uncertainty descriptor; empty is rejected. **Three digest identities (§4.2):** `source_artifact_digest` and `processing_manifest_digest` must not equal the canonical `geometry_digest` (no conflation). **Provenance vocabulary:** must be within §3.1 (incl. `human_authored`/`unknown`). **Presentation-only guard (§3.2):** `asset_kind` presentation-only cannot be `independently_valid`.

The conformance test is a standalone validator (Rust or TS) that rejects any
package violating these rules. It is the gate before a component can enter the
Component Registry (Chapter 11 §11.3).

---

## 4.1 Accuracy, resolution, uncertainty and access (2026-12-25 amendment)

The schema fields `resolution`, `accuracy`, `uncertainty` and `confidence` are
**not interchangeable** and must not be collapsed into a single score:

- **`resolution`** is the smallest spatial detail represented (nominal GSD/LOD).
  It is **not** an accuracy claim; GSD alone never establishes absolute
  accuracy.
- **Relative accuracy** is internal model consistency; **absolute accuracy** is
  real-world coordinate placement (declared CRS + elevation reference). A
  package claiming absolute accuracy must declare how it was independently
  validated (control-point distribution + independent checkpoints held out from
  calibration/registration). Engine `confidence` is a description, not
  verification.
- **Uncertainty** is reported separately from accuracy and resolution. Missing
  CRS/elevation reference/calibration or invalid checkpoint data must produce a
  warning, not an inferred high grade.
- **Phone capture without survey control** must never automatically receive a
  centimeter-grade label. A fixed control-point count (e.g. two GCPs) is not
  universally sufficient — spatial distribution and independent validation
  matter; clustered, collinear or duplicate points are rejected/flagged.
- Numeric accuracy thresholds are **verifier/engine policy defaults, not
  protocol guarantees** and must not become universal consensus constants. The
  reference implementation `assessReconstructionAccuracy`
  (`terra-web/src/lib/reconstructionAccuracy.ts`, tests in
  `reconstructionAccuracy.test.ts`) reports resolution, relative accuracy,
  absolute accuracy, validation state and uncertainty separately. It is a
  policy module only — not yet wired into the Rust conformance validator or
  reconstruction API.
- **Contributions are not automatically trusted, verified or authoritative.**
  `validation_state` moves through technical conformance to independent
  validation; rejected candidates stay retained in version history rather than
  being erased.
- **Access:** `privacy_classification` / `access_policy` govern evidence use.
  Public participation does not grant unrestricted public access to every
  original upload; access to originals depends on consent, sensitivity and
  legitimate purpose (RFC-016; Chapter 11 §11.8).

---

## 4.2 Three distinct digest identities (2026-12-26 amendment)

A component package may carry three separate digests. They reconcile with the
existing field names rather than creating a second digest system, and they
must never be conflated. The validator rejects any equality between them
(`ConformanceError::DigestConflation`); migration 0083 mirrors this with a
database check constraint.

| Identity | Field | What it proves | What it does not prove |
|---|---|---|---|
| Source artifact integrity | `source_artifact_digest` (hex-64) | The original source bytes (image/video/LiDAR/CAD file) match the declared hash | That the source is accurate, current, lawful or sufficient |
| Canonical geometry integrity | `geometry_digest` (hex-64, existing) | The canonicalized geometry in `geometry_artifact` matches `terra-geom` | Physical truth or survey accuracy |
| Processing manifest integrity | `processing_manifest_digest` (hex-64) | The declared processing recipe/execution identity matches the manifest bytes | That the recipe was run honestly or produces valid geometry |

### 4.2.1 Processing manifest

`ProcessingManifest` (`geo-engine/src/component_package.rs`) records input
evidence/output digests, `engine_id`, `software_version`, `processing_mode`
(`deterministic` / `ai_assisted` / `ai_inference`), model id/version/checkpoint
digest when AI is used, runtime/container/configuration digests, random seed,
hardware, coordinate transforms, output artifact digest, canonical geometry
digest, quality/uncertainty report, dependencies, source artifact digest,
authoring tool metadata and conversion metadata. The manifest digest is
computed over canonical JSON of that manifest (excluding nothing mutable in the
package). `validate_processing_manifest` checks that the manifest is
internally coherent and consistent with the package (engine, processing mode,
model metadata requirements, canonical digest, output artifact digest, source
digest). Model confidence remains descriptive; it is never protocol truth.

### 4.2.2 Digest independence

- Source digest, canonical geometry digest and manifest digest must be pairwise
  distinct when present.
- No component may set `source_artifact_digest` or
  `processing_manifest_digest` equal to `geometry_digest` to imply that the raw
  artifact or recipe *is* the canonical geometry.
- Processing keys for deduplication (RFC-014 §16) use inputs + manifest digest
  + dependencies, not the geometry digest alone.

### 4.6 Content-addressed package identity with UUID alias (2026-12-26 amendment)

`component_id` remains the stable UUID alias used by existing routes and
references, and the package also has a server-computed content address:

- `package_content_digest(pkg)` (**`package_digest`**) is the SHA-256 over
  canonical JSON of the package content. It excludes verifier-side
  `accuracy_input` and mutable `validation_state` (and validation-state
  history, which is stored separately), so recomputing with a different
  verifier policy does not silently change package identity.
- `POST /api/v1/components` computes `package_digest` server-side; clients do
  not supply it. Migration 0083 adds a unique index for non-null
  `package_digest`.
- `GET /api/v1/components/{id}` accepts the component UUID, the logical
  `component_id` string, or the 64-hex `package_digest` alias
  (`resolve_package_id`). The UUID remains the foreign-key/reference alias;
  the content digest is the integrity identity.
- The package identity does not replace the three digests above: `package_digest`
  identifies the whole package document, while source/geometry/manifest
  identify the source artifact, canonical geometry and processing recipe.

---

## 5. Connection to existing code

| Existing capability | Reused by this RFC | Gap |
|---|---|---|
| `ThreeDModel` (`three_d_model.rs`, `register_3d_model`, `verify_3d_model`) | Model artifact reference pattern (`uri`, `content_hash`) | No component schema; no engine identity, accuracy, uncertainty, dependency, or version-lineage fields |
| `GeometryVersion` (`spatial_asset.rs`, `append_geometry_version`) | On-chain version anchor for `geometry_digest` | No off-chain package submission or conformance check |
| `routes/reconstruction.rs` (`jobs`, `complete → draft → anchor`) | Single-worker reconstruction flow baseline | No multi-worker package submission, no engine negotiation, no assembly |
| `task_economics.rs` (`FeePolicy`, `CoverageIncentive`, `TaskEscrow`, `RewardAllocation`) | Payment/subsidy primitives | Applies to verification tasks, not reconstruction tasks; needs new task types |
| `geo-engine/src/canonical3d.rs` (`terra-geom`, SDK `terra-geo` v0.1.0) | 3D geometry digest canonicalization, conformance input | Production (merged); `geo-engine` exports `geometry_digest_v2` / `geometry_digest_hex` |
| `geo-engine/src/component_package.rs` (`terra-geo` SDK v0.1.0) | RFC-015 Spatial Component Package + conformance validator (`validate`, `validate_with_geometry`) | None — SDK is the canonical implementation |
| `routes/reconstruction.rs` (`jobs`, `complete → draft → anchor`) | Single-worker reconstruction flow baseline | No multi-worker package submission, no engine negotiation, no assembly |
| `task_economics.rs` (`FeePolicy`, `CoverageIncentive`, `TaskEscrow`, `RewardAllocation`) | Payment/subsidy primitives | Applies to verification tasks, not reconstruction tasks; needs new task types |

---

## 5.1 SDK standard declaration

The canonical implementation of RFC-015 is the **Terra Geo SDK** (`terra-geo` crate, version `0.1.0`, located at `terra-core/geo-engine/`). The SDK declares itself per directive §3 / §12:

- SDK name: `terra-geo`, version `0.1.0`
- Capabilities (declared in `geo-engine/src/lib.rs` `sdk_capabilities`):
  geometry canonicalization + digest (terra-geom (3D)); RFC-015 Spatial
  Component Package conformance validator (`validate`, `validate_with_geometry`);
  content-addressed signed manifests (`ContentAddress`, `ManifestPayload`,
  `SignedManifest`); quadtree global-discovery partitions (ADR-020); spatial
  access, road graph, OSM data, POIs, reachability; automated reconstruction
  (`terra-geo-reconstruct`); reconstruction accuracy policy; reconstruction
  amendment (support map, three digests, processing manifest, validation-state
  predicates, content-addressed package identity); CAD/BIM ingestion
  (`cad_bim`); compute market (`compute_market`); tolerance profiles
  (`tolerance`); capture tasking (`capture_tasking`); adversarial validation
  (`adversarial`).
- Schema versions implemented: RFC-015 (1.0 plus 2026-12-26 amendment), terra-geom (2), terra.manifest/v1 (1)
- Security assumptions: content-addressed artifact storage (SHA-256); Ed25519 domain-separated signatures; digest integrity verified before trust
- Upgrade/migration: schema versions are additive; digest algorithm versions are declared per-artifact (`digest_algorithm_version`) and never silently changed

The conformance validator (`validate` / `validate_with_geometry`) in `geo-engine/src/component_package.rs` is the reference implementation of this RFC. Any engine exporting a Spatial Component Package must pass this validator to be considered Terra-conformant (§4).

### 5.2 Implementation status (2026-12-26 amendment, recorded 2026-12-27)

| Area | Status | Evidence | Honest limit |
|---|---|---|---|
| Support map, `unknown`/`unavailable`, provenance vocabulary (`human_authored`, `manually_corrected`, `unknown`) | **Implemented (local)** | `component_package.rs` (`validate_support_map`, `validate_provenance_class`, `validate`); geo tests; API `POST /components`, validation-state endpoint; DB test | Hosted DB not migrated to 0083; no live-cluster run |
| Three digest identities + processing manifest | **Implemented (local)** | `component_package.rs` (`ProcessingManifest`, `processing_manifest_digest`, `validate_processing_manifest`); migration 0083 constraints; API/server-side `package_digest` | No external timestamp anchoring; hosted DB still 0082 |
| Content-addressed package identity with UUID alias | **Implemented (local)** | `package_content_digest`; `resolve_package_id`; unique index; API lookup by component id/UUID/64-hex digest | No on-chain package-identity instruction added |
| Canonical measurement vs presentation-only guard | **Implemented (validator/policy)** | `asset_kind` checks in `component_package.rs`, `tolerance.rs`, `adversarial.rs` | No splat/NeRF ingestion or conversion pipeline built; first conventional engine COLMAP is **specified-only** |
| Validation-state predicates + tolerance profiles | **Implemented (local)** | `tolerance.rs`, `validate_state_transition`, `predicate_allows_transition`; API `/components/{id}/validation-state`; frontend preflight | Profiles are verifier-side reference policy, not protocol constants; no live validator consensus integration |
| Uncertainty-to-capture tasking | **Implemented (local)** | `capture_tasking.rs`; API `/reconstruction/capture-tasks/plan` + list; DB test; UI panel | Creates task records only; no automatic capture dispatch or reward payout |
| Adversarial validation | **Implemented (module/tests)** | `adversarial.rs` (digest conflation, provenance spoofing, presentation-as-measurement, hidden support gaps, duplicate regions) | Module tests only; not wired as a blocking live API middleware |
| CAD/BIM ingestion, conversion loss, scoped change sets, stale-base conflicts | **Implemented (local)** | `cad_bim.rs`; API `/reconstruction/cad/*`; migration 0083; DB test; UI forms | No production CAD format parser (IFC/Revit/DWG) — submission takes canonical GeoJSON plus declared source metadata; hosted/live compatibility not claimed |
| Cost-aware compute market policy | **Implemented (local policy/records)** | `compute_market.rs`; API `/reconstruction/compute/*`; migration 0083; DB test; UI preview/select | Not a production marketplace: no provider onboarding, on-chain settlement/escrow for reconstruction tasks, or live provider execution |
| Accuracy policy wired into validator | **Implemented (local)** | `assess_package_accuracy` + `accuracy_input`; API fields; frontend preflight | Depends on declared `accuracy_input`; no automatic field survey ingestion |

---

## 6. Open decisions (founder review)

- ~~Whether `terra-geom` is promoted to production digest (integrate-or-deprecate; ADR-016).~~ **Resolved:** `terra-geom` is implemented in `geo-engine/src/canonical3d.rs` and exported by the `terra-geo` SDK v0.1.0; `canonical3d.rs` / `terra-geom` is production.
- ~~Whether the conformance validator lives in `terra-core/geo-engine` or as a standalone service.~~ **Resolved:** the validator lives in `geo-engine/src/component_package.rs` as part of the `terra-geo` SDK v0.1.0.
- ~~Whether `component_id` is a content-addressed hash (derived from package bytes) or a separately assigned UUID.~~ **Resolved 2026-12-26:** keep the UUID/human alias for references and add a server-computed content-addressed `package_digest`; lookup accepts either (§4.6).
- Whether to build the first conventional reconstruction engine adapter (COLMAP) next, and which CAD/BIM format parser (IFC first) to implement for real source ingestion. Both remain specified-only; no claim of support.
- Whether validation-state history and package digests should additionally anchor on-chain; not implemented.

---

## 10. Tolerance, conflicts, capture tasking and validation predicates (2026-12-26 amendment)

This section records the verifier-side policy layer added by the amendment. It
does not replace RFC-013's pipeline ownership, RFC-014's economics, RFC-016's
privacy rules or RFC-007's dispute process.

### 10.1 Verifier-side reference policy

Tolerance profiles and validation-state predicates are **verifier-side
reference policy**, configurable defaults, not consensus constants or protocol
guarantees. Profiles are implemented in `geo-engine/src/tolerance.rs` and
exposed by the SDK capability `tolerance-profiles`. A verifier may adopt or
tighten them. Numeric thresholds do not turn model confidence, GSD or a
cheap resource provider into physical truth.

### 10.2 Conflict preservation and stale bases

Conflicting geometry or change sets are preserved with version lineage and
conflict records; they are never silently averaged, merged or overwritten
(§3.5.2, Chapter 11 §11.9). A stale-base change set returns a conflict and
leaves the current base untouched until explicit resolution. Disputes over
records remain RFC-007's domain; this section defines only package/authoring
conflict handling.

### 10.3 Validation-state transition predicates

The lifecycle is `pending → technically_valid → independently_valid → rejected`;
`rejected` is terminal; `independently_valid` may be rejected later but never
moves backward to `pending`/`technically_valid` (`validate_state_transition`).
The predicate layer (`predicate_allows_transition`) additionally requires:

- **`technically_valid`:** not presentation-only; not design-only profile;
  a non-empty validated support map; design-only packages are refused.
- **`independently_valid`:** not presentation-only; valid support map;
  measurement profile compliance where required; `accuracy_input` whose
  independent checkpoints are independently validated; processing manifest
  validated where present. A design-only profile never reaches this state.
- **`rejected`:** allowed from any non-terminal state (terminal from rejected).
- **API enforcement:** `POST /api/v1/components/{id}/validation-state` checks
  the predicates server-side, records transition history, and requires a signed
  request; the frontend `/reconstruction` preflight is a convenience only.

### 10.4 Tolerance profiles and capture tasking

Reference profiles: `design-only/v1` (design; no measurement claim),
`measurement/coarse-v1` (≤ 2.0 m region uncertainty), `measurement/standard-v1`
(≤ 0.5 m, measured uncertainty and independent-checkpoint requirement) and
`measurement/survey-v1` (≤ 0.05 m, observed/surveyed only). Region evaluation
rejects unknown provenance, `unavailable`/`not_estimated`/`model_reported`
uncertainty, missing numeric bounds and out-of-range values for measurement
profiles; conservative interval handling uses the widest end.

`evidence_support_map` gaps drive **uncertainty-to-capture tasking**
(`capture_tasking.rs`, API `/api/v1/reconstruction/capture-tasks/plan`): each
unknown/high-uncertainty region yields a capture task naming the target
tolerance profile, required uncertainty and recommended actions. Task records
do not automatically trigger capture jobs or payouts; those remain economic and
operational work (RFC-014).

### 10.5 Adversarial validation

`adversarial.rs` reports blocking findings for: geometry digest mismatch,
digest conflation, invalid provenance/vocabulary, spoofed `unknown`/
`human_authored` provenance claiming validation, presentation-only assets
claiming measurement validation, numeric accuracy without independently
validated checkpoints, hidden support-map gaps (`unknown` provenance,
unavailable/not-estimated/model-reported uncertainty behind a non-pending
state), duplicate region ids, and unsatisfied tolerance profiles. It is an
additional check/reference module, not a claim of live adversarial testing or
production coverage.
