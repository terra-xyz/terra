# ARCHITECTURAL_DECISIONS — Decision Log

Append-only. Each decision: context → decision → alternatives → consequences →
evidence. Status: `Accepted` unless noted. Dates from commit history.

---

## ADR-001 — Monorepo: `terra-core` (Rust) + `terra-web` (TS), Apache-2.0
**Date:** 2025-early · **Status:** Accepted
**Context:** Protocol, API, geo-engine, and web client must evolve in lockstep;
open-source posture demands a permissive license.
**Decision:** One repository; workspace crates for digital representation of physical world assets,
`api`, `geo-engine`, `zk-membership`; `LICENSE` Apache-2.0 + `TRADEMARKS.md`.
**Alternatives:** multi-repo (rejected: cross-repo drift on a single maintainer);
GPL (rejected: blocks institutional adoption).
**Consequences:** one CI, one version story; large clone. **Evidence:**
`Cargo.toml` workspace; `LICENSE`; commit `7adaadb`.

## ADR-002 — Solana + Anchor 1.1.2, overflow-checks in release
**Date:** 2025-early · **Status:** Accepted
**Context:** Needs cheap state, composable PDAs, high throughput for global use.
**Decision:** Anchor programs on Solana; `[profile.release] overflow-checks = true`.
**Alternatives:** EVM L2 (rejected: account model poor fit for spatial PDAs);
private chain (rejected: permissionlessness).
**Consequences:** toolchain churn risk (RISK R-007); faucet/deploys gated on SOL.
**Evidence:** `terra-core/Cargo.toml`; `declare_id!` in both programs.

## ADR-003 — PostGIS mirror is a read model; chain is the source of truth
**Date:** RFC-012 era · **Status:** Accepted
**Context:** GIS queries (spatial joins, reachability) are impractical on-chain.
**Decision:** Every on-chain account mirrors into PostGIS; clients treat mirror
as cache; on-chain state wins conflicts.
**Alternatives:** on-chain spatial indexes (rejected: cost/size); third-party
indexer only (rejected: single-provider dependence).
**Consequences:** mirror drift is a managed risk (RISK R-004). **Evidence:**
migrations 0004/0017; `api/routes/*` (25 routers).

## ADR-004 — Ownership as a Rights PDA (RRR), not a parcel column
**Date:** migration 0025 · **Status:** Accepted
**Context:** Rights, restrictions, and responsibilities must be expressive
(liens, conditions, succession) without exploding the parcel account.
**Decision:** `Rights` PDA seeded `["ownership", parcel]`; `parcels.owner`
column dropped off-chain; holder sourced from `parcel_ownership`.
**Alternatives:** owner field on parcel (rejected: no encumbrance modeling).
**Consequences:** prerequisite for liens (REQ-022). **Evidence:** migration
`0025_parcel_ownership_rrr.sql` header comments; `grant_right` family.

## ADR-005 — Canonical geometry digest `terra-geom-v1`
**Date:** commit `775e20a` · **Status:** Superseded by ADR-016; v1 removed 2026-11-14 (Sprint 053)
**Context:** Fragmented 3D reconstruction data must be committed to on-chain
without claiming real-world correctness.
**Decision:** SHA-256 over canonicalized exact GeoJSON bytes under documented
normalization rules; hash labels the *representation* only.
**Alternatives:** raw-bytes hash (rejected: non-deterministic serialization);
mesh fingerprints (rejected: tool-specific).
**Consequences:** canonicalization changes are breaking — rules are versioned.
**Evidence:** `docs/canonical-geometry-digest.md`; geo-engine tests.

## ADR-006 — Stories replay deterministically on the client; export via MediaRecorder
**Date:** RFC-014 Ph.01/03 · **Status:** Accepted
**Context:** Replayable narratives that any device reproduces identically, plus
video export, without a rendering farm.
**Decision:** Timeline evaluated client-side (smoothstep + shortest-arc heading,
wall-clock rAF); export = `canvas.captureStream` + MediaRecorder with receipts;
`?time=`/`?step=` deep links.
**Alternatives:** server-rendered video (rejected: infra cost, privacy);
keyframe-baked pixels (rejected: device variance).
**Consequences:** browser codec variance (D3 note). **Evidence:**
`story/timeline.ts` + vitest; `story/export.ts`; commit `0f0cc2e`.

## ADR-007 — Cesium-first; no Three.js
**Date:** RFC-014 · **Status:** Accepted
**Context:** Repo already ships Cesium 1.144 for the globe; adding a second 3D
engine doubles bundle and maintenance.
**Decision:** Extend Cesium (StoryPlayer is a minimal Cesium mount).
**Alternatives:** Three.js scene (rejected: duplication).
**Consequences:** Cesium chunk size (RISK R-012, mitigated by lazy chunks).
**Evidence:** `components/story/StoryPlayer.tsx`; build output.

## ADR-008 — Story routes registered with `.merge` (absolute paths)
**Date:** RFC-014 Ph.01 · **Status:** Accepted
**Context:** Axum `.nest("/stories", …)` would double the prefix for handlers
already declaring `/stories`.
**Decision:** `.merge(stories::router())`; paths absolute. Mutations
wallet-signed (commit `11be94c`).
**Consequences:** new routers must choose merge-vs-nest deliberately.
**Evidence:** `routes/mod.rs` L48.

## ADR-009 — Worker leases: Postgres `SKIP LOCKED` + 15-min lease + expired reclaim
**Date:** RFC-013 Ph.D · **Status:** Accepted
**Context:** Multiple GIS/AI workers must share reconstruction jobs without
double-work or a broker.
**Decision:** Lease columns in `reconstruction_jobs`; lease takeover on expiry;
progress heartbeats; completion writes geometry drafts + `anchor_prep` with
real PDAs derived from on-chain parcel hex.
**Alternatives:** external queue (rejected: dependency); polling without leases
(races). **Evidence:** migration 0031; `routes/reconstruction.rs`; smoke 22/22.

## ADR-010 — Honest method labels everywhere
**Date:** RFC-014 · **Status:** Accepted
**Context:** Fallbacks (great-circle vs road-graph; demo vs saved data) must
never masquerade as primary results.
**Decision:** Every derived result carries its `method`/provenance label in API,
UI, and story schema; UI shows honesty notes.
**Consequences:** integrators can filter by method. **Evidence:** `story/types.ts`
`NavigationMethod`; settlement/demo honesty notes; directive §3 chain.

## ADR-011 — Single linear migration chain
**Date:** 0001–0032 · **Status:** Accepted
**Context:** One Postgres instance per environment; auditability beats
branching.
**Decision:** Numbered migrations, applied at API startup; never rewritten once
applied anywhere.
**Consequences:** forward-fix only. **Evidence:** `api/migrations/` listing.

## ADR-012 — Canonical deploy keypairs verified against `declare_id!`
**Date:** devnet prep · **Status:** Accepted
**Context:** A drifted program id silently breaks every PDA derivation.
**Decision:** `deploy.sh` verifies keypair files match `declare_id!` before
`anchor deploy`.
**Evidence:** `terra-core/deploy.sh`; IDs `GaEDbkt…Tbage` / `HyjpaHY…Vo6p`.

## ADR-013 — Book of Intents as agent constitution (7-status evidence vocabulary)
**Date:** 2026-10-31 · **Status:** Accepted
**Context:** Founder decisions must persist so agents don't need repeated
explanations; hallucinated "implemented" claims are the dominant failure mode
of AI documentation.
**Decision:** This Book: registers (status/requirements/decisions/risks/
questions/research), AGENT_GUIDE with authority boundaries, mandatory
evidence links, append-only decisions.
**Alternatives:** static README (rejected: rots); wiki (rejected: unversioned).
**Consequences:** every code change updates statuses + CHANGELOG (AGENT_GUIDE).
**Evidence:** this directory; sprint 002.

## ADR-014 — Control plane vs data plane; World Representation Manifest
**Date:** 2026-11-02 · **Status:** Accepted (spec only)
**Context:** Terra must coordinate independently stored spatial objects without
centralizing every mesh, texture, and point cloud.
**Decision:** Split the system into a control plane (object identity, spatial
registry, World Representation Manifest, spatial indexing, version references,
assembly relationships, access authorization) and a data plane (geometry files,
meshes, textures, point clouds, terrain tiles, model packages). A versioned
World Representation Manifest coordinates the world — it stores references and
relationships, not every model's geometry.
**Alternatives:** monolithic central geometry store (rejected: single point of
failure, storage cost, provider lock-in); digital representation system with no
logical root (rejected: discovery/consistency burden). Hierarchical regional
manifests vs distributed registry with logical global root remains open (founder
decision — see Chapter 12 §12.2).
**Consequences:** runtime must discover, verify, and fetch components from
multiple providers; control plane must not become a per-vertex bottleneck.
**Evidence:** Chapter 12; Chapter 13.

## ADR-015 — Spatial Component Package schema & conformance (RFC-015 planned)
**Date:** 2026-11-02 · **Status:** Accepted (spec only)
**Context:** Independently produced reconstruction components must be
interoperable across engines and workers.
**Decision:** Every component ships a versioned Spatial Component Package
(component ID, physical entity ID, relationships, geometry artifact, format,
digest algorithm version, CRS, elevation reference, transform, bounding volume,
resolution/LOD, evidence refs, engine identity/version, provenance,
accuracy/uncertainty, validation state, version lineage). An engine is
Terra-compatible only if it satisfies the schema and passes the conformance
test — not merely because it exports GLB/GeoJSON.
**Alternatives:** ad-hoc per-engine formats (rejected: no interoperability);
forcing one engine (rejected: violates engine-independence principle).
**Consequences:** new conformance test and submission interface required
(Chapter 11 §11.3).
**Evidence:** Chapter 11.

