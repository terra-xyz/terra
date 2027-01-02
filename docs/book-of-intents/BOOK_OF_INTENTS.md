# Book of Intents — Central Index

Terra's constitutional knowledge system. It records what Terra intends, what is
built, what is proven, what is uncertain, and how decisions were made. It is
maintained continuously and must stay sufficient context for a competent AI
agent or human to continue the project without the founder repeating
instructions.

**Audit basis:** `main` @ `ee2c3d0` (pushed to `terra-xyz`; parent `cd781d6` ratifies/implements Q-037/Q-039/Q-006), verified 2026-12-21. CI run `50902735651` for `ee2c3d0` completed **success across all six jobs** (API Tests, Frontend Type Check + Tests, Secret Scan, On-chain Program Tests, API Build Check, Localnet Lifecycle E2E). Live (Vercel) `https://terra-nu-five.vercel.app/` serves `assets/index-CN52gun5.js` (Deploy run `50900405095` success for `cd781d6`; `ee2c3d0` is API-test/docs-only).

**Current state (2026-12-21 decision completion):**
- **Q-037 custody (ratified/implemented):** per-vault client-held 96-byte `X25519MLKEM768` secret with WebAuthn PRF→HKDF→AES-256-GCM + PBKDF2 recovery, RFC-003 3-of-5 guardian shards (X25519-encrypted), zeroization/destruction tombstone, public-key-only API boundary (`algorithm_id=8`, 1216-byte public key, migration `0079`); ADR-030 §10a documents default + deferred institutional HSM tier; 7 new vitest tests.
- **Q-039 member rotation (ratified/implemented):** authority initiates old→new key hash + reason code; member new-key proof-of-possession consent; 72 h timelock; append-only `MemberPqKeyRotation` PDA + `member_pq_key_rotations` mirror/audit; immediate non-terminal suspension; historical signatures verify against archived keys; registration idempotent/conflict preserved; migration `0078`; IDL identity 48/18/43/86/61; BPF 41/41.
- **Q-006 mainnet gate (ratified, soak open):** signed decision in `GOVERNANCE.md` §4 + `OPEN_QUESTIONS.md`; `MAINNET_SOAK_LOG.md` opened 2026-12-21 → 2027-01-20 pinning devnet program IDs/ProgramData/slots/`.so` SHA-256s; real-clock RFC-005 slashing/appeal + 7-day unbonding dry-run scheduled 2026-12-22 → 2026-12-30; both program upgrade authorities moved to Squads v4 2-of-3 multisig `5ZpFgGu4xCnQVvjFSWfWzauXfcXqiCvurNUrCcyBnj1y` / vault `A8N9N3z8yBdd8cqGD9enJBZjXjPcT8CEYUrtcWFzUNt1` with 72 h timelock (txs published); money-free audit/disclosure gates + explicit capped-value beta parameters; Q-009 tracked pre-privacy-claims only.
- **Gates:** identity BPF **41/41** (+ lib 8/8), registry BPF **319/319** + lib **172**, RFC-012 structure **21**, API **373/373** serial on Postgres `0001`–`0079`, geo **46 (+1 ignored)**, zk **6**, crypto **37 lib + 6 ACVP (+1 ignored)**, local preview auth **7/7**, frontend vitest **319/319** (42 files), tsc/ESLint clean, build:check PASS (entry 331.3 KB gz / initial 349.8 KB gz / lazy Cesium 1004.3 KB gz / total 2003.1 KB gz; budgets 350/375/1200/2120), fmt + targeted clippy clean. (2027-01-02: bundle discipline gate restored on `dev`; Rust fmt clean; DeviceIdentity verification wired into `submit_observation`; Parcel jurisdiction/region/external_id fields added; lease `term_days` wired through escrow flow.)
- **IDLs:** `terra_registry` **184/85/170/282/257**; `terra_identity` **48/18/43/86/61** types (core + web synced, TS wrappers regenerated).
- **Deployment state:** hosted Supabase remains at **0071** (repo has `0001`–`0079`); devnet binaries remain pinned at Sprint 087 / RFC-006 Rev. B baseline (registry `.so` sha `c67c0cca…`, identity `.so` sha `9bea08f0…`); new Q-037/Q-039/frontend code not yet devnet/hosted-deployed. `ee2c3d0` made the pq_custody list assertion parallel-safe after CI run `50900405436` failed on that race; rerun `50902735651` is green.

