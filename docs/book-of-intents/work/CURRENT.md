# Current Work Ledger

Authoritative record of active execution. Phase derives from evidence here.
Last reconciled: 2026-12-16. Previous ledger archived at
`work/archive/CURRENT-2026-11-16.md` (sprints 001–062).

## Objective

Turn Terra from a spec-heavy, local-only repository into a devnet product.
MVP done means a stranger can: connect Phantom, register a parcel, upload
evidence, pay for verification, be routed to validators, see quorum-verified
geometry on the globe through an indexer, export proof, and open a dispute —
with no “SIMULATION” chips on any step of that path.

## Execution roadmap (Sprints A–G)

| Sprint | Scope | State | Evidence |
|---|---|---|---|
| **A** | Repeatable Surfpool localnet + full lifecycle smoke (parcel → rights → claim → evidence → observation → attestation → quorum → task → fund → route → reward → geometry → snapshot → escrow → dispute) | **delivered; CI green** | `terra-core/tests/localnet_e2e.ts` 9/9 local; `scripts/run-localnet-e2e.sh`; CI run `43855396029` green (all five jobs incl. Localnet Lifecycle E2E); commit `fd89d89`; note `sprints/056-sprint-a-localnet-lifecycle.md` |
| **B** | Real write path: delete `tx_prep.rs`, IDL/client `program.methods`, fix identity PDAs, sync IDL/types, wire full UI loop | **delivered** | `tx_prep.rs` deleted; `program.methods` write path; identity PDA fix (`identityPda` → `terra_identity`); IDL sync (later updated to current core+web counts: registry 181/84/169/278, identity 20/5/18/43); initial commit `76d85df`; note `sprints/057-sprint-b-real-write-path.md` |
| **C** | Chain indexer: `api/src/indexer.rs`, RPC in `AppState`, `chain_verified` mirror upserts, DB-vs-chain audit | **delivered; Q-033/Q-035 follow-ups complete locally** | `api/src/indexer.rs`; migrations `0051`/`0057`–`0061` applied; `GET /mirror/audit` covers typed mirrors + `chain_accounts` + `parcel_geometry_artifacts`; commits `ac754f6`/`62875fd`; ADR-026–029; notes `sprints/058-sprint-c-chain-indexer.md`, `sprints/063-sprint-q033-q035.md` |
| **D** | Devnet hosting: real deploy, hosted API + managed PostGIS + private RPC, env-driven clients, Pages on hosted API, neutral globe focus | **in progress / partially delivered** | Render API `https://terra-gscx.onrender.com` healthy and serving current code (`/health` 200, `/mirror/audit` 15 tables, hosted smoke 14/14); Pages `https://terra-xyz.github.io/terra/` run `49657771007` verified; devnet programs deployed (registry `GaEDbk...bage`, identity `HyjpaH...Vo6p`); Supabase `qgtstweelyankeqftepx` migrated 0001–0070; hosted provisioning (OSM/VRF/durable store/always-on loop) still Q-032; browser-wallet E2E still pending; `sprints/059-sprint-d-devnet-hosting.md`, `sprints/081-main-merge-ci-clippy-fix-render-recovery.md`, `sprints/082-live-demo-data-mode-and-map-performance.md`, `sprints/083-cm-map-editor-geolocation-speed.md` |
| **E** | Routing/economics hardening: VRF-verified routing (server-side `GET /geo/route` with `from_node_id`/`to_node_id` topology), anti-spam staging bond, premium-category routing, reliability derived from challenge results | **partially delivered** | `geo-engine/src/reach.rs` `route_between` Dijkstra; `api/migrations/0049_provider_content_address.sql`; `storage_providers.stake_bond` + `wallet_address` (migration 0053); `GET /providers/replication-audit` enforces N-of-M ≥2 provider classes; commits `8cd7aa9`, `0f0a052`; note `sprints/060-sprint-e-routing-economics.md` |
| **F** | Evidence durability: IPFS backend option (`IPFS_API_URL`), quarantine + TTL columns on `evidence_uploads`, `StorageBackend` enum (`Local`/`Ipfs`/`S3`/`Hybrid`), scheduled PoP + TTL purge in maintenance loop, derived ≥2-provider-class “verified” status (`/evidence/{id}/verification`), magic-byte sniffing/image/archive intake limits (`intake.rs`), honest labeling until paid | **delivered (hosted provisioning founder-gated)** | `api/src/storage.rs` (IPFS/S3/Hybrid, quarantine/TTL); migration `0053_evidence_durability_and_provider_economy.sql`; `api/src/routes/evidence.rs` + `api/src/intake.rs` + `main.rs` maintenance loop; Sprint 076/078 tests; notes `sprints/061-sprint-f-evidence-durability.md`, `sprints/076-evidence-verification-and-worker-guard.md`, `sprints/078-evidence-intake-hardening.md` |
| **G** | Ratified vision features: institutional credentials, residency attestation, lien/encumbrance, one real reconstruction job hashed on-chain | planned — **Q-003/Q-004 ratification; Q-005 hard gate** | `sprints/062-sprint-g-ratified-vision.md` |

## Delivered this cycle (Sprints B, C, E-partially, F)

> Historical sprint bullets below were written at sprint close; labels such as "uncommitted/NOT deployed" describe that snapshot. All code through Sprint 081 is committed and was deployed/upgraded on devnet/hosted during Sprint 080; Sprint 082 code is committed in `6082ca9` + `773c977` and docs sync in `75ad296`; hosted Pages for `773c977` is run `49676568804`. Sprint 083 frontend map/editor/geolocation/detail/speed work is committed in `ef799e7` with docs in `def6d3c`; CI run `49688333182` and Pages run `49688333147` are green for `def6d3c`.