## ADR-016 — `terra-geom-v2` integrated; `terra-geom-v1` stays frozen for existing hashes
> **Canonical-name note (ADR-031, 2026-12-18):** `terra-geom-v2` was renamed in place to `terra-geom` and `terra-geom-v1` was removed; names below are the historical decision record.
**Date:** 2026-11-02 · **Status:** Accepted (integrated 2026-11-02, Sprint 025)
**Context:** The `terra-3d-spatial-pipeline` branch adds `canonical3d.rs`
(`terra-geom-v2`, 3D digest with elevation reference / vertical units /
precision), but it was based on pre-constitution commit `775e20a` and lacked all
post-constitution work. Sprint 024 recorded it as experimental pending an
integrate-or-deprecate decision.
**Decision (Sprint 025):** integrate `terra-geom-v2` into `terra-core/geo-engine`
(`geo-engine/src/canonical3d.rs`) rather than deprecate it. It is the production
3D digest path, consumed by the RFC-015 conformance validator
(`geo-engine/src/component_package.rs`). `terra-geom-v1` remains frozen for all
existing 2D parcel hashes — v2 is additive, not a replacement.
**Alternatives:** merge immediately (rejected at Sprint 024: branch was behind on
all constitution/auth/derived work); adopt v2 as the only digest (rejected: breaks
existing hashes).
**Update (2026-11-14, Sprint 053):** `terra-geom-v1` was removed from the
codebase; every live consumer already used v2. Existing v1 digest values remain
valid historical on-chain anchors but cannot be recomputed. `terra-geom-v2` is
the only canonical digest.
**Consequences:** v2 is backward-compatible and version-gated; any future v2
change must not invalidate existing v1 parcel digests. **Evidence:**
`geo-engine/src/canonical3d.rs`, `geo-engine/src/component_package.rs`; Chapter 3
§3.3; Chapter 14 §1/§6; ADR-016 decision recorded in CHANGELOG 2026-11-05.

## ADR-017 — On-chain enforces decision process; off-chain implements enforcement
**Date:** 2026-11-02 · **Status:** Accepted (spec only)
**Context:** RFC-016 separates protocol-level security/privacy decisions (which
require shared, independently verifiable state) from off-chain enforcement
(which actual storage providers, APIs and frontends carry out).
**Decision:** On-chain: request creation, scope/lifecycle state, requester
authorization, reviewer eligibility, reviewer assignment/commitment,
conflict-of-interest declarations, quorum thresholds, reviewer attestations,
decision finalization, emergency-protection expiry, appeal creation/assignment,
privacy-state transitions, jurisdictional restriction scope/expiry, collateral,
reward distribution, slashing after due process, audit events, versioning,
authorization, replay protection. Off-chain: raw documents/photos, sensitive
identity evidence, encrypted evidence storage, private review material, large
spatial models, detailed personal data, search indexes, data replication,
encryption/key management, content redaction, rendering/visualization,
storage-provider communication, notifications, UIs, jurisdiction-specific legal
interpretation, advanced fraud analysis, AI-assisted sensitivity detection,
external legal-document verification.
**Alternatives:** putting everything on-chain (rejected: privacy violation,
cost, immutability of sensitive data); putting everything off-chain (rejected:
no shared verifiable state, single points of control).
**Consequences:** on-chain data is minimal and privacy-preserving (no raw
private evidence on-chain); off-chain services follow protocol authorization
and privacy-state rules and cannot create protocol decisions by themselves;
interoperable interfaces required so independent services implement the same
rules. **Evidence:** RFC-016 §8.
## ADR-018 — Privacy-state semantics & versioning
**Date:** 2026-11-02 · **Status:** Accepted (spec only)
**Context:** Protected data needs versioned access states so public consumers
can tell available/restricted/superseded without receiving protected content.
**Decision:** Privacy states: `PUBLIC` / `RESTRICTED` / `PRIVATE` /
`REDACTED` / `TEMPORARILY_PROTECTED` / `UNDER_REVIEW` /
`WITHDRAWN_FROM_PUBLIC_ACCESS` / `TOMBSTONED` / `RESTORED`. States are
versioned; transitions are on-chain; a tombstone must not reveal the protected
content. Remedies: restrict access, remove public indexing, redact, replace
public representation, encrypt, revoke access, stop replication, crypto-erase,
tombstone reference, correct classification, reject request.
**Alternatives:** binary public/private (rejected: insufficient granularity);
per-item custom states (rejected: interoperability burden).
**Consequences:** API/storage implementations must respect finalized
privacy-state changes; no API may invent an unauthorized privacy decision
(except a clearly defined temporary local safety measure that is recorded and
expires). **Evidence:** RFC-016 §4.7.
## ADR-019 — Jurisdictional boundaries (scoped restrictions)
**Date:** 2026-11-02 · **Status:** Accepted (spec only)
**Context:** Terra supports local legal requirements without allowing one
jurisdiction to control the global protocol.
**Decision:** Jurisdictional restrictions are authenticated, scoped
(geographic + data scope + effective date + expiry/review date + appeal
mechanism), and recorded as external authority claims — not automatically
globally valid. Local restrictions do not automatically become global
restrictions; legal recognition remains distinct from Terra's technical
verification; disputed/overbroad/expired orders are challengeable.
**Alternatives:** one jurisdiction controls global state (rejected: violates
decentralization); no jurisdiction support (rejected: unworkable legally).
**Consequences:** challenge process for disputed orders; public vs private
separation preserved per jurisdiction. **Evidence:** RFC-016 §5.

## ADR-020 — Quadtree discovery partitions; signed content-addressed manifests
**Date:** 2026-11-13 · **Status:** Accepted (library foundation implemented, Sprint 032)
**Context:** Chapter 12 §12.4 left the hierarchical spatial index choice open
(quadtree/S2/H3), and §12.8 required signed, content-addressed manifest
retrieval. The control plane needs stable geographic partition IDs and
tamper-evident manifest artifacts without adding a heavy geospatial dependency
or requiring a live cluster.
**Decision:** Use a deterministic quadtree over EPSG:4326 for 2D
control-plane discovery. Cell IDs are `q/{level}/{x}/{y}`; level 0 is the world
and level *n* has `2^n × 2^n` cells, capped at level 30. Point lookup uses
`floor` with edge clamping; extent covering is conservative and bounded
(65,536 cells per query). S2/H3 is deferred to a future visualization-tile
adapter; manifest cell IDs remain opaque strings so an adapter can be added
without rewriting stored references. Octree/BVH remains the 3D-volume and
component-culling structure. Manifests are immutable artifacts: identity is
SHA-256 over the canonical payload bytes (`ManifestPayload::to_bytes`; fixed
schema order, no insignificant whitespace), and authenticity is Ed25519 over
`terra.manifest.signature.v1\0 || payload_digest`. Parsing re-serializes the
payload before hashing and verifying, so formatting differences are tolerated
while semantic changes are rejected. Manifest objects bind
object/component versions, component content digests, storage references,
bounds, LODs (0–4), and validation state; object bounds must lie inside the
manifest's region cell. Retrieval verifies content bytes before parsing or
trusting a manifest.
**Alternatives:** S2/H3 immediately (rejected for now: extra dependency and
tile-oriented semantics for a control-plane partition that does not need
spherical cells); geohash-only (rejected: less direct hierarchical
parent/child/covering semantics and ambiguous precision rules); embedding
geometry in manifests (rejected: duplicates the data plane and breaks
content-addressing); signing canonicalized JSON across languages (rejected:
adds a canonicalization dependency; signing exact published bytes is
equivalent for immutable artifacts).
**Consequences:** manifests can be cached and fetched by digest; publishers
are identifiable and tampering is detectable; quadtree cells are discovery
partitions, not storage chunks or visualization tiles. The API must still be
wired to produce/verify signed envelopes and to use cells in scene requests.
**Evidence:** `geo-engine/src/spatial_index.rs`, `geo-engine/src/manifest.rs`;
Chapter 12 §12.4/§12.8; Chapter 13 §13.3; Sprint 032 tests (15 new).

## ADR-021 — Signed manifests are stored by content address; the API is not a signer
**Date:** 2026-11-13 · **Status:** Accepted (implemented, Sprint 035)
**Context:** ADR-020 defined immutable signed manifests, but `world_manifests`
stayed a mutable row store and no endpoint could retrieve an artifact by digest.
Signing inside request handlers would force key-custody, rotation, and audit
decisions into the API process.
**Decision:** Accept pre-signed `terra.manifest/v1` envelopes and persist them in
`signed_manifests`, keyed by `(content_address, publisher)`. Identity remains the
canonical payload digest, so one payload can carry attestations from more than
one publisher. `GET /manifests/signed/{sha256:…}` re-parses the stored envelope,
re-verifies the signature and digest, and treats a mismatch as a server error.
The API holds no publisher signing key. Terra-operated publishers must sign with
keys managed outside the request path (offline signing or KMS/HSM); that
operational custody still has to be chosen before such a publisher launches.
Data-plane component bytes remain referenced by storage URLs, not stored here.
**Alternatives:** signature columns on mutable `world_manifests` (rejected:
mutation breaks content addressing and version history); API signing key from an
environment variable as the default (rejected: custody/rotation/audit undefined;
a separate publisher service can be added later); addressing the envelope hash
(rejected: identity must describe the payload, not one signature).
**Consequences:** publishing is idempotent per signer; clients can fetch and
verify the exact artifact by digest; mutable manifest rows remain for the
existing CRUD path until it migrates to immutable versions. No signing key is
held by the API.
**Evidence:** `api/migrations/0044_signed_manifests.sql`;
`api/src/routes/manifests.rs` (`POST /manifests/signed`,
`GET /manifests/signed` region/cell discovery, `GET /manifests/signed/{address}`);
Sprint 035 tests and Sprint 036 discovery tests.