**Historical snapshots:** older dated paragraphs in this file and `sprints/` describe prior commit states; `CHANGELOG.md` retains the full history. Prior verified baselines were `566a182` (CI `50116037579`) and `94ddfee` (CI `50390286200`).

## Canonical trust principle

```
OBSERVATION ≠ EVIDENCE ≠ VERIFICATION ≠ CONSENSUS ≠ LEGAL RECOGNITION
```

Full chain the protocol preserves:

```
Physical world → Observation → Evidence & provenance → Independent evaluation
  → Verification attestations → Consensus under defined requirements
  → Protocol-recorded result → Legal/institutional recognition (where applicable)
```

Terra's machinery spans up to *protocol-recorded result*. It never crosses into
legal recognition and must never be described as if it does.

## Status vocabulary (mandatory, seven levels)

| # | Status | Meaning |
| --- | --- | --- |
| 1 | `IMPLEMENTED AND VERIFIED` | Code exists and tests/execution evidence support the claim. Evidence links required. |
| 2 | `IMPLEMENTED, VERIFICATION INCOMPLETE` | Code exists; testing, integration, or runtime evidence insufficient. |
| 3 | `PARTIALLY IMPLEMENTED` | Some layers exist; the complete capability does not. Missing layers must be named. |
| 4 | `SPECIFIED ONLY` | Described in an RFC/spec in this repo; no code. |
| 5 | `PROPOSED` | Design direction; not yet formally specified. |
| 6 | `RESEARCH REQUIRED` | Important technical/legal/economic questions unresolved. |
| 7 | `DEPRECATED OR REJECTED` | Replaced or deliberately rejected; reasoning preserved. |

Never inflate a status. When evidence is unavailable, say so.

## Documents

### Registers (continuously maintained)

- [TERRA_VISION.md](TERRA_VISION.md) — authoritative vision and principles.
- [TERRA_PROTOCOL_DIRECTIVE.md](TERRA_PROTOCOL_DIRECTIVE.md) — long-term protocol architecture, Terra File `.terra` package & Rust-first SDK (`SPECIFIED ONLY`).
- [IMPLEMENTATION_STATUS.md](IMPLEMENTATION_STATUS.md) — evidence-based feature register.
- [REQUIREMENTS_TRACEABILITY.md](REQUIREMENTS_TRACEABILITY.md) — intent → requirement → code → test mapping.
- [ARCHITECTURAL_DECISIONS.md](ARCHITECTURAL_DECISIONS.md) — decision log with alternatives.
- [OPEN_QUESTIONS.md](OPEN_QUESTIONS.md) — unresolved questions and founder decisions.
- [RISK_REGISTER.md](RISK_REGISTER.md) — technical, security, legal, economic risks.
- [RESEARCH_REFERENCES.md](RESEARCH_REFERENCES.md) — research sources and dates.
- [ROADMAP.md](ROADMAP.md) — staged evolution with acceptance criteria.
- [CHANGELOG.md](CHANGELOG.md) — history of Book changes.

### Operating manual

- [AGENT_GUIDE.md](AGENT_GUIDE.md) — how any agent continues the work.

### Volumes (chapters)