- **Sprint B** — Real write path: deleted `tx_prep.rs` placeholder builders and route registration; every write now uses client-side IDL `program.methods` with real PDAs, discriminators and signers; fixed `identityPda`/`successionPda` to derive on `terra_identity` program ID; generated and checked in IDLs (`idl/terra_registry.json` 176 instructions, `idl/terra_identity.json` 8 instructions); wired `/console` and parcel panels to the real loop; commit `76d85df`.
- **Sprint C** — Chain indexer: `api/src/indexer.rs` polls `terra_registry` program accounts, decodes Anchor `Parcel` and `VerificationAttestation` accounts by discriminator, upserts mirror rows with `chain_verified=true`, `chain_slot`, `chain_signature`; `GET /mirror/audit` compares DB to chain across 7 tables including `verification_attestations_onchain`; migration `0051_chain_verified_columns.sql` adds `chain_verified`/`chain_slot`/`chain_signature` to all mirror tables; commit `ac754f6`.
- **Sprint C P0 hardening (2026-11-27, committed)** — source audit found three P0 defects in the read path: a missing `claims_onchain` table could abort the whole 15 s poll on the first Claim PDA; spatial/geometry upserts never wrote chain provenance; and `chain_signature`/`chain_slot` were decorative (empty string + poll slot). Fixed with forward migration `0057_claims_onchain_mirror.sql` (applied to Supabase; columns verified), per-account error isolation, and real `getSignaturesForAddress` provenance for all five decoded account types (ADR-026; R-039–R-041). The new DB-backed test also caught a missing INSERT expression and a base58/hex FK mismatch in the geometry upsert, both fixed. Gates: `cargo check -p terra-api` clean; `cargo test -p terra-api` **288/288** (7 new indexer tests; clippy/fmt clean).
- **Sprint 063 — Q-033(b) staged rollout + Q-035(a) content-addressed geometry (2026-11-27):** founder authorized both options and commit/merge. All IDL account types now have generated decoders and a provenance-tagged generic `chain_accounts` mirror (migration 0060, applied; 82 per-type acceptance tests at that stage, 83 after the artifact account; CI `--check`), while the eight typed projections stay unchanged. New `ParcelGeometryArtifact` PDA/instruction registers `sha256(raw GeoJSON)` + storage URI without changing the `Parcel` layout; signed upload route and chain-only materialization require tx provenance + content-hash + ring-hash agreement (migration 0061, applied). `/mirror/audit` covers both new tables. ADR-028/029; detail in `sprints/063-sprint-q033-q035.md`.
- **Sprint E (partial)** — Routing/economics hardening: server-side `GET /geo/route` with `route_between` Dijkstra using `from_node_id`/`to_node_id` node-id topology (migration 0049 adds `content_address` to `provider_replicas` fixing the `prove_replica` column bug); `prove_replica` **fails closed** (503) without `VRF_ORACLE_PUBKEY` — verifies Ed25519 oracle signature over `challenge + content_address`; legacy SHA-256 fallback removed; oracle independence enforced (`oracle ≠ winner/candidate/requester`); `storage_providers.stake_bond` + `wallet_address` (migration 0053) for anti-spam; `GET /providers/replication-audit` enforces N-of-M ≥2 provider classes; `reliability_score` derived from `last_proof_at` challenge results (not self-declared); commits `8cd7aa9`, `0f0a052`.
- **Sprint F** — Evidence durability: `StorageBackend` enum (`Local`/`Ipfs`); IPFS pinning via `IPFS_API_URL`/`IPFS_GATEWAY_URL` env vars; quarantine + TTL columns on `evidence_uploads` (`quarantined`, `quarantine_reason`, `ttl_seconds`, `expires_at`); honest labeling in `storage.rs` until paid IPFS/S3 backend exists; migration `0053_evidence_durability_and_provider_economy.sql`; commit `0f0a052`.
- **E2E devnet readiness** (Sprint D infrastructure): `tests/localnet_e2e.ts` made devnet-compatible — `TERRA_DEPLOY_KEYPAIR` env var selects deployer keypair, run-unique PDA seeds (`TERRA_E2E_SEED_SUFFIX`) prevent collisions on shared devnet, balance-aware funding replaces closed faucet, `safeRpc` ignores "already in use" errors, `Connection`-aware `accountExists`, graceful skips when validator/reputation/VRF preconditions unmet. 6/9 lifecycle steps pass on devnet.
- **Security policy**: `.well-known/security.txt` created — contacts, disclosure policy, preferred languages, hints (program IDs, devnet authority, upgradeable by deployer), and audit status for both devnet programs.
- **ZK (out-of-sprint)** — Full Groth16 prover→verifier E2E: `zk_membership_prover_verifier_e2e` registers a zone set, pins VK hash, generates an ownership root, arkworks produces a real Groth16 proof over `terra-zk-membership::MembershipCircuit`, and on-chain `verify_ownership_proof` accepts via `alt_bn128` pairing; tampered proofs rejected. `IMPLEMENTATION_STATUS.md` A14 → `1 – IMPLEMENTED AND VERIFIED`; BPF suite now **308/308**; `ARCHITECTURAL_DECISIONS.md` ADR-025.
- **Edition 2024 migration** (`1d495d5`): all 5 workspace crates migrated from Rust edition 2021 to 2024 — `terra-core/Cargo.toml` (workspace.package), `programs/terra_registry/Cargo.toml`, `programs/terra_identity/Cargo.toml`, `api/Cargo.toml`, `geo-engine/Cargo.toml`, `zk-membership/Cargo.toml`. `cargo check --workspace` clean; all tests green (registry lib 167/167, API 288/288, identity 7/7, geo 45/45+1, zk-membership 6/6).
- **MVP demo release** (`15af9fc`): terra-web v0.1.0 — `/demo` scenario player, `/mvp` Intent 5 flow, `/verify`, `/atlas`, `/lab` all functional; `tsc` clean, vitest 138/138, build:check PASS (entry 303 KB gz, Cesium 1098 KB gz, total 1908 KB gz). Built for GitHub Pages at `TERRA_BASE_PATH=/terra/`.
- **Branch sync + public-demo bundle hygiene** (2026-11-27): `dev` upstream corrected to `origin/dev` and `2cbfb55..dfc65de` pushed; at that checkpoint `main` was untouched (synchronized later in Sprint 081). Frontend strips loopback API bases and keyed RPC URLs from production (`lib/constants.ts` + 5 tests), `check-bundle.mjs` §5 fails leaking bundles, and the Pages workflow uses public devnet RPC with `pnpm build:check`. Gates: `tsc -b` clean, vitest 143/143, `build:check` PASS. Site: <https://terra-xyz.github.io/terra/> (Pages run `45941285816` green); browser-checked `/welcome`, `/atlas`, `/demo`, `/mvp`, `/verify`, `/stories` — all render, demo runs 12 events via API engine; live `/geo/buildings` 400 and `/manifests` 500 confirm R-035 while the frontend degrades cleanly. Old bundles contained a Helius key — founder must rotate it (R-034). ESLint debt (27 errors at that checkpoint) was cleared in Sprint 074 and is now a CI gate.
- **Sprint 066 — Quantum hardening fixes (2026-12-11; later committed)**: auth replay-cache test lock (flake fixed, ×3 green); PQ checkpoint submit rate limit 5/60 s before SLH-DSA verify; vault ML-KEM encryption now covers real ciphertext bytes with CSPRNG randomness (was placeholder hash + zero randomness); envelope nonce domain-separated from AES key (key KDF unchanged, stored envelopes still decrypt); `compute_reputation` in `u128`; `zeroize` on `ml-dsa`/`slh-dsa`. Gates: API serial 291/291 vs Supabase (parallel vs shared DB 257/291 — contention, pre-existing), registry lib 169/169, crypto 33, geo 45+1, clippy `-D warnings` clean. Detail: `sprints/066-quantum-hardening-fixes.md`.
- **Sprint 067 — Validator-audit fixes (2026-12-11; later committed)**: conditional rights store deadline/description on-chain; `expire_escrow` drains vault rent to caller; `CancelDispute` refunds rent to signer; `distribute_rewards` treasury guard (`InsufficientTreasury` 6275); `verify_and_slash` accepts `PENDING`/`APPEALED` in their windows; cross-border membership actually checked; dispute-bond comments corrected (bond recorded, never collected — gap remains); guardianship self-assign forbidden; same-country enforcement in validator nomination (self-declared profiles; legacy `add_validator` retained pending founder decision); IDL/decoders resynced. Gates: registry lib 169, identity lib 7, clippy clean, tsc/vitest 143. Detail: `sprints/067-validator-audit-fixes.md`.
- **Sprint 068 — PQ Phase 1 signing + manifest routes (2026-12-11; later committed)**: `terra-crypto` ML-DSA-44/65/87 + SLH-DSA-256s sign-from-seed publisher helpers (256s round-trip release-only); API `POST/GET /manifests/signed/pq` on migration 0062 with canonical verify + algorithm floor, reads re-verify, `verified_at` NULL pending Phase 2. Gates: crypto 29+5+1 (1 ignored), PQ DB round-trip passed, clippy clean. Detail: `sprints/068-pq-phase1-signing-and-manifest-routes.md`.
- **Sprint 069 — ADR-030 Phase 2 (2026-12-12; committed and deployed via Sprint 080)**: timelocked `PqRotation` request/cancel/apply (72 h) replaces immediate rotate; `migrate_identity_pq` for legacy 163 B → 203 B accounts; IDL/TS/decoder sync; migration 0065 identity PQ mirror (applied to Supabase); `POST /identities/{wallet}/pq-rotation`; `verified_at` pinning on PQ manifest store; frontend client. Caught+fixed at runtime: migrate CPI lamport spend, `jurisdiction_of` discriminator bug. Gates: identity integration 27/27, registry targeted pass, **API serial 300/300**, clippy/fmt clean, tsc/vitest 143. Detail: `sprints/069-pq-phase2-timelocked-rotation.md`.
- **Sprint 072 — Institutional signing repaired + post-quantum; Option B root checkpoints (2026-12-14, committed `db24181`; deployed via Sprint 080)**: `terra_identity` institutional handlers de-duplicated and made usable (self-referential PDA seeds fixed, `init_if_needed` shared signature record so 2-of-N works, identity/action binding, authority-only `set_institutional_threshold`, stable error numbering); API builders now authenticate the signed request (previously ignored), add set-threshold/suspend/revoke, bind ML-DSA-44/65/87 keys per institution/member and verify `terra.institutional.action.pq.v1` signatures off-chain before emitting the wallet instruction (migrations 0067–0068); Option B root checkpoints require both ML-DSA-87 and SLH-DSA-SHA2-256s when `API_ROOT_ML_DSA_AUTHORITY_PUBKEY` is set (legacy rows readable, `dual_signed=false`), and the 48-byte root/epoch is now anchored on chain via the admin-only monotonic `PqRootAnchor` PDA (`publish_pq_root_anchor`; API `POST /pq/root/anchor-instruction` refuses single-signed checkpoints). IDL/TS regenerated (20 instructions/5 accounts/18 events, was 12/3/11). Gates: identity BPF **30/30**, API **315/315** with a local Postgres `0001`–`0068`, registry BPF **314/314**, clippy `--workspace --all-targets -D warnings`/fmt clean (2026-12-15 all-targets test lints fixed), tsc clean, vitest **143/143**. Q-039 (PQ key rotation) open; founder root ceremony still pending. Detail: `sprints/072-institutional-signing-quantum.md`.
- **Sprint 071 — ADR-030 Phase 4 confidentiality (2026-12-14, committed `db24181`; deployed via Sprint 080)**: `X25519MLKEM768 → HKDF-SHA256 → AES-256-GCM-SIV` envelope in `terra-crypto` (1216 B hybrid public key, 1120 B ciphertext, low-order X25519 rejection, zeroized intermediates); API `EncryptedPayload.algorithm_id` with legacy fallback, vault `hybrid_pubkey` create path and server-derived ids 0/8/9, on-chain rotation upgrade via `VaultShardRotation.new_algorithm_id` (`0` = keep; migration 0066 applied 2026-12-15), conditional HSTS; frontend types and IDL/decoder sync. Existing ciphertext is not retroactively protected and PQ TLS is edge configuration. Gates: crypto 37 lib + 6 ACVP, **API 308/308 serial, with the DB-gated cases executing against a local Postgres 16 with migrations `0001`–`0066`** (two DB-backed vault tests seal/decrypt and mirror the rotation upgrade; a pre-existing components replay-cache test bug was fixed to reach a green DB run), registry lib 170, identity BPF 27/27, **full BPF integration 313/313**, targeted BPF `execute_shard_rotation_upgrades_vault_algorithm` pass, **Surfpool localnet lifecycle 9/9**, clippy `-D warnings` clean, tsc/vitest 143. Detail: `sprints/071-pq-phase4-confidentiality.md`.

