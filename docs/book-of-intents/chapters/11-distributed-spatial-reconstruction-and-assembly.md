# Chapter 11 — Distributed Spatial Reconstruction and Assembly

**Status:** `IMPLEMENTED, NOT FULLY VERIFIED` — the specification (this chapter)
was written first (Sprint 024, commit `d293b0e`); the code followed immediately
after (2026-11-02/03). All interfaces and assembly rules below are now backed by
real routes, migrations, and a conformance validator. **Not yet exercised against
a live cluster** — B6 devnet funding blocks that (see `IMPLEMENTATION_STATUS.md`).
**2026-12-25 amendment (§11.8):** adds the evidence-to-asset pipeline, accuracy
discipline, five essential protections and evidence-access principle; the
accuracy policy module (`terra-web/src/lib/reconstructionAccuracy.ts`) is a
reference with tests and is now wired into the Rust RFC-015 validator via
`accuracy_input`, not a protocol guarantee.
**2026-12-26 amendment (§11.9–§11.11):** adds human-authored CAD/BIM ingestion
with conversion loss and scoped change sets, stale-base conflict preservation,
a cost-aware compute-provider market, uncertainty-to-capture tasking,
tolerance profiles/validation-state predicates and adversarial validation. The
geo-engine modules, API routes (`api/src/routes/reconstruction_amendment.rs`),
migration `0083_reconstruction_amendment.sql`, and `/reconstruction` frontend
workspace are implemented locally and tested; **the hosted database remains at
0082**, there is no live-cluster verification, no production marketplace or
CAD/BIM parser integration, and **the first conventional reconstruction engine
(COLMAP) is specified-only** (the existing deterministic engine is
`terra-geo-reconstruct`). Presentation assets (splats/NeRF/LOD/textures) never
inherit measurement/validation status without conversion and validation.

**See:** RFC-013, RFC-014, RFC-015, `docs/canonical-geometry-digest.md`,
Chapter 3, Chapter 12, Chapter 13.

---

## 11.1 Why this chapter exists

Terra today can record a spatial asset and append geometry versions on-chain
(`SpatialAsset`, `GeometryVersion`), track 3D model references (`ThreeDModel`),
run a single reconstruction API (`POST /api/v1/reconstruction/jobs`), and
compute a canonical geometry digest (`terra-geom`; the 2D `terra-geom-v1`
was removed in Sprint 053). It **cannot** yet:

- accept independently produced components from multiple reconstruction engines,
- verify that separate components describe the same physical object,
- assemble accepted components into one coherent building representation,
- store spatial components independently of a central geometry repository,
- stream only the components needed for a particular view.

This chapter specifies what is missing so that Terra becomes a distributed
physical-world infrastructure rather than one monolithic 3D viewer.

---

## 11.2 Design principles

1. **One world, many independent components.** Independently produced and stored
   spatial objects must be interoperable.
2. **Engines are interchangeable.** Terra must not depend on one reconstruction
   engine, one AI model, one vendor, or one GPU architecture.
3. **Assembly is separate from reconstruction.** A worker produces a component;
   Terra's assembly system connects accepted components into a larger
   representation.
4. **Versioned truth claims.** A model is a representation supported by evidence,
   not automatically the physical truth.
5. **Incremental updates.** Replacing one roof or facade must not require
   rebuilding an entire building or region.

---

## 11.3 Spatial component package

Every independently produced component must be delivered through a versioned
**Spatial Component Package**. The package schema is defined in RFC-015
(implemented in `geo-engine/src/component_package.rs`, amended 2026-12-26 with
support maps, three digest identities, presentation-only guards and tolerance
profiles). At minimum a package carries:

| Field | Purpose |
|---|---|
| `component_id` | Stable identifier of this component |
| `physical_entity_id` | Stable identifier of the real-world object (parcel, building, terrain tile) |
| `parent_id` / `related_ids` | Relationship-graph references |
| `component_type` | e.g. `footprint`, `roof`, `facade`, `terrain`, `interior` |
| `geometry_artifact` | Off-chain model file (mesh, point cloud, BIM footprint) |
| `format` + `format_version` | e.g. `glb/2.0`, `copc/1.0`, `ifc/4.3`, `geojson/1.0` |
| `geometry_digest` + `digest_algorithm_version` | `terra-geom` (3D); `terra-geom-v1` (2D) removed, historical values only |
| `crs` | Horizontal CRS (EPSG:4326) |
| `elevation_ref` | `EGM2008` / `WGS84-ELLIPSOID` / `local` / `unknown` |
| `vertical_units` | `m` / `ft` |
| `local_frame` | Local ENU frame when applicable |
| `global_transform` | Local-to-global transform |
| `bounding_volume` | Axis-aligned or oriented bounding box |
| `resolution` + `lod` | Resolution and level-of-detail |
| `evidence_refs` | References to source evidence |
| `engine_id` + `engine_version` | Reconstruction engine identity |
| `creation_timestamp` | When the component was produced |
| `resource_usage_receipt` | Metered compute/storage/bandwidth receipt |
| `accuracy` / `uncertainty` | Expected geometric error |
| `provenance_classification` | Imported / observed / surveyed / reconstructed / inferred |
| `dependencies` / `overlap_ids` | Components this depends on or overlaps |
| `privacy_classification` / `access_policy` | Component-level privacy |
| `validation_state` | `pending` / `technically_valid` / `independently_valid` / `rejected` |
| `version_lineage` | Previous component version, if superseding one |

**Conformance rule:** An engine is not Terra-compatible merely because it
exports a GLB or GeoJSON file. It must correctly declare the coordinate frame,
geometry semantics, provenance, accuracy, dependencies and version information,
and its package must pass the RFC-015 conformance test.

The canonical implementation of the RFC-015 conformance validator is the
**Terra Geo SDK** (`terra-geo` crate, version `0.1.0`, at
`terra-core/geo-engine/`), which declares its capabilities, schema versions
(RFC-015, terra-geom, terra.manifest/v1), dependencies, security
assumptions, and upgrade behavior per directive §3 / §12. Workers and tools
that implement RFC-015 should use this SDK as the reference implementation.

---

## 11.4 Reconstruction workflow

A reconstruction job follows these stages:

1. **Capture and ingestion** — source images, LiDAR, survey points, GIS/BIM data.
2. **Evidence validation** — verify the capture is attributable, timestamped, and
   within its stated uncertainty.
3. **Pre-processing** — coordinate normalization, outlier removal.
4. **Coordinate normalization** — express in the declared CRS and elevation
   reference; do not silently mix ellipsoid and geoid heights.
5. **Reconstruction** — photogrammetry, multi-view stereo, SfM, LiDAR processing,
   point-cloud processing, terrain reconstruction, building reconstruction,
   AI-assisted reconstruction, CAD/BIM conversion, GIS integration, manual
   correction, or a hybrid.
6. **Semantic segmentation** — label roof, facade, foundation, terrain, etc.
7. **Component extraction** — split into independently storable components.
8. **Geometry registration** — align to shared spatial anchors (GNSS, surveyed
   control points).
9. **Quality assessment** — registration residual, overlap, boundary mismatch.
10. **Packaging** — emit a Spatial Component Package per RFC-015.
11. **Technical verification** — automated checks (digest, CRS, transform,
    bounding volume).
12. **Domain validation where necessary** — surveyor or institutional sign-off.
13. **Spatial assembly** — connect accepted components into a scene (Chapter 12).
14. **Publication** — register component versions and storage references.
15. **Progressive visualization** — client fetches components by LOD (Chapter 13).
16. **Updates and historical versioning** — new versions, never silent
    overwrites (Section 11.6).

A new component version **must not** automatically become the accepted current
version. It must pass technical and validation conditions first.