- [chapters/01-core-identity-and-philosophy.md](chapters/01-core-identity-and-philosophy.md) — foundations
- [chapters/02-proof-of-location-residency.md](chapters/02-proof-of-location-residency.md) — `SPECIFIED ONLY` (founder review flag, Q-004)
- [chapters/03-3d-spatial-intelligence.md](chapters/03-3d-spatial-intelligence.md) — verified / partial (on-chain verified; distributed reconstruction specified only)
- [chapters/04-validator-routing.md](chapters/04-validator-routing.md) — verified (extension proposed)
- [chapters/05-fractional-investment.md](chapters/05-fractional-investment.md) — `PROPOSED` (hard-gated, Q-005)
- [chapters/06-lien-encumbrance.md](chapters/06-lien-encumbrance.md) — `SPECIFIED ONLY` (founder review flag; depends on Ch8/Q-003)
- [chapters/07-postgis-geo-engine.md](chapters/07-postgis-geo-engine.md) — partial (gaps listed)
- [chapters/08-institutional-identity.md](chapters/08-institutional-identity.md) — `SPECIFIED ONLY` (founder review flag, Q-003)
- [chapters/09-external-replay.md](chapters/09-external-replay.md) — verified (REQ-018)
- [chapters/10-derived-compute-and-provenance.md](chapters/10-derived-compute-and-provenance.md) — verified (REQ-019/024, R-016/R-017)
- [chapters/11-distributed-spatial-reconstruction-and-assembly.md](chapters/11-distributed-spatial-reconstruction-and-assembly.md) — `IMPLEMENTED, NOT FULLY VERIFIED` (RFC-015 component package validator + `components`/`assemblies` routers + migrations 0035/0038/0041; hosted devnet live, browser-wallet/Q-032 pending)
- [chapters/12-world-runtime-and-synchronized-rendering.md](chapters/12-world-runtime-and-synchronized-rendering.md) — `IMPLEMENTED, NOT FULLY VERIFIED` (`manifests`/`runtime` routers + migrations 0036/0039/0043 + frontend `runtime.ts`; hosted devnet live, browser-wallet/Q-032 pending)
- [chapters/13-global-spatial-data-delivery-and-progressive-visualization.md](chapters/13-global-spatial-data-delivery-and-progressive-visualization.md) — `IMPLEMENTED, NOT FULLY VERIFIED` (LOD 0–4, provider discovery + fallback, progressive tier loading via `lod.ts`/`perfTier.ts`; hosted devnet live, browser-wallet/Q-032 pending)
- [chapters/14-implementation-preparation.md](chapters/14-implementation-preparation.md) — code-area mapping for REQ-020…REQ-028, dependency order, what not to build yet (`IMPLEMENTED, NOT FULLY VERIFIED` for REQ-026/027/028; `SPECIFIED ONLY` for REQ-020/021/022)
- [chapters/15-first-end-to-end-implementation-prototype.md](chapters/15-first-end-to-end-implementation-prototype.md) — First end-to-end prototype: one parcel, one building, five components, two workers, manifest → assembly → runtime → progressive render (`SPECIFIED ONLY`)

### Intents

- [INT-001 spatial identity](intents/INT-001-spatial-identity.md) — `IMPLEMENTED AND VERIFIED`
- [INT-002 evidence pipeline](intents/INT-002-evidence-pipeline.md) — `IMPLEMENTED AND VERIFIED`
- [INT-003 anti-fraud validators](intents/INT-003-anti-fraud-validators.md) — `IMPLEMENTED AND VERIFIED`
- [INT-004 GIS bridge](intents/INT-004-gis-bridge.md) — `PARTIALLY IMPLEMENTED`
- [INT-005 institutional identity](intents/INT-005-institutional-identity.md) — `SPECIFIED ONLY` (founder review flag, Q-003)

### RFCs

- [rfc-015-spatial-component-package.md](../rfc-015-spatial-component-package.md) — Spatial Component Package schema & conformance (REQ-026, `IMPLEMENTED, NOT FULLY VERIFIED` — validator in `geo-engine/src/component_package.rs`, router in `api/src/routes/components.rs`)
- [rfc-016-protocol-security-decentralization-privacy.md](../rfc-016-protocol-security-decentralization-privacy.md) — Protocol security, decentralization, privacy & censorship resilience (REQ-029…REQ-040; on-chain core implemented + CI-tested, off-chain partial)

### Work & sprints