## ADR-022 — Treasury outflow-only economics; no FeePolicy mutation
**Date:** 2026-11-13 · **Status:** Accepted (spec only)
**Context:** Protocol economics must sustain development without taxing the free
core or creating passive yield for holders. The treasury already accumulates
fees and slashing; adding an inflow mechanism risks double-counting or
unintended monetary policy.
**Decision:** RFC-014 economics is outflow-only: it allocates existing treasury
inflows (fees + slashing) to verified contributors via governed epochs and
Merkle-claims. FeePolicy, TaskEscrow, RewardAllocation, CoverageIncentive
layouts are unchanged; no new inflow. Append-only PDAs/instructions. A
protocol token, fee-yield to passive holders, or profit-sharing is deferred
until Q-005 counsel sign-off (RFC-014 §9).
**Alternatives:** inflow mechanism (rejected: monetary-policy risk, double
counting); protocol token at launch (rejected: Q-005 securities gate).
**Consequences:** contributor payouts capped by reserves; allocation
independently recomputable; bootstrap admin → council migration founder-gated.
Rate limits and quotas are each provider's LOCAL policy (SubmissionPolicy defaults are advisory); the protocol supplies economic Sybil resistance (bonds, fees, reputation, slashing) — no mandatory central rate limiter (directive §10).
**Evidence:** `docs/rfc-014-protocol-economics-contributor-rewards.md`.

## ADR-023 — Quarantine + rendition: never modify the signed original; Assurance Profiles not OS mandates
**Date:** 2026-11-13 · **Status:** Accepted (spec only)
**Context:** Untrusted documents are an attack vector (parser RCE, zip bombs,
PDF active content, encrypted payloads evading scanners). Terra must ingest
evidence without parsing it in the API process, without modifying signed
originals, and without mandating any OS/vendor (global accessibility,
directive §4/§10).
**Decision:** (a) Intake quarantines bytes in an encrypted private object store
with TTL; a sandbox worker (unprivileged, read-only FS, no network,
CPU/mem/time caps) scans for malware and disarms active content; only derived
renditions are watermarked, never the signed original. (b) Device/environment
requirements are expressed as vendor-neutral Assurance Profiles (AP-0..AP-3,
RFC-017 §7) declared per task class — never OS mandates; WebAuthn/FIDO2,
Apple App Attest, Android Key Attestation (TEE/StrongBox) are accepted
alternatives, Play Integrity optional not required; an exception/accessibility
path exists for low-resource regions. Attestation is risk reduction, never
proof of honesty; store only assurance level + digest, never device serials.
**Alternatives:** parse in API process (rejected: RCE risk); modify signed
original (rejected: breaks immutability); mandate Windows/iOS/Ubuntu (rejected:
excludes most of the world, violates directive §4/§10).
**Consequences:** storage is currently a single Local backend (R-020 document-
borne risk); multi-provider + proof-of-possession is planned (Q-008).
**Evidence:** `docs/rfc-017-secure-evidence-and-accountable-validation.md`;
`docs/rfc-012-global-physical-digital-trust-architecture.md` §6 rule 16.




## ADR-024 — Protocol components are evidence-backed; creative content is an app overlay
**Date:** 2026-11-15 · **Status:** Accepted (implemented at the API boundary)
**Context:** The directive requires Terra to support creative construction —
proposed, designed, simulated and assembled objects — while also distinguishing
observed, measured, inferred, simulated, designed and proposed content. A single
component registry mixing all of these would let authored fiction inherit the
trust and validation state of evidence-backed components.
**Decision:** `POST /api/v1/components` accepts only RFC-015 §3 provenance
values (`imported`, `observed`, `surveyed`, `reconstructed`, `inferred`,
`manually_corrected`). `simulated`, `designed`, `proposed`, `speculative` and
AI-world labels are rejected with `400`; such content is published as an
application overlay (`terra.app-overlay/v1`) anchored by reference to a parcel,
component, geometry version or signed-manifest content address, never merged
into the protocol object. Overlays must declare mode, author, anchor and a
disclosure, and must not inherit the anchored object's trust state.
**Alternatives:** allow all provenance values in the registry (rejected: trust
laundering; RFC-015 already excludes them); add an on-chain overlay instruction
(rejected: overlays are app data; no consensus need); reject AI-assisted
reconstruction entirely (rejected: directive explicitly supports memory/AI
reconstruction with provenance).
**Consequences:** creative apps need their own overlay storage and labeling;
protocol queries remain a trustworthy record of evidence-bearing components.
**Evidence:** `docs/app-overlay-anchoring.md`,
`terra-core/api/src/routes/components.rs` (provenance guard + test),
`terra-core/geo-engine/src/component_package.rs` (RFC-015 conformance).

## ADR-025 — Zone identifiers decoded mod-Fr; framed Groth16 v1 for devnet ZK
**Date:** 2026-11-21 · **Status:** Accepted
**Context:** `terra-zk-membership::MembershipCircuit` proves Merkle membership over
BN254 scalar fields. A zone identifier is arbitrary 32-byte data from
`zone_set.key()`, which may exceed the Fr modulus; feeding raw little-endian
bytes into `Fr::from_bytes` silently truncates on overflow, producing a
witness the verifier recomputes differently and causing `cs.is_satisfied()` to
fail. Separately, the on-chain Groth16 verifier needs a pinned verification
key and a bounded frame before accepting any proof.
**Decision:** (1) Decode zone bytes with `Fr::from_be_bytes_mod_order` (mod-order
reduction) so any 32-byte zone identifier maps to a valid field element;
tested by `test_zone_bytes_greater_than_modulus`. (2) Keep framed Groth16 v1
for devnet: `proof_data` frame carries Ed25519 signature + hash-pinned VK +
Groth16 proof; `verify_ownership_proof` re-computes the statement from
`zone_set.key()`/`prover.key()`, checks `algorithm_id == POSEIDON_GROTH16`,
verifies the Ed25519 signature via the Solana precompile, and runs the
BN254 pairing equation `e(A,B)·e(-α,β)·e(-L,γ)·e(-C,δ) == 1` through
`alt_bn128` syscalls. Trusted-setup ceremony tooling is dev-only
(`scripts/zk-dev-setup.sh`, `.zk/` gitignored); production ceremony
(Groth16 MPC / PLONK universal SRS / transparent proofs) deferred to Q-006
gate. The circuit is arkworks-native, so `scripts/zk-ceremony.sh` (snarkjs)
refuses to run until a constraint-equivalent circom port exists; production
must be an arkworks MPC ceremony over the exported R1CS. Only
`disclosure_type = MEMBERSHIP (0)` is implemented by both the circuit and the
on-chain verifier; the instruction rejects 1–2 rather than advertising
unimplemented disclosure modes.
**Alternatives:** `Fr::from_bytes` strict (rejected: fails on arbitrary zone
bytes); raw zone bytes as circuit input without framing (rejected: no VK
binding / signature attestation); Halo2/PLONK now (rejected: higher on-chain
verification cost and no ceremony tooling in repo).
**Consequences:** zone identifiers are arbitrary 32-byte values; on-chain
statement re-derivation binds zone, root, version, nullifier, prover, purpose
and disclosure type; proofs are valid only for the exact pinned VK. No
live-cluster run yet (B6/Q-001). **Evidence:** `zk-membership/src/circuit.rs`;
`terra_registry/src/zk/mod.rs` L381–613; integration test
`zk_membership_prover_verifier_e2e`; OPEN_QUESTIONS Q-009.

## ADR-026 — Indexer provenance: `chain_verified` requires a real transaction

**Date:** 2026-11-27 · **Status:** Accepted
**Context:** A source audit of `api/src/indexer.rs` found three P0 defects in
the read path of "Solana is source of truth": (1) `upsert_claim()` queried
`claims_onchain`, which no migration created, so the first Claim PDA would
abort the whole 15 s poll and starve later accounts; (2) spatial-asset and
geometry-version upserts never wrote `chain_verified`/`chain_slot`/
`chain_signature`, making chain-derived geometry appear unverified; (3) every
upsert bound `chain_signature = ""` and `chain_slot` to the poll-time slot —
`chain_verified` meant "seen during a scan", not "verified against a specific
transaction". The claimed Claim discriminator `9b4616b07bd7f666` matches
`sha256("account:Claim")[..8]`, so the missing-table failure was reachable in
the first MVP flow.
**Decision:** (1) Add forward migration `0057_claims_onchain_mirror.sql`
(ADR-011: never rewrite applied migrations) with `chain_verified`/`chain_slot`/
`chain_signature`/`mirror_hash` and a mirror-hash trigger; apply it to the
hosted database before enabling claim indexing. (2) Isolate mirror failures
per account: `poll_once()` logs and continues on account-level errors; only
poll-level RPC failures (`get_slot`, `get_program_accounts`) abort a poll.
(3) Introduce `AccountProvenance`, resolved via `getSignaturesForAddress`
(newest **non-failing** entry) for each mirrored account. `chain_verified =
TRUE`, `chain_slot` and `chain_signature` are bound from that transaction on
both INSERT and UPDATE for parcels, rights-attestations, claims, spatial
assets and geometry versions. An RPC failure or an empty/failed-signature list
yields `FALSE`/`NULL`/`NULL` — never an empty signature or the scan slot. The new
DB-backed geometry test also exposed two latent upsert defects in the same
function, both fixed here: the INSERT had 24 target columns but only 23 values
(`chain_signature` had no expression), and `asset_pubkey` was hex-encoded even
though it is an FK to the base58 `spatial_assets_onchain.pubkey`, so every
geometry-version mirror insert failed. These were invisible before because no
test exercised the upsert against PostgreSQL.
**Alternatives:** keep scan-slot provenance and rename the columns honestly
(rejected: loses the transaction anchor required by "verifiable history");
fetch account-level `getTransaction` for full confirmation (deferred: higher
RPC cost; successful signature from `getSignaturesForAddress` suffices for a
read-model anchor); make the whole poll transactional and abort on one bad
account (rejected: exactly the starvation defect being fixed).
**Consequences:** all mirrored rows now carry an honest transaction anchor and
a failed lookup visibly downgrades the row instead of fabricating confidence.
Per-account signature lookups add RPC load per poll and need hosted rate-limit
monitoring (R-036/R-041). `/mirror/audit` can extend to claims using the new
`mirror_hash` without another migration. No founder-gated backend/security
control was changed. **Evidence:** `api/src/indexer.rs`
(`AccountProvenance`, `resolve_provenance`, `classify_account`,
`mirror_account`, per-account isolation in `poll_once`), migration `0057`,
tests `claim_discriminator_matches_sha256_account_claim`,
`provenance_skips_failed_transactions_and_uses_their_slot`,
`provenance_without_signatures_is_unverified`,
`classify_account_ignores_unknown_and_truncated_buffers`, and DB-backed
`claims_mirror_has_provenance_columns`,
`upsert_claim_writes_real_transaction_provenance`,
`spatial_mirrors_set_chain_verified_from_transaction_provenance`;
RISK R-039–R-041; `REQUIREMENTS_TRACEABILITY.md` REQ-055.