### 11.4.1 Processing-key deduplication

Repeated reconstruction work is deduplicated by a processing identity:
`compute_market::dedup_key(inputs, manifest_digest, dependencies)` hashes sorted
input digests, the processing manifest digest and sorted dependencies. A cache
hit reuses the existing output digest; it does **not** prove correctness,
freshness or validation (Chapter 10 §10.2/§45). The API records/looks up keys at
`POST /api/v1/reconstruction/compute/dedup`. A processing key is never a
consensus input.

### 11.4.2 Dependency-aware incremental recompute

When one component changes, only affected downstream components are recomputed
(`compute_market::incremental_scope` / `recompute_affected`), using dependency
edges and transitive closure. Unrelated components remain valid. The API
exposes this at `POST /api/v1/reconstruction/compute/incremental`. Partial
incremental updates are scoped; they never silently rebuild or overwrite
unrelated components.

---

## 11.5 How separately reconstructed components connect

Different workers may reconstruct the same structure from different directions,
sensors, dates, or coordinate origins. Terra requires a registration and
alignment system:

- **Common control points** and **shared spatial anchors** (GNSS, surveyed
  references).
- **Overlap regions** and **feature correspondences** between components.
- **Local-to-global** and **global-to-local** transforms.
- **Registration quality**: residual errors, confidence, uncertainty.
- **Duplicate geometry detection**, **boundary mismatch detection**, **component
  intersection checks**, **terrain/building consistency**, **conflict detection**.

Alignment methods may include robust feature matching, point-cloud registration,
global adjustment, and surveyed control constraints. **ICP alone does not solve
every alignment problem.** Do not align a building to terrain by placing the
lowest mesh vertex on the ground — consider foundations, basements, sloped
terrain, raised buildings, multi-level structures, retaining walls, bridges,
underground structures, and different elevation datums.

When two outputs cannot safely be merged, preserve both candidates and request
additional processing or validation rather than forcing a merge.

---

## 11.6 Versioning and assembly

- Component versions are **immutable**.
- An **explicit current-version pointer** identifies the accepted version.
- **Version dependencies** record which component versions an assembly depends on.
- **Parent assembly versions** and **supersession relationships** are tracked.
- Validation status transitions: `pending → technically_valid → independently_valid → rejected`.
- Rejected candidates are retained, not deleted.

A new assembly candidate is created only after its component candidates pass
validation. Assembly generation recomputes only the affected relationships,
never an entire region.

---

## 11.6 Diagram — distributed reconstruction & assembly

```mermaid
flowchart TD
    WA[Worker A<br>photogrammetry<br>north facade]
    WB[Worker B<br>LiDAR<br>south facade]
    WC[Worker C<br>drone SfM<br>roof]
    WD[Worker D<br>GIS<br>terrain + footprint]
    
    WA -->|Spatial Component Package| CP1[(Component Registry<br>RFC-015 schema)]
    WB --> CP1
    WC --> CP1
    WD --> CP1
    
    CP1 -->|digest + CRS +<br>elevation_ref + provenance| AS[Assembly System<br>registration + alignment]
    
    AS -->|control points,<br>overlap, transforms| AM[(Assembly Manifest<br>versioned)]
    
    AM -->|component versions +<br>storage refs| WM[(World Representation<br>Manifest)]
    
    WM -->|resolve + fetch| RT[Runtime<br>scene graph + render]
    
    subgraph "Independent storage providers"
        SP1[Provider A<br>object storage]
        SP2[Provider B<br>CDN]
        SP3[Provider C<br>IPFS]
    end
    
    RT -->|fetch components| SP1
    RT -->|fetch components| SP2
    RT -->|fetch components| SP3
    
    style CP1 fill:#e1f5e1
    style AM fill:#e1f5e1
    style WM fill:#e1f5e1
```

## 11.7 Connection to existing code