- [work/CURRENT.md](work/CURRENT.md) — active execution state.
- [sprints/001-story-engine.md](sprints/001-story-engine.md) — RFC-014 Phases 01–03 (committed).
- [sprints/002-book-constitution.md](sprints/002-book-constitution.md) — audit + constitution build.
- [sprints/003-derived-compute.md](sprints/003-derived-compute.md) — RFC-014 Phase 04 (incremental compute, REQ-019).
- [sprints/004-request-auth.md](sprints/004-request-auth.md) — R-016/R-017 privileged-endpoint auth.
- [sprints/005-external-replay.md](sprints/005-external-replay.md) — REQ-018 external replay.
- [sprints/006-verification-refresh.md](sprints/006-verification-refresh.md) — full verification refresh.
- [sprints/007-frontend-local-verification.md](sprints/007-frontend-local-verification.md) — local frontend verification (no SOL).
- [sprints/008-ai-provenance.md](sprints/008-ai-provenance.md) — REQ-024/R-014 AI provenance.
- [sprints/009-book-volume-10.md](sprints/009-book-volume-10.md) — Book volume 10.
- [sprints/010-bundle-discipline.md](sprints/010-bundle-discipline.md) — R-012 bundle discipline gate.
- [sprints/011-nonchain-wrapup.md](sprints/011-nonchain-wrapup.md) — non-chain work wrap-up.
- [sprints/012-api-security-headers.md](sprints/012-api-security-headers.md) — API response security headers.
- [sprints/013-api-body-limit.md](sprints/013-api-body-limit.md) — API request body-size limit.
- [sprints/014-frontend-logic-tests.md](sprints/014-frontend-logic-tests.md) — frontend logic unit tests.
- [sprints/015-api-request-timeout.md](sprints/015-api-request-timeout.md) — API request timeout.
- [sprints/016-book-index-sync.md](sprints/016-book-index-sync.md) — Book index consistency pass.
- [sprints/017-frontend-protocol-status-tests.md](sprints/017-frontend-protocol-status-tests.md) — frontend logic unit tests (protocol status).
- [sprints/018-book-index-sync-2.md](sprints/018-book-index-sync-2.md) — Book index consistency pass (part 2).
- [sprints/019-frontend-demo-polish.md](sprints/019-frontend-demo-polish.md) — Frontend/UX polish: demo header source chip.
- [sprints/020-frontend-welcome-polish.md](sprints/020-frontend-welcome-polish.md) — Frontend/UX polish: welcome offline badge.
- [sprints/021-book-consistency-traceability.md](sprints/021-book-consistency-traceability.md) — Book consistency catch-up + requirements traceability (REQ-025).
- [sprints/022-frontend-activity-store-tests.md](sprints/022-frontend-activity-store-tests.md) — Frontend logic unit tests — activity store + API GeoJSON parse.
- [sprints/023-research-q003-q004.md](sprints/023-research-q003-q004.md) — Research: institutional bootstrap (Q-003) and residency attestation (Q-004).
- [sprints/024-architecture-spec.md](sprints/024-architecture-spec.md) — Architecture spec: distributed reconstruction & assembly (Ch11), world runtime & synchronized rendering (Ch12), global spatial data delivery & progressive visualization (Ch13).
- [sprints/025-req-026-027-028-implementation.md](sprints/025-req-026-027-028-implementation.md) — REQ-026/027/028 implementation: RFC-015 component package validator + components/assemblies/manifests/providers/runtime/workers routers + frontend runtime client.
- [sprints/026-rfc-016-on-chain-security-core.md](sprints/026-rfc-016-on-chain-security-core.md) — RFC-016 on-chain security/privacy governance core (REQ-029–040): 11 PDAs + 11 instructions + 13 TerraError codes in `src/security.rs`.
- [sprints/027-atlas-16-point-audit.md](sprints/027-atlas-16-point-audit.md) — Atlas 16-point requirement audit: ThreeAtlasFallback host restore, TerraGlobe typed camera accessors, GlobePage failedRegionsRef dedup.
- [sprints/028-book-of-intents-doc-reconciliation.md](sprints/028-book-of-intents-doc-reconciliation.md) — Book of Intents doc reconciliation: all `.md` files layer-focused, statuses cite verified evidence.
- [sprints/029-merge-and-pages-publication.md](sprints/029-merge-and-pages-publication.md) — merge `origin/dev` + initial static publication of the frontend demo (base-path assets, SPA fallback, live verification; superseded by Vercel production).
- [sprints/030-immersive-atlas-ux.md](sprints/030-immersive-atlas-ux.md) — Google-Earth-style immersive atlas: floating chrome, responsive land panel/bottom sheet, camera-preserving 2D↔3D, collapsible navigation pad
- [sprints/031-rfc-016-dispatch-repair.md](sprints/031-rfc-016-dispatch-repair.md) — RFC-016 registry dispatch repair: generated `__client_accounts_*` modules re-exported at the crate root; `cargo check -p terra-registry` green again.
- [sprints/032-spatial-index-signed-manifests.md](sprints/032-spatial-index-signed-manifests.md) — spatial index decision (ADR-020) + quadtree discovery cells and content-addressed Ed25519-signed manifests in `terra-geo`; 15 new tests.
- [sprints/033-api-discovery-and-manifest-verification.md](sprints/033-api-discovery-and-manifest-verification.md) — API `GET /spatial/cell` + `/spatial/cover` and `POST /manifests/verify`; 6 targeted tests.
- [sprints/034-ci-format-and-clippy-gates.md](sprints/034-ci-format-and-clippy-gates.md) — restored the `cargo fmt` and `cargo clippy -D warnings` gates without behavior changes.
- [sprints/035-signed-manifest-persistence.md](sprints/035-signed-manifest-persistence.md) — signed manifest envelopes persist and retrieve by content address; API is not a signer (ADR-021).
- [sprints/036-signed-manifest-discovery.md](sprints/036-signed-manifest-discovery.md) — `GET /manifests/signed` discovers stored envelopes by region and exact quadtree cell; 143 API tests.
- [sprints/066-quantum-hardening-fixes.md](sprints/066-quantum-hardening-fixes.md) — auth replay flake lock, PQ checkpoint rate limit, real ML-KEM vault encryption with domain-separated nonce, `u128` reputation, `zeroize` on ml-dsa/slh-dsa (2026-12-11). Later sprint notes (037–065) exist in `sprints/` but predate this index catch-up.
- [sprints/067-validator-audit-fixes.md](sprints/067-validator-audit-fixes.md) — conditional rights stored on-chain, escrow vault drain, treasury guard, appealable slashing, same-country validator nomination, IDL resync (2026-12-11; committed later; deployed via Sprint 080).
- [sprints/068-pq-phase1-signing-and-manifest-routes.md](sprints/068-pq-phase1-signing-and-manifest-routes.md) — terra-crypto ML-DSA/SLH-DSA sign-from-seed publisher helpers; API `POST/GET /manifests/signed/pq` on migration 0062 (2026-12-11; committed later; deployed via Sprint 080).
- [sprints/069-pq-phase2-timelocked-rotation.md](sprints/069-pq-phase2-timelocked-rotation.md) — ADR-030 Phase 2: timelocked `PqRotation` trio + `migrate_identity_pq`, identity PQ mirror (migration 0065, applied), `verified_at` pinning; API serial 300/300 (2026-12-12; committed and deployed via Sprint 080).
- [sprints/071-pq-phase4-confidentiality.md](sprints/071-pq-phase4-confidentiality.md) — ADR-030 Phase 4: `X25519MLKEM768 → HKDF-SHA256 → AES-256-GCM-SIV` vault/evidence envelope, algorithm id 8, vault rotation upgrade (migration 0066, applied 2026-12-15), conditional HSTS; API 306/306, crypto 37+6, registry 170 (2026-12-14; committed and deployed via Sprint 080).
- [sprints/072-institutional-signing-quantum.md](sprints/072-institutional-signing-quantum.md) — institutional multi-signature + ML-DSA member signatures; Option B dual root checkpoints
- [sprints/073-institutional-identity-chain-mirror.md](sprints/073-institutional-identity-chain-mirror.md) — typed chain mirrors for `InstitutionalIdentity` / `InstitutionalSignature`, fail-closed reads, `/mirror/audit` coverage (migration 0069, API 321/321 with local DB).
- [sprints/074-frontend-lint-debt-cleanup.md](sprints/074-frontend-lint-debt-cleanup.md) — cleared all frontend ESLint debt and added `pnpm lint` to CI (vitest 143/143, build:check green).
- [sprints/075-identity-accounts-chain-mirror.md](sprints/075-identity-accounts-chain-mirror.md) — typed chain mirrors for `Identity`, `PqRotation`, and `Succession`, closed-rotation pruning, fail-closed `/identities/chain/...` reads, `/mirror/audit` coverage (migration 0070, API 329/329 with local DB).
- [sprints/076-evidence-verification-and-worker-guard.md](sprints/076-evidence-verification-and-worker-guard.md) — derived ≥2-provider-class evidence verification + `/evidence/{id}/verification`, worker conflicting-wallet 409 guard + DB regression tests, scheduled PoP/TTL docs reconciled (API 333/333 with local DB).
- [sprints/077-wallet-signed-worker-routes.md](sprints/077-wallet-signed-worker-routes.md) — wallet-signed worker mutations, canonical worker/assignment route mounts, canonical `/api/v1/...` signed paths in frontend (API 337/337, vitest 147/147).
- [sprints/078-evidence-intake-hardening.md](sprints/078-evidence-intake-hardening.md) — magic-byte MIME sniffing, image pixel/dimension limits, ZIP/GZIP expansion limits wired into quarantined evidence intake (API 344/344 with local DB).
- [sprints/079-evidence-verification-ui.md](sprints/079-evidence-verification-ui.md) — evidence verification/quarantine UI surface, detail client and console endpoint (vitest 150/150).
- [sprints/080-online-demo-rollout.md](sprints/080-online-demo-rollout.md) — hosted Supabase 0066–0070 applied, SBPFv3 devnet upgrades (both programs), Pages bundle verified, smoke/build/runbook tooling updated; Render API recovered and verified in Sprint 081; smoke 14/14.
- [sprints/081-main-merge-ci-clippy-fix-render-recovery.md](sprints/081-main-merge-ci-clippy-fix-render-recovery.md) — main merge preserving routes/CSS/Pages trigger, Rust 1.100 Clippy fix, hosted Render recovery; CI run `49663347603` green.
- [sprints/082-live-demo-data-mode-and-map-performance.md](sprints/082-live-demo-data-mode-and-map-performance.md) — explicit persisted Live/Demo data mode, Cesium render-on-demand performance fix, IDL JSON sync, workspace cleanup + documentation truth sync.

