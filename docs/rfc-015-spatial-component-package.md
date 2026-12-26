# RFC-015 — Spatial Component Package (Vision Stage 4 boundary)

- **Status:** `IMPLEMENTED, NOT FULLY VERIFIED` — the schema is specified here and
  the conformance validator is implemented (`terra-core/geo-engine/src/component_package.rs`,
  `validate()` + `ComponentPackage`); the API surface is implemented
  (`api/src/routes/components.rs` + migrations 0035/0041). Not yet exercised
  against a live cluster — B6 devnet funding blocks that.
- **Depends on:** RFC-012 (architecture contract), RFC-013 (spatial intelligence
  pipeline, `terra-geom` digest), Chapter 11 (distributed reconstruction &
  assembly), Chapter 12 (world runtime & synchronized rendering),
  Chapter 13 (global spatial data delivery & progressive visualization).
- **Implements:** REQ-026 (distributed spatial component package & assembly).
- **Related:** `docs/canonical-geometry-digest.md` (`terra-geom`; v1 removed),
- **Amended:** 2026-12-25 — accuracy/resolution/uncertainty separation, independent-validation discipline, contribution/access principle (reference policy `terra-web/src/lib/reconstructionAccuracy.ts`; verifier-side defaults, not yet wired into the conformance validator)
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
- Capabilities: geometry canonicalization + digest (terra-geom (3D)); RFC-015 Spatial Component Package conformance validator (`validate`, `validate_with_geometry`); content-addressed signed manifests (`ContentAddress`, `ManifestPayload`, `SignedManifest`); quadtree global-discovery partitions (ADR-020); spatial access, road graph, OSM data, POIs, reachability
- Schema versions implemented: RFC-015 (1.0), terra-geom (2), terra.manifest/v1 (1)
- Security assumptions: content-addressed artifact storage (SHA-256); Ed25519 domain-separated signatures; digest integrity verified before trust
- Upgrade/migration: schema versions are additive; digest algorithm versions are declared per-artifact (`digest_algorithm_version`) and never silently changed

The conformance validator (`validate` / `validate_with_geometry`) in `geo-engine/src/component_package.rs` is the reference implementation of this RFC. Any engine exporting a Spatial Component Package must pass this validator to be considered Terra-conformant (§4).

---

## 6. Open decisions (founder review)

- ~~Whether `terra-geom` is promoted to production digest (integrate-or-deprecate; ADR-016).~~ **Resolved:** `terra-geom` is implemented in `geo-engine/src/canonical3d.rs` and exported by the `terra-geo` SDK v0.1.0; `canonical3d.rs` / `terra-geom` is production.
- ~~Whether the conformance validator lives in `terra-core/geo-engine` or as a standalone service.~~ **Resolved:** the validator lives in `geo-engine/src/component_package.rs` as part of the `terra-geo` SDK v0.1.0.
- Whether `component_id` is a content-addressed hash (derived from package bytes) or a separately assigned UUID.