## ADR-027 — IDL-derived indexer decoders and honest read-model confirmation

**Date:** 2026-11-27 · **Status:** Accepted
**Context:** A second source audit of the read path found five defects that
survived ADR-026: (1) hand-written Borsh parsers read string/vec lengths as
`u8` and `GeometryVersion.storage_reference` as `u16`, while Anchor/Borsh
uses `u32` LE — any longer value silently misparses or is skipped; (2) only
five of the eight accounts with mirror tables were decoded (`Rights`,
`ThreeDModel`, `SpatialSnapshot` were never mirrored); (3) `Rights.parcel`
is the Parcel PDA but the old code looked up `parcel.id` (a caller-derived
hash) and then fell back to writing the PDA itself as a fake wallet holder;
(4) on-chain `geometry_hash` was never compared with the stored polygon, so a
mismatched client polygon could be marked `chain_verified`; (5) a hard-coded
15 s poll fetched every full account — unacceptable on a metered hosted RPC —
with no backoff, and `/mirror/audit` omitted `claims_onchain` while
`verification_attestations_onchain` defaulted to `TRUE`/`0`/`''`.
**Decision:** (1) Generate decoders from `idl/terra_registry.json` with
`scripts/generate-indexer-decoders.py`; `api/src/indexer_decoders.rs` is a
generated artifact pinned by CI (`--check`). The indexer contains no
hand-written Borsh offsets. (2) Mirror all eight accounts that have tables;
standalone rows are written first and FK-dependent rows (rights, geometry
versions, 3D models, snapshots) second, independent of RPC order. (3) Read
the real wallet holder from `Rights.holder` keyed by the Parcel PDA; never
substitute the PDA. (4) Keep the exact submitted GeoJSON in
`parcels.source_geometry` (migration 0059) and require
`sha256(JSON.stringify(coordinates[0])) == onchain geometry_hash` **plus** a
real transaction signature before setting `chain_verified`. PostGIS
normalizes numbers, so `ST_AsGeoJSON` cannot reproduce the client's digest.
Rows with no source bytes stay unverified. (5) Make cadence, timeout, backoff
ceiling and batch size env-driven (`TERRA_INDEXER_*`, default 60 s poll), use
a header-only discriminator scan followed by batched `getMultipleAccounts`,
and back off exponentially on poll failure. (6) Fix the attestation defaults
with forward migration 0058 and add `claims_onchain` to `/mirror/audit`.
**Alternatives:** keep hand-written parsers (rejected: IDL drift and u8/u16
bugs are invisible until a long string appears); fabricate chain-only parcels
(rejected: `geometry` is `NOT NULL` and the chain carries only a hash — that
would invent geometry); claim `chain_verified` from a real signature alone
(rejected: the signature proves the hash, not the polygon); paginate
`getProgramAccounts` (rejected: Solana RPC 3.1.12 has no cursor/offset —
Q-034). **Consequences:** eight mirrored account types are now IDL-pinned;
holder, geometry and provenance claims are independently checkable; hosted
RPC load is bounded and tunable. All 82 IDL account types (83 after Q-035) are
now decoded and generically mirrored with provenance (ADR-028), but typed projections still
cover only the original eight; clients without source geometry or a verified
artifact cannot be confirmed (ADR-029).
**Evidence:** `api/src/indexer.rs` (`IndexerOptions`,
`fetch_mirrored_accounts`, two-phase `poll_once`, `submitted_ring_hash`,
`upsert_rights`, `upsert_three_d_model`, `upsert_spatial_snapshot`),
`api/src/indexer_decoders.rs`, `scripts/generate-indexer-decoders.py`,
migrations `0058`/`0059`, `routes/mirror.rs` (claims audit + updated hash
SQL), `.github/workflows/ci.yml` generator pin, tests
`idl_decoders_round_trip_all_mirrored_accounts`,
`header_filter_accepts_only_mirrored_discriminators`,
`rights_mirror_uses_parcel_pda_and_real_wallet_holder`,
`parcel_verification_requires_matching_geometry_digest`,
`three_d_and_snapshot_mirrors_set_provenance`,
`mirror_audit_claims_hash_matches_trigger`,
`verification_attestation_defaults_are_honest`; full API suite **182/182**.
RISK R-042–R-046; REQ-055, REQ-060; OPEN_QUESTIONS Q-033–Q-035.

---

## ADR-028 — Q-033(b): staged read-model rollout — generic mirror for every IDL account

**Date:** 2026-11-27 · **Status:** Accepted
**Context:** Q-033 asked whether to mirror all 82 `terra_registry` account
types or keep only the eight business-critical typed tables. The founder
funded option (b): a staged rollout with per-type acceptance tests. Adding 74
typed tables, routers and audit SQL in one change would be an unauditable
schema/RPC cost spike, and the original decoders covered only eight types.
**Decision:** Stage 0 keeps the eight typed projections unchanged. Stage 1
generates decoders for **every** account in `idl/terra_registry.json` (82 types
at the time of the decision; the Q-035 artifact adds the 83rd), adds a single
generic `chain_accounts` mirror table keyed by pubkey with `account_type`,
`fields` JSONB, trigger-maintained `mirror_hash` and ADR-026 provenance
columns, and calls `decode_any()` before typed dispatch for every fetched
account. Later stages may promote a type to a typed table/API only when it has
a decoder, a mirror, a hash and an audit rule. No account is advertised as
chain-verified without all four. **Alternatives:** 74 hand-written typed
migrations at once (rejected: cost and review surface); leave the remaining
types client-trust only (rejected by the founder). **Consequences:** every IDL
account is now chain-derived and provenance-tagged, while typed read APIs and
audits for the remaining types remain explicitly out of scope — the generic
mirror is labelled as such, never as typed parity. `GET /mirror/audit` includes
`chain_accounts`. **Evidence:** `scripts/generate-indexer-decoders.py`
(`ALL_ACCOUNT_NAMES`, `RICH_ACCOUNT_NAMES`, `decode_any`, generated
discriminators and 82 per-type acceptance tests), `api/src/indexer.rs`
(`upsert_chain_account`, two-phase `mirror_account`), migration
`0060_chain_accounts_generic_mirror.sql` (applied to Supabase), CI generator
`--check` pin, tests `generic_chain_mirror_covers_every_idl_account_type`,
`generic_chain_mirror_rejects_provenance_without_signature`,
`empty_signature_never_becomes_verified_provenance`. Full API suite **268/268**
at stage 1; **272/272** after ADR-029 (83 decoder acceptance tests, including
the new artifact account). RISK R-047; REQ-060; Q-033 closed.

---

## ADR-029 — Q-035(a): content-addressed geometry artifacts for chain-only parcels