## Planned volumes (not yet written; see ROADMAP Stage 3–4)

Transactions & Lineage · AI-Assisted Understanding · Developer Ecosystem ·
Governance & Security Resilience · Land-Administration Research (Cameroon +
comparative). Each becomes a chapter only when grounded in repository evidence
or explicit research — never as filler.

Architecture chapters 11/12/13 are now **implemented, not fully verified**
(Sprint 025, 2026-11-02/03) — see their status lines. Remaining `SPECIFIED ONLY`
chapters (02, 06, 08, 15) are founder-review-gated research specifications.

---

## Executive summary

**What Terra has today (verified 2026-12-21 @ `ee2c3d0`):**
- **On-chain:** `terra_registry` + `terra_identity` implement parcel registry, RRR rights, vaults (incl. hybrid PQ envelope rotation), escrow, disputes, staking/slashing, validator registry/profiles/reputation, verification sessions/claims/attestations, evidence manifests, Groth16 ZK ownership proofs, time-bound credentials/rights, cross-border identity, world registry, spatial assets/versioned geometry/3D models/snapshots, subdivision/amalgamation/succession/forfeiture, identity/succession/guardianship/wallet bindings, institutional signing + Q-039 two-party 72 h PQ rotation + non-terminal suspension, RFC-016 privacy/security PDAs, `PqRootAnchor`, and protocol-discovered routing (`route_task_discovered` + requested-category coverage). Both programs are deployed on devnet and upgraded **SBPFv3**; authority now belongs to the Squads v4 2-of-3 vault (72 h timelock). IDLs synced: registry **184/85/170/282/257**, identity **48/18/43/86/61** types; claim evidence dual-writes Evidence + claim-bound EvidenceManifest/EvidenceArtifact; identity implements RFC-006 Rev. B scoped-nullifier personhood, permissionless issuers with non-terminal status, timelocked admin + MHE edges. Local gates: identity BPF **41** + lib 8, registry **172** lib + **319** integration + **21** rfc012, API **373/373** with Postgres `0001`–`0079` (serial).
- **Hosted services:** Render API <https://terra-gscx.onrender.com> last directly verified 2026-12-15 (`/health` 200 DB up, `/mirror/audit` 15 tables, read routes 200, worker routes 401, smoke **14/14**; hosted provisioning gaps remain Q-032). Vercel <https://terra-nu-five.vercel.app/> run `50900405095` success for `cd781d6`; live HTML serves `assets/index-CN52gun5.js` (verified 2026-12-21). Supabase `qgtstweelyankeqftepx` is migrated through **0071** (26 devnet personhood/MHE accounts mirrored; repo migrations `0072`–`0079` not yet hosted-applied). Live/Demo data mode is explicit and persisted.
- **Backend API & local preview:** Rust/Axum API has 38 route modules, including Q-037 custody registry (public keys only, hybrid 1216-byte key), Q-039 rotation/consent/suspend/reinstate/history + archived-key verification, mirror/account indexers, evidence intake/quarantine/verification, worker auth, stories replay/GeoJSON/schema, spatial/geo, ZK, settlement, PQ manifests, and derived compute; **373/373** tests locally with Postgres migrations `0001`–`0079`. Privileged endpoints verify Ed25519/PQ signatures and fail closed. Local preview `server.ts` (port `:3000`) keeps Ed25519 auth parity (`server/auth.test.ts` **7/7**).
- **Crypto/privacy:** real ML-DSA/ML-KEM/SLH-DSA adapters + hybrid `X25519MLKEM768 → HKDF-SHA256 → AES-256-GCM-SIV` envelope (**37 lib + 6 ACVP**, +1 ignored); Q-037 client-held 96-byte-secret custody + RFC-003 guardian shards (`pqCustody.ts`); PQ manifests/institutional signatures/dual root checkpoints wired off-chain; `PrivacyState` mirrored and enforced with expiring audited local measures; global `no-store` cache middleware + provider notification/cache-epoch + RFC-016 parcel-derived/identity privacy enforcement. Independent crypto audit is advisory only and not commissioned.
- **Geo-engine:** sealed-road reachability (Dijkstra), canonical geometry digest `terra-geom`, OSM road graph/parquet ingestion, server-side `/geo/route` code; hosted `/health` still reports `osm_loaded:false` pending Q-032.
- **Frontend:** React 19 + Vite + Cesium globe (Leaflet/Three fallbacks), explicit **Live data / Demo data** switch, progressive LOD/tier caps, Cesium request-on-demand, interactive Leaflet `/network` map (real country boundaries, search, jurisdiction law/cases/radar/validator health, queryable country/city/validator layers), redesigned `/sign-in`, `/claims`, parcel scoring, `/lab`, `/demo`, `/mvp`, `/verify`, `/transactions`, `/portfolio`, `/worker`, `/offline`, `/passkey`, `/parcels-map`, `/disputes`, `/escrow-flow`, `/zk-identity`, `/parcel/:address`, shared `AtlasMap`, rail-gated 3D navigation, deterministic 1 cm zoom, claim EvidenceManifest/EvidenceArtifact UI, personhood + offline/passkey-custody modules (incl. `pqCustody.ts` client envelope), i18n (en/fr/ru/zh), bundle gate, keyless + Copernicus GLO-30 pilot terrain, atmosphere, OSM building provenance/roofs, terrain-aware navigation; vitest **319/319** (42 files), build:check PASS entry **331.3 KB gz / initial 349.8 KB gz / lazy Cesium 1004.3 KB gz / total 2003.1 KB gz** (budgets 340/360/1200/2050).