| Existing capability | Reused by this chapter | Gap |
|---|---|---|
| `SpatialAsset` / `GeometryVersion` (on-chain, append-only versions, quorum verify) | Provides on-chain version anchors for component packages | Component versions now anchor via migration 0041 (`component_version`) + `components` router; live-cluster anchoring still pending (B6) |
| `ThreeDModel` (register + verify, off-chain URI) | Model artifact reference pattern | Component packages carry `geometry_artifact` + `format`/`format_version` per RFC-015 schema |
| Reconstruction API (`jobs`, `lease`, `complete`, `draft`, `anchor`) | Single-worker reconstruction flow | Multi-worker submission now supported via `POST /components`; worker registration + assignment via `routes/workers.rs` (Stage 5) |
| `task_economics.rs` (`FeePolicy`, `CoverageIncentive`, `TaskEscrow`, `RewardAllocation`) | Payment/subsidy primitives | Applies to verification tasks; reconstruction task types still not implemented (founder decision pending) |
| `routing.rs` (nine-factor, seeded randomness) | Provider selection primitives | Needs reconstruction-task routing and capability gating |
| `canonical3d.rs` (`terra-geom`, 3D digest) | Canonical geometry digest | Only digest in use; `terra-geom-v1` (2D) removed in Sprint 053, existing v1 values are historical anchors only |
| `component_package.rs` (`validate`, `ComponentPackage`, RFC-015 conformance test) | **New (2026-11-02)** — RFC-015 conformance validator | — |
| `cad_bim.rs` (**2026-12-26**) — `build_cad_package`, `apply_component_change` | Human-authored CAD/BIM ingestion: preserves source digest separately, emits `human_authored` + design-only `pending`, reports conversion loss, scoped component change sets, stale-base conflict (no silent apply) | — |
| `compute_market.rs` (**2026-12-26**) — `select_offer`, `dedup_key`, `incremental_scope`, `finalize_benchmark` | Cost-aware compute-provider market: eligibility/capability/privacy/acceptance filters, budget ceiling (no silent lowering), min cost×(1+risk) selection, processing-key dedup, dependency-aware incremental recompute, cost-per-accepted benchmark | — |
| `api/src/routes/components.rs` (`POST /components`, `GET /components/{id}`, `GET /components`) | **New (2026-11-02)** — component submission + conformance-validation middleware | — |
| `api/src/routes/assemblies.rs` (`POST /assemblies`, `GET /assemblies/{id}`, conflict detection) | **New (2026-11-02)** — assembly registration + alignment | — |

**Truthful status:** the specification and the listed local modules/API routes
are implemented and tested (see §11.11). This is **not** live-cluster verified:
hosted Supabase is at migration 0082 (0083 is local/test-only), there is no
production marketplace or CAD/BIM format-parser integration, the first
conventional engine (COLMAP) is not built, and reconstruction-task settlement
economics remain RFC-014 spec/owner work (Q-005 gate).

---

## 11.8 Evidence-to-asset pipeline, accuracy discipline and protections (2026-12-25 amendment)

### Pipeline

```
PHOTO / VIDEO / DRONE / LIDAR
             |
             v
      EVIDENCE INTAKE
             |
             v
     QUALITY ASSESSMENT
             |
             v
      PRIVACY PROCESSING
             |
             v
   IMAGE-BASED RECONSTRUCTION
             |
             v
     POINT CLOUD / MESH
             |
             v
    SEMANTIC SEGMENTATION
             |
             v
    GEOREFERENCING + QA
             |
             v
   RFC-015 COMPONENT PACKAGE
             |
             v
     INDEPENDENT VALIDATION
             |
             v
   SPATIAL ASSET VERSIONING
             |
             v
       TERRA ATLAS
```

Anyone may contribute evidence. **Not every contribution is automatically
trusted, verified or accepted as authoritative**; each stage records
provenance (who submitted what, when, through which capture method and with what
verification), and independent validation is distinct from technical
conformance and engine confidence.