- **Sprint 073 — Institutional identity + signature chain mirror (2026-12-15; committed, deployed via Sprint 080)**: migration `0069` adds typed `institutional_identities` and `institutional_signatures` mirror tables with ADR-026 provenance and drift-hash triggers; new `api/src/identity_indexer.rs` decodes the two `terra_identity` institutional account types (discriminators verified against the IDL/sha256), polls them after each registry poll with isolated failures, and writes only decoded chain state; `GET /institutional-identity/{hash}` returns real mirrored fields (404 when absent, no fabricated zeros), the verify view includes `onchain_signature`, and `/mirror/audit` covers both tables. Gates: API **321/321** with throwaway Postgres `0001`–`0069`, workspace clippy `--all-targets -D warnings` + fmt clean. Detail: `sprints/073-institutional-identity-chain-mirror.md`.

- **Sprint 074 — Frontend lint debt cleared + ESLint CI gate (2026-12-15)**: fixed all 27 errors + 10 warnings in 9 `terra-web` files (shared `JsonValue`/`SpatialExtent`/`FetchedAsset` types replacing `any`; module-scope `parcelFocus`; async effect callbacks with cancellation guards replacing sync setState; effect-local refs/local `Set` in `TerraGlobe`; validated 16-number transform; `useMemo` wallet signer; typed Anchor account lookup; fixed `finally` return in `GlobePage`; removed unused expression in worker console). Added `pnpm lint` to the frontend CI job. Gates: eslint 0 problems, `tsc -b --noEmit` clean, vitest **143/143**, full build + `check-bundle` PASS (entry 330.5 KB gz, total 1915.4 KB gz). Detail: `sprints/074-frontend-lint-debt-cleanup.md`.