**What is still missing / founder-gated:**
- **Q-006 soak + dry-run:** pinned 30-day soak open 2026-12-21 → 2027-01-20; real-clock RFC-005 slashing/appeal (10%/100%) + 7-day unbonding dry-run scheduled 2026-12-22 → 2026-12-30; mainnet remains founder-only.
- **Deployment:** hosted migrations `0072`–`0079` and current program/API/frontend code are not deployed; devnet upgrades must go through Squads 2-of-3 + 72 h timelock and re-pin/restart the soak clock.
- **Q-032 hosted provisioning:** OSM PBF loaded (`osm_loaded:true`), durable evidence object store with ≥2 independent replicas, `VRF_ORACLE_PUBKEY` (fail-closed without it), always-on maintenance/indexer/monitor, epoch-close scheduler, ≥2 funded authority keys with handoff.
- **Browser-wallet E2E** ("stranger on devnet"): connect Phantom on the live site, register parcel, upload evidence, pay/verify, see quorum-verified geometry through the indexer, export proof, open a dispute.
- **Open decisions/items:** Q-003 bootstrap council + first slate, Q-004 residency recognition, Q-005 securities counsel (hard gate), Q-018 capability-token policy, Q-009 production Groth16 ceremony + VK pin (pre-privacy-claims only), registry/personhood admin handoff to Squads/council, R-034 Helius key rotation, TDUN threshold-mode/offline advisory review (not a coding gate), external audit advisory only.
- **Identity uniqueness (pilot, RFC-006 Rev. B):** scoped nullifiers `["nullifier", domain, scope, N]` + legacy d0 read, permissionless issuers with non-terminal status/historical survival, 72 h timelocked admin, bounded MHE parameters, MHE edges; remaining: cross-issuer shared-nullifier derivation/privacy audit, offline/passkey browser pilot, privacy notifications poll/ack only, wider route-family privacy resolvers. Hosted Supabase `0071` mirrors 26 devnet personhood/MHE accounts.
- **Partial layers:** privacy enforcement is not universal; reconstruction marketplace/coverage investment economics remain spec-only; institutional credential/residency/lien chapters remain `SPECIFIED ONLY`; external audit/fuzzing/time-warp gaps open.
- **Truth constraints:** `terra-geom` is the only canonical 3D digest; on-chain stores only 32-byte PQ commitments (full PQ signatures verified off-chain); a registered `ThreeDModel` or globe render is not a verified physical object or synchronized runtime; protocol records are claims/evidence, never legal title (R-005).