**Date:** 2026-11-27 · **Status:** Accepted
**Context:** `parcels.geometry` is `NOT NULL` and guarded by
`guard_parcel_geometry()`, while an on-chain `Parcel` carries only a 32-byte
`geometry_hash` (the client's `sha256(JSON.stringify(coordinates[0]))`). The
indexer therefore could not display a parcel created by CLI/chain-only flows
without inventing a polygon. The founder selected option (a): store geometry
as a content-addressed artifact referenced by a new on-chain instruction.
**Decision:** Add a separate PDA
`["parcel_geometry_artifact", parcel, content_hash]` with
`register_parcel_geometry_artifact(content_hash, storage_uri)`. The `Parcel`
Borsh layout is unchanged. Only the current rights holder may register;
re-registering the same digest and URI is idempotent, and substituting a
different URI for a digest is rejected. `PUT /api/v1/parcels/{parcel_pda}/geometry-artifact`
stores raw GeoJSON bytes under `sha256(bytes)` and returns the exact
`content_hash`/`storage_uri`/`geometry_hash` to anchor. Chain-only
materialization is allowed **only** when: the artifact PDA is chain-verified
with a real signature (ADR-026); the on-chain URI equals the stored ref;
`sha256(bytes) == content_hash`; and the re-derived ring digest equals the
parcel's on-chain `geometry_hash`. Any failure leaves the parcel invisible —
never a fabricated polygon. **Alternatives:** nullable-geometry staging table
with an explicit hash-only representation (option b, rejected by founder);
keep chain-only parcels invisible forever (option c, rejected by founder);
trust client POSTs without digest checks (rejected: would mark invented
geometry as chain-verified). **Consequences:** chain-only parcels can now be
displayed honestly, with two independent digests; a compromised API cannot
substitute bytes under a registered digest, and a tampered mirror cannot
supply geometry. Storage durability still depends on the backend (R-035);
signed uploads use the existing authority key. **Evidence:**
`programs/terra_registry/src/parcel_geometry_artifact.rs`, instruction/event/
error wiring in `programs/terra_registry/src/lib.rs`, BPF integration test
`register_parcel_geometry_artifact_is_content_addressed_and_holder_only`,
`api/src/routes/parcels.rs` (`upload_geometry_artifact`),
`api/src/indexer.rs` (`verified_geometry_artifact`, `upsert_parcel_geometry_artifact`,
chain-only branch of `upsert_parcel`), migrations `0061_parcel_geometry_artifacts.sql`
(applied to Supabase), DB tests `parcel_geometry_artifact_mirror_writes_transaction_provenance`
and `chain_only_parcel_materializes_from_verified_artifact`. Gates: full API suite
**272/272**, registry lib tests **167/167**, `cargo fmt --check`,
`cargo clippy -- -D warnings`, frontend `tsc -b` + vitest **154/154** (current baseline) +
`build:check` PASS. RISK R-044/R-048; REQ-061; Q-035 closed. The checked-in IDL
now has 180 instructions / 83 accounts; BPF integration and localnet execution
are CI-authoritative (no AVX locally).

---

## ADR-030 — Candidate post-quantum crypto-agility: `terra-crypto` trait surface + `terra.manifest.pq.v2`
> **Canonical-name note (ADR-031, 2026-12-18):** `terra.manifest.pq.v2` / `terra.manifest.signature.pq.v2\0` and `ManifestEnvelopeV2` were renamed in place to `terra.manifest.pq` / `terra.manifest.signature.pq\0` / `ManifestEnvelope`; names below are the historical decision record.

**Date:** 2026-12-08 · **Status:** **Proposed (candidate)** — founder ratified after candidate-scope hardening batch (F2/F3/F6/F7/Q-036 binding); F1 independent audit commissioned separately; no on-chain PQ verification; commitments-only design. **Q-037 custody classes ratified 2026-12-21 (§10a); Q-039 institutional member rotation ratified 2026-12-21; whole-ADR ratification remains open.**
for founder ratification; no runtime behavior changed. The crate compiles, its
adapters pass NIST ACVP vectors, and its driver tests pass, but the concrete
ML-DSA/ML-KEM adapters are not wired into the program, API, or stored records.
The existing `terra.manifest/v1` Ed25519 path remains authoritative.

**Context:** Terra records are intended to survive for generations, but the
current authenticity layer is classical. `geo-engine/src/manifest.rs` signs
`Ed25519(terra.manifest.signature.v1\0 || SHA-256(payload))`; the API stores
envelopes keyed by `(content_address, publisher)` in migration
`0044_signed_manifests.sql` and holds no signing key (ADR-021). Identity PDAs
carry no PQ binding, `EvidenceManifest` has no algorithm field, VRF routing in
`routing.rs` is classical, and the framed Groth16 layer is dev-only and
forgeable today (Q-009). NIST IR 8547 (final 2026-10-27) sets deprecation for
2030 and disallowance for 2035, and harvest-now-decrypt-later means
confidentiality cannot be repaired retroactively. Two separate risks must not
be conflated: signature forgery materializes when a break arrives; ciphertext
captured today under a classical key exchange is decryptable forever.

**Decision:** Adopt the following *design* as a candidate. All items are
additive; none replaces a working path.

1. **`terra-crypto` crate.** Add `terra-core/crates/terra-crypto` (workspace
   member) as the single algorithm-agility seam. It exposes verification and
   KEM traits, a static algorithm registry with lifecycle/downgrade guards, a
   keyset-commitment helper, and the v2 envelope driver. It never holds a
   signing key and can only verify. The trait surface is:

   ```rust
   pub trait SignatureScheme {
       fn algorithm(&self) -> AlgorithmId;
       fn public_key_len(&self) -> usize;
       fn signature_len(&self) -> usize;
       fn verify(&self, public_key: &[u8], message: &[u8], signature: &[u8])
           -> Result<(), CryptoError>;
   }

   pub trait KeyEncapsulation {
       fn algorithm(&self) -> AlgorithmId;
       fn public_key_len(&self) -> usize;
       fn secret_key_len(&self) -> usize;
       fn ciphertext_len(&self) -> usize;
       fn shared_secret_len(&self) -> usize;
       fn encapsulate(&self, public_key: &[u8], randomness: &[u8])
           -> Result<(Vec<u8>, Vec<u8>), CryptoError>;
       fn decapsulate(&self, secret_key: &[u8], ciphertext: &[u8])
           -> Result<Vec<u8>, CryptoError>;
   }
   ```

   Concrete adapters live in `src/suites.rs`: `MlDsa44Verifier`,
   `MlDsa65Verifier`, `MlDsa87Verifier`, `MlKem768Kem` and
   `SlhDsaSha2_256sVerifier`. They are verify/encapsulate only and are not
   wired into storage or the API.

2. **Algorithm registry and policy.** IDs are frozen on the wire
   (`0` Ed25519 legacy, `1` ML-DSA-44, `2` ML-DSA-65, `3` ML-DSA-87,
   `4` SLH-DSA-SHA2-128s, `5` SLH-DSA-SHA2-192s, `6` SLH-DSA-SHA2-256s,
   `7` Falcon-512 experimental, `8` X25519MLKEM768, `9` ML-KEM-768). Statuses
   are `Legacy` / `Active` / `Experimental` / `Deprecated` / `Disallowed`.
   `ensure_verification` keeps historical records readable; `ensure_new_operation`
   rejects legacy, experimental, deprecated and below-floor algorithms.
   `CryptoPolicy::NATIVE_PQ_FIRST` sets the ordinary-operation floor at NIST
   category 3 (ML-DSA-65). Identity roots and epoch checkpoints use category 5
   (ML-DSA-87 or SLH-DSA-SHA2-256s).

3. **Option A for ordinary operations, Option B only at the root of trust.**
   New evidence manifests, validator attestations and identity credentials use
   a native PQ signature (Option A). The two irreversible root keys —
   `WorldRegistry` admin and `ValidatorRegistry` bootstrap admin — require a
   hybrid dual-signature over an ML-DSA key **and** an SLH-DSA key (Option B),
   because compromise there breaks the whole protocol. This keeps latency and
   off-chain storage cost bounded while giving the roots mathematical diversity.

4. **Commitment, not fat keys.** On-chain `Identity` gains
   `pq_keyset_root: [u8; 32]` and `pq_keyset_epoch: u64`: a domain-separated
   SHA3-256 Merkle root over sorted `(scheme_id, public_key)` leaves. Full keys
   and rotation history live off-chain in the signed v2 envelopes. This mirrors
   Solana's PQ Key Registry pattern, costs **40 bytes** of rent (~0.000203 SOL
   at mainnet rent), and lets the registry raise floors without a schema
   change. Pending rotations use a temporary `PqRotation` PDA with a timelock;
   the `Identity` append ships before mainnet or, if mainnet state already
   exists, is replaced by a sibling/versioned account. The on-chain
   `EvidenceManifest` (terra_registry, RFC-012) is a **different** surface from
   the world-representation `terra.manifest.pq.v2` envelope and is not changed
   by this candidate.

5. **`terra.manifest.pq.v2` envelope.** Additive to the existing
   `(content_address, publisher)` storage rule. The SHA-256 content address is
   unchanged so discovery, storage keys and migration `0044` keep working;
   SHA3-384 appears only in the signature digest. Wire format:

   ```json
   {
     "schema": "terra.manifest.pq.v2",
     "algorithm_id": 2,
     "keyset_epoch": 7,
     "keyset_root": "<64 hex chars>",
     "content_address": "sha256:<64 hex chars>",
     "payload_digest": "<96 hex chars>",
     "publisher_public_key": "<hex>",
     "signature": "<hex>"
   }
   ```

   Signature input:

   ```text
   "terra.manifest.signature.pq.v2\0"
     || algorithm_id        (1 byte)
     || keyset_epoch        (8 bytes, little-endian)
     || keyset_root         (32 bytes)
     || SHA3-384(payload)   (48 bytes)
   ```

   Binding the algorithm, epoch and keyset root prevents cross-algorithm
   confusion and replay under a newer keyset.

6. **Coexistence, not migration-by-rewrite.** v1 envelopes stay verifiable and
   readable forever. A v2 envelope is a new row, not a replacement. This follows
   ADR-011's forward-only rule and lets the transition avoid double-signing every
   operation.

7. **Confidentiality track pulled forward (must).** Run hybrid
   `X25519MLKEM768` → HKDF → AES-256-GCM-SIV for vault ciphertext and private
   evidence, plus PQ TLS at the API/storage edge. This is the one genuinely
   time-critical item; signature and ZK migrations can be done later from
   retained evidence, but plaintext captured today cannot.

8. **Phase 3 — Root-of-trust dual/multi-signatures.**
   - `WorldRegistry` admin and `ValidatorRegistry` bootstrap admin publish epoch
     checkpoints signed by **both** ML-DSA-87 (NIST level 5) and
     SLH-DSA-SHA2-256s (NIST level 1).
   - The checkpoint envelope carries both signatures; the API/validators verify
     both before any root action. This is the only Option B use case — it
     protects the two root keys against compromise of either alone.
   - **Mirror-root anchoring (D4)**: the checkpoint payload extension includes
     the mirror-root hash and durability proof-of-provenance (PoP) verification
     results, anchoring the state root to the durable storage layer. This folds
     D1's durability gates (PoP verify, auto-register replicas, no /tmp default)
     into the root-of-trust, so that a compromised root key cannot serve stale
     content without the PoP check failing.
   - Founder-run ceremony, recorded as its own sprint + ADR amendment.
   - SLH-DSA signing is publisher-side; not yet implemented in `terra-crypto`
     (verify-only). The signing key never travels on-chain; only the SLH-DSA
     public key is committed via `pq_keyset_root` on the Identity account.
   - **Implementation note (2026-12-14, Sprint 072):** Option B verification is
     real. `api/src/pq_root.rs` accepts an ML-DSA-87 signature over the same
     canonical checkpoint message and, when `API_ROOT_ML_DSA_AUTHORITY_PUBKEY`
     is configured, requires **both** ML-DSA-87 and SLH-DSA-SHA2-256s (migration
     `0068` stores both; legacy single-signature rows stay readable and are
     flagged `dual_signed = false`). Institutional actions use the same
     commitment pattern: ML-DSA member signatures are verified off-chain
     (migration `0067`) and gate the wallet instruction. The on-chain half is a
     `PqRootAnchor` PDA (`["pq_root_anchor"]`) with an admin-only,
     monotonic-epoch `publish_pq_root_anchor`; full signatures stay off-chain.
     The founder ceremony and ADR ratification remain open.
     Evidence: `sprints/072-institutional-signing-quantum.md`.