- **Sprint 075 — Identity, PQ rotation, and succession chain mirrors (2026-12-15; committed, deployed via Sprint 080)**: migration `0070` adds typed `identity_accounts`, `pq_rotations`, and `succession_accounts` mirror tables (separate from the writable app-level tables) with ADR-026 provenance and drift-hash triggers; `identity_indexer.rs` now decodes/upserts all five `terra_identity` account types with fail-closed parsers and prunes closed `PqRotation` PDAs after each complete header scan; `GET /identities/chain/{identity_hash}`, `/pq-rotation`, and `/successions` serve mirrored rows (404 when absent, never fabricated zeros); `/mirror/audit` covers the three new tables. Gates: API **329/329** with throwaway Postgres `0001`–`0070`, workspace clippy `--all-targets -D warnings` + fmt clean. Detail: `sprints/075-identity-accounts-chain-mirror.md`.

- **Sprint 076 — Evidence verification status + worker re-registration guard (2026-12-15; committed, deployed via Sprint 080)**: `evidence.rs` derives `verified`/`verification_status`/`verified_replica_count` live from provider classes with available replicas on active providers whose `last_proof_at` is fresh (24 h) and content address matches; ≥2 distinct provider classes required, quarantine overrides, and `GET /evidence/{id}/verification` lists every replica's verdict. `workers.rs` rejects conflicting-wallet re-registration with 409 instead of silently accepting it and preserves the original wallet; DB-backed regression tests added. Reconciled stale docs noting scheduled PoP/TTL were already wired into the 15-min maintenance loop. Gates: API **333/333** with throwaway Postgres `0001`–`0070`, workspace clippy `--all-targets -D warnings` + fmt clean. Detail: `sprints/076-evidence-verification-and-worker-guard.md`.

- **Sprint 077 — Wallet-signed worker mutations + canonical signed-request paths (2026-12-15; committed, deployed via Sprint 080)**: `workers.rs` requires the worker wallet signature for `POST /workers` (401 before write on mismatch) and the registered worker wallet or API/PQ authority for update/heartbeat, validates worker status, resolves assignment listings by the registration's wallet/slug, and authorizes assignment completion by the assignment worker wallet (or authority). Worker routes are absolute paths merged at the API root so `/api/v1/workers`, `/api/v1/workers/reap-stale`, and top-level `/api/v1/assignments/{job_id}/complete` match docs. Frontend adds `canonicalSignedPath` (origin-stripped `/api/v1/...` path) used by all signed helpers; worker API helpers sign requests and `WorkerConsolePage` requires the connected wallet signer and UUID worker IDs. Gates: API **337/337** with throwaway Postgres `0001`–`0070`, fmt/clippy clean; frontend tsc/eslint clean, vitest **147/147**, build + bundle check PASS. Detail: `sprints/077-wallet-signed-worker-routes.md`.

- **Sprint 078 — Evidence intake hardening (2026-12-15; committed, deployed via Sprint 080)**: new `intake.rs` adds magic-byte MIME sniffing (JPEG/PNG/GIF/WebP/PDF/ZIP/GZIP/SVG/HTML/JSON/text) with declared-type mismatch quarantine, header-only image dimension parsing with pixel/dimension limits, and ZIP central-directory/GZIP expansion-entry-size limits; env-tunable `IntakePolicy` wired into the signed upload route so flagged uploads are stored quarantined with a reason and blocked from file serving. No migration. Gates: API **344/344** with throwaway Postgres `0001`–`0070`, fmt/clippy clean. Detail: `sprints/078-evidence-intake-hardening.md`.

- **Sprint 079 — Evidence verification UI surface (2026-12-15; committed, deployed via Sprint 080)**: frontend `evidence.ts` types verification/quarantine fields and adds `getEvidenceVerification`; `MediaPanel` shows verified/unverified/quarantined badges, renders quarantined uploads as placeholders with their reason (no blocked-file requests), and loads replica/provider detail for non-quarantined media; locales in en/fr/ru/zh; backend console adds the verification endpoint and fixes the stale upload note. Gates: tsc/eslint clean, vitest **150/150**, build + bundle check PASS; API unchanged at 344/344. Detail: `sprints/079-evidence-verification-ui.md`.

