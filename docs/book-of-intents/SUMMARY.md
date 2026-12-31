# Book of Intents — Summary

Navigation only; never a state store. Current phase derives from evidence in
`work/`, `sprints/`, and the registers.

## Registers

- [BOOK_OF_INTENTS.md](BOOK_OF_INTENTS.md) — central index & vocabulary
- [TERRA_VISION.md](TERRA_VISION.md) — authoritative vision
- [TERRA_PROTOCOL_DIRECTIVE.md](TERRA_PROTOCOL_DIRECTIVE.md) — long-term protocol architecture, Terra File `.terra` package & Rust-first SDK (`SPECIFIED ONLY`)
- [IMPLEMENTATION_STATUS.md](IMPLEMENTATION_STATUS.md) — evidence register
- [MAINNET_SOAK_LOG.md](MAINNET_SOAK_LOG.md) — Q-006 pinned devnet soak log, scheduled real-clock RFC-005 dry-run, and Squads authority handoff
- [REQUIREMENTS_TRACEABILITY.md](REQUIREMENTS_TRACEABILITY.md) — REQ-001…REQ-077
- [ARCHITECTURAL_DECISIONS.md](ARCHITECTURAL_DECISIONS.md) — ADR-001…031 (ADR-030 §10a Q-037 custody classes)
- [OPEN_QUESTIONS.md](OPEN_QUESTIONS.md) — Q-001…Q-039
- [RISK_REGISTER.md](RISK_REGISTER.md) — R-001…R-051 (register extended through R-051)
- [RESEARCH_REFERENCES.md](RESEARCH_REFERENCES.md) — sources & dates
- [CRYPTO_SUPPLY_CHAIN_REVIEW.md](CRYPTO_SUPPLY_CHAIN_REVIEW.md) — post-quantum crate supply-chain review with 54-package graph, licenses, audit findings and verdict
- [sprints/064-sprint-pq-migration-idl.md](sprints/064-sprint-pq-migration-idl.md) — PQ migration/IDL plan: 40-byte Identity append, off-chain v2 envelopes, mainnet checklist, rollback, 1,232-byte packet limit math
- [ROADMAP.md](ROADMAP.md) — Stages 0–5
- [CHANGELOG.md](CHANGELOG.md) — Book history
- [AGENT_GUIDE.md](AGENT_GUIDE.md) — operating manual

## RFCs & technical design documents

- [rfc-015-spatial-component-package.md](../rfc-015-spatial-component-package.md) — Spatial Component Package schema & conformance (REQ-026, IMPLEMENTED, NOT FULLY VERIFIED)
- [rfc-016-protocol-security-decentralization-privacy.md](../rfc-016-protocol-security-decentralization-privacy.md) — Protocol security, decentralization, privacy & censorship resilience (REQ-029…REQ-040; on-chain core implemented + CI-tested, off-chain partial)
- [world-assets-layer.md](../world-assets-layer.md) — shared, mode-scoped worldwide 3D building asset layer: free realtime source federation, provenance/height evidence, backend catalog/proxy, cross-route reuse (IMPLEMENTED, VERIFIED on Vercel production)


## Volumes