9. **Phase 4 — Confidentiality track (R-049, time-critical).**
   - Vault and private-evidence ciphertext: `X25519MLKEM768` → HKDF → AES-256-GCM-SIV,
     registered on `VaultRecord.algorithm_id` (already present in
     `terra_registry/src/vault.rs`).
   - Enable the `zeroize` feature on `ml-kem`/`module-lattice` before the API
     holds any decapsulation key (review finding R-049). Without zeroize,
     captured ciphertext is irreparably compromised if the KEM exchange is
     broken — this is the one genuinely irreversible item in the quantum
     readiness plan.
   - PQ TLS at the API/storage edge ( opportunistic; not a on-chain change).
   - This is the one item where retained evidence cannot undo the exposure:
     plaintext captured today under a classical key exchange remains
     readable after quantum computers arrive; no later migration can repair it.
   - Action: enable `zeroize` feature, register the algorithm, and rotate
     any existing classical ciphertext under the new X25519MLKEM768 scheme.
   - **Implementation note (2026-12-14, Sprint 071):** the envelope and
     registry id `8` are implemented (`terra-crypto/src/{hybrid,confidential}.rs`,
     `api/src/storage.rs`, `api/src/routes/vaults.rs`, migration `0066`), with a
     rotation upgrade path (`VaultShardRotation.new_algorithm_id`), zeroization
     and conditional HSTS. Verified by crypto unit tests, DB-backed vault
     create/rotation tests on a throwaway Postgres with migrations
     `0001`–`0066`, and a targeted BPF rotation-upgrade test. Not deployed;
     migration 0066 is applied on Supabase (2026-12-15) and the hosted Render API is live (smoke 14/14); PQ TLS is an edge configuration
     item, and pre-existing ciphertext remains classical until rotated.
     Evidence: `sprints/071-pq-phase4-confidentiality.md`.

10. **What this candidate explicitly does not do.** It does not store full PQ
   keys on-chain, does not replace SHA-256 content addresses, does not put PQ
   verification on every instruction, does not introduce an API-held relayer or
   signing key, and does not delay the Q-009 Groth16 ceremony/audit — the
   dev-only single-party setup is a more immediate risk than quantum. VRF
   routing and in-program Ed25519 frames are recorded as gaps, not silently
   considered safe.

### 10a. Q-037 — decapsulation-key custody classes (ratified 2026-12-21)

**Founder decision:** per-vault, client-held keys with RFC-003 shard recovery;
the institutional HSM/offline tier is specified now but hardware is purchased
post-grant. The API never holds hybrid secrets — create/rotation accept public
keys only.

| Class | Who holds the 96-byte `X25519MLKEM768` secret (ML-KEM seed 64 B ‖ X25519 secret 32 B) | Hardware / envelope | Recovery / quorum | Status |
|---|---|---|---|---|
| **Default — client-held PWA passkey** (ship now) | The vault recipient, client-side only; never the API | Platform authenticator (TPM / Secure Enclave) with WebAuthn PRF → HKDF-SHA-256 (`terra.pq.x25519mlkem768.secret-encryption`) → AES-256-GCM; independent PBKDF2-SHA-256 (600,000 iterations) recovery envelope | RFC-003 Shamir **3-of-5** over GF(2^8), each shard encrypted with X25519 ECDH → HKDF-SHA-256 → AES-256-GCM to a guardian custodian's public key (RFC-010 council); PBKDF2 recovery envelope is the independent fallback | **Ratified / implemented** (`terra-web/src/lib/pqCustody.ts`, `pqCustody.test.ts`) |
| **Institutional — offline / HSM-held** | Dedicated institutional custodian (not the API) using an offline/HSM-held key | Air-gapped ceremony per `AIRGAPPED_ENVIRONMENT_CONFIRMATION.md`; hardware-backed key custody; no plaintext export | Same 3-of-5 guardian custodian quorum with documented air-gapped runbook and dual control | **Specified now; hardware purchased post-grant** — not required for capped-value beta |

**Custody protocol (default class).**

- **Generation & envelope.** `generatePqHybridSecret()` generates 96 random bytes
  client-side (never from PRF or biometrics). `encryptPqSecretWithPrf` wraps the
  secret with WebAuthn PRF → HKDF-SHA-256 → AES-256-GCM; a fresh user-verified
  assertion is required to unwrap. `encryptPqSecretForRecovery` adds the separate
  PBKDF2-SHA-256 recovery envelope. The passkey platform authenticator (TPM /
  Secure Enclave) is the free hardware-bound "HSM" and is an accepted AP-1 form
  under Q-021.
- **Shards.** `splitPqSecretShamir` uses RFC-003 GF(2^8) Shamir with degree-2
  polynomials, 3-of-5 threshold. Each shard is one evaluation byte per secret
  byte (96-byte shard for the 96-byte hybrid secret) and is encrypted to a
  guardian's X25519 public key (`x25519-hkdf-sha256-aes-256-gcm`). No plaintext
  secret or shard is sent to the API; `recoverPqHybridSecretFromGuardians`
  requires any 3 guardian keys and verifies the SHA-256 secret commitment.
- **API boundary.** `buildPqCustodyRegistrationPayload` emits only
  `{key_id, algorithm_id: 8, public_key, owner_wallet}` where `public_key` is
  the 1,216-byte `X25519MLKEM768` public key. `api/src/routes/pq_custody.rs`
  rejects unknown fields (`deny_unknown_fields`) and validates public-key lengths
  (ML-KEM-512 800 B, ML-KEM-768 1184 B, hybrid 1216 B); a 96-byte secret
  supplied as a public key fails closed. Migration `0079` permits algorithm id
  `8`; migration `0077` remains the register/list/get/rotate/revoke/audit-decrypt
  custody registry.
- **Rotation.** Re-wrap vault ciphertext to a new recipient public key client-side
  (`rewrapPqHybridSecret`), record the rotation through the timelocked
  `PqRotation` path (`recordPqRotation` / 72 h), then destroy the old secret.
  The API rotation path remains public-key-only.
- **Destruction = cryptographic erasure (Q-011/EDPB).** `destroyPqCustodyRecord`
  destroys the PRF envelope, the PBKDF2 recovery envelope, and **all** guardian
  shards; zeroizes in-memory secret and shard buffers (`zeroizePqSecret`); and
  writes a mirror tombstone (`vaultId`, recipient public key, `destroyedAt`,
  `tombstoneHash`). Documented custodian sanitization steps live in
  `CUSTODIAN_SANITIZATION_STEPS` (delete browser/IndexedDB/storage and backups,
  zeroize memory, have every RFC-010 guardian erase their encrypted shard copy,
  record the mirror tombstone). Old ciphertext must already be re-wrapped to the
  new recipient key before erasure.
- **Audit timing.** Independent review is **advisory only**, scheduled before
  high-value vault use — never a coding gate or prerequisite for shipping.
  Institutional HSM hardware purchase is deferred post-grant; the air-gapped
  ceremony runbook is built on `AIRGAPPED_ENVIRONMENT_CONFIRMATION.md`.

**Evidence:** `terra-web/src/lib/pqCustody.ts`,
`terra-web/src/lib/pqCustody.test.ts` (96-byte envelope, PRF/recovery,
zeroization, destruction tombstone, 3-of-5 Shard recovery E2E, API boundary),
`terra-core/api/src/routes/pq_custody.rs` (boundary test), migrations `0077` and
`0079`; `docs/rfc-003-vault-shard-protocol.md`,
`docs/rfc-010-guardian-recovery-council-protocol.md`,
`docs/book-of-intents/AIRGAPPED_ENVIRONMENT_CONFIRMATION.md`.

**Alternatives:** full 1.9–2.6 KB PQ public keys in `Identity` (rejected: rent
bloat and `InitSpace` churn; the commitment is 40 bytes); a protocol relayer
holding keys (rejected: custodial, violates ADR-021); replace SHA-256 content
addresses with SHA3-384 (rejected: breaks discovery and every stored address);
on-chain PQ verification on every instruction (rejected: Solana's packet limit
is **1,232 bytes** (`solana-packet 3.0.0`), while even the smallest FIPS 204
signature is 2,420 B and SHA2-256s is 29,792 B, so **no** ML-DSA/SLH-DSA
signature fits a transaction; on-chain verify compute is prohibitive too);
Option B on every operation (rejected: latency and storage cost for all users to
protect two root keys); custom curves or hand-rolled primitives (rejected:
unauditable; the registry is data, not crypto).

**Migration and cost (2026-12-08).** The on-chain shape is a 40-byte append to
`Identity` (`pq_keyset_root` 32 B + `pq_keyset_epoch` 8 B), not a sibling PDA:
appending costs **~0.000203 SOL** per identity at mainnet rent (5,080
lamports/byte), versus **~0.000894 SOL** for a new account (4.4×), because the
128-byte account overhead is paid once. Pending rotations live in a temporary
`PqRotation` PDA whose rent is refunded on apply/cancel, so the steady-state
cost stays at +40 B. This is a struct-layout change: it must ship **before**
mainnet, or use a sibling/versioned account if mainnet state already exists.
The v2 world-representation envelopes are stored off-chain in Postgres
(`signed_manifests_pq`, migration 0062), not on the on-chain
`EvidenceManifest`; the two "manifest" surfaces are distinct. Full phases,
IDL deltas and acceptance gates are in
`sprints/064-sprint-pq-migration-idl.md`; crate evidence is in
`CRYPTO_SUPPLY_CHAIN_REVIEW.md`.

**Consequences:** A single seam now exists for algorithm choice, downgrade
policy and envelope format. Concrete adapters back the traits: ML-DSA-44/65/87
verification, ML-KEM-768 encapsulation/decapsulation, and SLH-DSA-SHA2-256s
verification in `src/suites.rs`, using RustCrypto `ml-dsa 0.1.2`,
`ml-kem 0.3.4` and `slh-dsa 0.2.0`. They are validated against pinned NIST
ACVP vectors, but they are **not wired**: no key is loaded from storage, no
program/API path calls them, and the Falcon adapter does not exist yet. The
registry metadata plus adapters are not a claim that Terra's records are
PQ-signed. Wiring the v2 envelope
into `geo-engine`/`api` requires a forward migration, `make idl` and indexer
decoder regeneration, and is deliberately deferred. The proposed on-chain
`Identity` append, the v2 storage table (migration 0062) and the full IDL delta
are specified in `sprints/064-sprint-pq-migration-idl.md` but **not
implemented**; they remain gated on founder ratification.