**How spatial objects become one coordinated world (target design):** World Representation Manifests are versioned, signed reference envelopes (object IDs, component versions, spatial extents, dependencies, storage references, LOD/validation state) backed by independent content-addressed component storage. The runtime discovers quadtree cells, resolves manifests with provider fallback, verifies content digests, applies transforms, culls with frustum/SSE LOD, and renders progressively. Current implementation covers the manifest/verification/persistence/discovery APIs, component artifact storage, client runtime/culling, and provider replication auditing; hosted multi-provider retrieval and 3D Tiles tiling remain partial/unverified.

**How workers and economics fit:** Workers are engine-agnostic producers of Spatial Component Packages; assembly coordinates independent components with control points/transform validation. Three economic mechanisms stay separate: payment for accepted work (task escrow/rewards), optional coverage investment, and staking/collateral for performance guarantees. No token or fee-yield without Q-005.

**What should be built first:** Q-032 hosted provisioning + browser-wallet E2E on the already deployed devnet/hosted stack, complete the Q-006 pinned soak/dry-run, then recommended external audits (advisory only)/Q-009 ceremony and remaining vision-stage product layers (reconstruction pipeline, legal 3D/air-rights, country config) subject to Q-003/Q-004/Q-005 and the remaining Q-006 gates.

**What should not be built yet:** fractional investment/securities products (Q-005), a speculative Terra token, mainnet deployment (Q-006 founder-only), reconstruction marketplace before task-type economics are extended, or any feature blurring protocol records with legal title.