- **Sprint 080 — Online demo rollout (2026-12-15)**: hosted Supabase migrations `0066`–`0070` applied and verified; devnet programs rebuilt for SBPFv3 (SIMD-0500) with standalone `cargo-build-sbf 4.6.0` + platform-tools v1.58 and upgraded under the canonical authority (`terra_identity` slot 533475646 / sha256 `996585cd…`; `terra_registry` slot 533475873 / sha256 `e433e283…`; ProgramData dumps match local `.so`, `e_flags=3`); GitHub Pages run `49598262197` verified serving the updated bundle; smoke script/build.sh/runbook updated for SBPFv3 and origin/timeout/redaction. Current API verified locally against hosted Supabase (health/mirror audit/evidence/providers/stories/workers; smoke 14/14 with live Pages/devnet). **At Sprint 080 close the hosted Render API was returning 503 “Application loading”; this was resolved in Sprint 081 (Render recovered, smoke 14/14).** Detail: `sprints/080-online-demo-rollout.md`.

- **Sprint 081 — Main merge + Rust 1.100 Clippy repair + hosted Render recovery (2026-12-15)**: merged divergent `main` into `dev` preserving the `main`-only `/disputes`, `/escrow-flow`, `/parcels-map`, `/zk-identity` routes, 1,288 CSS lines, and `deploy-pages.yml` `[dev, main]` trigger (merge `141e6ac`; post-merge frontend tsc/eslint clean, vitest **150/150**, bundle PASS entry 331.2 KB gz / total 1928.7 KB gz; pre-merge API **344/344** serial with throwaway Postgres `0001`–`0070`, Rust libs/fmt clean). First main CI run `49657771053` passed API/frontend/secrets but failed Clippy on Rust 1.100.1 `needless_range_loop`; fixed in `88982ba` (slice `contains`/`position` loops in `terra_identity` institutional signing; removed unused `zk-membership` `thiserror`), verified locally on Rust 1.100.1, fast-forwarded to `dev`+`main`, pushed to `terra-xyz`. Pages run `49657771007` verified serving the merged bundle (all four routes present, no `api-key`). Hosted Render API recovered and was verified directly: `/health` 200 DB up, `/mirror/audit` 200 with 15 tables incl. Sprint 069/073/075 identity mirrors, read routes 200, worker routes 401, hosted smoke **14/14 PASS** (wallet 45.254 SOL, both programs deployed). CI run `49663347603` **completed success across all jobs** (API Build, API Tests, Frontend Type Check + Tests, On-chain Program Tests incl. Clippy + BPF suites, Secret Scan, Localnet Lifecycle E2E). Detail: `sprints/081-main-merge-ci-clippy-fix-render-recovery.md`.

- **Sprint 086 — On-chain ClaimReview, devnet owner-guard upgrade + one-command P0 claims E2E (2026-12-16; code `2e28e2a`)**: new `ClaimReview` PDA + `submit_claim_review(decision, reason)` (owner self-review rejected on-chain; reject reason stored but never counted; 1 approval pending, 2 distinct approvals atomically VERIFIED); IDL/TS/API decoders synced (registry 182/85/170/281, all 85 accounts decoded); devnet `terra_registry` upgraded at slot 533617474 (ProgramData sha256 `c12e01bc…` matches local SBPFv3 `.so`, Agave CLI 4.5.0 deploy after +32,768-byte extend). Frontend ClaimReview reads/writes + snake_case decode fix + RPC key redaction; public `/parcel/:address` on-chain decision/reason display. New `scripts/claims-e2e.sh` / `tests/claims_e2e.ts` / `make claims-e2e` (3 fresh keypairs, claim+evidence+owner-guard+2 approvals; verified on devnet claim `5TCC6Ruf…`). Targeted BPF test passed locally; frontend tsc/eslint/vitest 181/181, build+bundle PASS (entry 336.2 KB gz, initial 343.6 KB gz, lazy Cesium 1003.6 KB gz, total 1961.5 KB gz). Remaining gaps: claim evidence uses `Evidence` PDA vs task-bound `EvidenceManifest`/`EvidenceArtifact`; public IPFS/Arweave endpoint; stranger README test/live Phantom flow; full 315-test BPF and CI/Pages pending push. (Registers updated in place; no new Book sprint file.)

- **Sprint 085 — Atlas unification, deterministic 1 cm zoom, full Demo/Live isolation + P0 claims frontend (2026-12-16; code `5e6d3ab`)**: removed demo banner text/CSS/locale keys; added shared `AtlasMap` element used by `/atlas`, `/demo`, `/parcels-map` and `/claims`; 3D nav HUD default-hidden behind left-rail logo, main-3D-only (`enableNavigation`), hidden in 2D/embedded maps, closes on WebGL fallback/2D, mobile auto-hides `.map-controls` while open; deterministic wheel/pinch/button/LOD cm zoom with exact `clampZoomHeight`/snap (repeated max zoom always `1.00 cm`). Full Demo/Live isolation: demo routes force Demo mode, `/demo` runs local previews with zero API calls, activity/welcome/stories/network split datasets, Live leaves demo routes and shows live-only; `/claims` and `/parcel/:address` refuse chain I/O in Demo and offer switch-to-Live. New `/claims` wallet-gated board (only My claims + Validator queue; fresh keypair empty state verified), create claim form on shared Atlas map, browser SHA-256 evidence upload adapter + on-chain `Evidence` anchor + re-check, validator approve/quorum flow, owner-review lock UI + program source guards in `submit_observation`/`submit_attestation` (`cargo check`/`fmt` clean; devnet redeploy pending), public no-wallet `/parcel/:address` with evidence/validators/status/Explorer tx links. Honest gaps: reject/reason/manifest program schema, admin-initialized validator reputation, public IPFS/Arweave endpoint config, 3-keypair E2E script, stranger README test. Gates: tsc/eslint clean, vitest **181/181** (19 files), build+bundle PASS (entry 336.2 KB gz, initial 343.6 KB gz, lazy Cesium 1003.6 KB gz, total 1961.7 KB gz; total ceiling 2000 KB). Browser-verified desktop + 390×844 mobile. Docs sync `bfc7b17`; CI run `49720606013` green and Pages run `49720606062` deployed. (Registers updated in place; no new Book sprint file.)