- [Chapter 1 — Core Identity & Philosophy](chapters/01-core-identity-and-philosophy.md) — `IMPLEMENTED AND VERIFIED` narrative
- [Chapter 2 — Proof of Location & Residency Tokens](chapters/02-proof-of-location-residency.md) — `SPECIFIED ONLY` (founder review flag, Q-004)
- [Chapter 3 — Multi-Layer 3D Spatial Intelligence](chapters/03-3d-spatial-intelligence.md) — `IMPLEMENTED AND VERIFIED` (on-chain) / `PARTIALLY IMPLEMENTED` (worker anchor) / `SPECIFIED ONLY` (distributed reconstruction, Ch11–13)
- [Chapter 4 — Validator Routing](chapters/04-validator-routing.md) — `IMPLEMENTED AND VERIFIED` (category-guarantee extension `PROPOSED`)
- [Chapter 5 — Tokenized Fractional Investment](chapters/05-fractional-investment.md) — `PROPOSED` (hard-gated, Q-005)
- [Chapter 6 — Mortgage & Lien Encumbrance](chapters/06-lien-encumbrance.md) — `SPECIFIED ONLY` (founder review flag; depends on Ch8/Q-003)
- [Chapter 7 — PostGIS Mirror & Geo-Engine](chapters/07-postgis-geo-engine.md) — `PARTIALLY IMPLEMENTED` (gaps listed)
- [Chapter 8 — Institutional Identity](chapters/08-institutional-identity.md) — `SPECIFIED ONLY` (founder review flag, Q-003)
- [Chapter 9 — External Read-Only Story Replay](chapters/09-external-replay.md) — `IMPLEMENTED AND VERIFIED` (REQ-018)
- [Chapter 10 — Derived Compute, Request Authenticity, AI Provenance](chapters/10-derived-compute-and-provenance.md) — `IMPLEMENTED AND VERIFIED` (REQ-019/024, R-016/R-017)
- [Chapter 11 — Distributed Spatial Reconstruction and Assembly](chapters/11-distributed-spatial-reconstruction-and-assembly.md) — `IMPLEMENTED, NOT FULLY VERIFIED` (RFC-015 validator + `components`/`assemblies` routers; hosted devnet live, browser-wallet/Q-032 verification pending)
- [Chapter 12 — World Runtime and Synchronized Spatial Rendering](chapters/12-world-runtime-and-synchronized-rendering.md) — `IMPLEMENTED, NOT FULLY VERIFIED` (`manifests`/`runtime` routers + quadtree/signed-manifest library + cell/cover/verify/signed-store API + frontend `runtime.ts`; data-plane storage + scene wiring present; hosted live, browser-wallet/Q-032 verification pending)
- [Chapter 13 — Global Spatial Data Delivery and Progressive Visualization](chapters/13-global-spatial-data-delivery-and-progressive-visualization.md) — `IMPLEMENTED, NOT FULLY VERIFIED` (LOD 0–4, provider discovery + fallback, progressive tier loading, quadtree discovery cells + API endpoints, culling/scene wiring; hosted devnet live, browser-wallet/Q-032 verification pending)
- [Chapter 14 — Implementation Preparation](chapters/14-implementation-preparation.md) — code-area mapping for REQ-020…REQ-028, dependency order, what not to build yet (`IMPLEMENTED, NOT FULLY VERIFIED` for REQ-026/027/028; `SPECIFIED ONLY` for REQ-020/021/022)
- [Chapter 15 — First End-to-End Implementation Prototype](chapters/15-first-end-to-end-implementation-prototype.md) — one parcel, one building, five components, two workers, manifest → assembly → runtime → progressive render (`SPECIFIED ONLY`)

Further volumes (Transactions & Lineage · AI-Assisted Understanding · Developer
Ecosystem · Governance & Resilience · Land-Administration Research) are written
only when evidence or research grounds them — see [ROADMAP.md](ROADMAP.md)
Stage 3.

## Intents

- [INT-001 spatial identity](intents/INT-001-spatial-identity.md) — `IMPLEMENTED AND VERIFIED`
- [INT-002 evidence pipeline](intents/INT-002-evidence-pipeline.md) — `IMPLEMENTED AND VERIFIED`
- [INT-003 anti-fraud validators](intents/INT-003-anti-fraud-validators.md) — `IMPLEMENTED AND VERIFIED`
- [INT-004 GIS bridge](intents/INT-004-gis-bridge.md) — `PARTIALLY IMPLEMENTED`
- [INT-005 institutional identity](intents/INT-005-institutional-identity.md) — `SPECIFIED ONLY` (founder review flag, Q-003)

## Work & sprints