**Evidence:** `terra-core/crates/terra-crypto/src/algorithm.rs`
(`AlgorithmRegistry`, `CryptoPolicy`, downgrade guards),
`src/envelope.rs` (`ManifestEnvelopeV2`, wire JSON, signing input),
`src/keyset.rs` (sorted domain-separated Merkle root),
`src/signature.rs` and `src/kem.rs` (trait surface), and `src/suites.rs`
(`MlDsa44/65/87Verifier` with FIPS 204 context support, `MlKem768Kem` accepting
the canonical 64-byte seed or the expanded FIPS 203 form,
`SlhDsaSha2_256sVerifier` with FIPS 205 context support). `tests/nist_acvp.rs`
pins ML-DSA/ML-KEM vectors and `tests/nist_acvp_slhdsa.rs` pins the
SLH-DSA-SHA2-256s vector, all from `usnistgov/ACVP-Server` commit
`c719d09ba78c58c8a2083f0967c23fafb2e088bc`: ML-DSA external/pure valid+invalid
for 44/65/87, ML-KEM-768 encapsulation, decapsulation and implicit rejection,
and SLH-DSA external/pure valid+invalid for SHA2-256s.
Gates run on 2026-12-08: `cargo test -p terra-crypto` **27 unit + 6 integration
= 33 passed**, `cargo clippy -p terra-crypto --all-targets -- -D warnings`
clean, `cargo fmt -p terra-crypto -- --check` clean. The ML-KEM expanded-key
KAT uses the crate's deprecated FIPS 203 expanded form under a narrow
`#[allow(deprecated)]`; the 64-byte seed remains the canonical `secret_key_len`.
Existing v1 path unchanged: `geo-engine/src/manifest.rs`,
`api/src/routes/manifests.rs`, `api/migrations/0044_signed_manifests.sql`.
Migration/IDL plan: `sprints/064-sprint-pq-migration-idl.md`; storage:
`api/migrations/0062_signed_manifests_pq.sql` (additive, unused). Supply chain:
`CRYPTO_SUPPLY_CHAIN_REVIEW.md` — 54-package normal graph, no advisory affecting
Terra's verify-only use, but all three crates explicitly say they have never
been independently audited and CI has no advisory gate.
Follow-ups: Q-036 (independent audit, Falcon decision, wiring), R-049
(harvest-now-decrypt-later on vaults/private evidence), R-050 (algorithm
downgrade/confusion), R-051 (unaudited PQ supply chain / classical on-chain
authorization). If ratified, this ADR becomes `Accepted` and the
follow-up slices get their own sprint records.

**D5 — Amend item 6: add durability gates to mainnet gate list.**
   The mainnet gate-based sequence is gated on progressive durability
   checks. Item 6 is amended to add D1's durability gates (PoP verify,
   auto-register replicas, no /tmp default in production) as pre-conditions
   for gate (3). The updated gate sequence is:

   1. devnet stranger E2E + ZK MPC audit + RFC-005
   2. MVP traction
   3. F1 audit + zeroize + confidentiality + root checkpoints + CI green
      + **durability gates**: PoP verify on all stored artifacts, auto-
        register >=2 replicas (IPFS+S3/R2), no /tmp default in production
      + F1 grant application pursuit
---

## ADR-031 — De-versioned canonical names, advisory-only audits, identity≠wallet bindings, PRF seed custody, and TDUN non-biometric preimage
**Date:** 2026-12-18 · **Status:** Accepted
**Context:** Several features still carried `v2`/`v1` labels even though they never shipped in production, creating migration/versioning noise. Audit wording had turned advisory recommendations into apparent coding gates. The Identity account bound a single `owner` wallet to a person, contradicting one-person-many-wallets and issuer-independence. TDUN wording implied biometrics or public document fields could be the uniqueness preimage and implied a production claim before threshold-mode piloting. Wallet key derivation needed to support PWA passkeys without deriving wallet keys directly from WebAuthn PRF output.

**Decision:**
1. **No versioning of unshipped features.** Rename canonical features in place: `ObservationV2` → `Observation` (multi-source: `observation.rs`, `submit_observation`, PDA seed `b"observation"`, event `ObservationSubmitted`); legacy claim-bound observation → `ClaimObservation` (`submit_claim_observation`, PDA seed `b"claim_observation"`, event `ClaimObservationSubmitted`); `terra-geom-v2` → `terra-geom` (`GEOMETRY_DIGEST_DOMAIN`, `geometry_digest[_hex]`, `canonicalize[_value]`, vectors `geometry_digest.json`); `pq.v2` → `pq` (`terra.manifest.pq` schema, `b"terra.manifest.signature.pq\0"` domain, `ManifestEnvelope`/`ManifestEnvelopeWire`, migration 0062 CHECK updated forward); TDUN `v1/v2` → "TDUN federated mode" / "TDUN threshold mode" (`TDUN_DOMAIN = "terra.tdun"`, `composeFederatedUniqueness`, `FederatedUniquenessResult`). Version only a shipped, in-use implementation that cannot change without forcing migration.
2. **No new RFCs; amend existing RFCs in place.** RFC-006 Rev. B and RFC-012 were amended; RFC-017 remains unused.
3. **Audits are advisory, never a gate.** Internal AI/developer audits are allowed; external audits are recommendations, never prerequisites for implementing/merging/shipping code. No protocol-audit spend before code is complete. Honest claims remain required (no Aadhaar-level one-human-one-identity claim until TDUN threshold mode is piloted).
4. **Identity ≠ wallet; one person = many wallets.** `Identity.owner` → `primary_admin`, `pending_new_owner` → `pending_new_admin`; added `wallet_count` (≤ `MAX_IDENTITY_WALLETS = 16`) and `IdentityWalletBinding` (`["identity_wallet_binding", identity, wallet]`, fields `identity`, `admin`, `wallet`, `role`, `added_at`, `expires_at`, `revoked_at`; roles `PRIMARY_ADMIN=0`, `OPERATOR=1`, `READ_ONLY=2`). `add_identity_wallet` / `revoke_identity_wallet` are primary-admin-only; primary admin binding cannot be revoked; delegated bindings are checked by `terra_identity::helpers::is_identity_authority` (role, expiry, revocation, stale-admin) via `remaining_accounts`, while recovery remains separately allowed for vault creation. Registry `ParcelAttached.owner` → `authority`. API mirror/route renames + migration `0072_identity_wallet_bindings.sql` + `GET /chain/{identity_hash}/wallets`.
5. **PWA-first, PRF-encrypted seed custody.** WebAuthn passkeys with user verification are the default; `walletKey.ts` generates a random Ed25519 seed (never derived from PRF/biometrics), wraps it with AES-256-GCM under HKDF-SHA-256(PRF) (`terra.wallet.seed-encryption`), requires fresh user-verified assertions to decrypt, detects PRF capability, and keeps a separate PBKDF2-SHA-256 (600k) recovery envelope.
6. **TDUN deterministic non-biometric preimage + threat model.** Biometrics are never the OPRF/commitment preimage; use a deterministic high-entropy document/chip + holder secret. Public passport chip fields/MRZ are not automatically secret; scans happen at issuer/secure hardware and only hashes/scoped nullifiers go on-chain. Threat model explicitly covers document duplication, issuer compromise, and ≥k node/issuer collusion.

**Alternatives:** keep version suffixes until "next release" (rejected: unshipped features have no migration obligation); new RFCs per change (rejected: RFC churn; amend owner RFC); keep single `owner` wallet (rejected: fragments identity across wallets and couples identity authority to one device key); derive wallet key from PRF (rejected: PRF is platform-dependent, not a seed, and breaks recovery/rotation); use biometrics or MRZ alone as preimage (rejected: low-entropy/revocable/duplicable and privacy-hostile).

**Consequences:** Breaking account-layout/API rename shipped before mainnet (no production migration obligation). IDLs, indexer decoders, REST schemas, frontend and tests must stay in lockstep. Delegated bindings must be re-granted after `primary_admin` rotation. Old applied migration 0070 stays historical; migration 0072 forward-renames columns/triggers. Old generated IDL names must be regenerated after program edits.

**Evidence:** `terra-core/programs/terra_identity/src/{state.rs,constants.rs,helpers.rs,instructions/wallet_binding.rs,instructions/bind_identity.rs,instructions/succession.rs,instructions/guardianship.rs}`, `programs/terra_identity/tests/integration.rs` (`wallet_binding_*`), `programs/terra_registry/src/observation.rs`, `geo-engine/src/canonical3d.rs` + `testdata/geometry_digest.json`, `api/migrations/0072_identity_wallet_bindings.sql`, `api/src/{identity_indexer.rs,routes/identities.rs,routes/mirror.rs}`, `terra-web/src/lib/{walletKey.ts,tdun.ts,personhood.ts}` + tests, `docs/rfc-006-cross-border-identity-bridge-protocol.md`, `docs/rfc-012-global-physical-digital-trust-architecture.md`, `docs/canonical-geometry-digest.md`, `docs/book-of-intents/AGENT_GUIDE.md`.

## ADR-032 — ICAO NFC issuer domain, undocumented A0–A2 path, folded ID-document intake
**Date:** 2026-12-25 · **Status:** Accepted
**Context:** RFC-006 Rev. B defined TDUN federated/threshold modes and a non-biometric holder secret but had no ICAO NFC issuer domain, no document-level SOD dedup design, and no concrete undocumented-person pipeline. The secure ID-document intake requirements lived in RFC-017, which the Book of Intents left unused, while AI/OCR and validator confirmation existed only in principle. Passport NFC reading also cannot be solved by a PWA alone (Web NFC lacks ISO 7816 APDU access on iOS/HarmonyOS and is limited on Android), and a global biometric or raw document hash would create unacceptable linkage.