- **Sprint 084 — Terra 3D navigation system upgrade (2026-12-16)**: Blender-inspired live Canvas 3D orientation gizmo (X red / Y green / Z blue, ± endpoints, hover, click-to-snap, drag-to-orbit with camera-input suppression) + always-visible collapsible NavigationHud showing altitude, lat/lon, heading/pitch/roll, mode, ENU/ECEF frame, speed, all nine presets, Orbit/Free-fly/Ground/Object modes, orbit/pan/fly/altitude controls and target actions (`NavigationGizmo.tsx`, `NavigationHud.tsx`, `lib/navigation.ts` + `navigation.test.ts`). `TerraGlobe.tsx` now has smooth target-preserving orbit interpolation, ECEF/ENU frame awareness, world-ENU `camera.move` pan/altitude and free-fly keyboard controls, and touch orbit/two-finger pan/pinch zoom; `GlobePage` supplies selected parcel/building as Object-mode target; `ThreeAtlasFallback` handles the preset vocabulary; Leaflet fallback/drawing/registration/2D↔3D preserved. Gates: tsc/eslint clean, vitest **173/173**, build+bundle PASS (entry 335.8 KB gz, initial 343.1 KB gz, lazy Cesium 1002.4 KB gz, total 1943.3 KB gz). Browser-verified desktop + 390×844 mobile (HUD visibility/no overflow, presets, gizmo drag/axis snap, keyboard/HUD controls, modes/frames, touch orbit/pan/pinch, drawing, 2D↔3D). Code commit `d7ac148`, docs sync `7e2b120`; CI run `49707426658` green and Pages run `49707426722` deployed; live bundle contains the navigation strings. (No new Book sprint file per operator instruction; registers updated in place.)

- **Sprint 083 — Centimetre 3D/2D map precision, Terra Geometry Editor v1, IP/globe focus, single search, complete parcel details, faster map boot (2026-12-16)**: `terra-web` maps now zoom to `0.01 m` (1 cm) in Cesium 3D and 2D with cm/7-decimal readout, morph-preserving camera restore and cm LOD level 8 (`lod.ts`, `TerraGlobe.tsx`, `GlobePage.tsx`); Cesium `Viewer` replaced by engine-only `CesiumWidget` and the globe route-split behind a fast Leaflet preview while Cesium downloads (lazy Cesium chunk 1002.4 KB gz, down from 1072.0). Removed bundled `continents.geojson` loading and sanitized all polygon rings (`geo.ts` + `geo.test.ts`) to stop the Cesium polygon worker `RangeError`. New keyless IP geolocation (`lib/geolocate.ts` + tests; get.geojs.io → ipwho.is) with neutral 20,000 km globe fallback; `?c=` is written only after real user interaction and preserves cm precision. Geometry editor now has fill/rubber-band/live labels/midpoint insert/draggable vertices/first-vertex + double-click close/validation colours/undo-delete in Cesium and Leaflet fallback (`RegisterParcelPanel.tsx`, `LeafletMap.tsx`). Removed floating search pill (sidebar search only), moved measure bar below the floating header, linked full off-chain/on-chain details both ways with media action, guarded demo mode from runtime manifest/quadtree API calls, and kept live registration wallet/on-chain only vs local-only demo registration. Gates: tsc/eslint clean, vitest **161/161**, build+bundle PASS (entry 333.4 KB gz, lazy Cesium 1002.4 KB gz, total 1934.1 KB gz); browser-verified cm 3D/2D, editor drag/midpoint/close, forced-WebGL-failure Leaflet editor, header/measure overlay, IP focus/no `?c=`, demo isolation, full parcel detail, and fast preview under throttled network. Code commits `ef799e7` + follow-up `38abdd9` (guard rapid 2D/3D morph restore against non-finite camera snapshots), docs sync `def6d3c`; CI run `49688333182` green and Pages run `49688333147` deployed for `def6d3c`; live bundle and `/atlas` browser smoke verified. Detail: `sprints/083-cm-map-editor-geolocation-speed.md`.

- **Sprint 082 — Live/Demo data mode + map performance + docs/workspace truth sync (2026-12-16)**: explicit persisted `Live data` / `Demo data` switch in the header (`dataMode` store field + `lib/dataMode.ts`, no silent demo fallback in live mode; demo mode uses bundled/local records with labels and zero API writes). All map/parcel/portfolio/register/welcome/parcels-map surfaces honor the mode; `RegisterParcelPanel` only writes on-chain in live mode and stores local demo parcels in demo mode; IDL JSON snapshots copied to `terra-web/src/idl/` matching core (registry 181/84/169/278; identity 20/5/18/43). Map render-on-demand fixed: Cesium `maximumRenderTimeChange = Infinity` when `requestRenderMode` is true (idle rAF measured **~48–60 fps** vs ~15–18 fps before on Intel HD 510; keyboard WASD/QE moved to a rAF loop so it still works), camera readouts throttled to 100 ms, flat tiers disable globe lighting, demo GLBs load only in demo mode near ground, Leaflet fallback uses `preferCanvas`. Gates: `tsc -b --noEmit` + `eslint .` clean, vitest **154/154**, production build + bundle check PASS (entry 332.3 KB gz, Cesium 1072.0 KB gz lazy, total 1930.7 KB gz). Removed stray untracked agent-workspace metadata and tool-specific refs; synced active READMEs, VISION, SECURITY, runbooks and Book registers truthfully. Code commits `6082ca9` + `773c977` (FpsWatchdog ignores sparse on-demand frames so idle shows `idle` rather than false 1 fps/downgrade); docs sync commit `75ad296`; CI run `49676568589` green across all jobs for `773c977`; Pages run `49676568804` deployed `773c977` and live toggle/empty/demo/banner verified in browser. Detail: `sprints/082-live-demo-data-mode-and-map-performance.md`.

## Deep-audit report

- **`DEEP_AUDIT_REPORT.md`** (updated 2026-12-16): security architecture, dependency analysis, BPF adversarial test results (**registry BPF 314/314**, identity BPF 30/30, API 344/344, frontend vitest 154/154 in CI run `49663347603`), hosted devnet deployment status (Render/Pages/Supabase 0070, smoke 14/14), authority/pause key map, remaining founder-gated gaps and recommendations.

## Known blockers