- [work/CURRENT.md](work/CURRENT.md) — active execution state
- [sprints/001-story-engine.md](sprints/001-story-engine.md) — RFC-014 Phases 01–03
- [sprints/002-book-constitution.md](sprints/002-book-constitution.md) — audit + constitution
- [sprints/003-derived-compute.md](sprints/003-derived-compute.md) — RFC-014 Phase 04 (incremental compute, REQ-019)
- [sprints/004-request-auth.md](sprints/004-request-auth.md) — R-016/R-017 privileged-endpoint auth
- [sprints/005-external-replay.md](sprints/005-external-replay.md) — REQ-018 external replay
- [sprints/006-verification-refresh.md](sprints/006-verification-refresh.md) — full verification refresh
- [sprints/007-frontend-local-verification.md](sprints/007-frontend-local-verification.md) — local frontend verification (no SOL)
- [sprints/008-ai-provenance.md](sprints/008-ai-provenance.md) — REQ-024/R-014 AI provenance
- [sprints/009-book-volume-10.md](sprints/009-book-volume-10.md) — Book volume 10
- [sprints/010-bundle-discipline.md](sprints/010-bundle-discipline.md) — R-012 bundle discipline gate
- [sprints/011-nonchain-wrapup.md](sprints/011-nonchain-wrapup.md) — non-chain work wrap-up
- [sprints/012-api-security-headers.md](sprints/012-api-security-headers.md) — API response security headers
- [sprints/013-api-body-limit.md](sprints/013-api-body-limit.md) — API request body-size limit
- [sprints/014-frontend-logic-tests.md](sprints/014-frontend-logic-tests.md) — frontend logic unit tests
- [sprints/015-api-request-timeout.md](sprints/015-api-request-timeout.md) — API request timeout
- [sprints/016-book-index-sync.md](sprints/016-book-index-sync.md) — Book index consistency pass
- [sprints/017-frontend-protocol-status-tests.md](sprints/017-frontend-protocol-status-tests.md) — frontend logic unit tests (protocol status)
- [sprints/018-book-index-sync-2.md](sprints/018-book-index-sync-2.md) — Book index consistency pass (part 2)
- [sprints/019-frontend-demo-polish.md](sprints/019-frontend-demo-polish.md) — Frontend/UX polish: demo header source chip
- [sprints/020-frontend-welcome-polish.md](sprints/020-frontend-welcome-polish.md) — Frontend/UX polish: welcome offline badge
- [sprints/021-book-consistency-traceability.md](sprints/021-book-consistency-traceability.md) — Book consistency catch-up + requirements traceability (REQ-025)
- [sprints/022-frontend-activity-store-tests.md](sprints/022-frontend-activity-store-tests.md) — Frontend logic unit tests — activity store + API GeoJSON parse
- [sprints/023-research-q003-q004.md](sprints/023-research-q003-q004.md) — Research: institutional bootstrap (Q-003) and residency attestation (Q-004)
- [sprints/024-architecture-spec.md](sprints/024-architecture-spec.md) — Architecture spec: distributed reconstruction, world runtime, progressive delivery (Chapters 11–13)
- [sprints/025-req-026-027-028-implementation.md](sprints/025-req-026-027-028-implementation.md) — REQ-026/027/028 implementation: RFC-015 component package validator + components/assemblies/manifests/providers/runtime/workers routers + frontend runtime client
- [sprints/026-rfc-016-on-chain-security-core.md](sprints/026-rfc-016-on-chain-security-core.md) — RFC-016 on-chain security/privacy governance core (REQ-029–040): 11 PDAs + 11 instructions + 13 TerraError codes
- [sprints/027-atlas-16-point-audit.md](sprints/027-atlas-16-point-audit.md) — Atlas 16-point requirement audit: ThreeAtlasFallback host restore, TerraGlobe typed camera accessors, GlobePage failedRegionsRef dedup
- [sprints/028-book-of-intents-doc-reconciliation.md](sprints/028-book-of-intents-doc-reconciliation.md) — Book of Intents doc reconciliation: all `.md` files layer-focused, statuses cite verified evidence
- [sprints/029-merge-and-pages-publication.md](sprints/029-merge-and-pages-publication.md) — merge `origin/dev` + initial static publication of the frontend demo (base-path assets, SPA fallback, live verification; superseded by Vercel production)
- [sprints/030-immersive-atlas-ux.md](sprints/030-immersive-atlas-ux.md) — Google-Earth-style immersive atlas: floating chrome, responsive land panel/bottom sheet, camera-preserving 2D↔3D, collapsible navigation pad, live viewport verification
- [sprints/031-rfc-016-dispatch-repair.md](sprints/031-rfc-016-dispatch-repair.md) — RFC-016 registry dispatch repair: re-export generated `__client_accounts_*` modules at the crate root, rustfmt security files, restore `cargo check -p terra-registry`
- [sprints/032-spatial-index-signed-manifests.md](sprints/032-spatial-index-signed-manifests.md) — spatial index decision (ADR-020) + quadtree discovery cells and content-addressed Ed25519-signed manifest library in `terra-geo`
- [sprints/033-api-discovery-and-manifest-verification.md](sprints/033-api-discovery-and-manifest-verification.md) — API quadtree cell/cover endpoints and stateless signed-manifest verification; 6 targeted tests
- [sprints/034-ci-format-and-clippy-gates.md](sprints/034-ci-format-and-clippy-gates.md) — workspace formatting + clippy cleanup with no behavior changes; 139 API tests, 48 geo tests
- [sprints/035-signed-manifest-persistence.md](sprints/035-signed-manifest-persistence.md) — immutable signed-envelope storage and retrieval by content address (ADR-021); 142 API tests
- [sprints/036-signed-manifest-discovery.md](sprints/036-signed-manifest-discovery.md) — region/cell discovery over stored signed envelopes; 143 API tests
- [sprints/037-data-plane-component-artifacts.md](sprints/037-data-plane-component-artifacts.md) — content-addressed component artifact storage, self-verifying retrieval, frontend fallback
- [sprints/038-quadtree-discovery-client.md](sprints/038-quadtree-discovery-client.md) — quadtree discovery cells from camera bounds; coarse scene-node culling
- [sprints/039-frustum-culling-sse-lod.md](sprints/039-frustum-culling-sse-lod.md) — frustum/occlusion culling and screen-space-error LOD
- [sprints/040-viewport-globe-wiring.md](sprints/040-viewport-globe-wiring.md) — viewport culling/LOD wired into GlobePage
- [sprints/041-terra-protocol-directive.md](sprints/041-terra-protocol-directive.md) — Terra File protocol architecture directive (`SPECIFIED ONLY`)
- [sprints/042-p0-security-trust-chain-fixes.md](sprints/042-p0-security-trust-chain-fixes.md) — P0 security/trust-chain fixes (review pipeline, appeals, emergency lift, body hash)
- [sprints/043-worker-identity-takeover-fix.md](sprints/043-worker-identity-takeover-fix.md) — worker wallet binding can no longer be overwritten on re-registration
- [sprints/044-open-questions-decisions.md](sprints/044-open-questions-decisions.md) — open questions converted to ratifiable decisions with exit criteria
- [sprints/045-terra-atlas-frontend.md](sprints/045-terra-atlas-frontend.md) — Terra Atlas investor-facing planetary observation surface
- [sprints/046-protocol-architecture-directives.md](sprints/046-protocol-architecture-directives.md) — RFC-014 economics + RFC-017 secure evidence intake; registers extended
- [sprints/047-uuid-component-id-artifact-fix.md](sprints/047-uuid-component-id-artifact-fix.md) — artifact retrieval by UUID/component_id
- [sprints/048-sdk-standard-shift.md](sprints/048-sdk-standard-shift.md) — Terra Geo SDK v0.1.0 declaration + RFC-015/protocol alignment
- [sprints/049-sdk-standard-shift-identity-registry.md](sprints/049-sdk-standard-shift-identity-registry.md) — Terra Identity + Registry SDK declarations + RFC alignment
- [sprints/050-submit-component-auth.md](sprints/050-submit-component-auth.md) — `submit_component` requires signed auth
- [sprints/051-security-hardening.md](sprints/051-security-hardening.md) — `SecurityRequest.subject`, `PrivacyState` writes, `complete_assignment` auth
- [sprints/052-proof-of-possession.md](sprints/052-proof-of-possession.md) — provider proof-of-possession for component artifact replicas
- [sprints/053-remove-terra-geom-v1.md](sprints/053-remove-terra-geom-v1.md) — `terra-geom-v1` removed; only `terra-geom-v2` remains
- [sprints/054-runtime-trust-anchoring.md](sprints/054-runtime-trust-anchoring.md) — runtime content-address verification, artifact addressing, read-only scenes, CI repair
- [sprints/055-runtime-signed-manifest-scene-resolution.md](sprints/055-runtime-signed-manifest-scene-resolution.md) — scene resolution grounded in re-verified signed manifests; fail-closed binding
- [sprints/056-sprint-a-localnet-lifecycle.md](sprints/056-sprint-a-localnet-lifecycle.md) — Surfpool localnet, committed IDLs, nine-phase lifecycle smoke, CI job
- [sprints/057-sprint-b-real-write-path.md](sprints/057-sprint-b-real-write-path.md) — planned: delete `tx_prep`, client-side IDL writes, fix identity PDAs, Playwright loop
- [sprints/058-sprint-c-chain-indexer.md](sprints/058-sprint-c-chain-indexer.md) — planned: chain indexer, `chain_verified` mirrors, DB-vs-chain audit
- [sprints/059-sprint-d-devnet-hosting.md](sprints/059-sprint-d-devnet-hosting.md) — planned: devnet deploy + hosted API/PostGIS/RPC, env-driven clients, Pages
- [sprints/060-sprint-e-routing-economics.md](sprints/060-sprint-e-routing-economics.md) — planned: staging bond, reputation throughput, candidate discovery, VRF ADR
- [sprints/061-sprint-f-evidence-durability.md](sprints/061-sprint-f-evidence-durability.md) — planned: S3/pinning, quarantine, retention, PoP, ≥2 replicas
- [sprints/062-sprint-g-ratified-vision.md](sprints/062-sprint-g-ratified-vision.md) — planned: ratified institutional/residency/lien features + real reconstruction hash
- [sprints/063-sprint-q033-q035.md](sprints/063-sprint-q033-q035.md) — Q-033(b)/Q-035(a) generic chain mirrors + content-addressed geometry artifacts
- [sprints/066-quantum-hardening-fixes.md](sprints/066-quantum-hardening-fixes.md) — quantum hardening fixes
- [sprints/067-validator-audit-fixes.md](sprints/067-validator-audit-fixes.md) — validator-audit fixes
- [sprints/068-pq-phase1-signing-and-manifest-routes.md](sprints/068-pq-phase1-signing-and-manifest-routes.md) — PQ Phase 1 publisher signing + manifest routes
- [sprints/069-pq-phase2-timelocked-rotation.md](sprints/069-pq-phase2-timelocked-rotation.md) — PQ Phase 2 timelocked rotation + identity mirror
- [sprints/071-pq-phase4-confidentiality.md](sprints/071-pq-phase4-confidentiality.md) — hybrid X25519MLKEM768 confidentiality envelope
- [sprints/072-institutional-signing-quantum.md](sprints/072-institutional-signing-quantum.md) — institutional signing + Option B root checkpoints
- [sprints/073-institutional-identity-chain-mirror.md](sprints/073-institutional-identity-chain-mirror.md) — institutional identity/signature chain mirrors
- [sprints/074-frontend-lint-debt-cleanup.md](sprints/074-frontend-lint-debt-cleanup.md) — frontend ESLint gate
- [sprints/075-identity-accounts-chain-mirror.md](sprints/075-identity-accounts-chain-mirror.md) — identity, PQ rotation, succession mirrors
- [sprints/076-evidence-verification-and-worker-guard.md](sprints/076-evidence-verification-and-worker-guard.md) — evidence verification + worker guard
- [sprints/077-wallet-signed-worker-routes.md](sprints/077-wallet-signed-worker-routes.md) — wallet-signed worker routes
- [sprints/078-evidence-intake-hardening.md](sprints/078-evidence-intake-hardening.md) — evidence intake hardening
- [sprints/079-evidence-verification-ui.md](sprints/079-evidence-verification-ui.md) — evidence verification UI
- [sprints/080-online-demo-rollout.md](sprints/080-online-demo-rollout.md) — hosted migrations, SBPFv3 upgrades, production frontend verification
- [sprints/081-main-merge-ci-clippy-fix-render-recovery.md](sprints/081-main-merge-ci-clippy-fix-render-recovery.md) — main merge, Rust 1.100 Clippy repair, hosted Render recovery
- [sprints/082-live-demo-data-mode-and-map-performance.md](sprints/082-live-demo-data-mode-and-map-performance.md) — explicit Live/Demo data mode, map render-on-demand performance, docs/workspace truth sync
- [sprints/090-onchain-routing-discovery.md](sprints/090-onchain-routing-discovery.md) — on-chain protocol-side candidate discovery + requested-category coverage
- [sprints/091-offline-identity-workspace.md](sprints/091-offline-identity-workspace.md) — offline identity workspace UI (`/offline`) + local presentation/verification + queue merge
- [sprints/092-passkey-wallet-custody-ui.md](sprints/092-passkey-wallet-custody-ui.md) — PWA passkey wallet custody workspace (`/passkey`) + PRF/PBKDF2 envelopes
- [sprints/093-pwa-signer-offline-sync-privacy-hardening.md](sprints/093-pwa-signer-offline-sync-privacy-hardening.md) — PWA signer activation, offline sync live wiring, privacy notification/cache hardening (A35/A36)
- [sprints/094-pwa-end-to-end-privacy-coverage-offline-sync-ux.md](sprints/094-pwa-end-to-end-privacy-coverage-offline-sync-ux.md) — PWA shell + passkey flow tests, privacy route-family coverage, offline sync server merge UX
- [sprints/095-3d-earth-experience-upgrade.md](sprints/095-3d-earth-experience-upgrade.md) — zero-budget 3D Earth upgrade: Copernicus GLO-30 pilot + keyless terrain, atmosphere, OSM building provenance/roofs, terrain-aware navigation/loading
- [sprints/096-localnet-e2e-claim-observation-fix.md](sprints/096-localnet-e2e-claim-observation-fix.md) — Surfpool localnet lifecycle smoke aligned with `ClaimObservation` rename (9/9)
- [sprints/097-privacy-route-family-enforcement.md](sprints/097-privacy-route-family-enforcement.md) — RFC-016 privacy enforcement for spatial/rights/escrows/disputes/spatial-accounts reads + identity/PQ/succession mirrors; residual route coverage gaps documented
- [sprints/098-icao-nfc-issuer-undocumented-intake.md](sprints/098-icao-nfc-issuer-undocumented-intake.md) — ICAO NFC issuer domain, undocumented A0–A2 path, folded ID-document intake, threshold pilot & demo plan
- [sprints/099-issuer-interface-and-reconstruction-accuracy.md](sprints/099-issuer-interface-and-reconstruction-accuracy.md) — replaceable issuer interface, honest identity claims, reconstruction accuracy discipline & evidence access
- [sprints/100-open-data-demo-integration.md](sprints/100-open-data-demo-integration.md) — live open-data demo integration (IGN, OSM Overpass, 3DBAG, bundles, read-only isolation)
- [sprints/101-world-assets-layer-and-vercel-production.md](sprints/101-world-assets-layer-and-vercel-production.md) — shared worldwide 3D building assets across routes, backend catalog/proxy, Vercel production as sole canonical frontend host