### Accuracy discipline

- Distinguish **relative accuracy** (internal geometry consistency), **absolute
  accuracy** (placement in a declared CRS/elevation reference), **resolution**
  (smallest represented detail/GSD) and **uncertainty** (confidence bound).
- **GSD alone does not establish accuracy.** Accuracy also depends on camera
  calibration, image geometry, control-point distribution, CRS, elevation
  reference, processing quality and independent checkpoints.
- **Phone capture without survey control must never automatically receive a
  centimeter-grade accuracy label.**
- **A fixed number of control points is not universally sufficient.** Two GCPs
  are not a universal rule; distribution (non-collinear, spanning extent) and
  independent checkpoints held out from calibration/registration matter.
  Clustered, collinear or duplicate points are rejected/flagged.
- Numeric thresholds are **verifier-side reference defaults, not protocol
  guarantees**. Reference implementation: `assessReconstructionAccuracy`
  (`terra-web/src/lib/reconstructionAccuracy.ts`, tests
  `reconstructionAccuracy.test.ts`); not yet wired into RFC-015 validation,
  reconstruction jobs or Atlas UI.

### Five essential protections

1. **Sybil resistance** — prevent cheap manufacture of many identities to
   manipulate validation (TDUN/MHE, RFC-006).
2. **Evidence provenance** — who submitted what, when, capture method and
   verification.
3. **Privacy** — protect identifiable people, sensitive locations and private
   information (RFC-016).
4. **Quality assurance** — distinguish unverified observations from
   independently validated information.
5. **Dispute resolution** — allow challenging incorrect records without
   silently erasing history; rejected versions remain retained.

**Access principle:** public participation is not unrestricted public access to
every original upload. Access to original uploads depends on consent,
sensitivity and legitimate purpose; derived, validated components follow their
declared `privacy_classification` / `access_policy` (RFC-015).
---

## 11.9 Human-authored CAD/BIM ingestion and incremental component authoring (2026-12-26 amendment)

Independent human-authored CAD/BIM is a first-class contribution pathway (§3.5).
The canonical implementation is `geo-engine/src/cad_bim.rs`:

- **`CadSourceSubmission`** preserves the original source digest separately from
  canonical geometry, plus authoring tool/version, units, CRS, semantic
  hierarchy (site → building → floor → room → element), and conversion loss.
- **`build_cad_package`** emits a package with `provenance_classification =
  "human_authored"`, `validation_state = "pending"` (design-only never claims
  physical verification), `source_artifact_digest` set, and conversion loss
  reported (not silently dropped).
- **`apply_component_change`** applies a scoped added/changed/removed change set
  against a base version; a stale base returns `ConflictStaleBase` and preserves
  competing changes for resolution rather than silently applying, averaging, or
  modifying unrelated components.

**Design-only vs verified:** a CAD submission may be published as design
contribution/candidate without physical corroboration. Legal/cadastral/
engineering use requires the applicable evidence and acceptance profile.

## 11.10 Cost-aware compute-provider market (2026-12-26 amendment)

Compute is a competitive, optional resource market (§11.1); RFC-014 remains the
economics/settlement owner. The canonical implementation is
`geo-engine/src/compute_market.rs`:

- **`ProviderOffer`** / **`TaskBudget`** / **`select_offer`**: filter by accepted
  profile, privacy, and acceptance; enforce the budget ceiling (no silent
  lowering or overrun — returns `OverBudget` or `NoEligibleOffer`); among
  eligible offers minimize `price × (1 + risk)` (cheapest sufficient engine
  optimizing total expected cost + delivery risk).
- **`dedup_key`** (§11.4.1): processing-key dedup by inputs + manifest digest +
  dependencies.
- **`incremental_scope`** / **`recompute_affected`** (§11.4.2 / §9.7): recompute
  only affected components when dependency rules permit.