- **Q-001 devnet funding / Sprint D hosting** — deployer `AK3LmJmQijTJbsqj1PGt1hfXtdHirhNZybhPrYeRPvs3`
  held **45.25 SOL** on devnet at 2026-12-15 (upgraded both programs to SBPFv3).
  Programs are deployed (`terra_registry` `GaEDbktvpZ3qiqp4PmFgHwDSa6JsFfVjXFqNb2nTbage`,
  `terra_identity` `HyjpaHY9yQg1KneLZGjpLDQfP9WV4LUEbNZcb7C4Vo6p`; last deployed
  2026-12-15 at slots 533475873 / 533475646, SBPFv3 `e_flags=3`).
  Frontend on GitHub Pages (`https://terra-xyz.github.io/terra/`, run
  `49657771007` verified serving the merged `141e6ac` bundle with the restored
  `main` routes and no keyed RPC URL).
  Supabase project `qgtstweelyankeqftepx` is migrated through **0070** (applied
  2026-12-15; all of `0066`–`0070` success, new tables present).
  **Render API is verified healthy (2026-12-15):**
  `https://terra-gscx.onrender.com/health` returns HTTP 200
  `{"database":"up","osm_loaded":false,"status":"ok"}`; `/api/v1/mirror/audit`
  returns 200 with 15 tables including the Sprint 069/073/075 identity mirrors;
  `/evidence`, `/providers`, `/stories`, `/workers` return 200; unauthorized
  `POST /api/v1/workers/reap-stale` and
  `POST /api/v1/assignments/demo-job/complete` return 401 (Sprint 077 mounts
  live). `scripts/devnet-smoke-test.sh` against the live Render API, Pages, and
  devnet passed **14/14** (wallet balance 45.254 SOL; both programs deployed).
  E2E test infrastructure is devnet-ready (`tests/localnet_e2e.ts`):
  `TERRA_DEPLOY_KEYPAIR` selects the deployer keypair, run-unique PDA seeds
  prevent collisions on shared clusters, balance-aware funding replaces the
  closed public faucet, `safeRpc` ignores "already in use" errors, and tests
  skip gracefully when validator/reputation/VRF preconditions are not met.
  The shared devnet registry is in peer-consensus mode with four existing
  validators, so fresh test validators cannot be added without quorum;
  Surfpool localnet remains the authoritative 9/9 lifecycle run (CI).
  Remaining: browser-wallet E2E validation and Q-032 hosted provisioning;
  do not weaken fail-closed behaviour for the demo.
- **Supabase project** — `qgtstweelyankeqftepx`; enable `postgis` + `pgcrypto`
  extensions, copy pooled `DATABASE_URL` + `?sslmode=require` into Render.
- **Helius devnet RPC** — use `https://devnet.helius-rpc.com/?api-key=<KEY>&rebate-address=AK3LmJmQijTJbsqj1PGt1hfXtdHirhNZybhPrYeRPvs3` (generate your own key; revoke any previously published key).
- **Render free web service** — root `terra-core`, build `cargo build --release -p terra-api`, start `./target/release/terra-api`, health `/health`.
- **Q-003 / Q-004 founder ratification** — blocks Sprint G implementation
  (institutional identity, residency attestation).
- **Q-005 securities hard gate** — no token, fee-yield, or profit-sharing work;
  no code before a written legal memo and counsel sign-off.
- **Local SBF / validator availability** — SBF artifacts and the full BPF
  suite run locally. Devnet SIMD-0500 requires SBPFv3 upgrades: standalone
  `cargo-build-sbf` 4.6.0 + platform-tools v1.58, `cargo build-sbf --arch v3`
  (`build.sh` updated; `target/deploy/*.so` now `e_flags=3`). CI still pins
  Solana 3.1.14 for the `solana-program-test` runtime/BPF tests; migrating CI
  artifacts to v3 remains a toolchain-upgrade task. Surfpool 1.7.0 runs the
  localnet lifecycle offline (9/9) without AVX.
- **Disk headroom** — keep `target/debug` pruned (`make prune`); CI artifacts
  are the source of `.so` files for local E2E.
- **Hosted production provisioning (Q-032 / R-035–R-038)** — live `/health`
  reports `osm_loaded:false` (`OSM_PBF_PATH` unset → road access and
  `GET /geo/route` disabled), no durable object-store creds on ephemeral
  Render disk (bytes can vanish on redeploy), `VRF_ORACLE_PUBKEY` unset
  (fail-closed: no challenges, `prove_replica` 503), `TERRA_ZK_MODE=disabled`,
  and free-tier sleep stops the API-owned TTL/PoP loop and indexer. No uptime
  monitor or epoch-close scheduler confirmed; single deployer authority key (45.25 SOL devnet at 2026-12-15) is
  also the deploy authority. Founder-gated — do **not** weaken fail-closed
  behaviour for the demo. The ZK ceremony/external audit, bounded pause +
  multisig, reviewer randomization, RFC-005 governance decision, external
  audit/fuzzing and time-warp CI remain open (R-006/R-022–R-024/R-029/R-038).
- **Indexer RPC load (R-041/R-045)** — 2026-11-27 update: the hard-coded
   15 s full-account poll was replaced by a 60 s default, env-driven cadence
   (`TERRA_INDEXER_*`), an 8-byte header-only discriminator scan, batched
   `getMultipleAccounts` and exponential backoff. ADR-026 still adds one
   `getSignaturesForAddress` call per mirrored account per poll; hosted
   rate-limit impact is unverified. Failed lookups downgrade rows honestly
   (`FALSE`/`NULL`/`NULL`), so throttling cannot fabricate chain verification.
- **Indexer coverage + chain-only parcels (REQ-060/Q-033/Q-035)** — Q-033(b)
   and Q-035(a) resolved (ADR-028/029): every IDL account type is decoded and
   generically mirrored with provenance; typed tables/APIs cover the original
   eight registry accounts plus all five `terra_identity` accounts
   (Sprints 073/075); remaining registry account types stay generic (stage 2
   not funded). Chain-only parcels are now materialized
   only from a chain-verified content-addressed artifact whose bytes and ring
   digest both match the chain; no polygon is fabricated. Q-034 pagination and
   Q-032 hosting remain founder/vendor-gated.
- **Rotating the exposed Helius RPC key (R-034)** — old published Pages bundles
  contain `api-key=…`; new builds no longer embed it, but the founder must
  revoke/rotate the old key in the Helius dashboard.