**Decision:**
1. **ICAO NFC issuer domain (RFC-006 §1.B.6; reference `terra-web/src/lib/icao.ts`).** Reuse open ICAO/NFC circuits (ZKPassport Apache-2.0 SDK or Rarimo Active Authentication circuits) instead of writing a circuit; report as `issuerDomain = "icao.nfc"`, protocol `icao-9303` under TDUN. Pin Terra's own CSCA master list (`createPinnedCscaList`: version, publication time, fingerprint, validity, revocation); never trust a vendor registry root. Passive Authentication is mandatory; Active Authentication preferred (`aaStatus = "verified"`); when AA is unsupported/not performed, accept only via Passive Authentication + strict DG2 face-match and carry explicit `aaStatus = "not_aa_verified"` / `aaVerified = false`; a performed-but-failed AA proof is rejected; verifier policy may require AA. Require issuer-side DG2 face-match (`performed`, `passed`, `reference === "dg2"`, default 24 h freshness). Holder secret `K = H("terra.tdun.holder-secret" || chipSecret || holderRandomness)` with ≥16 bytes each, never MRZ alone. Document dedup key `H("terra.tdun.document" || H(SOD signature))` is identical for the same physical document across issuers but is a correlation handle: never publish raw on-chain, use only in a dedup set/OPRF input. Cross-document duplicates stay cryptographically unsolved; use MHE graphs, issuer face-match, federated thresholds, and publish `residualSybilMultiplier(n)` honestly.
2. **Native/hybrid NFC wrapper.** Define one `IcaoNfcBridge`/`readIcaoDocument` interface implemented by iOS, Android, HarmonyOS Next and web-shell bridge adapters (ZKPassport-style), failing closed when unavailable and keeping raw reads on-device. Do not assume browser Web NFC can perform passport APDUs.
3. **Undocumented A0–A2 path (RFC-006 §1.B.6; reference `terra-web/src/lib/undocumented.ts`).** A0 existence is unconditional and the protocol never excludes/bans. A1 requires independent community introductions/endorsements (default 2 distinct roots). A2 adds birth-certificate OCR/AI extraction with a SHA-256 commitment and validator confirmation plus a physical-evidence manifest confirmed by an independent validator quorum (default 2 roots, capability ≥1). Verifiers set thresholds.
4. **Fold RFC-017 ID-document intake into RFC-006.** RFC-017 remains unused; its secure intake requirements (limits, magic-byte sniffing, quarantine, sandboxed malware scan/CDR, raw bytes never in API/relational storage, TTL/purge, Tier-0 default) are part of RFC-006 §1.B.6. Current `api/src/intake.rs` implements only magic-byte sniffing and image/archive limits; sandbox, CDR, malware scanning and ID-document retention/purge are not claimed implemented.
5. **Total-loss re-enrollment.** Guardian shards restore `K` → same OPRF/nullifier. If `K` and shards are lost, the same nullifier cannot be recomputed; the strongest available re-binding is issuer-side DG2 face-match under a new holder secret, with issuer/verifier policy deciding whether prior history is linked. Never put biometrics or a global identifier on-chain.
6. **Threshold pilot + demo.** Before any Aadhaar-level claim, pilot TDUN threshold mode with real independent nodes/jurisdictions and build the 2–4 week organization demo described in `sprints/098-icao-nfc-issuer-undocumented-intake.md` (passport tap → proof → devnet nullifier anchor → duplicate rejected on-chain → lost-phone 3-of-5 recovery → same identity → A1 community endorsement).

**Alternatives:** write a custom ICAO circuit (rejected: years vs weeks, reuse open circuits); trust a vendor's registry root (rejected: pin own CSCA list); use MRZ alone/biometrics as `K` (rejected: public/low-entropy/irrevocable); publish raw SOD hash on-chain (rejected: global correlation handle); PWA/Web NFC-only (rejected: cannot read passport APDUs across iOS/HarmonyOS/Android); activate RFC-017 as a new RFC (rejected: no-new-RFC rule, fold into RFC-006); require a document for A0 (rejected: excludes undocumented people).

**Consequences:** Existing TDUN modes are unchanged; `tdun.ts` gains holder-secret, uniqueness-input, scoped-nullifier, document-dedup and residual-multiplier helpers. ICAO issuance is a reference client/issuer path with tests only — no on-chain account/instruction, real NFC SDK dependency, production CSCA list, or threshold pilot is claimed. Verifiers must show `not_aa_verified` explicitly and must not treat SOS/dedup hex as public. `api/src/intake.rs` remains partial until sandbox/CDR/TTL are wired.

**Evidence:** `terra-web/src/lib/{tdun.ts,icao.ts,undocumented.ts,icao.test.ts,undocumented.test.ts}`, `docs/rfc-006-cross-border-identity-bridge-protocol.md`, `docs/book-of-intents/AGENT_GUIDE.md`, `docs/book-of-intents/sprints/098-icao-nfc-issuer-undocumented-intake.md`.

## ADR-033 — Replaceable issuer interface, honest personhood claims, reconstruction accuracy discipline and evidence access
**Date:** 2026-12-25 · **Status:** Accepted
**Context:** ADR-032 added an ICAO NFC issuer domain and undocumented A0–A2 path, but passport NFC risked becoming the identity foundation, and uniqueness wording could still imply perfect one-human-one-identity. In parallel, a centimeter-accuracy assessment risked turning numeric GSD/GCP rules into protocol guarantees, and public evidence contribution risked being conflated with unrestricted access to original uploads. The founder confirmed architecture guidance on identity honesty, replaceable issuers, reconstruction accuracy distinctions/pipeline and five protections.

**Decision:**
1. **Honest identity claim.** Terra provides persistent identity and increasingly strong personhood assurance; it does not claim mathematically perfect one-human-one-identity enforcement. A0 does not prove a unique human enrolled once; a passport-only system cannot establish global uniqueness (multiple documents, nationalities, renewals). TDUN makes duplicates costly/detectable, MHE adds social relationships/endorsements, and scoped nullifiers prevent reuse within domain/scope. Government documents are never mandatory for basic A0 participation.
2. **Replaceable issuer interface (RFC-006 §1.B.6; `terra-web/src/lib/issuer.ts`).** Passport NFC is an optional issuer capability, not the identity foundation. One flow: present credential/document → local/authorized issuer verifies evidence → signed attestation (issuer identity/domain, subject commitment, optional document dedup key, assurance, attributes, flags, validity, scope) → TDUN processes into domain-scoped uniqueness → application receives only requested ∩ authorized attributes/assurance. `IssuerCapability`, `issueFromCapability`, `IssuerRegistry`, signed attestation issue/verify, `processIssuerAttestation` and `composeIssuerUniqueness` support multiple independent issuer domains and evidence types (ICAO passport, national ID, birth-cert OCR, institutional credential, community attestation). ICAO NFC wraps behind `createIcaoIssuerCapability`; TDUN core does not depend on the ICAO module. Issuers have no wallet/identity-authority fields (no `wallet`, `primary_admin`, recovery controls) and unknown extra payload fields are dropped. OCR extracts only, never decides personhood. Biometrics stay out of the global uniqueness preimage; no centralized biometric database; device-local passkeys default.
3. **Reconstruction accuracy discipline (RFC-013 §2.1, RFC-015 §4.1, Chapter 11 §11.8; `terra-web/src/lib/reconstructionAccuracy.ts`).** Distinguish relative accuracy, absolute accuracy, resolution and uncertainty. GSD alone does not establish accuracy; it depends on camera calibration, image geometry, control-point distribution, CRS, elevation reference, processing quality and independent checkpoints. Phone capture without survey control never automatically receives a centimeter-grade label. A fixed GCP count (e.g. two points) is not universally sufficient: require spatial distribution (non-collinear/extent) plus survey/RTK control and independent holdout checkpoints; flag clustered/collinear/duplicate points. Thresholds are verifier-side configurable reference defaults, not consensus/protocol guarantees, and are not yet wired into the Rust validator or API.
4. **Pipeline, five protections and access.** Pipeline: photo/video/drone/LiDAR → evidence intake → quality assessment → privacy processing → image-based reconstruction → point cloud/mesh → semantic segmentation → georeferencing + QA → RFC-015 component package → independent validation → spatial asset versioning → Terra Atlas. Anyone may contribute evidence, but contributions are not automatically trusted, verified or authoritative. Essential protections: (1) Sybil resistance, (2) evidence provenance, (3) privacy, (4) quality assurance, (5) dispute resolution without silently erasing history. Public participation does not mean unrestricted public access to every original upload: access to originals depends on consent, sensitivity and legitimate purpose, governed by `privacy_classification`/`access_policy` and RFC-016.

**Alternatives:** make ICAO NFC/TDUN core hard dependency (rejected: single-provider/issuer coupling and excludes undocumented people); claim perfect or Aadhaar-level uniqueness from documents (rejected: multiple documents/renewals and residual Sybil risk); make government ID mandatory for A0 (rejected: harms undocumented people); let issuer choose/receive holder attributes or manage wallet (rejected: issuer capture of identity); treat GSD or a two-GCP demo as universal cm accuracy (rejected: resolution ≠ accuracy; distribution/holdout validation required); publish all original uploads for transparency (rejected: privacy/consent/sensitivity risk).

**Consequences:** RFC-006/013/015, Chapter 11, AGENT_GUIDE and CHANGELOG amended in place; ADR-032 extended by a separate ADR rather than rewritten. Reference modules and tests exist for the replaceable issuer interface and accuracy policy (`issuer.test.ts`, `reconstructionAccuracy.test.ts`); no on-chain account/IDL/API/schema change, no real NFC SDK, production CSCA list, threshold pilot, or live accuracy-policy integration is claimed. Follow-up work must wire issuer attestations to API/on-chain flows, finish RFC-017-derived intake sandbox/CDR/TTL, run the TDUN threshold/demo pilot, and integrate accuracy assessment with verifier policy and UI labels without hard-coding thresholds as protocol constants.

**Evidence:** `terra-web/src/lib/{issuer.ts,issuer.test.ts,reconstructionAccuracy.ts,reconstructionAccuracy.test.ts}`, `docs/rfc-006-cross-border-identity-bridge-protocol.md`, `docs/rfc-013-spatial-intelligence-pipeline.md`, `docs/rfc-015-spatial-component-package.md`, `docs/book-of-intents/chapters/11-distributed-spatial-reconstruction-and-assembly.md`, `docs/book-of-intents/AGENT_GUIDE.md`, `docs/book-of-intents/sprints/099-issuer-interface-and-reconstruction-accuracy.md`.