- **`ResourceReceipt`** (§11.2) and **`BenchmarkReport`/`finalize_benchmark`**
  (§11.5): cost per *accepted* result under a declared quality profile; a
  cheaper-but-rejected result is not a lower-cost accepted result.

**Implementation status (2026-12-27):** policy and persistence are implemented
locally — `compute_market.rs` (verified by geo tests), API routes
`/api/v1/reconstruction/compute/{offers,tasks,tasks/{id}/select,quotes/{id}/receipts,dedup,incremental,benchmarks}`,
migration 0083 and a DB-backed API test; `/reconstruction` shows offers/tasks
with authoritative server selection and benchmark list. **Not built:** provider
onboarding/discovery beyond records, on-chain reconstruction-task escrow/payout,
live provider execution, production marketplace. Migration 0083 is not applied
to hosted Supabase (0082). Hardware class and sponsorship never affect trust or
voting weight.

---

## 11.11 Verification status and cross-references (2026-12-26 amendment)

| Capability | Status | Evidence | Not claimed |
|---|---|---|---|
| Evidence support map, region provenance/uncertainty, explicit `unknown`/`unavailable` | Implemented locally | `component_package.rs` (`validate_support_map`), migration 0083, API `/components`, frontend summary | No live-cluster verification |
| Canonical measurement vs presentation-only; splat/NeRF/LOD guard | Implemented guard in validator/tolerance/adversarial modules | `asset_kind` checks; tests | No presentation-asset ingestion/conversion pipeline; first conventional engine COLMAP is **specified-only** |
| Three distinct digests (source artifact, canonical geometry, processing manifest) + content-addressed `package_digest` with UUID alias | Implemented locally | `component_package.rs`, `routes/components.rs`, migration 0083, API DB test | Not anchored on-chain; hosted DB 0082 |
| CAD/BIM human-authored ingestion, conversion loss, semantic hierarchy, units/CRS/transforms | Implemented locally for canonical-GeoJSON + declared metadata | `cad_bim.rs`, API `/reconstruction/cad/submissions` + `/sources`, UI form | No production IFC/Revit/DWG parser; design-only never verified |
| Scoped component change sets, stale-base detection, preserved conflicts | Implemented locally | `cad_bim.rs`, API `/cad/change-sets`, `/cad/conflicts*`, DB test | Conflicts not auto-resolved; disputes remain RFC-007 |
| Uncertainty-to-capture tasking | Implemented locally | `capture_tasking.rs`, API `/capture-tasks/plan` + list, DB test, UI | Task records only; no automatic capture dispatch/payout |
| Tolerance profiles + validation-state predicates | Implemented as verifier-side reference policy | `tolerance.rs`, `validate_state_transition`, `predicate_allows_transition`, API validation-state route; UI preflight | Not consensus constants or protocol guarantees |
| Adversarial validation (spoofing, digest conflation, presentation-as-measurement, hidden support gaps, duplicates) | Implemented as local module/tests | `adversarial.rs` | Not wired as live API middleware; not a live adversarial test campaign |
| Cost-aware compute market | Implemented local policy/records | `compute_market.rs`, API `/compute/*`, migration 0083, DB test, UI previews | Not a production marketplace; no on-chain settlement/rewards |
| Hosted/live deployment of amendment | **Not deployed / not verified** | Local throwaway Postgres migration 0001–0083 test; hosted Supabase at 0082 | No live-cluster claim |

Cross-reference discipline: RFC-013 keeps pipeline ownership; RFC-014 §16 owns
compute-market economics/settlement; RFC-005 staking/slashing and trust weights
are unchanged; RFC-007 remains the dispute path for contested records;
RFC-016 owns privacy/access enforcement (processing eligibility remains
fail-closed); RFC-017 owns evidence intake and original-artifact handling;
RFC-018 offline verification is content-addressed and devnet-free. No second
privacy, economics or dispute system is introduced.