- **Local BPF fixture debt — resolved 2026-12-14.** The eight stale fixtures
  (`cast_quorum_vote_rejects_{after_resolution,already_resolved,invalid_choice}`,
  `finalize_quorum_rejects_{claim_already_verified,quorum_not_reached}`,
  `quorum_vote_{and_finalize,dispute_rejects_claim}` and
  `dispute_cancel_by_filer`) predated the reputation-gated vote path and the
  `CancelDispute` close-on-cancel change. The vote fixtures now register the
  voter and its `ValidatorReputation` PDA through a single
  `cast_quorum_vote_ix` helper; the cancel test asserts the dispute account is
  closed. Local suite was **314/314** at the Sprint 072 checkpoint (CI green in run `49663347603`).
- **Frontend lint debt — resolved 2026-12-15 (Sprint 074).** `eslint .` reports
  0 errors / 0 warnings; `.github/workflows/ci.yml` now runs `pnpm lint` in the
  frontend job. Build, typecheck and 154 vitest cases are green (Sprint 082).

## Next up

1. Keep `main` CI green — run `49688333182` is green for `def6d3c` (Sprint 083)
   across all jobs including Localnet Lifecycle E2E; prior run `49676568589`
   green for `773c977`. Fix any red job before new work.
   Rust `stable` is now 1.100.1 — keep local toolchains updated before claiming
   Clippy clean.
2. Sprint D (founder-gated provisioning): hosted API + Pages + devnet programs
   are live and hosted smoke passes 14/14 (Render `https://terra-gscx.onrender.com`
   verified 2026-12-15; Pages run `49657771007`; Supabase migrated `0001`–`0070`).
   Remaining Q-032: OSM graph (`osm_loaded:true`), `VRF_ORACLE_PUBKEY`,
   durable object storage, always-on maintenance loop/monitor, and a
   second funded authority key.
3. Sprint E remainder (founder-gated partially): **on-chain** protocol-side candidate discovery (not requester-supplied) and the on-chain requested-category validator guarantee. The off-chain runtime premium-category guarantee is already implemented and CI-tested (`runtime.rs:462-491`, `premium_category_guarantees_one_reputable_replica` runs with `DATABASE_URL`); do not re-implement it in the API. Worker re-registration guard + DB-backed regression tests delivered in Sprint 076 (`POST /workers` conflicting-wallet re-registration now returns 409 and preserves the stored wallet); worker mutating routes now require wallet signatures, route mounts match docs, and frontend signed paths are canonical `/api/v1/...` paths (Sprint 077).
4. Sprint F remainder: scheduled PoP challenges and TTL purge were already wired in the API's 15-minute maintenance loop (`purge_expired_evidence` + `schedule_pop_challenges`, DB-backed tests); the derived ≥2-provider-class “verified” evidence rule and `/evidence/{id}/verification` read landed in Sprint 076 with no migration. Remaining is founder-gated provisioning only (Q-032/R-035: `VRF_ORACLE_PUBKEY`, durable object store with ≥2 replicas, always-on maintenance loop).
5. Docs/book-of-intents and repo docs synced to code reality 2026-12-16 (edition 2024, test baselines, hosted endpoints, Sprint 082 data modes/perf); keep active registers updated each sprint.
6. Pages and hosted API are verified live (2026-12-15): Pages run
   `49657771007` serves the merged `141e6ac` bundle with `/disputes`,
   `/escrow-flow`, `/parcels-map`, `/zk-identity`; Render `/health` 200,
   `/mirror/audit` 15 tables; hosted smoke **14/14**. Remaining: rotate the
   exposed Helius key (R-034) in the Helius dashboard.
7. Investor demo walkthrough: `/welcome` → `/atlas` → `/demo` → `/mvp` →
   `/verify` → `/stories`, with demo labels visible and no live-chain claim.
8. Verify the P0 + 1d/1e indexer fixes on hosted devnet: create a real Claim
   PDA, confirm `claims_onchain` receives a non-empty `chain_signature` and
   matching `chain_slot`, check geometry/rights/3D/snapshot mirrors are
   `chain_verified`, register a parcel through the panel and confirm the
   geometry-hash gate, and watch RPC error logs for rate limiting at the new
60 s cadence. Also exercise the Q-035 upload→register→materialize flow with
a real tx. Founder authorization for commit + `dev`→`main` merge is granted;
verify local gates and CI BPF/localnet results before publishing.
9. Sprint 067 (fully-quantum direction, founder instruction 2026-12-11):
   triaged on-chain audit fixes — conditional-rights condition storage
   (`time_bound.rs`), jurisdiction-verify registry-membership constraint,
   slashing appeal-uphold path, treasury-balance guard, escrow vault /
   dispute account closure, guardianship self-assignment guard — plus
   validator-onboarding convergence onto the founder's sequential model
   (the sequential path already exists in `validator_registry.rs`; the
   legacy admin/ceil(2n/3) paths and same-country enforcement are the
   remaining gaps). Audit claims #10/#11/#16/#21/#25 verified already-safe
   or fixed; see `sprints/067-*.md`.
10. ADR-030 Phase 4 residual (R-049): the `DATABASE_URL` hybrid vault
    create/rotation tests now exist and pass on a throwaway local Postgres
    with migrations `0001`–`0066`. Remaining: rotate existing classical
    vault ciphertext with `new_algorithm_id = 8` and configure hybrid PQ TLS
    at the edge. Migration 0066 is now applied to hosted Supabase (2026-12-15)
    and the registry program is upgraded to SBPFv3; decapsulation-key
    custody/rotation and the independent crypto audit of the new
    `aes-gcm-siv`/`x25519-dalek` path remain open; hosted Render API is serving
    current code (verified 2026-12-15).
11. Sprint 072 residual: both devnet programs are now upgraded to SBPFv3
    (2026-12-15: identity slot 533475646, registry slot 533475873) and
    migrations `0066`–`0070` are applied to Supabase; hosted Render API is
    verified serving current code (health/audit/worker routes/smoke 14/14).
    Remaining: decide Q-039 PQ key rotation, run the founder root ceremony to
    produce a real dual-signed checkpoint and anchor it, and exercise
    `migrate_identity_pq` over devnet accounts. Institutional credential
    semantics stay gated by Q-003/Q-004. The upgrade authority keypair is
    `terra-core/deploy-backup/terra-deploy.json` (devnet, funded 45.25 SOL).