---

## Non-negotiable design principles

The following principles guide every proposed architecture and implementation:

1. **One world, many independent components.** Terra makes independently produced
   and stored spatial objects interoperable.
2. **Central coordination does not mean centralized geometry storage.** A logical
   global structure may coordinate the world while the underlying assets remain
   independently stored.
3. **One coherent experience, distributed execution.** Users experience a
   connected spatial representation even when its components are retrieved from
   different providers.
4. **Progressive availability.** Useful representations are visible before the
   highest-detail reconstruction is complete.
5. **Incremental updates.** Updating one roof, facade, parcel boundary, or terrain
   component does not require rebuilding the entire region.
6. **Engine independence.** Terra does not depend on one reconstruction engine,
   one AI model, one vendor, or one GPU architecture.
7. **Hardware inclusivity.** Workers participate according to their capabilities,
   with optional high-performance processing rather than mandatory high-end
   hardware.
8. **Versioned truth claims.** A model is a representation supported by evidence,
   not automatically the physical truth.
9. **Independent validation.** Financial incentives, provider reputation, staking,
   and model confidence do not determine whether a physical-world claim is true.
10. **Global interoperability with local adaptation.** Local requirements are
    supported without fragmenting global identity and data structures.
11. **Privacy by component.** Public spatial information does not expose private
    information by association.
12. **Open interfaces.** Third-party engines, storage providers, visualization
    applications, and institutions integrate without requiring permission from one
    proprietary platform, subject to security and compliance requirements.
13. **Economic transparency.** Every funded task has defined deliverables,
    resource accounting, acceptance criteria, and settlement conditions.
14. **No automatic property rights from compute or funding.** Reconstructing or
    financing a spatial object does not create ownership of the underlying land
    or building.
15. **Build foundations before global scale.** A small working system with correct
    identity, packaging, assembly, runtime, and retrieval is more valuable than a
    large collection of disconnected features.


