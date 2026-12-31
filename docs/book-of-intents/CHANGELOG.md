# CHANGELOG — Book of Intents

Format: date · version · what changed · evidence/why. Append-only.

**Canonical origin note (2026-12-31):** Vercel production
<https://terra-nu-five.vercel.app/> is the sole canonical frontend host. Historical
URL strings in older entries were normalized to that origin; historical GitHub
Actions/Pages run IDs remain factual evidence of those sprints, not live hosts.

## 2026-12-31 — Sprint 101: World Assets Layer, Vercel-only hosting, Book index sync

- **Shared World Assets Layer:** added `terra-web/src/lib/worldAssets/*` (types, free-source catalog, backend client, federated engine, pure normalization, mode-scoped store + app-level bridge). One viewport-driven engine in `App.tsx` feeds all routes in `demo-open`; assets carry canonical `osm:way/<id>`, height provenance (`mapped`/`levels`/`estimated`/`mesh`), source/licence/attribution, SHA-256 digests and cache status. Composable free sources: Overpass/OSM worldwide, IGN France, 3DBAG NL 3D Tiles, optional user-keyed Cesium OSM Buildings / Google Photorealistic 3D Tiles. `useWorldAssetsStore.ingest` mirrors into `useAppStore.openData*` and the session snapshot so every existing route shares the same 3D buildings without refetching. Added reusable `<WorldAssetsStatus />` and `<WorldBuildingPreview />`; `/atlas` and `/parcels-map` publish viewports and `/atlas` consumes shared tilesets (its duplicate `OpenDataFetcher` removed).
- **Backend catalog/proxy:** `api/world-sources.ts` (self-contained Vercel Function, re-exported by `server/worldSources.ts` for local Express), wired into `server.ts` and `vercel.json`. `GET /api/world-sources` (catalog, extendable via `WORLD_SOURCES_JSON`), `/tilesets?bbox=`, `/buildings?bbox=` (5 min cache + 30 min SWR, 4-endpoint Overpass failover, SHA-256 digest, attribution headers).
- **Vercel sole host:** deleted `.github/workflows/deploy-pages.yml`, replaced all legacy GitHub Pages URL references across docs/READMEs/runbook/code comments with `https://terra-nu-five.vercel.app` (negative regression assertion in `prerender-shares.test.mjs` kept). Set encrypted Vercel Secrets for Production/Preview/Development (`API_AUTHORITY_PUBKEY`, `CORS_ALLOWED_ORIGINS`, `DATABASE_URL`, `GITHUB_TOKEN`, `IPFS_GATEWAY_URL`, `RUST_LOG`, `S3_*`, `TERRA_ENV`, `TERRA_RPC_URL`, `TERRA_ZK_MODE`, `VRF_ORACLE_PUBKEY`); keyed RPC stays server-side. Three hyphen-named Render-side keys were rejected by Vercel's name rules and not stored.
- **Book organization:** added `docs/world-assets-layer.md` to `SUMMARY.md` technical design docs, added missing sprints 098–100 + new `sprints/101-world-assets-layer-and-vercel-production.md`, updated `IMPLEMENTATION_STATUS.md` (2026-12-31 deltas + D52), `work/CURRENT.md`, `ROADMAP.md`, `OPEN_QUESTIONS.md`, `REQUIREMENTS_TRACEABILITY.md` host notes, `CHANGELOG.md`, `BOOK_OF_INTENTS.md`, `docs/deployment-runbook.md` §4, `terra-web/README.md`, root `README.md`.
- **Verification:** `tsc -b` clean; vitest **503/503** (65 files, incl. 6 new `worldAssets/normalize.test.ts` tests); `npm run build` PASS. Live production `terra-ld66rz7hz-ej-816d`: `/api/world-sources` 5 sources, `/tilesets` 3DBAG NL, `/buildings` live Paris OSM features, `/api/health` healthy (`render_api` healthy, `render_osm: true`, `render_storage: s3-ipfs`), `/atlas?mode=demo-open` 200. Deploy fixes: self-contained `api/world-sources.ts` for Vercel's per-function bundler, and subpath parsing from `req.url` because `_path` is not populated.
- **Honest boundaries:** worldwide 3D = OSM footprint extrusions + NL 3DBAG mesh; global photogrammetry needs a user key; no official cadastral source outside IGN France; public Overpass has no SLA.

## 2026-12-28 — Live open-data demo integration (IGN, OSM Overpass, 3DBAG, snapshot, read-only isolation)

- **Frontend open-data mode (`demo-open`):** implemented IGN Apicarto cadastre adapter (GeoJSON `Polygon`, `_limit=200`, `ign-cadastre-v3`, France coverage), worldwide OSM Overpass buildings adapter (canonical → `overpass.private.coffee` → `maps.mail.ru`, `overpass-buildings-v3`, mapped/levels/estimated heights, tags sidecar, custom UA), shared multipart/hole geometry handling, client-side parcel↔building spatial join (`high`/`ambiguous`/`unassigned`), and per-feature evidence/provenance (source, record ID, licence, attribution, retrieved timestamp, adapter/cache/state, raw payload + feature SHA-256, provider attributes).
- **Cache/robustness:** session-memory viewport cache with 5 min fresh TTL, 30 min SWR window, 2 min negative empty-cell TTL, retry/backoff on 429/5xx/network/timeout with `Retry-After`, combined external abort + request timeout, and abort-aware per-provider concurrency limits (`ign` 2, `overpass` 1, `snapshot` 4, default 2); debounced/cancellable viewport fetcher with stale-request isolation.
- **Bundled AOI snapshot:** `public/open-data/index.json` manifest with exact artifact SHA-256/schema checks and `bundled-fallback` label for central Paris (`paris-ign-parcels.json`, 200 features; `paris-overpass-buildings.json`, 2984 features; generated by `scripts/generate-open-data-snapshot.mjs`; static assets outside the JS bundle gate). Verification failure surfaces `OPEN_DATA_SOURCE_ERROR`.
- **3DBAG 3D Tiles showcase:** pinned `https://data.3dbag.nl/v20261215/cesium3dtiles/lod22/tileset.json`, independent default-off `tiles3d` layer, conservative Netherlands coverage gate, provider-metadata-only pick overlay (no invented parcel/owner/verification), CC BY 4.0 attribution (3DBAG / 3D geoinformation TU Delft / 3DGI), showcase camera/control.
- **Yaoundé/Douala honesty:** non-France viewports emit `OPEN_DATA_NO_PARCEL_SOURCE`; no fabricated cadastral parcels; Overpass buildings still load worldwide; static 15-feature Yaoundé sample used only when OSM is empty/unavailable inside `11.48,3.83–11.52,3.86`; drawn parcels in `demo-open` are stored only in browser localStorage as `ILLUSTRATIVE PARCEL — NOT OFFICIAL CADASTRE` (`holder: illustrative:local`, `status: illustrative`, `cacheStatus: local`), never API/chain writes.
- **UI/story/isolation:** parcel tabs Zone/Assets/Rights/Parties/Evidence/History; building height provenance + parcel association; `OpenDataStoryEvent` shape-compatible with `DemoScenarioEvent` and mapped onto the existing nine stages only (no new RFC/protocol number or tenth stage); source-aware ActivityFeed/source-activity/history; direct `?mode=demo-open` from a persisted live session gates live effects behind `modeReady`; demo-open ML/API/chain polling disabled on atlas, `/parcels-map`, Welcome and ActivityFeed; attribution/licence surfaces in atlas, panels, snapshot manifest and 3DBAG controls/pick.
- **Production CORS/Referer fix:** first live Vercel browser check showed the canonical Overpass endpoint returning HTTP 406 on browser fetch because `Referrer-Policy` sent a cross-site `Referer`; open-data fetches now set `referrerPolicy: 'no-referrer'` (regression asserted in `sources.test.ts`), so production browser requests no longer send the rejected header. Live verification from the harness network still saw `overpass-api.de` tunnel failures and mirror 504s alternating (external network flakiness), and the adapter fell back to `overpass.private.coffee` / `maps.mail.ru` successfully; those failed-attempt network errors appear in the harness console but the app recovered and rendered 59 IGN parcels + 81 OSM buildings. No Terra API/manifest/claim/chain calls fired from `?mode=demo-open` even when arriving from persisted `live` state.
- **Committed and deployed:** code+docs committed `9a1a514` and `a8bb956` on `main`/`dev` (synced), Vercel production deployment `dpl_J9Enfr6PB3SzipHN9CyzacpGC2Zr` aliased to `https://terra-nu-five.vercel.app`; live browser check verified parcels/buildings, parcel tabs/evidence, 3DBAG Amsterdam load + attribution, outside-NL gating, production `/open-data/index.json` 200 with both artifact digests, and zero Terra API calls in demo-open. Render `/health` returned 200 (`database=up`, `osm_loaded=true`, durable storage, VRF configured, `zk_mode=disabled`).
- **Online-resource resilience + large `/parcels-map` canvas:** checked live IGN (200), 3DBAG tileset (200), Vercel `/open-data/index.json` (200), and Render `/health` (200); public Overpass canonical/mirrors can be overloaded or temporarily unreachable, so expanded the ordered Overpass fallback to canonical → `overpass.private.coffee` → `overpass.openstreetmap.fr` → `maps.vk.com` (all CORS-enabled, fallback tests updated). Enlarged `/parcels-map` map container/canvas from 420px (shrunk to ~380px) to `clamp(520px, 68vh, 760px)` with `flex: 0 0 auto` (measured **668 px** high at 1129×986; mobile `clamp(380px, 58vh, 560px)`). Focus-timing fix (`971240a`, deployed): `TerraGlobe` retries a requested focus while the lazy Cesium viewer initializes so direct `/parcels-map` links frame the loaded parcels/buildings rather than staying on the globe overview. Gates: tsc/eslint clean, vitest **493/493**, build:check PASS (entry 349.1 / initial **372.3** / Cesium 1019.1 / total **2114.2** KB gz). Vercel production `dpl_FjzEgT7b3g6t8WH7FBXw7nPjtMCn` live at `https://terra-nu-five.vercel.app`: production `/parcels-map?mode=demo-open` verified canvas **668 px** high, Paris parcels/buildings framed, IGN 200 + canonical Overpass 200, **zero Terra API calls**, zero console errors; `/` and `/open-data/index.json` 200; Render `/health` 200 (`database=up`, `osm_loaded=true`, durable storage, VRF configured, `zk_mode=disabled`).
- **Follow-up isolation + repo cleanup (`50fd054`, deployed):** `ParcelsMapPage` now parses `?mode=` with the same `modeReady` layout-effect gate as `GlobePage`, so direct `/parcels-map?mode=demo-open` (or `?mode=demo`) from persisted live state never fires live API calls before applying mode; browser-verified locally and in production (`/parcels-map?mode=demo-open` from persisted live made zero Terra API/manifest/claim calls, loaded 200 IGN parcels + OSM buildings via fallback, and showed external-observation attribution). Restored tracked `terra-web/.npmrc` and `terra-web/pnpm-lock.yaml` (required by CI/Pages/Vercel `pnpm install --frozen-lockfile`) and removed the stray untracked `terra-web/vercel.json`. Final gates: tsc/eslint clean, vitest **493/493**, build:check PASS (entry 349.1, initial **372.3** / 375, Cesium 1019.1, total **2114.1** / 2120 KB gz). Vercel production deployment `dpl_DvYRXKcQBoxuTYLcFEQMGkXh1was` aliased to `https://terra-nu-five.vercel.app`; `/` and `/open-data/index.json` returned 200 and Render `/health` stayed 200 (`database=up`, `osm_loaded=true`, durable storage, VRF configured, `zk_mode=disabled`).
- **Gates (local 2026-12-28):** `tsc -b --noEmit` + `eslint .` clean; vitest **493/493** (63 files, incl. new cache/snapshot/engine/bagTiles/localIllustrative/isolation/protocolStages suites and updated source/adapter tests); `build:check` PASS (entry **349.1 KB gz** / budget 350, initial **372.2 KB gz** / 375, lazy Cesium **1019.1 KB gz** / 1200, total **2114.0 KB gz** / 2120; no JS bundle budget raised in this pass, R-012). Browser-verified locally: direct demo-open from persisted live made only IGN/Overpass calls (zero API/manifest/activity/claim calls, zero console errors); parcel tabs/evidence, building association/height provenance, 3D Tiles toggle + outside-NL gate + Amsterdam load/pick, Yaoundé no-parcel-source path, local illustrative drawing, `/parcels-map` demo-open, and source activity/history. Docs: `docs/geospatial-data.md` §7, `sprints/100-open-data-demo-integration.md`. Honest boundaries: no official Cameroon cadastre adapter, Paris-only bundled snapshot, in-memory cache only, 3DBAG pinned NL showcase only, no live-cluster verification.
- **Related commits:** `c5701f3` introduced the base open-data mode; this pass completes the brief's adapters/fallback/cache/3DBAG/UI/isolation/tests/docs.

## 2026-12-27 — Reconstruction Architecture Amendment, signed-request replay fix, operational probes

- **Docs amended in place (no new RFC):** RFC-015 preserves its number/ownership and gains evidence support map with region provenance/uncertainty and explicit `unknown`, canonical measurement vs presentation-only assets (COLMAP specified-only; splats/NeRF/LOD cannot inherit validation), `human_authored`/`manually_corrected`, three distinct digests (source artifact / canonical geometry / processing manifest), content-addressed package identity with UUID alias, CAD/BIM ingestion with conversion loss/design-only/scoped change sets/stale-base conflicts, tolerance profiles/validation-state predicates, capture tasking, adversarial validation, conflict versioning; RFC-013/014/005/007/016/016-phase3/017/018 + Book Chapters 10/11 carry cross-references without duplicating privacy/economics/dispute ownership. Implementation status distinctions recorded (implemented locally vs partial vs specified-only vs not built).
- **Geo-engine + API:** new `geo-engine/src/{cad_bim,compute_market,tolerance,capture_tasking,adversarial}.rs` and extensions to `component_package.rs`, `reconstruct.rs`, `lib.rs`; SDK capabilities `tolerance-profiles`, `capture-tasking`, `adversarial-validation`. Migration `0083_reconstruction_amendment.sql`; `api/src/routes/reconstruction_amendment.rs` mounted under `/api/v1/reconstruction` (CAD/BIM, change sets/conflicts, compute market, capture tasking); `components.rs` persists amendment fields, computes server-side `package_digest` (excludes verifier-side `accuracy_input` and mutable `validation_state`), resolves component_id/UUID/64-hex lookup, redacts private payloads, accepts signed validation-state updates. Compute-market privacy filter fail-closed (empty `privacy_classes` supports `public` only), eligibility enforces `output_profile` + `min_quality` with no silent quality lowering.
- **Frontend:** `terra-web/src/lib/reconstructionAmendment.ts` + 16 tests; lazy `/reconstruction` workspace (`ReconstructionAmendmentPage.tsx`), nav link and en/fr/ru/zh locale keys; bundle total ceiling 2090→**2120 KB gz** (R-012 rationale recorded).
- **Signed document 401 fixed locally:** global privacy middleware verified signed requests and consumed the replay cache slot, so route handlers rejected valid Ed25519/PQ signatures as replays. Middleware now uses stateless verification while handlers remain the sole replay gate; regression tests added (`auth::tests::stateless_verification_preserves_replay_slot_for_handler`, `tests::privacy_middleware_does_not_consume_signed_request_replay_slot`). Not yet deployed.
- **Gates (local 2026-12-27):** API **412/412** against fresh Postgres `terra_ci_test` with sqlx migrations `0001`–`0083` (all amendment/wallet-auth/storage DB tests executing); storage tests **12/12** after S3 fixes; geo **106 passed + 1 ignored**; `cargo fmt --all --check` + `cargo clippy -p terra-api --all-targets -- -D warnings` clean; frontend `tsc -b --noEmit` + `eslint .` clean, vitest **415/415** (54 files), build + `check-bundle` PASS (entry 345.8 / initial 368.4 / Cesium 1023.8 / total **2100.1 KB gz**, budget 2120). Committed and pushed to `main`/`dev` at `e083608` (CI all 8 jobs green) and deployed Vercel production (`dpl_NtrNFVxwjQk51Un8tYEbMEmy4kDd`); `/reconstruction` browser-verified live (0 console errors after Render routes deployed).
- **Live E2E sweep + wallet auth fixes (2026-12-27):** while exercising the hosted API, found and fixed real wallet-signed path failures: `e6ac7a5` makes `POST /api/v1/evidence/upload` accept wallet or authority/PQ signatures (recording `uploaded_by` only when the wallet signature itself verifies; spoofed `x-wallet` with authority signature is not attributed), and makes component submissions/validation-state updates and all `/api/v1/reconstruction/*` actions accept the connected-wallet signature while retaining authority/PQ. `9a39aab` requires a verified signature for capture-session creation/job lease (previously capture-session creation accepted an unverified syntactically valid SignedRequest) and fixes `scripts/devnet-smoke-test.sh` to find Vercel root `/assets/` bundles. Added regression tests (`upload_route_accepts_wallet_signature_and_does_not_misattribute_authority`, `wallet_signed_component_submission_is_accepted`, `wallet_signed_amendment_request_is_accepted`; full API **412/412**). Live E2E script passed **46 assertions** against Render `e6ac7a5` (health/OSM/durable storage/VRF, buildings+route, wallet multipart evidence upload→file SHA-256 readback→verification, CAD/BIM design-only submission→digest alias lookup→illegal validation rejection→scoped change set→stale-base conflict list/resolve, capture tasking, compute offer/task/select/quote/receipt/over-budget reject/dedup/incremental, wallet-signed amendment offer) and all smoke rows/S3 objects were cleaned up. Hosted smoke now **14 PASS / 0 FAIL / 0 SKIP** (1 warn localhost literals).
- **Online provisioning + live bug fixes (2026-12-27):** Render service `terra` auto-deploys `main`; hosted Supabase was at **0083** (Render startup migrations; 119 public tables). Bundled `terra-core/data/liechtenstein-latest.osm.pbf` in git (`34905d1`, `.gitignore` exception) so hosted `/health` now reports `osm_loaded:true`, `/api/v1/geo/buildings` and `/api/v1/geo/route` return 200. Live signed `POST /api/v1/evidence/storage/probe` initially returned 500 and exposed real S3 defects fixed in `8ba592c` (return bare object keys; normalize legacy endpoint-prefixed refs on read/delete) and `803cf48` (sort SignedHeaders and send/sign `x-amz-content-sha256` on GET/DELETE), with unit regressions. After Render auto-deploy of `803cf48`: storage probe 200 `{ok:true,cleanup_ok:true}`, signed document queue 200 (exact replay 401), signed compute-offer POST 201 + GET 200 (smoke row deleted), `/reconstruction` browser check 0 console errors, `verify-production-provisioning.sh` **3 pass / 0 fail** (warn `zk_mode=disabled`), `devnet-smoke-test.sh` **14 pass / 0 fail / 0 skip** (1 warn localhost literals after script fix). Render env matches supplied values except `TERRA_ZK_MODE=production` intentionally left `disabled` because `ZkRuntime::from_env` requires `TERRA_ZK_VERIFYING_KEY_PATH` and the Q-009 ceremony has not been run; supplied deploy/VRF keypairs match configured pubkeys.
- **Operational boundaries (honest):** Render service is `plan=free` (sleeps when idle; always-on worker/uptime monitor still open); Q-006 dry-run still blocked by pinned slash-model mismatch (5/7 scenarios; on-chain 5/20/35/60/100% vs RFC-005 10/100%; cumulative Δ 19,050,000,000 lamports) and missing pinned validator signer keypairs; COLMAP adapter specified-only; production IFC/Revit/DWG parser, production marketplace, live-cluster verification, live Phantom E2E, passkey pilot, authority funding split, and Q-009 ceremony remain outstanding.

## 2026-12-26 — TDUN identity labs, signed document intake/validator UI, queue route, honest state reconciliation

- **Frontend identity labs wired (`TDUNPage.tsx`):** `FederationLab.tsx` (replaceable issuer domains, authorized-attribute disclosure, status/revocation controls, offline status snapshot sync, publish to browser-local attestation store), `RecoveryLab.tsx` (3-of-5 Shamir `recoverSecret`, incl. below-threshold failure), `ReenrollmentLab.tsx` (async total-loss re-enrollment showing fresh nullifier / `recoveredSameIdentity: false`), `UndocumentedLab.tsx` (A0→A1→A2 with unconditional A0 / `protocolExcluded: false`). All are labeled browser-only reference labs with no API/chain transaction.
- **Verification/intake/validator pages replaced with live signed flows:** `TDUNVerificationPage.tsx` verifies real Ed25519 signature/digest/validity/issuer status/revocation via `verifyPublicAttestationRecord`, fails closed on missing record and never displays raw attribute values; `DocumentVerificationPage.tsx` calls signed `uploadDocument`/`getDocument`/`processDocument`/`confirmDocument`/`rejectDocument` and handles explicit `503` fail-closed quarantine, `403` distinct-validator, `404`, `409`, `401`; `ValidatorDashboardPage.tsx` loads the real signed queue and performs confirm/reject with honest loading/empty/error states; `AccuracyDisclosurePanel` and `EvidenceAccessPolicyPanel` added. `lib/documents.ts` + `lib/publicAttestation.ts` (browser-local `localStorage` reference store, not an on-chain registry) with tests.
- **Backend queue route:** `GET /api/v1/documents/queue` (signed) lists processed, unexpired requests with keyed commitments/metadata only — no raw bytes, storage refs, wrapped keys, raw actors or OCR values. DB-gated test `queue_lists_only_processed_requests_without_raw_values` (skips without `DATABASE_URL`, like the other document DB tests). Default processor remains fail-closed `UnavailableDocumentProcessor` (503).
- **Migrations:** repo now contains `0081_asset_ownership` and `0082_document_intake_and_accuracy`; hosted Supabase is at **0082** (82/82 successful, both hosted-applied on 2026-12-26). Vercel production live with new UI; Render API live at `https://terra-gscx.onrender.com` (`/health` 200, document routes 401 for unsigned requests). Fix: set `TERRA_ZK_MODE=disabled`.
- **Gates (local 2026-12-26):** frontend vitest **399/399** (53 files), `tsc -b --noEmit` clean, `eslint .` clean, `build:check` PASS (entry 343.1 KB gz / initial 364.7 KB gz / lazy Cesium 1025.0 KB gz / total **2079.5 KB gz**; total ceiling raised 2060→**2090**, R-012); Rust `cargo fmt --all -- --check` clean, `cargo clippy -p terra-api --all-targets -- -D warnings` clean, `cargo test -p terra-api -p terra-geo` → API **401 passed** (DB-gated tests skipped without `DATABASE_URL`), geo **62 passed + 1 ignored + 1 integration passed**.
- **Cleanup:** removed generated build artifacts accidentally committed in `cec4c23` (root `pnpm-lock.yaml`/`pnpm-workspace.yaml` contradicting the deliberate removal in `302378a`, `terra-core/pnpm-lock.yaml`, generated `terra-core/tests/*.js`, `terra-core/tsconfig.tsbuildinfo`) and ignored them.
- **Honest gaps:** new migrations/queue/UI not yet hosted-deployed or CI-verified; document processor fail-closed (no NFC SDK/CDR/malware sandbox); browser-local attestation store is a reference demo only; no production uniqueness claim.

## 2026-12-25 — Replaceable issuer interface, honest identity claim, reconstruction accuracy discipline & evidence access

- **Identity honesty + replaceable issuer interface:** amended RFC-006 to state Terra provides persistent identity and increasingly strong personhood assurance — not mathematically perfect one-human-one-identity; government documents are never mandatory for A0. Added replaceable issuer contract reference `terra-web/src/lib/issuer.ts` (+ `issuer.test.ts`): evidence types document/passport/institutional/community, multi-domain `IssuerRegistry`, signed attestations, tamper/unknown/expired/scope/assurance/capability mismatch rejection, authorized-only attribute disclosure and no issuer wallet/identity-authority fields. ICAO NFC is now an optional `createIcaoIssuerCapability` adapter; OCR extracts (never decides personhood); biometrics stay out of the uniqueness preimage; no centralized biometric DB; local passkeys default.
- **Reconstruction accuracy discipline + pipeline/protections/access:** amended RFC-013 §2.1, RFC-015 §4.1 and Chapter 11 §11.8 with the evidence-to-asset pipeline, separate relative/absolute accuracy, resolution and uncertainty, GSD-alone-is-not-accuracy, uncontrolled phone never cm-grade, fixed-GCP-count insufficient (distribution + independent holdout checkpoints), verifier-side reference thresholds not protocol guarantees, five essential protections (Sybil resistance, provenance, privacy, QA, dispute resolution), and access to originals depending on consent/sensitivity/legitimate purpose. Added reference policy module `terra-web/src/lib/reconstructionAccuracy.ts` (+ 7 tests) — not yet wired into API/validator.
- **Verification:** targeted run `issuer.test.ts reconstructionAccuracy.test.ts icao.test.ts undocumented.test.ts tdun.test.ts assurance.test.ts evidenceAccess.test.ts reconstruction.test.ts offlineBundle.test.ts` → **54/54 passed** (8 files); Rust `document_intake` **7/7** and document route tests **7/7** pass (DB-backed route tests compile and skip without `DATABASE_URL`); `tsc -b --noEmit` and targeted eslint clean; full frontend suite **391/392** with one pre-existing unrelated `pilotFixture.test.ts` hash mismatch (`348d7b9a` vs `f45efbdb`); full `eslint .` has two pre-existing errors in unmodified `demoData.ts`/`AllAssetsPage.tsx`.
- **Follow-up hardening (same day):** issuer operational status (compromised/suspended/revoked fail closed), canonical-digest attestation revocation and offline-syncable issuer status snapshots (`issuer.ts`); total-loss re-enrollment `re-binding` path and 3-of-5 guardian share recovery with nullifier equality (`icao.ts`/`tdun.ts`); evidence-access policy (`evidenceAccess.ts`: anonymous public participation never reads originals, defaults to Tier 0, originals need consent + legitimate purpose); wired document-intake routes + reconstruction client and replaced the four TDUN/document/demo pages with honest interactive flows.
- **Book trail:** ADR-033 appended, `AGENT_GUIDE.md` permanent rules extended, `sprints/099-issuer-interface-and-reconstruction-accuracy.md` added; sprint 098 status corrected to implemented locally (uncommitted) with link to 099.

## 2026-12-25 — ICAO NFC issuer domain, undocumented A0–A2 path, folded ID-document intake, pilot/demo plan

- **RFC-006 amended in place:** added ICAO NFC issuer domain (§1.B.6): open circuit reuse (ZKPassport/Rarimo), Terra-pinned CSCA list, mandatory Passive Authentication, preferred Active Authentication with explicit `not_aa_verified` fallback (failed AA rejected, policy may require AA), strict fresh DG2 face-match at issuer, holder secret `K` from chip secret + holder randomness (≥16 bytes each), domain-separated SOD document dedup key (never published raw on-chain), honest `residualSybilMultiplier`, and native/hybrid `IcaoNfcBridge` over iOS/Android/HarmonyOS Next/web shells. Added undocumented A0–A2 path (A0 unconditional; A1 independent community roots; A2 birth-cert OCR confirmed by validator + physical-evidence validator quorum; verifier thresholds; protocol never bans). Folded RFC-017 secure ID-document intake requirements into RFC-006 (RFC-017 remains unused; `api/src/intake.rs` partial). Added total-loss re-enrollment (issuer DG2 face-match under new secret; not same-nullifier recovery), threat model/acceptance-test/pilot phasing updates.
- **Reference code + tests:** `terra-web/src/lib/tdun.ts` adds `deriveHolderSecret`, `tdunUniquenessInput`, `scopedNullifier`, `documentDedupKey`, `residualSybilMultiplier`; new `icao.ts` + `icao.test.ts` (13 tests) and `undocumented.ts` + `undocumented.test.ts` (5 tests). Targeted run 26/26 passed; targeted `tsc`/`eslint` clean. Full frontend suite 363/364 with one pre-existing unrelated `pilotFixture.test.ts` hash failure; full eslint reports two pre-existing errors in `demoData.ts`/`AllAssetsPage.tsx`. No on-chain/IDL/API/schema changes; no real NFC SDK, production CSCA list or threshold pilot claimed.
- **ADR-032** appended; `AGENT_GUIDE.md` permanent rules updated; demo/pilot plan in `sprints/098-icao-nfc-issuer-undocumented-intake.md`.

## 2026-12-23 — Hosted DB 0080, Filebase S3/IPFS public evidence upload, devnet claims E2E, /buildings page

- **Hosted DB:** verified Supabase `qgtstweelyankeqftepx` at **80/80** migrations (max version `0080`) with tables for wallet bindings, institutional PQ rotation, member PQ rotation and `signed_manifests_pq`; no pending hosted migrations remain. Updated README/runbook/smoke status from 0071 to 0080.
- **Production evidence storage:** provisioned private Filebase bucket `terra-evidence` (`https://s3.filebase.com`) using `scripts/provision-evidence-storage.sh`; canary write/read/delete passed and public IPFS CID fetch verified. `api/src/storage.rs` treats Filebase S3 as `s3-ipfs` with 2 durable paths (S3 + IPFS pin) so production guard passes without a separate Kubo endpoint; `storage::tests` 10/10 (added Filebase test). Added Rust API OSM fallback to bundled `terra-core/data/liechtenstein-latest.osm.pbf` when `OSM_PBF_PATH` is unset.
- **Live public IPFS upload:** added `api/evidence-upload.ts` (JSON base64 → Filebase S3 SigV4 PUT → `ipfs://<cid>` + `https://ipfs.filebase.io/ipfs/<cid>`), updated `terra-web/src/lib/evidenceUpload.ts` generic adapter to send JSON base64, set Vercel production env `S3_*`, `IPFS_GATEWAY_URL`, `VITE_IPFS_GATEWAY`, `VITE_EVIDENCE_UPLOAD_URL=/api/evidence-upload`, deployed `vercel deploy --prod`. Live probe returned CID `QmRNCUsVjDBAgHqSmcX628Lxqgm41FeSgABD3nmjuK5W1L` with matching SHA-256 and gateway fetch.
- **Devnet claims E2E (public IPFS):** ran `scripts/claims-e2e.sh` with `EVIDENCE_UPLOAD_URL=https://terra-nu-five.vercel.app/api/evidence-upload`; PASS on devnet claim `y97veQzSm11X8wwzEjeJv7q1hhuhVuaXE5av3vDbL9R` (owner `5MEaL9…`, validators `G8V4Cw…` / `HFFjFV…`): real claim create → evidence anchored with `ipfs://QmPmnbCP…` → owner self-review rejected → 2 independent approvals → VERIFIED. Live public `/parcel/y97ve…` shows 2/2 VERIFIED, IPFS badge, and browser hash re-check `Hash matches the fetched artifact.`
- **Buildings page:** replaced `/buildings` stub with a real building hub/detail page (`terra-web/src/pages/BuildingPublicPage.tsx`): fetch `/geo/buildings` in Live mode, explicit bundled Yaoundé pilot fallback when live OSM is unavailable, search, footprint SVG preview, area/height/roof/material metrics and provenance footnotes; `/building/:osm_id` detail view links back to atlas.
- **Messaging honesty:** Claims Board now states the 2-approval `ClaimReview` quorum is the lightweight permissionless path while staked/reputation/anti-collusion routing (`routing.rs`, `staking.rs`) is the separate higher-assurance path for the vGIS PoC; footer records devnet beta, soak running, capped beta, no token, no privacy claims (`BETA_PRIVACY_CLAIMS=false`); local preview label kept explicit.
- **Q-006 dry-run status (not marked executed):** pinned registry has 4 peer-consensus validators with no validator keypairs available locally, so `deposit_stake` cannot be signed on the soak baseline; on-chain `verify_and_slash` enforces a 24 h review period (schedule row assumed same-day) and the deployed pattern tier is 5%/20%/35%/60%/100% vs the ratified 10%/100%. Recorded as blockers/founder decision in `MAINNET_SOAK_LOG.md` rather than falsifying SCHEDULED rows.

## 2026-12-23 — Production storage hardening, ZK ceremony tooling, reconstruction engine, visualization verification

- **Evidence storage / provisioning (Q-032):** `api/src/storage.rs` fixed Hybrid selection (IPFS+S3 was unreachable because IPFS returned early), unified content-addressed refs for Hybrid writes/fallback reads, added `StorageStatus` (`backend`/`replicas`/`durable`), `StorageBackend::probe()` round-trip self-check, and a fail-closed production guard (`TERRA_ENV`/`VERCEL_ENV`/`NODE_ENV=production` or `RENDER=true` rejects local disk and single-replica backends). `/health` now reports `storage`, `vrf_oracle_configured`, `zk_mode`; `GET /api/v1/evidence/storage` and authority-signed `POST /api/v1/evidence/storage/probe` added; Vercel `/api/health` surfaces render storage/OSM/VRF/ZK state. Added `scripts/provision-evidence-storage.sh` (private bucket, canary round-trip, IPFS check, env export) and `scripts/verify-production-provisioning.sh`. Tests: `storage::tests` 9/9 (Hybrid, production fail-closed, probe).
- **ZK ceremony (Q-009):** added `rerandomize_delta`, `save_proving_key`/`save_verifying_key`, `sample_ceremony_scalar` (`zk-membership/src/lib.rs`) and native binary `zk-membership/src/bin/ceremony.rs` (`init`/`contribute`/`verify`/`finalize`, SHA-256 chained transcript, key consistency + 576-byte VK frame hash verification, VK hash/frame output to pin via `update_verification_key_hash`). Added `scripts/zk-ceremony-arkworks.sh` and `scripts/zk-stress-test.sh` (Makefile `zk-ceremony`, `zk-stress`). Test `ceremony_tests::delta_rerandomization_keeps_crs_provable_and_verifiable` proves the updated CRS still proves/verifies and old proofs no longer verify. Trust boundary: `init` is single-party (alpha/beta/gamma/t known to coordinator), so delta contributions alone do not make the setup production-trustless; a full distributed phase-2 ceremony (or constraint-equivalent circom port), independent contributors, published transcript, entropy destruction and on-chain VK pin remain required and are not claimed complete.
- **Automated reconstruction engine:** new `terra-geo::reconstruct` module: deterministic capture-point convex hull intersected with parcel footprint (or footprint fallback) → 3D `GeometryCollection` (shell + roof) with mandatory `terra-geom` metadata → canonical digest → RFC-015 `ComponentPackage` validated with `validate_with_geometry` (method label, bounding volume, provenance/confidence, resource config). 4 unit tests. Wired into `POST /api/v1/reconstruction/jobs/{id}/complete` so drafts now carry metadata + 3D extrusion and pass canonical digest verification (previously raw `ST_AsGeoJSON` lacked required metadata).
- **Distributed visualization verification:** new `geo-engine/tests/reconstruction_visualization_e2e.rs` exercises reconstruction → content-addressed package → signed manifest (sign/verify/round-trip/tamper reject) → quadtree covering cells round-trip. Docs updated: `README.md`, `docs/deployment-runbook.md`, `OPEN_QUESTIONS.md` Q-009/Q-032.

## 2026-12-22 — CI: Pages workflow deploys from main only, no cancelled duplicate check runs

- **Why:** pushing the same commit to both `dev` and `main` triggered two concurrent `Deploy frontend to GitHub Pages` runs; `concurrency.cancel-in-progress: true` cancelled one of them, leaving cancelled (non-green) `Build terra-web` / `Deploy` check runs on the commit even though the active CI run and Pages deployment passed.
- **Change (`.github/workflows/deploy-pages.yml`):** `push` trigger restricted to `main` (plus `workflow_dispatch`), and `concurrency.cancel-in-progress` set to `false` so queued Pages deploys complete instead of cancelling each other. `dev` updates still deploy when synced to `main`, which is the repo's production branch.
- **Note:** GitHub's check-suites view also shows a long-lived empty `Render` check suite (`status: queued`, 0 check runs) on every commit from the Render GitHub App integration; it is not a required check and cannot be changed from this repo. Uninstall or reconfigure the Render GitHub App in GitHub/Render settings to remove it.

## 2026-12-22 — UI fixes: parcel overview clipping, full-bleed scene narration strip, animated validator network

- **Parcel public page (`terra-web/src/styles/parcel.css`):** removed the fixed `height: 100%; overflow: hidden` dashboard shell and inner scroll containers (`.parcelx-body`, `.parcelx-overview`, `.parcelx-overview-body`, `.parcelx-side`). The page now uses the shared `.nx-page` vertical scroll with natural panel heights, so all scorecard rows/side panels are reachable at every viewport width (measured at 968 px: overview `scrollHeight == clientHeight`, page scrolls to the final panel). Responsive ≤1180 rules simplified; print rules unchanged.
- **Scene narration bar (`terra-web/src/index.css`, `terra-web/src/styles/demo.css`):** `.dm-narrbar--scene` is now a full-bleed strip flush between the panel head and map (margin 0, square corners, tinted gradient, accent underline, icon badge, stacked title/caption with step and kind pills) instead of an inset rounded box floating beside the map.
- **Validator network (`terra-web/src/components/demo/ProtocolViz.tsx`, `terra-web/src/index.css`):** rebuilt `.dm-net` as a responsive 400×200 SVG network scene with background grid + stage glow, pulsing hub rings, curved Bezier links, animated flow dashes and travelling packet dots while checking, dashed queued links/nodes, pop-in green check badges on attestation, live `Consensus n/m` header badge, and `prefers-reduced-motion` fallbacks (animations off, packets hidden). Stage colors follow the active protocol stage.
- **Checks:** `tsc -b` and `eslint .` clean; vitest **346/346** (45 files); `build:check` PASS (initial 349.8 KB gz, total 2011.6 KB gz / 2050). Browser-verified locally at 968 px: parcel page scrolls through all content with no clipped inner scroll; demo `?scenario=verification&stage=5` narration bar spans the panel width (`margin: 0`, width 593 = map width); network renders attested state (3/3 check badges) and checking state (flowing link, packet dot, 0/3) with zero console errors.

## 2026-12-22 — Vercel production deployment live: project config, SPA rewrites, self-consistent prerender origin

- **Why:** the linked Vercel project `ej-816d/terra` had never produced a valid deployment (no deployments existed). Local repo is 34 GB because of `terra-core/target`; running the CLI from the repo root hung at "Uploading…", and deploying from `terra-web` created a separate project that failed `tsc -b` because the standalone upload lacked `server/demoScenarios.ts` imported by `src/lib/serverScenarioParity.test.ts`.
- **Project `ej-816d/terra` settings:** Root Directory repo root `.`; Framework Vite; Node 22.x; install `npx --yes pnpm@10.28.0 --dir terra-web install --frozen-lockfile`; build `npm --prefix terra-web run build`; output `terra-web/dist`; env `VITE_API_BASE=https://terra-gscx.onrender.com/api/v1` and `VITE_TERRA_RPC_URL=https://api.devnet.solana.com` (Production + Preview). (Explicit pnpm 10.28.0 is required because root `bun.lock` makes Vercel's default pnpm reject the v9 lockfile.)
- **Root deploy config:** `.vercelignore` excludes `terra-core/` (Rust build cache), `docs/`, fixtures, `node_modules`, `terra-web/dist`, generated `public/cesium`, `.git` and `.env*.local` from the upload (upload now ~5 s cached); `vercel.json` adds the SPA rewrite to `/index.html` for app routes (excluding `/assets`, `/cesium`, `/icons`, `/models`, `/terrain`, `/pilot`, `/network-*`, `/countries.geojson`, `/continents*`, manifest, `sw.js`) plus immutable caching for hashed assets and 1 h SWR for GeoJSON/network data, and `nosniff` / referrer-policy headers.
- **Prerender origin (`scripts/prerender-shares.mjs`):** `renderShareCard` now accepts an explicit `link` and `prerenderShares` uses the deployment's own origin when `VERCEL=1` (`VERCEL_PROJECT_PRODUCTION_URL` for production, `VERCEL_URL` for previews; explicit `TERRA_SITE_URL`/`TERRA_PUBLIC_URL` still wins), so the pilot page canonical/OG/card links match the host. GitHub Pages builds are unchanged. `vitest.config.ts` now includes `scripts/**/*.test.mjs` (previously not run in CI).
- **Verified production:** <https://terra-nu-five.vercel.app/> — `/`, `/network`, `/atlas`, `/parcel/<address>/` → 200 `text/html`; `/countries.geojson`, `/network-jurisdictions.json`, `/network-countries-hr/NG.json`, `/network-subjurisdictions/NG.json` → 200 `application/json`/`geo+json`; pilot `/parcel/<address>/card.png` → 200 `image/png` (60,908 B) with canonical/OG pointing at the Vercel origin; missing `/assets/*.js` → 404; security/cache headers as configured. Browser: `/network` renders 318 country paths, 11 markers and 12 loaded tiles in Demo mode with zero console errors and zero failed requests; pilot parcel page shows the Vercel **Parcel card link** row and static card actions with zero console errors; bundled constants carry `https://terra-gscx.onrender.com/api/v1` and `api.devnet.solana.com`.
- **Checks:** `tsc -b` and eslint clean; vitest **346/346** (45 files; includes 11 `prerender-shares.test.mjs` tests incl. new link + Vercel origin cases); `build:check` PASS total 2011.2 KB gz / 2050; CI `16607ee` frontend type-check + tests, API, secret scan green (on-chain/localnet pending at time of writing). `vercel git connect` rejected by the GitHub integration, so deploys remain CLI-driven (`vercel deploy --prod --yes` from repo root); an accidental `terra-web` project created during diagnosis still exists and was not deleted without confirmation.

## 2026-12-22 — Parcel card redesign: debit-card style with Terra logo, land geometry, key stats and public record link

- **Card face (`terra-web/src/lib/proofSnapshot.ts`):** rebuilt `drawProofCard` as a rounded 1200×630 debit-card style card on a dark-green premium face: Terra cube logo + `terra.` wordmark, chip + contactless marks, grouped claim-address number, six stat tiles (QUORUM with bar, EVIDENCE, ACCURACY, AREA, PERIMETER, NETWORK), always-present **LAND GEOMETRY** window (captured frame or vector parcel polygon with grid/vertices/centroid; explicit "geometry preview not available" state if neither), geometry hash + "display geometry · not survey-grade", full **public record link** (responsive font shrink to fit), captured timestamp and disclosure watermark. Added `areaM2`/`perimeterM`/`geometryHash` model fields (`formatAreaM2`, `formatPerimeterM`); `proofCardText` carries them.
- **No "Superseded version" wording:** `VERIFICATION_STATE_COLORS.superseded.label` is now **Historical record** (card and UI), and the card labels it "HISTORICAL GEOMETRY"; no prominence for superseded version.
- **Demo + regular mode:** `ParcelPublicPage.tsx` resolves `cardRing` from `DEMO_PARCELS` in Demo mode and optionally from `api.listParcels()` matching `onchain_id`/claim address in Live mode, computes geodesic area/perimeter, passes geometry hash, and names the pilot claim `Soa Pilot Parcel` in Demo; card link/download rows unchanged.
- **Static pilot card (`scripts/prerender-shares.mjs`):** `renderShareCard` redrawn in the same debit-card style (Terra cube logo, chip/contactless, grouped address, stat tiles AREA/PERIMETER/VERTICES/NETWORK/RECORD/SOURCE, LAND GEOMETRY panel, geometry hash, full public link, captured date from manifest, watermark); still pure Node, deterministic, 1200×630, ~61 KB.
- **Verification:** `tsc -b`, eslint clean; vitest **329/329** (43 files; `proofSnapshot.test.ts` 8 tests incl. area/perimeter formatting, "Historical record" label, frame/vector/empty geometry states); build:check PASS (entry 331.3 KB gz, initial 349.8 KB gz, Cesium 1004.3 KB gz, total 2011.2 KB gz / 2050); browser-verified card preview shows logo, parcel name, grouped ID, stats (850.7 m² / 118 m), geometry polygon, public link, "Historical record" state, 0 console errors; static `dist/parcel/…/card.png` rendered and inspected. CI/Pages pending push.

## 2026-12-22 — Public parcel page: visible parcel card link + direct PNG download

- Added a visible **Parcel card link** row (canonical `/parcel/<address>/` URL, read-only/copyable) in the public parcel header, the Land card sidebar panel and the preview modal, with **Copy link** and direct **Download card PNG** buttons (client-side 1200×630 card; no need to open the preview modal first). Header also keeps Proof PNG / Share / Print; preview footer keeps Download PNG / Share card / Print.
- Card model/share now embed the canonical public parcel URL (`window.location.origin + BASE_URL + parcel/<address>/`) instead of the raw current URL.
- When a prerendered static OG card exists for the parcel (HEAD check for `image/*`, e.g. pilot `/parcel/<address>/card.png`), shows **Open card page**, **Card image** and **Static card PNG** direct links/downloads alongside client-generated download.
- Verification: `tsc -b`, `eslint src/pages/ParcelPublicPage.tsx` clean; vitest **328/328** (43 files); browser verified local public parcel page: 3 card-link rows with canonical URL, Download card PNG produced a 321 KB PNG (`terra-proof-…png`) and status "Land card downloaded (PNG).", zero console errors. CI/Pages pending push.

## 2026-12-22 — /network frontend: all-country admin-1, deep zoom, layer toggles, jurisdiction profiles and performance snapshots

- **All-country boundaries (Mongolia fixed):** replaced the single 8-country `network-subjurisdictions.json` (186 admin-1 features) with lazy per-country files `public/network-subjurisdictions/<code>.json` — 241 files covering 4,596 Natural Earth 1:10m admin-1 polygons (Mongolia now has its 22 aimags; simplified 0.005°, ~11.5 MB total on disk, one file fetched per selected country). Added 242 lazy 1:10m high-res country outlines `public/network-countries-hr/<code>.json` (0.001°, ~8.9 MB total) rendered as a detailed outline for the selected country; `countries.geojson` gains `iso3` (999 KB, `?v=4`).
- **Live high-detail boundaries:** when online, selecting a country also fetches geoBoundaries gbOpen ADM1 via `/api/current/gbOpen/{ISO3}/ADM1/` → `gjDownloadURL` (CORS, ODbL 1.0), normalized client-side (`normalizeGeoBoundariesAdm1`): preserves local codes/cities/profile overrides by `shapeISO`/name, appends illustrative communities, caches per session, and silently falls back to the bundled Natural Earth file offline/rate-limited. Sidebar shows boundary source.
- **Precision/zoom/dimension:** Leaflet `maxZoom` raised **9 → 19** (OSM tiles to z19), metric `L.control.scale` added (100 m scale verified at z17), sub-focus flies to maxZoom 12, and sidebar shows approximate geodesic area/perimeter for country and selected sub-jurisdiction (`geometryAreaKm2`, `geometryPerimeterKm`, `formatAreaKm2`, `formatDistanceKm`). Documented frankly that open borders are generalized cartographic outlines — no free dataset gives centimetre-accurate legal delimitation; cm precision in Terra applies to proposed/verified parcel geometry.
- **Full layer toggles:** `NetworkMapLayers` now toggles `Countries`, `Sub-jurisdictions`, `Communities`, `Validators`, `Cities`, `Task`, `Limits`, `Links`, `Activity`, `Institutions` (e.g. turning Validators off removes the 9 validator markers; Communities off removes community markers). Validator anchors use live point-in-polygon membership against loaded geometry and fall back to bundled `subJurisdictionCentroid` (added to `network-validators.json`) so markers stay in the right jurisdiction before a country file loads.
- **Jurisdiction profiles & per-scope statistics:** `network-jurisdictions.json` gained illustrative structured `profile` for all 8 demo countries (validation notice days, approvals/signatories, tenure/freehold/max lease, tax cadence, required documents, illegal-without-documents, note); sub-jurisdictions carry `profileOverride` (Lagos notice 7d + Lagos Governor/Surveyor-General + state land charge, FCT, Nairobi, illustrative communities). Sidebar merges parent → child profile for the selected scope and labels it **illustrative demo — not legal advice**. Added `Performance snapshot` tiles (validators, eligible, online, avg accuracy, avg reputation, tasks done, total stake) that recompute live when a country/sub-jurisdiction is selected. Validator list/matrix/dossier show live resolved jurisdiction name/code.
- **Eligibility matrix:** collapsible (Hide/Show matrix) with `All validators` / `Scope: {selected}` filter, empty-scope state and Jurisdiction column; retains dossier click.
- **Verification:** `tsc -b`, `eslint .` clean; vitest **328/328** (43 files; `networkGeo.test.ts` now 9 tests incl. point-in-polygon/centroid/area/perimeter, geoBoundaries normalization, 241 country files, Mongolia 22 states, NG 37 states + nested communities, profile presence); `build:check` PASS (entry 331.3 KB gz, initial 349.9 KB gz, Cesium 1004.3 KB gz, total 2008.2 KB gz / 2050). Browser-verified `localhost:3001/network` Demo: Mongolia search loads 22 provinces (bundled then geoBoundaries high-detail); Nigeria loads 37 states high-detail; Lagos selects 1 validator, 2 nested communities, 3,779 km² / 482 km, 7-day notice profile; Validators toggle removes markers; matrix scope filters 9 → 1; scale reaches 100 m at z17; zero console errors. CI/Pages evidence pending push.

## 2026-12-22 — /network map: real administrative boundaries, nested sub-jurisdictions and jurisdiction-only validator placement

- **Boundary accuracy:** replaced the 1:110m `countries.geojson` (~10.7k points; Nigeria had 58 points) with Natural Earth 1:50m `ne_50m_admin_0_countries.geojson` transformed to the existing `code/name/continent` schema — 242 features, ~53k points, 892 KB; ICJ-disputed entries such as Somaliland/N. Cyprus/Siachen keep unique `ADM0_A3` codes (`SOL`, `CYN`, `KAS`). Reproducible pipeline added at `terra-web/scripts/build-network-geo.mjs` (caches sources under `node_modules/.cache/terra-network-geo/`, Douglas-Peucker 0.02° ≈ 2.2 km, 3-decimal coordinates).
- **Nested jurisdictional levels:** new `terra-web/public/network-subjurisdictions.json` (275 KB): 186 admin-1 state/province polygons from Natural Earth 1:10m for every demo country (NG 37, ES 52, DE 16, GH 10, CM 10, KE 8, ID 33, PT 20), each carrying `code`, `countryCode`, `name`, `type`, `level`, `parentCode`, `centroid`, `bounds` and matched demo `cities`; plus 3 clearly-labelled illustrative community-level entries (`NG-LA-LEKKI`, `NG-LA-IKEJA`, `KE-110-KIBERA`, `level: "community"`, `illustrative: true`, no polygon) proving arbitrary `parentCode` nesting. `NetworkLeafletMap` renders admin-1 polygons for the selected country, highlights the selected sub-jurisdiction, renders community markers, and new `sub` focus flies to sub bounds/centroid; `NetworkPage` adds a searchable-by-country list of states with validator counts/nested counts, a selected-sub detail card (validators, nested communities, bounds, inherited-framework note), a `Sub-jurisdictions` layer toggle, and jurisdiction-scoped radar/health/validator list.
- **Validators by jurisdiction, not GPS:** build-time point-in-polygon maps every demo validator to a real admin-1 region (`subJurisdictionCode`/`subJurisdictionName` added to `network-validators.json`: Lagos NG-LA, Abuja NG-FC, Kano NG-KN, Douala CM-LT, Accra GH-AA, Madrid ES-M, Berlin DE-BE, Nairobi KE-110, Jakarta ID-JK). The map draws validator nodes at the jurisdiction centroid (spread on a small ring when several share one) — never at presence coordinates — and tooltips/table/dossier show the jurisdiction instead of city/GPS. Raw synthetic presence stays only for the geo eligibility simulator.
- **Docs:** `docs/geospatial-data.md` gains §3 recording sources, public-domain licence, build command, outputs, model, privacy placement and accuracy limits (visualization context — not survey/cadastral/legal-delimitation evidence).
- **Verification:** `terra-web/src/lib/networkGeo.test.ts` 6 tests (bounds + generated data integrity: 242 unique country codes, >30k points, >100 admin-1 states, communities nest under real states, all 9 validators map to matching admin-1); `tsc -b`, `eslint .`, vitest **325/325** (43 files), `build:check` PASS (entry 331.3 KB gz, initial 349.8 KB gz, Cesium 1004.3 KB gz, total 2004.8 KB gz / budget 2050). Local browser verified on `localhost:3001/network` Demo mode: 37 Nigerian states listed; Lagos selection filters to 1 validator and shows 2 nested communities; clicking a map state polygon selected Kebbi; clicking Ikeja community selected it and highlighted its marker; validator dossier shows `Nigeria · Lagos`; zero console errors. CI/Pages evidence pending push.

## 2026-12-21 — Q-037/Q-039/Q-006 founder decisions ratified: client custody + guardian shards, two-party member rotation, mainnet gate + Squads handoff

- **Q-037 — PQ decapsulation-key custody (ratified, implemented).** Default custody class is per-vault, client-held keys: the 96-byte `X25519MLKEM768` secret is generated/wrapped client-side with WebAuthn PRF → HKDF-SHA-256 (`terra.pq.x25519mlkem768.secret-encryption`) → AES-256-GCM plus a PBKDF2-SHA-256 (600k) recovery envelope; RFC-003 Shamir 3-of-5 guardian shards over GF(2^8) are each X25519-encrypted to a guardian public key with no plaintext shard reaching the API; rotation re-wraps to a new recipient public key and destroys old envelope+shards with zeroization, tombstone hash, and documented custodian sanitization. Added `terra-web/src/lib/pqCustody.ts` + 7 vitest tests (96-byte secret, PRF/recovery, guardian-shard E2E, API-boundary payload, rewrap/destruction, zeroization); extended API custody to accept only 1216-byte hybrid public keys (`algorithm_id = 8`, migration `0079`) and reject unknown/secret fields with boundary test `pq_custody_hybrid_public_key_only_boundary_rejects_secret_material`; documented default + deferred institutional HSM/offline tier in ADR-030 §10a. Advisory audit before high-value use remains non-gating.
- **Q-039 — Institutional member ML-DSA key rotation (ratified, implemented).** Two-party 72 h timelocked rotation: authority initiates `rotate_member_pq_key(member, old_key_hash, new_key_hash, algorithm_id, reason_code)` creating an append-only `MemberPqKeyRotation` PDA; member co-signs `consent_member_pq_rotation` with the new ML-DSA proof-of-possession digest; `apply_member_pq_rotation` enforces timelock+consent without closing the record; `cancel_member_pq_rotation` cancels pending; `suspend_member_pq_key`/`reinstate_member_pq_key` are immediate and non-terminal; `institutional_sign_checked` blocks suspended keys for new attestations while `verify_institutional_signature` keeps historical verification. Registration stays idempotent for identical bytes and conflicts on a different key. API adds consent/suspend/reinstate/history endpoints, 72 h timelock, append-only `institutional_pq_key_history`, archived-key historical verification, and `member_pq_key_rotations` chain mirror/audit (migration `0078`, identity_indexer parser/upsert, `/mirror/audit`); IDL/TS regenerated (48 instructions / 18 accounts / 43 events / 86 errors / 61 types). New BPF tests cover idempotent/conflict register, consent+72 h timelock+append-only record, and suspended-key block with historical verify; DB-backed API rotation test covers all endpoints/history.
- **Q-006 — Mainnet gate ratified 2026-12-21.** Signed decision text added to `GOVERNANCE.md` §4 and `OPEN_QUESTIONS.md`; opened dated pinned soak log `MAINNET_SOAK_LOG.md` (window 2026-12-21 → 2027-01-20) pinning devnet program IDs, ProgramData accounts, slots, and `.so` SHA-256s; scheduled real-clock RFC-005 slashing/appeal + 7-day unbonding dry-run inside the soak (10%/100% tiers reconfirmed); moved both devnet program upgrade authorities to a Squads v4 2-of-3 multisig with 72 h timelock (multisig `5ZpFgGu4xCnQVvjFSWfWzauXfcXqiCvurNUrCcyBnj1y`, vault `A8N9N3z8yBdd8cqGD9enJBZjXjPcT8CEYUrtcWFzUNt1`, published creation+authority txs) and updated `.well-known/security.txt`; recorded money-free gates (advisory post-code-complete/post-grant audit, disclosure program with deferred rewards, explicit capped-value beta parameters) and Q-009 production ZK ceremony as pre-privacy-claims only.
- **Commits/CI/Pages:** committed and pushed `cd781d6` + `ee2c3d0` on `main`; CI run `50902735651` for `ee2c3d0` completed **success across all six jobs**; Pages run `50900405095` for `cd781d6` succeeded and live HTML serves `assets/index-CN52gun5.js` (2026-12-21).
- **Verification:** identity BPF **41/41** (SBFv0 fixture; SBPFv3 build also compiles), API suite **373/373** (serial locally and CI after pq_custody list assertion made key-specific for parallel runs) against throwaway Postgres 16 migrations `0001`–`0079`, frontend tsc/eslint clean, vitest **319/319** (42 files), build:check PASS (entry 331.3 KB gz / initial 349.8 KB gz / Cesium 1004.3 KB gz / total 2003.1 KB gz; budget 2050), `cargo fmt --check` + targeted clippy clean. Hosted Supabase remains `0071`; devnet programs remain pinned at Sprint 087 / Rev. B baseline (local new code not deployed).

## 2026-12-21 — Q-037 PQ decapsulation-key custody API, Q-039 institutional PQ key rotation, Q-018 provider tests, migrations 0075–0077, main CI green @ 677049d, Render migration 35 fix

- **Q-037 — PQ decapsulation-key custody API** (`api/src/routes/pq_custody.rs`, migration `0077_pq_decapsulation_key_custody.sql`): `register_key` (active-key-per-owner uniqueness, 409 on conflict), `list_keys`, `get_key` (dynamic path param), `rotate_key` (deactivate old, activate new), `revoke_key`, and `audit_decrypt` (decapsulation-audit trail). Tests: `pq_custody_register_list_get_rotate_revoke_decrypt` (register/list/get/rotate/revoke/decrypt round trip + idempotent re-register), `pq_custody_rejects_unauthorized` (auth boundary). Local runs **369/369** across three clean passes; CI Conflict assertion fixed by data-cleanup + unique key_ids per run; clippy warning (`let row:` → `let _row:`) resolved. Founder custody-model decision Q-037 was subsequently ratified/implemented the same day (see entry above).
- **Q-039 — Institutional PQ key rotation** (`api/src/routes/institutional_signing.rs`: `rotate_institutional_pq_key` / `confirm_institutional_pq_key_rotation`, migrations `0075_institutional_pq_key_rotation.sql` + `0076_institutional_pq_key_rotation_fix.sql`): rotation audit table (`institutional_pq_key_rotations`) with pending/confirmed/rejected lifecycle, unique pending index per (identity_hash, member), authority request + member re-consent, timelocked `effective_at` before activation. Digest columns fixed from BYTEA to TEXT (64-char hex check) in 0076. Founder rotation-policy decision Q-039 was subsequently ratified/implemented the same day (see entry above).
- **Q-018 — Storage provider capability token revocation** (`api/src/routes/institutional_signing.rs` provider revoke path): provider tests **10/10** pass locally; capability-token validation + revoke endpoint covered.
- **Render migration 35 fix:** `DELETE FROM _sqlx_migrations WHERE version = 35;` then `sqlx migrate run` on the hosted Supabase project; sqlx checksum now matches the DB value; file `0035_component_packages.sql` unchanged since `ddca1bd`. Render re-deployment pending.
- **CI:** all six checks green on `main` @ `677049d` (API Tests, Secret Scan, API Build Check, Frontend, On-chain Program Tests, Localnet Lifecycle E2E); `cargo fmt --check` clean, `cargo clippy -D warnings` clean locally.
- **Pre-existing local test pollution** (unrelated): `routes::rights::tests::list_get_and_parcel_rights_enforce_privacy_actions` fails on duplicate `onchain_id` in shared test DB; CI-specific pq_custody Conflict flake passes locally but reproduces intermittently on CI — root cause unknown, needs empty-DB reproduction.

## 2026-12-18 — Security hardening audit & remediation (Book of Intents / RFC-016 parity, local preview)

- **Access control & privacy redaction:** required wallet/authority signature on `GET /api/v1/offline/sync/:wallet` (updated `api.offlineSyncQueue` and `OfflineIdentityPage.tsx` to sign reads); extended `optionalCallerAuth` redaction to `/spatial/parcels/near`, `/spatial/parcels/:id/stats`, `/stories*` (`author_wallet`), `/disputes*` (`filed_by`/`new_owner` party-only; `validators` authority-only), and `/escrows*` (`buyer`/`seller`/`vault` party-only); made `SettlementCenter.tsx` null-safe for redacted wallet labels.
- **Auth ordering, ownership & lifecycle guards:** moved `checkStoryRateLimit` **after** `verifyWallet` across all 5 story/export write routes so forged signatures cannot exhaust another wallet's quota; denied non-author edits/deletes on unattributed stories; fixed identity `primary_admin` overwrite collision (`409`); enforced dispute (`filed → frozen → adjudicated → executed`, outcome allowlist, valid pubkeys) and escrow (`created → deposited → accepted → settled`, positive finite amounts, valid pubkeys, no cancel/expire after settled) state machines; coerced self-declared parcel initial statuses (`verified` disallowed on create); enforced strict hex validation on offline nonces and dispute `case_hash`, plus a `1024`-entry cap on `/pq/root/keyset`.
- **Hardening, storage & frontend URL/upload safety:** added periodic pruning and caps for replay cache and story rate-limit buckets (`server/auth.ts`), conditional HSTS (iframe-safe; no `X-Frame-Options: DENY`), safe `413`/`500` error responses without stack traces, startup URL log redaction, owner-only local DB permissions (`0o700`/`0o600`), `path.sep` containment and allowlisted array load in `server/store.ts`; enforced `http:`/`https:` scheme checks and strict IPFS/Arweave ID allowlists in `evidenceUpload.ts`; URI-encoded evidence file URLs, CSPRNG multipart boundaries, and CRLF/quote header stripping in `evidence.ts`.
- **Verified locally (not devnet-deployed):** `./node_modules/.bin/tsx --test server/auth.test.ts` **9/9**; `npm run test --workspace=terra-web` **237/237** (31 files); live HTTP checks against `http://127.0.0.1:3000` passed (local DB cleaned); `compile_applet` and `lint_applet` clean. Dependency audit (`bun audit --production`) flagged 10 transitive advisories in upstream Solana packages (`toml`, `stream-json`, `uuid`).

## 2026-12-18 — Local preview Node.js/Express Ed25519 auth parity, signed-request fixes, and single `/sign-in` route (Live + Demo)

- **Workspace & local preview runtime:** migrated `terra-web` preview setup to npm workspaces (`package.json`, `tsx server.ts` on `:3000`, `@solana/wallet-adapter-react` `0.15.40` override + dedupe, `@coral-xyz/anchor` `cross-fetch` patch in `terra-web/vite.config.ts`) and added a zero-cost local Express backend (`server.ts`, `server/store.ts`, `server/demoScenarios.ts`). No credentials or secrets stored anywhere in the repository.
- **Ed25519 request-signature auth parity (`server/auth.ts`, `server.ts`):** strict base58 public-key decoding, `node:crypto` SPKI DER Ed25519 verification, canonical base64 64-byte signature parsing, `x-timestamp` ±60 s replay window, timing-safe `x-body-hash` over exact raw request body bytes, bounded global replay cache (70 s TTL / 65,536 cap, `429` when full, `401` on replay), fail-closed `API_AUTHORITY_PUBKEY`, honest PQ `401`, ownership checks (`author_wallet` added to `LocalStoryRecord`), 30 req/60 s story rate limit, `GET /api/v1/auth/status`, `GET /api/v1/auth/whoami`, and unauthenticated PII/field redaction on `/identities/:wallet` and `/parcels*`.
- **Frontend signed requests & single `/sign-in` route:** `terra-web/src/lib/signedRequest.ts` exports shared `buildSignedHeaders` / `WalletRequestSigner`; `terra-web/src/lib/api.ts` fixes missing `x-wallet` on `signedOfflineSyncRequest`, adds `authStatus()`/`authWhoami()`, and threads optional wallet signers across parcel/identity/dispute/escrow calls (wired in `EscrowFlowPage.tsx`, `RegisterParcelPanel.tsx`, `SettlementCenter.tsx`); `terra-web/src/story/api.ts` removes the unverified ephemeral-key fallback and requires a connected wallet signer. Added single canonical `/sign-in` route (`SignInPage.tsx`, linked from `Navbar.tsx`; duplicate `/login` and `/auth` redirect aliases removed) supporting both **Live mode** (`/api/v1/*`) and **Demo mode** (zero API calls; in-browser `@noble/curves/ed25519` + WebCrypto SHA-256 verification, replay cache, PII redaction checks).
- **Verified locally (not devnet-deployed):** `./node_modules/.bin/tsx --test server/auth.test.ts` **7/7**; `npm run test --workspace=terra-web` **236/236** (31 files; +2 `api.test.ts` tests for `offlineSync` `x-wallet` and signed `createParcel`); live HTTP auth smoke against `http://127.0.0.1:3000` passed (local DB cleaned); `compile_applet` and `lint_applet` clean.

## 2026-12-18 — RFC-016 privacy enforcement for remaining parcel-derived reads and identity mirrors (Sprint 097)

- **Shared privacy core:** `api/src/privacy.rs` canonicalizes valid 32-byte base58 subjects to lowercase hex, queries canonical hex plus legacy lowercased-base58/base58 variants in `effective_many` while folding results back to one key, enforces latest-version/expiry/local-measure precedence, adds replay-safe owner-aware `CallerAuth`/`caller_auth`, parcel context loaders (IDs and pubkeys), `max_state_for_keys`, and identity context loading across `identities`, `identity_accounts`, recovery/pending-admin wallets, and `identity_wallet_bindings`.
- **Route coverage:** `routes/spatial.rs` (near, parcel stats, zone stats, zone parcels; per-caller zone aggregates exclude redacted area and hidden rows), `routes/rights.rs`, `routes/escrows.rs`, `routes/disputes.rs` (list/get/parcel reads, owner/authority exemptions, redaction placeholders, field-level wallet redaction; dispute validators authority-only), `routes/spatial_accounts.rs` (assets, versions, 3D models, snapshots, history placeholders/filtering/wallet redaction), and `routes/identities.rs` (get-by-wallet plus chain identity, wallet-binding, PQ-rotation and succession mirrors; PII/wallet redaction and 404/filtering).
- **Frontend:** `terra-web/src/lib/api.ts` sends `x-wallet` on signed `bindIdentity` (`primary_admin`) and `recordPqRotation` (route wallet) writes; `api.test.ts` adds 2 tests for header/signed path/body hash.
- **Gates:** API **366/366** serial and default-parallel against throwaway Postgres 16 with migrations `0001`–`0073`; test isolation covers run-unique spatial coordinates, no global row-count assumptions, and provider-row locking/isolated-provider notification cleanup; `cargo fmt --all -- --check` + `cargo clippy -p terra-api --all-targets -- -D warnings` clean; frontend `eslint .` clean, vitest **234/234** (31 files), build+bundle PASS (entry **339.1 KB gz**, initial **346.5 KB gz**, lazy Cesium **1002.0 KB gz**, total **1990.7 KB gz**). Follow-up commit `94ddfee` isolated parallel DB route tests and provider notifications; CI run `50390286200` completed success across all jobs (earlier `a2a0a15` run `50372696291` failed only API Tests from parallel spatial zone interference, fixed in `94ddfee`; `ec1c022` run `50354747115` was green across all jobs). RFC-016 amended with covered route families and residual gaps; no schema/IDL/on-chain changes; hosted Supabase remains `0071`.
- **CI/Pages:** Pages run `50372696315` succeeded for `a2a0a15`; live Pages serves `assets/index-DC7xSsYt.js` (no Pages run for docs/API-only `94ddfee`). Detail: `sprints/097-privacy-route-family-enforcement.md`.

**CI repair (2026-12-18):** `tests/localnet_e2e.ts` updated to the renamed claim-observation chain (`submit_claim_observation`, `["claim_observation", claim, validator]` seed, `claimObservation` fetch) after `ddca1bd`; local Surfpool `1.7.0` lifecycle smoke is **9/9** with fresh Solana `3.1.14` SBF artifacts. Detail: `sprints/096-localnet-e2e-claim-observation-fix.md`.

## 2026-12-18 — 3D Earth Experience Upgrade (free terrain pilot, atmosphere, OSM building provenance/roofs, navigation/loading)

- **Assessment first:** added `docs/3d-earth-upgrade-assessment.md` (current architecture/gaps, `littleearth.web.app` interaction takeaways, free dataset/licence/accuracy comparison, implementation plan, performance/bundle risks) and `docs/geospatial-data.md` (authoritative sources, attribution strings, Copernicus GLO-30 DSM vs SRTM bare-earth caveats, pilot statistics, known limits).
- **Terrain:** new pure `lib/terrainProviders.ts` (metadata/attribution/licence, fallback chain, pilot heightmap samplers/mode persistence); rewritten `lib/cesiumTerrain.ts` with keyless global quantized mesh (`terrain.reearth.land`, Mapterhorn + EGM2008, max zoom 14, 429/5xx retry/cooldown, provider credit), optional user-only ion path, and static Copernicus GLO-30 pilot provider for Yaoundé + Zurich (`public/terrain/pilot/{index.json,yaounde.bin,zurich.bin}`, 256×256 int16 ~131 KB each, built by `scripts/build-terrain-pilot.py` from AWS Open Data COGs; only intersecting grids fetched, levels 0–1 flat). `perfTier.ts` enables terrain on Medium/High/Ultra (Low flat), adds atmosphere/fog flags and roofCap. `GlobePage`/`AtlasControlsPanel` add persisted terrain source selector + status badge (`RELIEF`/`PILOT RELIEF`) with DSM/non-survey note; `TerraGlobe` applies provider credits and flat fallback.
- **Buildings:** `terra-geo`/API extract and bound `building:part`, `roof:shape`, `roof:height`, `building:material`, `building:colour`, `roof:material`, `roof:colour` (accepting `building:part` ways; `BuildingFootprintView`/API mapping + tests). Frontend `atlasLayers.buildingVisual()`/`buildingRoofFaces()` derive height provenance (`mapped`/`levels`/`estimated`), validated colour/material palette and approximate gabled/hipped/pyramidal roof faces; `TerraGlobe` renders attribute-coloured walls/roofs, terrain-relative extrusion, shaped roofs progressively only on High/Ultra within tier roof budget/distance, and resamples after terrain tiles settle; Leaflet/Three use shared colours. `BuildingPanel` shows true extrusion height with mapped/levels/estimated provenance, roof approx marker, material/swatch and non-survey footnote; `ParcelListPanel` prefixes estimated heights with `~`.
- **Visual/navigation/loading:** sky/ground atmosphere, stars/deep-space background and subtle fog on Medium+; terrain-aware ground picking for wheel/orbit/touch; zoom clamp above sampled terrain; optional `groundHeight` AGL LOD and building fetch threshold; distance-scaled fly-to durations; building fetch starts near visibility (≤8 km AGL, 550 ms debounce vs 2.2 s/40 km; grid dedupe/stale token retained); terrain settle re-placement runs once per provider.
- **Gates:** frontend `tsc -b --noEmit` + `eslint .` clean; vitest **232/232** (31 files; adds `terrainProviders.test.ts` + `atlasLayers.test.ts`), build+bundle PASS (entry **339.1 KB gz**, initial **346.5 KB gz**, lazy Cesium **1002.0 KB gz**, total **1990.7 KB gz**; ceilings 340/360/1200/2000); Rust fmt + targeted clippy clean; geo **46 (+1 ignored)**; API **356/356** serial against throwaway Postgres 16 with migrations `0001`–`0073`. No new npm/Cargo dependency, no on-chain/IDL/schema change; hosted Supabase remains `0071`; devnet unchanged. Detail: `sprints/095-3d-earth-experience-upgrade.md`.

## 2026-12-18 — De-versioning, advisory-only audits, identity↔wallet refactor, PWA PRF seed custody, TDUN non-biometric preimage

- **Policy (ADR-031, AGENT_GUIDE §10):** do not version unshipped features; amend existing RFCs in place (no new RFCs); audits are advisory only (AI/internal review allowed, never a coding prerequisite or feature gate); no protocol-audit spend before code is complete; identity≠wallet; PWA-first non-biometric uniqueness/custody.
- **Identity (`terra_identity`):** `Identity.owner` → `primary_admin`, `pending_new_owner` → `pending_new_admin`, add `wallet_count` (≤ `MAX_IDENTITY_WALLETS=16`) and `IdentityWalletBinding` PDA (`["identity_wallet_binding", identity, wallet]`; roles `PRIMARY_ADMIN=0`/`OPERATOR=1`/`READ_ONLY=2`, `added_at`, `expires_at`, `revoked_at`); new `add_identity_wallet`/`revoke_identity_wallet` (primary-admin only, primary binding non-revocable, reactivation consumes a slot, cap enforced); `helpers::is_identity_authority` checks role/expiry/revocation/stale admin; registry handlers delegate via bindings in `remaining_accounts` (recovery separately allowed for vault creation); registry `ParcelAttached.owner` → `authority`. Integration tests add `wallet_binding_lifecycle_roles_and_cap`, `wallet_binding_delegates_operator_authority_and_checks_role_expiry_revocation`, `wallet_binding_is_stale_after_primary_admin_succession`; legacy migration layout now 204 B.
- **Observation/geo/PQ/TDUN de-versioning:** legacy claim-bound `Observation` → `ClaimObservation` / `submit_claim_observation` / seed `b"claim_observation"` / event `ClaimObservationSubmitted`; multi-source `Observation` canonical (`observation.rs`, `submit_observation`, seed `b"observation"`, event `ObservationSubmitted`); geo tag/functions `terra-geom` / `GEOMETRY_DIGEST_DOMAIN` / `geometry_digest[_hex]` / `canonicalize[_value]` + vectors `geometry_digest.json`; manifest PQ schema `terra.manifest.pq`, domain `b"terra.manifest.signature.pq\0"`, `ManifestEnvelope`/`ManifestEnvelopeWire` (migration 0062 CHECK forward-updated); TDUN `TDUN_DOMAIN = "terra.tdun"`, `composeFederatedUniqueness`/`FederatedUniquenessResult`, "TDUN federated mode"/"TDUN threshold mode". API indexer decoders classify legacy `ClaimObservation` and canonical `Observation` discriminators.
- **Frontend:** new `lib/walletKey.ts` + tests (random Ed25519 seed never derived from PRF/biometrics; HKDF-SHA-256(PRF) → AES-256-GCM envelope; PBKDF2-SHA-256 recovery envelope; WebAuthn PRF capability detection; user-verification create/unlock); `lib/tdun.ts`, `lib/personhood.ts`, `lib/assurance.ts`, API/UI/transaction-store renames for `primary_admin`/bindings/observation/TDUN.
- **API/DB:** migration `0072_identity_wallet_bindings.sql` renames `identities.owner`→`primary_admin`, `identity_accounts.owner`/`pending_new_owner`→`primary_admin`/`pending_new_admin`, adds `wallet_count`, `identity_wallet_bindings` mirror + hash triggers, triggers recomputed; `identity_indexer.rs` decodes `Identity` + `IdentityWalletBinding`; `routes/identities.rs` renames fields + adds `GET /chain/{identity_hash}/wallets`; `routes/mirror.rs` audits bindings; manifest test SQL updated.
- **Docs:** RFC-006 Rev. B amended in place (identity≠wallet §1.B.1, PWA-first, TDUN deterministic non-biometric preimage + document-duplication/issuer-compromise/collusion threat model, PRF-encrypted seed custody, advisory-only audits, §5.1 fields + §5.5 binding PDA); RFC-012 observation renames; `docs/canonical-geometry-digest.md`; AGENT_GUIDE permanent rules; ADR-031; README/SECURITY/terra-web README audit wording and status; Book active docs de-versioned. Historical sprint/changelog records retained as history.
- **Verification (local, 2026-12-18):** fresh IDLs generated/synced (identity 40 instructions / 16 accounts / 35 events / 74 errors / 51 types; registry 183/85/170/281/257; `terraIdentity.ts` and `terraRegistry.ts` regenerated); `anchor build --skip-lint` SBPFv3 `.so` refreshed for both programs; `cargo fmt --all -- --check` and targeted `cargo clippy --all-targets -- -D warnings` (api, registry, identity, geo, crypto) clean; identity integration **38/38** + lib **8/8**, registry **171 lib + 316 integration + 21 rfc012_structure**, API **347/347** against throwaway Postgres 16 (migrations `0001`–`0072` applied via `sqlx::migrate!`), geo **45 (+1 ignored)**, crypto **37 lib + 6 ACVP (+1 ignored)**; frontend `tsc -b --noEmit` + `eslint .` clean, vitest **210/210** (25 files), build+bundle PASS (entry 336.4 KB gz / initial 343.7 KB gz / lazy Cesium 1003.6 KB gz / total 1973.1 KB gz). Committed `ddca1bd` on dev and pushed to `main` on origin/terra-xyz; dev remote remains at `639f7e4`. Devnet programs not upgraded and hosted Supabase remains at 0071.

## 2026-12-18 — PWA end-to-end closure, privacy route-family coverage, offline sync merge UX

- **PWA/passkey end-to-end:** added `public/manifest.webmanifest`, `public/sw.js` (same-origin app-shell cache, skips `/api/` and cross-origin), 192/512 PNG icons, `index.html` manifest/theme/apple-touch links, production service-worker registration in `main.tsx`, and `pwa.test.ts`; extracted `lib/passkeySigner.ts` in-memory store + transaction/message signing helpers with `passkeySigner.test.ts` (subscription, Solana tx signature verification, PRF-envelope unlock round-trip); `walletKey.test.ts` adds mocked WebAuthn PRF create + recovery envelope round-trip tests; `PasskeyWalletPage` activates the unlocked seed as the active `useWallet()` signer.
- **Privacy enforcement coverage (A35/A36):** `privacy.rs` adds `PublicReadAction`, `public_read_action[_for]`, `CallerAuth`/`caller_auth`; route-family verdicts now cover components, evidence (list/get/verification/file with redaction/owner/authority rules and `private, no-store` file headers), parcels (list/get with holder/authority disclosure), stories (list/get/replay/geojson redaction/omission), and manifests (list/get/signed/signed-pq); provider notification queue/cache epochs + admin/provider list/ack endpoints from migration `0073` retained; route-unit tests + DB-backed evidence privacy assertions added.
- **Offline sync UX:** `GET /api/v1/offline/sync/{wallet}` now returns stored `payload`; `offlineWorkspace.offlineSyncRowsToItems` maps server rows; `/offline` fetch populates the remote queue JSON and merges locally with conflict display; API + frontend tests updated.
- **Gates:** API **355/355** serial against Postgres `0001`–`0073`, clippy/fmt clean; frontend `tsc -b --noEmit` + `eslint .` clean, vitest **221/221** (29 files), build+bundle PASS (entry **338.8 KB gz**, initial **346.2 KB gz**, lazy Cesium **1002.0 KB gz**, total **1984.6 KB gz**). No on-chain/IDL changes; hosted Supabase remains at 0071 (0072/0073 pending apply); real browser/hardware passkey pilot remains manual. Detail: `sprints/094-pwa-end-to-end-privacy-coverage-offline-sync-ux.md`.

## 2026-12-18 — PWA signer integration, offline sync live wiring, privacy enforcement hardening (A35/A36)

- **PWA signer flow:** `wallet.tsx` adds an in-memory passkey signer store (`activatePasskeySigner`, `clearPasskeySigner`, `useSyncExternalStore`) that takes priority over adapter/E2E signing for `publicKey`, `anchorWallet`, `send`, and `signMessage`, plus `WalletView.isLocalSigner`/`disconnect` and Navbar disconnect; `PasskeyWalletPage` activates the unlocked seed on passkey create/unlock and PBKDF2 recovery (seed stays memory-only, never displayed/persisted); `custodyWorkspace.recoverWalletSeedFromJson`; `custodyWorkspace.test.ts` verifies `walletKey` public keys match `Keypair.fromSeed` used by the Solana signer.
- **Offline sync live wiring:** `api.ts` adds `offlineSync` (signed `POST /api/v1/offline/sync`) and `offlineSyncQueue` (`GET /api/v1/offline/sync/{wallet}`); `/offline` adds a Live-mode-only section to push the local queue and fetch the server queue with accepted/conflict counters, disabled in Demo mode or without a connected wallet; `offlineSyncItemsToInputs` maps local items to API inputs and is tested.
- **Privacy hardening (A35/A36):** migration `0073_privacy_notifications_cache_epochs.sql` adds `privacy_cache_epochs` + `privacy_provider_notifications`; `privacy.rs` adds global default `Cache-Control: no-store` middleware for `/api/v1` (without overriding explicit policy), cache epochs, provider notification action mapping, `notify_state_change`, `cache_epoch`, list/ack; local-measure create/lift and indexer `PrivacyState` mirror changes enqueue `restrict`/`redact`/`tombstone`/`restore` notifications; authenticated `/privacy/notifications` + `/privacy/providers/{id}/notifications` list/ack endpoints (API authority or registered provider wallet); `components.rs` public artifacts switch to `public, max-age=0, must-revalidate` + conditional ETag 304 so privacy changes invalidate cached responses.
- **Gates:** API **350/350** serial against throwaway Postgres 16 with migrations `0001`–`0073` (migration 0073 applied cleanly), `cargo fmt` + `cargo clippy -p terra-api --all-targets -- -D warnings` clean; frontend `tsc -b --noEmit` + `eslint .` clean, vitest **217/217** (27 files), `tsc -b` + `vite build` + `postbuild` + `check-bundle` PASS (entry **338.7 KB gz**, initial **346.1 KB gz**, lazy Cesium **1002.0 KB gz**, total **1984.4 KB gz**). Not devnet-deployed; hosted Supabase still at 0071 (migrations 0072/0073 pending apply). Detail `sprints/093-pwa-signer-offline-sync-privacy-hardening.md`.

## 2026-12-18 — PWA passkey wallet custody workspace UI (`/passkey`)

- **Frontend:** new `PasskeyWalletPage.tsx` + `lib/custodyWorkspace.ts` + `walletKey.ts::createPrfProtectedWalletWithRecovery` expose the PWA-first seed custody flow: capability detection (`detectWebAuthnPrf`), random Ed25519 seed wrapped by HKDF-SHA-256(PRF)→AES-256-GCM with an independent PBKDF2-SHA-256 recovery envelope (default 600k), encrypted bundle JSON copy/download (raw seed never displayed/stored), unlock requiring fresh user-verified passkey assertion with public-key match check, and recovery-only create/recover fallback using PBKDF2 for browsers without PRF. Linked from Portfolio wallet card; lazy `/passkey` route/title, English locale keys, `custodyWorkspace.test.ts` (3 tests). Docs updated (`rfc-006` map, `IMPLEMENTATION_STATUS` D33/D37 + baselines, `REQUIREMENTS_TRACEABILITY` REQ-073, `CURRENT.md`, `README`, `VISION`, `BOOK_OF_INTENTS`, `terra-core/README`, `terra-web/README`, `SECURITY.md`, `sprints/092`).
- **Gates:** `tsc -b --noEmit` + `eslint .` clean; vitest **216/216** (27 files); `tsc -b` + `vite build` + `postbuild` + `check-bundle` PASS (entry **338.1 KB gz**, initial **345.5 KB gz**, lazy Cesium **1002.5 KB gz**, total **1983.6 KB gz**; budgets 340/360/1200/2000). No API/chain changes; live passkey browser pilot not yet run.

## 2026-12-18 — Offline identity workspace UI (`/offline`)

- **Frontend:** new `OfflineIdentityPage.tsx` + `lib/offlineWorkspace.ts` (`createOfflineDemoPresentation`, `parseOfflinePresentationJson`, `parseOfflineSyncQueueJson`, `mergeOfflineQueueJson`, `offlineConflictExample`) expose RFC-006 §1.B.8 offline presentations and sync queue merge in the browser with zero API/chain calls: local issuer+holder demo keys, editable/downloadable presentation JSON, hash/issuer/holder facts, low/medium/high status-TTL verification, time-offset staleness simulation, strict issuer policy, replay check, explicit validity/reasons/facts, and local/remote queue JSON merge with a conflict example showing nonce mismatch + double-enrollment without overwrite. Added lazy `/offline` route/title, Offline nav item, English locale keys (other locales fall back to English), CSS for offline result/textarea/pre, and `offlineWorkspace.test.ts` (3 tests). Docs updated (`rfc-006` §1.B.8 map, `IMPLEMENTATION_STATUS` D33/D36 + baselines, `REQUIREMENTS_TRACEABILITY` REQ-073, `CURRENT.md`, `README`, `VISION`, `BOOK_OF_INTENTS`, `terra-core/README`, `terra-web/README`, `sprints/091`).
- **Gates:** `tsc -b --noEmit` + `eslint .` clean; vitest **213/213** (26 files); `tsc -b` + `vite build` + `postbuild` + `check-bundle` PASS (entry **337.2 KB gz**, initial **344.6 KB gz**, lazy Cesium **1002.5 KB gz**, total **1978.1 KB gz**; budgets entry 340 / initial 360 / Cesium 1200 / total 2000). Local/browser pilot not yet run; no devnet/API changes.

## 2026-12-18 — On-chain protocol-side candidate discovery and requested-category coverage

- **Program (`terra_registry`):** new `route_task_discovered(task_id, req_index, competitor_count, vrf_randomness, oracle_signature)` + `RouteTaskDiscovered` context. Candidate pool is derived on-chain from `ValidatorRegistry.validators` via `routing::select_discovered_pool` (seed-ordered bounded subset, sorted canonical order, ≤8), not from a requester-supplied candidate list; remaining account bundles are validated as canonical PDAs (profile/availability/reputation/presence/capability/restriction); missing onboarding accounts make a candidate ineligible without aborting; `chosen` must equal the protocol-computed VRF/slot winner or the instruction returns `NotRouteWinner`; `InsufficientCategoryCoverage` enforces ≥2 eligible validators carrying the requested capability; new appended error `InsufficientRouteCandidates` (6281) when discovery has fewer than 2 eligible validators. IDL/TS synced (registry **184 instructions / 85 accounts / 170 events / 282 errors / 257 types**); `generate-indexer-decoders.py --check` clean; API decoder source regenerated.
- **Tests/gates (local 2026-12-18):** routing unit `discovered_pool_is_deterministic_bounded_and_order_independent`; BPF `phase6_route_discovered_requires_registered_pool`, `phase6_route_discovered_selects_protocol_winner_and_creates_assignment`, and `phase6_route_discovered_enforces_category_coverage_and_accounts` against fresh SBPFv3 `.so`; registry lib **172/172**, BPF integration **319/319**, rfc012 **21/21**, `cargo fmt --all -- --check` + `cargo clippy -p terra-registry --all-targets -- -D warnings` clean. Committed on `dev` and pushed to `main`; not yet devnet-deployed; detail `sprints/090-onchain-routing-discovery.md`.

## 2026-12-17 — Documentation state sync (last verified commit `566a182`)

- **Current verification basis:** last verified commit `566a182` (`dev`/`main`, pushed to `terra-xyz`; docs-only after code `80101c7`); latest CI run `50116037579` `green` across all six jobs (registry BPF 316/316, identity BPF 35/35, API 346/346 with Postgres incl. 0071, frontend 204/204, Secret Scan, Localnet Lifecycle E2E); latest Pages run `50116037864` success for `566a182` (same verified frontend bundle as `b8cf963`/`9eebfc6`; docs/API-only commits did not change frontend).
- **Hosted database:** Supabase `qgtstweelyankeqftepx` has all 71 migrations applied (0071 installed 2026-12-17 14:56 UTC); hosted `identity_personhood_accounts` holds 26 devnet accounts across all 9 new/legacy personhood/MHE types (last mirror write 2026-12-17 17:47 UTC); `offline_sync_queue` exists with 0 pending rows.
- **Hosted HTTP note:** last direct hosted HTTP/smoke verification remains 2026-12-15 (`/health` 200 DB up, `/mirror/audit` 15 tables, smoke 14/14). Direct HTTPS re-checks to Pages and Render from the development environment on 2026-12-17 were blocked by a CDN-edge TLS reset; active hosted Supabase indexer writes at 17:47 UTC confirm the deployed API is running.
- **Doc corrections:** synced active README/VISION/runbook/Book/status registers to `566a182`, CI `50116037579`, Pages `50116037864`, migration `0071`, registry lib **171**, identity lib **8** (re-run locally 2026-12-17), migrations 71/71, and hosted mirror state; retained honest open gates (TDUN v2/offline external crypto/privacy audit, Squads/timelocked admin handoff, live-site Phantom flow, Q-032 provisioning, R-034 key rotation).

## 2026-12-17 — Sprint 089 / RFC-006 Rev. B: identity v2 (scoped nullifiers, MHE, governance, TDUN reference, offline layer)

- **RFC upgrade in place:** `docs/rfc-006-cross-border-identity-bridge-protocol.md` upgraded to **Rev. B** (no RFC-017): identity core/lifecycle, A0–A3 assurance + sensitivity matrix, MHE semantics, credentials/issuer lifecycle, scoped-nullifier privacy fix, TDUN v1 composition + v2 threshold OPRF/FROST-like threshold Ed25519, recovery continuity, offline-first layer, governance, threat model, acceptance tests, audit gates and repo implementation map. Rev. A cross-border bridge sections retained.
- **Program (`terra_identity`):** replaced global-nullifier personhood writes with scoped **`ScopedPersonhoodAttestation`** (`["personhood_attestation", identity, domain, scope]`) and **`ScopedNullifier`** (`["nullifier", domain, scope, N]`); Sprint 088 `PersonhoodAttestation`/`PersonhoodNullifier` remain readable/verifiable as legacy domain `d0` via `verify_legacy_personhood`. New `PersonhoodAdminTransfer` (72 h timelocked request/accept/cancel), `PersonhoodParameters` (bounded MHE caps/expiry; admin cannot freeze identities), `RelationshipEdge` + `RelationshipBudget`; new instructions `accept_personhood_admin`, `cancel_personhood_admin_transfer`, `init_personhood_parameters`, `update_personhood_parameters`, `verify_legacy_personhood`, `introduce`, `reject_introduction`, `endorse_claim`, `verify_claim`, `revoke_relationship`; updated `attest_personhood`/`renew`/`revoke`/`verify` to domain+scope; issuer registration is permissionless (`authority` signer pays); issuer suspension/revocation blocks new mint but historical credentials still verify and revocation is non-terminal (admin reactivation after review); events redact nullifiers; new errors 6055–6066 and 7 events. IDL identity synced **38 instructions / 15 accounts / 33 events / 67 errors / 48 types** in core + web.
- **Devnet upgrade:** extended `terra_identity` ProgramData (+196,608 then +10,240 bytes), deployed final SBPFv3 at slot **534097876**; final deploy tx `dRX2brE9W2US2Gwf76PkeQZ1Xqt76pf6cdzhvJoMCASVyGDcGkXr2PrnXvJdH7ZxEeEDVxUsPCaK8TFJieJtsh2`; ProgramData dump sha256 `9bea08f089c844f4ebe2838680443f1bb9839d0a6d7ad56fc4afcd27729d9bdf` matches local `target/deploy/terra_identity.so` (e_flags 3). `PersonhoodRegistry` admin remains deployer; `PersonhoodParameters` initialized. First v2 deploy (before clippy-only range fix) was slot 534094584 / sha `14944e8c…`.
- **E2E:** updated `tests/personhood_e2e.ts` + `scripts/personhood-e2e.sh`; devnet PASS: registry `HJJLF6Vw…`, params `718XkeuF…`, issuer `9aXGzZ46…`, identity A `FZ7kZd84…`, identity B `3fkntJKJ…`, scoped attestation `Fox3EQzU…`, duplicate scoped nullifier rejected, different scope isolated, historical verify survives issuer suspend+revoke, reactivation works, MHE introduce/reject/endorse/verify/revoke distinct/capped; no secrets printed.
- **Frontend:** `lib/personhood.ts` now derives scoped PDAs, fetches scoped attestations (legacy d0 fallback), never displays nullifiers, and keeps on-chain `bind_identity`; Portfolio shows scoped status/issuer. New `lib/assurance.ts` (A0–A3 + operation policy + MHE scorer), `lib/tdun.ts` (TDUN v1 composition; v2 threshold OPRF over ristretto255 with DLEQ proofs + threshold Ed25519 reference, explicitly audit-gated), `lib/offlineBundle.ts` (signed presentation, cached issuer/status TTL, offline sync conflict detection); tests added; later test commit `9eebfc6` added personhood event/UI privacy + Sybil-ring tests. Frontend gates: tsc/eslint clean, vitest **204/204** (24 files), build+bundle PASS (entry 336.2 KB gz, initial 343.6 KB gz, lazy Cesium 1003.6 KB gz, total **1971.2 KB gz**; ceiling 2000).
- **API:** migration `0071_identity_personhood_mhe_offline.sql` adds `identity_personhood_accounts` generic provenance mirror and `offline_sync_queue`; `identity_indexer.rs` mirrors all new personhood/MHE discriminators generically; new signed `POST /api/v1/offline/sync` + `GET /api/v1/offline/sync/{wallet}` queue with nonce conflict/double-enrollment conflict flags (append-only, never overwrite); follow-up `80101c7` makes double-enrollment detection global across submitting wallets (not per-wallet) and adds cross-wallet regression coverage. `cargo check -p terra-api` and `cargo clippy -p terra-api -- -D warnings` clean; migration applied to hosted Supabase 2026-12-17 14:56 UTC (all 71 `_sqlx_migrations` rows success; hosted indexer mirrored 26 devnet accounts across all new personhood/MHE account types into `identity_personhood_accounts`; `offline_sync_queue` present).
- **BPF/tests:** full identity BPF suite **35/35** (SBPFv0 fixture; new tests: `personhood_scoped_attestation_nullifier_isolation_and_issuer_lifecycle`, `personhood_admin_transfer_timelock_and_parameters_bounds`, `mhe_relationships_are_distinct_capped_rejectable_and_revocable`, `personhood_survives_owner_recovery_rotation`, plus `legacy_personhood_accounts_remain_verifiable_as_domain_d0` from `9eebfc6` planting Sprint 088 layouts and checking revoked legacy fails closed); identity lib **8/8**; `cargo clippy -p terra-identity --all-targets -- -D warnings` clean; API DB-backed `offline_sync_queue_dedupes_and_flags_conflicts_without_overwrite` (including cross-wallet double-enrollment) passed locally against Postgres 0001–0071 (API **346/346**); `cargo clippy -p terra-api -- -D warnings` clean; RFC/acceptance table added.
- **CI/Pages:** CI run `50114061132` `green` across all jobs for `80101c7` (registry BPF 316/316, identity BPF **35/35**, API **346/346** with Postgres incl. migration 0071, frontend **204/204**, secret scan, localnet E2E); Pages run `50090294969` success for `9eebfc6` (same bundle as `b8cf963`; API-only `80101c7` and docs commits do not change frontend; live chunks `index-CJTmMI0w.js` + `PortfolioPage-Ck76PEEG.js` + `ClaimsBoardPage-BPNIHs4L.js` + `ClaimEvidenceList-52TalpEV.js`, no `api-key=`). Prior CI `50090295122` was green for `9eebfc6`; `50083037351` green for clippy-only `61d2e77`; `50080841225` failed only on the clippy `manual_range_contains` lint fixed there.
- **Honest gates:** deployer is still single registry admin — Squads/timelocked council transfer is a founder action (`transfer_personhood_admin` request/accept is ready); TDUN v2 and offline sync need external crypto/privacy audit before production; hosted Supabase migration 0071 is applied and mirroring verified (26 devnet accounts); no live-site Phantom extension flow yet.

## 2026-12-16 — Sprint 088: privacy-preserving personhood/nullifier credentials (terra_identity MVP)

- **Program:** added 4 accounts in `terra_identity`: `PersonhoodRegistry` (`["personhood_registry"]`, admin + issuer_count), `PersonhoodIssuer` (`["personhood_issuer", issuer]`, name/jurisdiction/status/attestation_count), `PersonhoodAttestation` (`["personhood_attestation", identity]`, issuer/nullifier/credential_hash/issued_at/expires_at/revoked_at), `PersonhoodNullifier` (`["personhood_nullifier", nullifier]`, identity binding). Added 8 instructions: `init_personhood_registry`, `transfer_personhood_admin`, `register_personhood_issuer`, `set_personhood_issuer_status`, `attest_personhood`, `renew_personhood_attestation`, `revoke_personhood_attestation`, `verify_personhood`. Issuer allowlist admin-only; issuer + identity owner both sign attestation; global nullifier PDA rejects reuse by another identity (and rolls back account creation); revocation blocks verification and re-attestation of the same identity with the same nullifier works; revoked issuers are terminal; suspension blocks new attestations. No raw PII/biometrics on-chain — only credential hash + pseudonymous nullifier. Added errors 6043–6054 (12) and 7 events; IDL identity synced to **28 instructions / 9 accounts / 25 events / 55 errors / 34 types** in core + web.
- **Devnet upgrade:** extended `terra_identity` ProgramData by 131,072 bytes and deployed SBPFv3 with Agave CLI 4.5.0 at slot **533690899**; deploy tx `4VPaJHw1wp9X4SMwQJwxBRMG22jijtGfMjc8YDE342DR7TKxwCCWjBmCByGRuUo4rgBjmANSyBoeYXqyQcXjT2vm`; ProgramData dump sha256 `78bef2bbf846048b7f7308ad6cbefbe2a9fdf06c9d48cddd62ec38a3d5f20289` matches local `target/deploy/terra_identity.so` (e_flags 3). `PersonhoodRegistry` initialized on devnet with admin = deployer `AK3LmJmQijTJbsqj1PGt1hfXtdHirhNZybhPrYeRPvs3`.
- **E2E:** new `terra-core/tests/personhood_e2e.ts` + `scripts/personhood-e2e.sh` + `make personhood-e2e`; devnet PASS: registry `HJJLF6Vw…`, issuer wallet `ByGzN2dr…` registered then revoked, identity A `BL1DvbkR…`, identity B `CpuZQvSn…`, attestation `GiE1oqVH…`, nullifier `8x7rT7Xt…`; duplicate nullifier rejected and rolled back, verify fails after owner revocation, re-attestation with same nullifier succeeds, revoked issuer fails verification and reactivation rejected; no secret keys printed. A fresh clone of `main` at `e238a25` also ran `scripts/personhood-e2e.sh` PASS on devnet (issuer `5qB8mf7B…`, identities `FBYm4vZP…`/`3Y6jJZ5R…`; duplicate nullifier rejected, revoke/re-attest/verify, revoked issuer terminal).
- **Frontend:** new `terra-web/src/lib/personhood.ts` (identity/attestation/issuer/nullifier PDA helpers; BorshCoder decode of attestation + issuer; `fetchPersonhoodStatus` returns verified/none/revoked/expired/issuer_suspended/issuer_revoked/error; `bindIdentityOnChain` helper) + `personhood.test.ts`; `PortfolioPage` now writes on-chain `bind_identity` before the API mirror and shows the personhood status badge + pseudonymous nullifier (explicitly no PII on-chain). Tests: vitest **190/190** (21 files); tsc/eslint clean; build+bundle PASS (entry 336.2 KB gz, initial 343.6 KB gz, lazy Cesium 1003.6 KB gz, total 1969.5 KB gz; ceiling 2000).
- **BPF tests:** new `personhood_attestation_binds_global_nullifier_and_revocation` and `personhood_renewal_admin_guards_and_expiry` passed locally against SBPFv0 fixture (`2 passed; 30 filtered`) covering global nullifier duplicate rejection/rollback, owner revoke + re-attest, issuer suspend/revoke terminal, non-admin issuer registration rejection, duplicate registry init rejection, expiry validation, renewal, wrong-issuer renewal rejection, unauthorized revocation rejection. `cargo fmt --all -- --check` clean; indexer decoders check unchanged (`terra_registry` only).
- **CI/Pages:** CI run `49788876292` `green` across all jobs for `e238a25` (registry BPF **316/316**, identity BPF **32/32**, API **345/345** with Postgres, frontend 190/190, secret scan, localnet E2E); Pages run `49788876145` success for `e238a25` (live chunks `index-B61f-kpZ.js` + `PortfolioPage-FLb1ud-1.js` + `ClaimsBoardPage-BFj4rv9_.js` + `ClaimEvidenceList-BpVHovUZ.js`, no `api-key=`).
- **Limits (honest):** registry admin is the bootstrap deployer single key (not yet a council/multisig); cross-issuer shared-nullifier derivation and independent issuer governance/privacy audit remain for the pilot; issuer allowlist and nullifier values are public on-chain (no PII, but correlation/privacy design needs pilot review); hosted public IPFS/Arweave endpoint and live-site Phantom flow remain separate open items.

## 2026-12-16 — Sprint 087: claim evidence dual-write to EvidenceManifest + EvidenceArtifact PDAs (devnet upgrade)

- **Program:** new `add_claim_evidence(evidence_type, content_hash, storage_reference, observed_at)` instruction atomically initializes three accounts for an open claim (owner-only): the existing claim-bound `Evidence` PDA (`["evidence", claim, claim.evidence_count]`), a claim-bound `EvidenceManifest` PDA (`["claim_evidence_manifest", claim, submitter, claim.evidence_count]`, `task_id = claim` bytes, `nonce = claim.evidence_count`, `artifact_count = 1`, `root_hash = content_hash`), and an `EvidenceArtifact` PDA (`["evidence_artifact", manifest, 0]`) with `kind`/`source` mapped from `evidence_type`, provenance `SELF_REPORTED`, hash, and storage URL. Emits existing `EvidenceAdded`, `EvidenceManifestSubmitted`, and `EvidenceArtifactAdded` events; no new account/event/error types. Legacy `add_evidence` retained; `Evidence.storage_reference` enforcement aligned to the 256-byte struct max.
- **IDL/decoders:** synced `terra-core/idl/terra_registry.json`, `terra-core/target/idl/terra_registry.json`, `terra-web/src/idl/terra_registry.json` (registry **183 instructions / 85 accounts / 170 events / 281 errors / 257 types**), regenerated `terra-web/src/idl/terraRegistry.ts`; `generate-indexer-decoders.py --check` passes (85 account decoders unchanged).
- **Frontend:** `claims.ts` adds `claimEvidenceManifestPda`, `evidenceArtifactPda`, manifest/artifact decoders and fetchers, attaches `manifestAddress`/`artifactAddress` to `EvidenceRecord`, includes both PDAs in public transaction history targets, and sends `add_claim_evidence` from `addEvidenceOnChain`. `ClaimEvidenceList` renders Manifest/Artifact explorer links (and a `Legacy Evidence PDA` badge for older records without manifests); `ClaimsBoardPage` upload result shows all three PDA links; public `/parcel/:address` renders the same.
- **Devnet upgrade:** extended `terra_registry` ProgramData by 65,536 bytes and deployed SBPFv3 with Agave CLI 4.5.0 at slot **533679132**; deploy tx `4Bs43i5os8UPokAPdPX9QTZYGJoEfSm753csXTnvNShGmhKFyiYRSJcEJW55etcRjTLJ13wDALDBEZ88C7vmvefA`; ProgramData dump sha256 `c67c0cca76bb0f5d479bb9cfd38dbb62eaa66580649cb734c90ca072e89d82c6` matches local `target/deploy/terra_registry.so` (e_flags 3).
- **E2E/verification:** `tests/claims_e2e.ts` now calls `add_claim_evidence`, decodes and asserts the manifest/artifact fields (hash, URL, task_id, artifact_count, kind/source), and prints all PDA explorer links. Devnet PASS with mock Kubo-compatible IPFS: claim `4mtwcEFL7Pg6GikWxPgSZaZajgifmrWUX2RVCQb7LnxF` (final status 2/2 VERIFIED), evidence SHA-256 `f2fb82b4…`, manifest `FcQKSHeK…`, artifact `6kFVTSsw…`; public page browser-verified `Hash matches the fetched artifact.`, Manifest and Artifact explorer links, IPFS badge/gateway link, 4 unique tx links, no console errors, no `api-key` in rendered UI. Fresh clone of `main` at `874965d` ran README `scripts/claims-e2e.sh` (auto `npm install`) PASS on devnet claim `EREbQqPp…` (2/2) with EvidenceManifest/EvidenceArtifact addresses printed; local-preview claim `5TCC…` still shows `Legacy Evidence PDA` + local-preview badge.
- **Tests/gates:** new BPF test `add_claim_evidence_dual_writes_manifest_and_artifact` passed locally against an SBPFv0 fixture (`1 passed; 315 filtered out`) including wrong-submitter rejection, 256-byte URL acceptance, manifest/artifact field checks, and a second evidence item with a distinct manifest; `evidence_manifest::tests::claim_evidence_type_mapping_to_artifact_kind_and_source` passed (`6 passed; 165 filtered` in the module); `cargo fmt --all -- --check` clean; tsc/eslint clean; vitest **188/188**; build+bundle PASS (entry 336.2 KB gz, initial 343.6 KB gz, lazy Cesium 1003.6 KB gz, total 1962.4 KB gz; ceiling 2000). CI run `49780691165` `green` across all jobs for `874965d` (registry BPF **316/316**, API **345/345** with Postgres, frontend 188/188, secret scan, localnet E2E); Pages run `49780691076` **success** for `874965d`, live entry `/terra/assets/index-DhhbBvSv.js`, `ClaimsBoardPage-vTkZRWMy.js`, `ClaimEvidenceList-BUzfotcq.js`, no `api-key=`.
- **Identity note:** `terra_identity` remains a wallet/credential-binding + succession/guardianship/institutional/PQ-rotation program; it does **not** verify one-human-one-identity globally (no proof-of-personhood/nullifier issuer). Claim evidence uses the claim-bound manifest seeds above; task-bound `VerificationTask` manifests remain separate.

## 2026-12-16 — Sprint 086 follow-up: evidence adapter coverage, local-preview labels, fresh-clone and mock-IPFS claims verification

- **Evidence adapter tests:** new `terra-web/src/lib/evidenceUpload.test.ts` (7 tests) covers browser SHA-256/file type checks, explicit local-preview storage + local re-check/tamper, Kubo-compatible `/api/v0/add?pin=true` IPFS upload with gateway re-check and error/no-CID paths, raw-byte Arweave upload + `ar://` resolution, generic configured endpoint, and remote fetch failures. Removed the misleading unused `sha256HexSyncFallback` (returned input hex, not a hash). Frontend vitest **188/188** (20 files).
- **UI honesty/polish:** `ClaimEvidenceList` now renders provider badges (`IPFS`, `Arweave`, `Public URL`) and explicitly labels `local://` references `Local preview — not publicly resolvable` on both the claims board and public `/parcel/:address` page. `ClaimsBoardPage` resets stale upload/review state when selecting a claim, fixes the curly-quote loading ellipsis, and lists `ClaimReview` in the program-accounts footnote.
- **Fresh-clone README verification:** a clean `git clone` at `9f1d721` (`main`) completed the documented zero-manual-install path: `./scripts/claims-e2e.sh` auto-ran `npm install`, funded fresh owner + 2 validator keypairs from the configured payer, and passed on devnet with claim `U7sArhZRN9JkV84M5EG16rgvKcqtrR6kXvETwhxsn7E` (owner self-review rejected, final status 2 with 2 approvals). The test left the output in the fresh clone only and printed no secrets.
- **Mock IPFS path verification:** with a local Kubo-compatible mock on `127.0.0.1:5001` (CORS + `/api/v0/add` + `/ipfs/<cid>` gateway), the same fresh-clone script passed with `IPFS_API_URL`/`IPFS_GATEWAY_URL` and anchored `ipfs://bafymock0dd4078452418c48909ca5e5fd0d4fa7` on devnet claim `8pHz8e4G9PjzW9hmw1T5ZL5JimL8Cg1MnhvzE3jpxxw6` (evidence SHA-256 `0dd40784…`, final status 2/2). Browser verification of `/parcel/8pHz…` with `VITE_IPFS_GATEWAY=http://127.0.0.1:8080` showed the `IPFS` badge, `ipfs://…` reference, gateway open link, and a live re-check result `Hash matches the fetched artifact.`; `/parcel/5TCC…` showed `Local preview — not publicly resolvable`. No console errors and no `api-key` in rendered UI.
- **Schema reconciliation:** claim evidence continues to anchor the claim-bound `Evidence` PDA (RFC-012 legacy single-evidence path, which satisfies the P0 claims evidence PDA/URL/re-check flow); task-bound `EvidenceManifest`/`EvidenceArtifact` are the separate verification-task evidence schema and are not claimed for claim evidence. Public hosted IPFS/Arweave endpoints remain deployment configuration (not set in Pages), and live-site Phantom extension flow remains manual.
- **CI/Pages:** GitHub Actions run `49752311427` **success** across all jobs for `f451f17` (registry BPF **315/315**, API **345/345** with Postgres, frontend vitest **188/188**, secret scan, localnet lifecycle E2E); Pages run `49752311374` **success** for `f451f17`, live bundle verified serving `/terra/assets/index-BTa0Les9.js`, `ClaimsBoardPage-B6KloeIm.js` and `ClaimEvidenceList-isFy-PR0.js` with the local-preview label present and no `api-key=` in the bundle. Code commit `f451f17`.

## 2026-12-16 — Sprint 086 CI and Pages verification

- **CI green:** GitHub Actions run `49748669371` completed **success** for `62b7080` across all jobs: On-chain Program Tests incl. Clippy + full registry BPF **315/315** (including `claim_review_owner_guard_reason_reject_and_two_approval_quorum`) + identity BPF, API Build Check, API Tests **345/345** with Postgres (including generated `accepts_claim_review` decoder test), Frontend Type Check + Tests (vitest **181/181**), Secret Scan, Localnet Lifecycle E2E.
- **Pages deployed:** GitHub Pages run `49748669399` completed **success** for `62b7080`; live `https://terra-nu-five.vercel.app/` verified serving entry `/terra/assets/index-C0FK5U0M.js` and `ClaimsBoardPage-DUA0ls9_.js` containing `ClaimReview`/claims strings with no `api-key=` in the bundle.
- The local-only pending notes in the Sprint 086 entry below are superseded by these CI/Pages results.

## 2026-12-16 — Sprint 086: on-chain ClaimReview, devnet owner-guard upgrade and one-command P0 claims E2E

- **Program schema:** new `ClaimReview` account (`["claim_review", claim, reviewer]`) and `submit_claim_review(decision, reason)` instruction. Owner self-review rejects on-chain (`NotAuthorized`); one review per wallet via PDA uniqueness; decision 0 approve / 1 reject with 128-byte reason; approvals increment `claim.attestation_count` and atomically set `VERIFIED` + increment `version` at `required_attestations`; rejections are stored with their reason and never count toward quorum. New errors `InvalidReviewDecision`, `EmptyReviewReason` (6279), `ReviewReasonTooLong` (6280) and event `ClaimReviewSubmitted`. Owner guards added in `submit_observation`/`submit_attestation` earlier in the same working cycle are now live on devnet.
- **IDL/decoders:** synced `terra-core/idl/terra_registry.json`, `terra-core/target/idl/terra_registry.json`, `terra-web/src/idl/terra_registry.json`, regenerated `terraRegistry.ts` and `api/src/indexer_decoders.rs` (`ClaimReview` decoder + acceptance test; `ALL_ACCOUNT_NAMES` 85). Registry counts now **182 instructions / 85 accounts / 170 events / 281 errors / 257 types**; `generate-indexer-decoders.py --check` passes.
- **Devnet upgrade:** extended `terra_registry` ProgramData by 32,768 bytes then deployed the SBPFv3 build with Agave CLI **4.5.0** (3.1.10/3.1.14 CLIs reject the devnet SBPFv3 feature check with the current feature set). Slot **533617474**; ProgramData dump sha256 `c12e01bc86668eb1432c75b277f38b30a6cdfcd2b49a276ea2b838e2408141a2` matches local `target/deploy/terra_registry.so` (e_flags 3); deploy signature `5FJLxBb3gB7iiyKXM9M15Ra12McYbfzweEXvQvRQv5Gk29Pa7SJt6RZ6KwWP4KWHVbxWwKed6iwbDzLbNBR4vUff`. README/runbook prerequisites updated to require Agave CLI 4.5.0 for devnet deployment.
- **Frontend:** `lib/claims.ts` fixes BorshCoder snake_case field decoding (real devnet Claim/Evidence/Parcel/ClaimReview accounts now decode; previously only empty-state paths were browser-tested), adds `ClaimReview` fetch/PDA/submit helpers, and `rpcLabel()` redacts RPC query credentials. `/claims` now submits approve **and** reject with on-chain reason via `submit_claim_review` and lists `ClaimReview` decision/reason/validator/tx signatures; `/parcel/:address` renders the same on-chain reviews, legacy VC attestations (backward compatible), evidence hash/URL/re-check and all indexed transaction links, and never displays provider API-key query params. `claims.test.ts` adds ClaimReview PDA coverage; vitest **181/181**.
- **One-command E2E:** new `terra-core/tests/claims_e2e.ts`, `terra-core/scripts/claims-e2e.sh` (plus `make claims-e2e`) generates exactly 3 fresh keypairs (owner + two validators), funds them from a configured payer, registers parcel + creates claim, hashes and anchors one evidence item (optional `IPFS_API_URL` upload; otherwise explicit local-preview notice), proves owner self-review rejection on-chain, records one approval → PENDING (`status=1`, count=1), second distinct approval → VERIFIED (`status=2`, count=2), prints addresses, signatures, Explorer links and public path without printing secret keys. Verified live on devnet: claim `5TCC6Ruf6Z9GKWNCQftTEUUzKA2daFFFze7GHMLW8rbK` (owner `5VDkHKLW…`, validators `FHrK9RUE…`/`8EuFm7NM…`), evidence SHA-256 `64ad89c9…`, claim tx `3Y6KHPzg…`, evidence tx `3K8qytKZ…`, review txs `47YsWG5d…`/`3G9gP46A…`, final status 2 with 2 approvals. Public `/parcel/5TCC…` browser-verified showing VERIFIED status, evidence hash, two Approve reviewers with reasons/tx links and all 4 transactions, no console errors, no RPC API key in rendered text.
- **Tests/gates:** new BPF test `claim_review_owner_guard_reason_reject_and_two_approval_quorum` passed locally against an SBPFv0 fixture (`1 passed; 314 filtered out`) — covers owner rejection, 1 approval pending, reject reason not counted, 2nd approval VERIFIED, empty-reason rejection; restored SBPFv3 binary in `target/deploy` afterward. `cargo fmt --all -- --check` clean; targeted frontend tsc/eslint clean, vitest **181/181**, build + bundle PASS (entry **336.2 KB gz**, initial **343.6 KB gz**, lazy Cesium **1003.6 KB gz**, total **1961.5 KB gz**; ceiling 2000). API tests gain one generated decoder acceptance test (345 total; CI pending); full 315-test BPF suite and CI/Pages pending push. Remaining P0 gaps: claim-level `EvidenceManifest`/`EvidenceArtifact` account naming/layout still uses claim-bound `Evidence` PDA; public IPFS/Arweave endpoint not configured in Pages; stranger README test and live-site Phantom extension flow still manual. Code commit `2e28e2a`.

## 2026-12-16 — Sprint 085: Atlas unification, deterministic 1 cm zoom, full Demo/Live isolation and P0 claims frontend

- **Banner removed:** deleted the `"Demo data — illustrative records, not live API or chain state."` text from `GlobePage`/`ParcelsMapPage`, `.data-mode-banner` CSS, and all en/fr/ru/zh locale keys.
- **Shared Atlas element:** new `components/map/AtlasMap.tsx` wraps the single `TerraGlobe` implementation and is used by `/atlas`, `/demo`, `/parcels-map` (replacing its separate raw Leaflet map) and the `/claims` polygon editor. Terrain/cadastral `LandViewer` remains a specialized lab surface.
- **3D navigation gating + rail logo:** HUD now defaults hidden on the main Atlas 3D map and opens from a 3D/navigation logo in `.atlas-rail`; it is controlled by `enableNavigation`/`navOpen` props, never rendered in 2D (nav logo hidden too) or embedded `DemoPage`/`ParcelsMapPage`/claims maps, closes when WebGL falls back or mode switches to 2D, and on ≤860 px opening the HUD auto-hides `.map-controls` while the small left rail stays reachable. Tilt is disabled in 2D; HUD × closes instead of collapsing.
- **Deterministic 1 cm zoom:** `lib/lod.ts` adds `MIN_ZOOM_HEIGHT = 0.01`, `MAX_ZOOM_HEIGHT = 50_000_000`, `clampZoomHeight`, `zoomHeightByFactor` (+ tests). `TerraGlobe` captures wheel events before Cesium (`stopImmediatePropagation`), moves camera along the ground-target ray preserving orientation, solves/snaps geodetic height exactly, and clamps pinch/button/LOD `zoom` ViewCommands to the same bounds. Repeated wheel/button max-zoom checks on 5000 m→max all settle at exactly `0.010000000152328598 m` geometry / **`1.00 cm`** readout with zero variance. (2D still uses Cesium's 2D wheel + the same clamped button/LOD command.)
- **Full Demo/Live isolation:** `isDemoRoute(pathname, search)` (+ test) forces full Demo mode for `/demo`, `/story/demo-*`, `?demo=1`; Navbar Live switch leaves demo routes for `/atlas` and shows live-only data. `DemoPage` now runs only `buildLocalDemoScenario`/`DEMO_PARCELS` with zero API requests (verified via resource timing); `ActivityFeed`, `WelcomePage`, `StoriesPage`, `StoryPage`, `NetworkPage` separate demo vs live datasets (no demo API fallback, no live widgets in demo and no demo widgets in live). `/claims` and `/parcel/:address` refuse chain reads/writes in Demo mode and offer switch-to-Live. Demo banner text no longer rendered.
- **P0 claims frontend (`/claims`, `/parcel/:address`):** new `lib/claims.ts` (pure claim draft hashing/region/PDA helpers + tests; Anchor BorshCoder read/write helpers for Claim/Evidence/Observation/VerificationAttestation/ValidatorReputation), `lib/evidenceUpload.ts` (browser SHA-256, configured IPFS/Arweave/generic multipart upload adapter, explicit local-preview fallback, URL resolver, hash re-check + tamper check), `components/claims/ClaimEvidenceList.tsx`, `ClaimsBoardPage.tsx`, `ParcelPublicPage.tsx`.
  - Wallet-gated two views only (`My claims`, `Validator queue`); fresh keypair empty-state browser-verified with no console errors.
  - Create claim: click 4+ polygon corners on the shared Atlas map + label + two-letter region; writes `register_parcel` (if missing) + `create_claim`, returns Claim PDA address + tx Explorer link. Browser-verified form draws a valid 4-point polygon; live broadcast not run (fresh keypair has no SOL).
  - Evidence: browser SHA-256, upload adapter (IPFS `VITE_IPFS_API_URL`, Arweave `VITE_ARWEAVE_UPLOAD_URL`, generic `VITE_EVIDENCE_UPLOAD_URL`, or explicit local preview), `add_evidence` on-chain anchoring of hash+storage reference; evidence cards show hash, URL, re-check hash (local-preview match/tamper test passed) and Explorer links. Current program claim-level evidence uses the `Evidence` PDA; task-bound `EvidenceManifest`/`EvidenceArtifact` PDAs are a separate schema (not fabricated).
  - Validator queue lists open claims with evidence; owner review locked in UI (`owner cannot review`), and **program source guards** added in `submit_observation` and `submit_attestation` (`validator != claim.submitted_by`, `NotAuthorized`) — `cargo check -p terra-registry` and `cargo fmt --all --check` clean; **devnet binary not yet redeployed**.
  - Approve submits observation + attestation + `verify_claim` when count reaches `required_attestations` (2 distinct validator PDAs ⇒ VERIFIED; 1 stays pending). Reject + decision/reason reason strings are collected and saved as explicit local browser notes because the deployed schema has no reject instruction or decision/reason fields; rejection is explicitly not counted toward quorum. Validator reputation PDA must be admin-initialized (program requirement surfaced as a clear error).
  - Public `/parcel/:address` needs no wallet: decodes Claim/parcel/Evidence/Observation/Attestation, shows status/quorum, evidence hash/URL/re-check, validator addresses, and Solana Explorer links for every indexed tx (claim/evidence/attestation). Missing/invalid claim address browser-tested with no console errors.
- **Config/docs:** `VITE_TERRA_PROGRAM_ID` override (default devnet program; `program.ts` passes override to Anchor) and `.env.example` evidence storage vars. README adds prerequisites, the four key env values (RPC URL, database URL, API base, program id) and run commands for a new contributor.
- **Gates:** `tsc -b --noEmit` + `eslint .` clean; vitest **181/181** (19 files); production build + postbuild + bundle check PASS (entry **336.2 KB gz**, initial **343.6 KB gz**, lazy Cesium **1003.6 KB gz**, total **1961.7 KB gz**; total ceiling raised 1950→2000 KB for lazy claims routes, R-012). Browser verification: desktop + 390×844 mobile (rail/HUD toggle, mobile map controls hidden/restored, no overflow, 2D hides logo/HUD, repeated wheel/button max zoom `1.00 cm`, draw 4-point polygon, fresh-keypair empty board, demo route zero API calls, evidence hash match/tamper, public page not-found state). Honest blockers: devnet program redeploy, admin-initialized validator reputation flow, claim-level manifest schema, reject/reason on-chain schema, public IPFS/Arweave endpoint config, one-command 3-keypair E2E script, stranger README test. Code commit `5e6d3ab`, docs sync `bfc7b17`; CI run `49720606013` **success**, Pages run `49720606062` **success**, live bundle contains the `ClaimsBoardPage` chunk and no demo banner text.

## 2026-12-16 — Sprint 084: Terra 3D navigation system upgrade

- New pure navigation library `terra-web/src/lib/navigation.ts` + `navigation.test.ts` (12 tests): heading/pitch/roll ENU basis, orbit offset, preset heading/pitch resolution, orbit/pan drag math, movement speed scaling, frame/mode mapping, 3D gizmo projection/hit-testing, and angle formatting. Localized navigation labels added to en/fr/ru/zh.
- New live **NavigationGizmo** (canvas 3D orientation widget): projected from the real Cesium camera right/up/forward basis, red X / green Y / blue Z axes with readable and hit-testable positive/negative endpoints, depth-scaled markers, hover highlighting, click-to-snap axis views, and drag-to-orbit that suppresses Cesium camera inputs while active.
- New always-discoverable **NavigationHud** (collapsible but open by default; compact mode keeps the orientation gizmo): camera altitude, lon/lat, heading/pitch/roll, navigation mode, ENU/ECEF frame badge, movement speed with −/1×/+ controls, mode switch (Orbit / Free-fly / Ground / Object), all nine camera presets (Top/Bottom/Front/Back/Left/Right/North/South/Home), orbit pad, pan/fly/altitude pad, target center/selected-object actions, and keyboard shortcut hint.
- `TerraGlobe.tsx`: external-store camera snapshot drives the gizmo/HUD without full globe re-renders; orbit target controller with smooth rAF interpolation; ECEF/ENU frame axes; `camera.flyTo` directional presets around active target; world-ENU pan/altitude using `camera.move(enu.east/north/up)` (replacing nonexistent `moveEast`/`moveNorth`), free-fly forward/strafe, keyboard Arrow/KeyWASD/QE mapping per mode, and full touch navigation (one-finger orbit/pan, absolute-baseline two-finger pan, pinch zoom clamped at 1 cm). Mode switches do not move the camera; focus/preset/axis actions clear conflicting animation state.
- `GlobePage.tsx` passes selected parcel/building centroid as `navigationTarget` for Object mode; `AtlasControlsPanel` command typing accepts preset kinds. `ThreeAtlasFallback.tsx` handles the same preset vocabulary; Leaflet 2D fallback and parcel drawing/registration remain functional. HUD is hidden in 2D and returns with state preserved in 3D.
- Gates: `tsc -b --noEmit` + `eslint .` clean; vitest **173/173** (18 files); production build + postbuild + bundle check PASS (entry **335.8 KB gz**, initial **343.1 KB gz**, lazy Cesium **1002.4 KB gz**, total **1943.3 KB gz**). Code commit `d7ac148`.
- Browser verification (desktop dev/preview + 390×844 mobile CDP viewport): HUD default visible at both sizes with no horizontal overflow; presets tested around target (Front/Right/Back/Left/Top/Bottom/North/South/Home) and camera heights/headings/pitches verified; Gizmo drag tilted pitch and rotated heading; +X ENU endpoint snapped to heading 270; HUD orbit/pan holds and keyboard WASD/QE/Arrow moved camera correctly; mode switches preserved camera and changed ENU/ECEF frame; touch one-finger orbit (heading 0→348, target preserved), two-finger pan (height preserved ~4982 m), pinch zoom (5000→2142.86 m, clamped) and mobile Ground/collapse controls verified; parcel drawing created valid 3-vertex geometry with HUD visible; 2D↔3D toggle hid/restored HUD and preserved 25 km camera; forced-WebGL-failure Leaflet fallback editor still worked. No new dependencies; no backend/program/migration changes. Pushed `dev`/`main` at `7e2b120`; CI run `49707426658` **success**, Pages run `49707426722` **success**, live bundle contains the navigation HUD strings.

## 2026-12-16 — Sprint 083: centimetre map zoom, Terra Geometry Editor v1, IP/globe focus, single search, full parcel details, faster map boot

- `terra-web/src/components/map/TerraGlobe.tsx`, `LeafletMap.tsx`, `pages/GlobePage.tsx`, `lib/lod.ts`: 1 cm camera/readout precision in Cesium 3D and 2D (`minimumZoomDistance = 0.01` m, near `0.001`, height-aware 7-decimal coordinate readout, `1.00 cm` status, LOD level 8), 2D↔3D morph preserves cm camera, keyboard/axis steps scale to millimetres; Leaflet fallback max zoom 26 with fractional zoom, camera reporting and mirrored geometry editor. Added `leafletZoomFromHeight`/`heightFromLeafletZoom` and expanded `lod.test.ts`.
- Geometry Editor v1: translucent filled preview from third vertex, cursor rubber-band line, draggable vertices (camera controls suppressed during drag), midpoint insert while drawing and after closing, close on first vertex/double-click/finish, draft/valid/invalid colours, area/centroid labels, vertex list with undo/remove, resume drawing without discarding a closed draft, and validation feedback in `RegisterParcelPanel.tsx` and locales (en/fr/ru/zh). Map picks remain geographic proposals quantized to `1e-7°` (~1 cm), not survey-grade measurement.
- Cesium polygon crash mitigation: removed `GeoJsonDataSource.load('continents.geojson')`; added `sanitizeRing` (`lib/geo.ts` + `geo.test.ts`) filtering invalid/duplicate/closing points and applied it to parcel/building/runtime/draw rings in Cesium and Leaflet.
- Initial location: new `lib/geolocate.ts` + `geolocate.test.ts` (keyless get.geojs.io → ipwho.is fallback, session cache, validators) flies to approximate IP city at 25 km on first load when no `?c=`/`?parcel=`/selection exists; neutral `GLOBE_OVERVIEW` `{0,20,20_000_000}` fallback; `PILOT_FOCUS` for demo helpers. `?c=` is no longer auto-written; only user interaction updates it, with height-aware cm precision (`formatCameraParam` also used by share links).
- UI/data: deleted `AtlasSearchPill.tsx` and floating search-pill CSS (single sidebar portfolio search remains); measure bar moved below floating header (y=80 under header bottom y=68, z-index 1160 vs 1200); full off-chain/on-chain parcel detail panels + bidirectional on-chain/off-chain linking and verification-media action; demo mode skips runtime manifest/quadtree API calls and manual manifest creation; live registration remains wallet/on-chain gated while demo registration is local-only with confirmation.
- Map speed: engine-only `CesiumWidget` replaces `Viewer` (lazy Cesium chunk 1072.0 → **1002.4 KB gz**); globe is route-split lazily and shows a non-interactive Leaflet tile preview while Cesium downloads; Leaflet/Three fallbacks remain lazy; preconnects to Esri/OSM/OpenTopoMap added. Under simulated 400 KB/s + 150 ms network, the atlas shell and Leaflet preview (24 tiles) painted before Cesium finished loading.
- Gates: `tsc -b --noEmit` + `eslint .` clean; vitest **161/161** (17 files); production build + postbuild + bundle check PASS (entry 333.4 KB gz, initial 340.8 KB gz, lazy Cesium 1002.4 KB gz, total 1934.1 KB gz). Browser-verified local preview/dev: cm 3D/2D readout and preserved cm across 2D↔3D; editor fill/rubber-band/midpoint insert/vertex drag/first-vertex close; forced-WebGL-failure Leaflet editor; measure bar visibility; no duplicate search; IP focus without `?c=`; demo 12 parcels/buildings rendering without RangeError; local demo registration and wallet-gated live register. Code commit `ef799e7`; follow-up `38abdd9` guards rapid 2D/3D morph restores against non-finite camera snapshots (`completeMorph()` first + `validCarto` check), removing the observed `DeveloperError: position has a NaN component` race; no backend/on-chain/migration changes. Detail: `sprints/083-cm-map-editor-geolocation-speed.md`.

## 2026-12-16 — Sprint 082: explicit Live/Demo data mode, map render-on-demand performance, docs/workspace truth sync

- `terra-web/src/lib/dataMode.ts` + `store/appStore.ts` + `Navbar.tsx`: persisted `dataMode: 'live' | 'demo'` replaces implicit auto-fallback. Live mode shows API rows only (empty/error stays live, no demo substitution); Demo mode uses bundled/local records with labels and zero API writes. Mode-aware map, parcels-map, parcel list, registration (live requires wallet + on-chain; demo stores locally), portfolio and welcome activity. Localized en/fr/ru/zh labels + CSS switch/banner. Tests `dataMode.test.ts` (+4; vitest **154/154**).
- `TerraGlobe.tsx`: fixed Cesium render-on-demand by setting `scene.maximumRenderTimeChange = Infinity` when `requestRenderMode=true` (~48–60 fps idle rAF vs ~15–18 fps baseline on Intel HD 510); 100 ms camera-readout throttle in `GlobePage.tsx`; rAF keyboard navigation loop (works under on-demand rendering); flat-tier lighting disabled; manual render requests + destroyed-viewer cleanup guards; demo GLBs only in demo mode near ground. `LeafletMap.tsx` `preferCanvas` + memoized parcel rings. Bundle PASS (entry 332.3 KB gz, Cesium 1072.0 KB gz lazy, total 1930.7 KB gz).
- Synced frontend IDL JSON snapshots from `terra-core/idl/` (registry 181/84/169/278; identity 20/5/18/43).
- Removed stray untracked agent-workspace metadata and tool-specific references/ignore patterns; truth-synced root/`terra-web`/`terra-core` READMEs, VISION, SECURITY, DEEP_AUDIT_REPORT, deployment runbook, devnet smoke doc and Book registers to current hosted/devnet/test reality. Follow-up `773c977`: `FpsWatchdog` ignores sparse on-demand frames (<6 samples or >500 ms since last render → `idle`) so request-on-demand does not report false 1 fps or auto-downgrade tiers; Pages run `49676568804` deployed `773c977` and live mode/demo banner were browser-verified. CI run `49676568589` completed green across all jobs for `773c977`; docs truth-sync commit `75ad296`. Detail: `sprints/082-live-demo-data-mode-and-map-performance.md`.

## 2026-12-15 — Sprint 081: main merge, Rust 1.100 Clippy repair, hosted Render recovery

- Merged divergent `main` (`7d6dd61`) into `dev` (`141e6ac`) with no conflicts: preserved `main`-only `/disputes`, `/escrow-flow`, `/parcels-map`, `/zk-identity` routes (`terra-web/src/App.tsx` +8), 1,288 CSS lines in `terra-web/src/index.css`, and `.github/workflows/deploy-pages.yml` trigger `[dev, main]`; retained all Sprint 075–080 work. Post-merge frontend gates: tsc/eslint clean, vitest **150/150**, bundle PASS (entry 331.2 KB gz, Cesium 1072.0 KB gz lazy, total 1928.7 KB gz). Pre-merge API **344/344** serial on throwaway Postgres `0001`–`0070`, Rust libs/fmt clean.
- First main CI run (`49657771053`) failed only Clippy under Rust **1.100.1** (`needless_range_loop` in `terra_identity` institutional signing). Commit `88982ba` replaced four range-index loops with slice `contains`/`position` and removed the unused `thiserror` dependency from `zk-membership`; `cargo clippy -- -D warnings` and fmt clean locally on 1.100.1. Fast-forwarded `dev` and `main`, pushed both to `terra-xyz` at `88982ba`. CI run **`49663347603`** completed **success** across all jobs (On-chain Program Tests incl. Clippy/BPF suites, API Build Check, API Tests, Frontend, Secret Scan, Localnet Lifecycle E2E).
- Pages run `49657771007` for `141e6ac` succeeded; live entry bundle verified to include all four restored routes and no `api-key`. Hosted Render API recovered and passed **14/14** devnet smoke (`/health` 200 DB up, `/mirror/audit` 15 tables including Sprint 069/073/075 mirrors, `/evidence`/`/providers`/`/stories`/`/workers` 200, unauthenticated worker routes 401). Hosted provisioning (OSM/VRF/durable store/always-on loop) remains Q-032. Detail: `sprints/081-main-merge-ci-clippy-fix-render-recovery.md`.

## 2026-12-15 — Sprint 080: online demo rollout (hosted migrations, SBPFv3 devnet upgrades, Pages verification)

- Applied Supabase migrations `0066`–`0070` to hosted project `qgtstweelyankeqftepx`; verified all five `_sqlx_migrations` rows successful and all new tables present (70 migrations installed).
- Devnet SIMD-0500 active: installed standalone `cargo-build-sbf 4.6.0` + platform-tools v1.58, rebuilt both programs with `--arch v3`, restored canonical keypairs from `deploy-backup`, and upgraded `terra_identity` (slot 533475646, 352,096 B, sig `3iKLkufv…`, sha256 `996585cd…`) and `terra_registry` (slot 533475873, 2,989,368 B, sig `521nyqZJ…`, sha256 `e433e283…`); ProgramData dumps match local `.so` files and carry `e_flags=3`.
- Verified Pages run `49598262197` success for `d85b186`; served bundle contains Sprint 079 strings, hosted API base, public devnet RPC, and no embedded RPC key. Fixed smoke script origin/timeout/RPC redaction; build.sh/README/deployment runbook now specify SBPFv3 builds.
- Current API built from HEAD ran locally against hosted Supabase: health DB up, mirror audit/evidence/providers/stories/workers 200, new worker routes 401/200 as expected; smoke 14/14 with live Pages/devnet and local API. **Blocked on Render**: hosted API still 503 “Application loading” and no Render API key/deploy hook is available; tooling/doc updates pushed to `terra-xyz dev` (`f3eda32`). Detail: `sprints/080-online-demo-rollout.md`.

## 2026-12-15 — Sprint 079: evidence verification read-model surface in the frontend

- `terra-web/src/lib/evidence.ts`: `EvidenceUpload` gains quarantine/verification fields; added `EvidenceVerification`/`EvidenceReplicaProof` types and `getEvidenceVerification(id)` for `GET /evidence/{id}/verification`; `uploadEvidence` returns the real upload-result shape.
- `MediaPanel.tsx` + `index.css` + locale: verified/unverified/quarantined badges, quarantined files render placeholders and show the quarantine reason instead of hitting the blocked file endpoint, and non-quarantined lightbox loads replica/provider detail. `backendConsole.ts` adds the verification endpoint and fixes the stale upload note.
- Gates: tsc/eslint clean, vitest **150/150** (+3 evidence client tests), build + bundle check PASS; API untouched at **344/344** with local DB. Detail: `sprints/079-evidence-verification-ui.md`.

## 2026-12-15 — Sprint 078: evidence intake hardening (magic-byte sniffing, image and archive limits)

- New `api/src/intake.rs` (dependency-free pure intake policy): leading-byte MIME sniffing for JPEG/PNG/GIF/WebP/PDF/ZIP/GZIP/SVG/HTML/JSON/text with declared-type mismatch quarantine; header-only image dimension parsing (PNG/GIF/JPEG/WebP) with pixel/dimension caps; ZIP central-directory and GZIP ISIZE expansion/size/entry limits; env-tunable `IntakePolicy` defaults (`EVIDENCE_MAX_IMAGE_PIXELS`, `EVIDENCE_MAX_IMAGE_DIMENSION`, `EVIDENCE_MAX_ARCHIVE_*`).
- `api/src/routes/evidence.rs` upload route uses `IntakePolicy::from_env()` and the raw bytes; flagged uploads stay quarantined (stored but 403 on file GET) with the mismatch/limit reason. No migration.
- Gates: API **344/344** with throwaway Postgres 16 + PostGIS (`0001`–`0070`), workspace clippy `--all-targets -D warnings` + fmt clean; frontend untouched (vitest 147/147 baseline remains). Not deployed. Detail: `sprints/078-evidence-intake-hardening.md`.

## 2026-12-15 — Sprint 077: wallet-signed worker mutations + canonical signed-request paths

- `api/src/routes/workers.rs` + `routes/mod.rs`: `POST /workers` requires a `SignedRequest` by the claimed worker wallet (mismatch 401 before write; conflicting wallet still 409). `PUT /workers/{id}` and heartbeat authorize the registered worker wallet or API/PQ authority; `status` is validated. `GET /workers/{id}/assignments` resolves the registration UUID to its wallet/slug for lease-created assignments. `POST /assignments/{job_id}/complete` is mounted top-level and authorizes the assignment worker wallet (or API/PQ authority). Worker routes now use absolute paths merged at the API root (`/api/v1/workers`, `/api/v1/workers/reap-stale`, `/api/v1/assignments/{job_id}/complete`), verified by a router-level signed-request test.
- `terra-web/src/lib/signedRequest.ts`: `canonicalSignedPath` strips any origin/trailing slash so signed payloads always use `/api/v1/...` even with absolute `VITE_API_BASE`; applied to worker helpers, `leaseDerivedJob`, evidence upload, and signed identity/PQ manifest helpers. Worker API helpers now sign requests; `WorkerConsolePage` requires the connected signer and uses registration UUIDs for assignment lookup.
- Gates: API **337/337** with throwaway Postgres 16 + PostGIS (`0001`–`0070`), fmt/clippy clean; frontend `tsc`/`eslint` clean, vitest **147/147**, build + bundle check PASS. Not deployed. Detail: `sprints/077-wallet-signed-worker-routes.md`.

## 2026-12-15 — Sprint 076: evidence verification status + worker re-registration guard

- `api/src/routes/evidence.rs`: evidence reads now derive `verified` / `verification_status` / `verified_replica_count` live from `provider_replicas` + `storage_providers`: two distinct provider classes, available replicas on active providers, fresh PoP (`last_proof_at` within 24 h), content-address matched; quarantine takes precedence. New `GET /api/v1/evidence/{id}/verification` returns the status, counts, qualifying classes and per-replica proof verdicts (404 when absent). No schema migration required.
- `api/src/routes/workers.rs`: `POST /workers` now returns **409 Conflict** on re-registration with a different wallet and preserves the stored wallet/capabilities/status; same-wallet re-registration still updates capabilities. Added DB-backed regression tests for both paths.
- Reconciled stale Book/CURRENT statements: scheduled PoP challenges and TTL purge were already in the 15-min maintenance loop with DB-backed tests.
- Gates: API **333/333** with throwaway Postgres 16 + PostGIS (`0001`–`0070`), workspace clippy `--all-targets -D warnings` and fmt clean. Not deployed. Detail: `sprints/076-evidence-verification-and-worker-guard.md`.

## 2026-12-15 — Sprint 075: identity, PQ rotation, and succession chain mirrors

- Migration `0070_identity_accounts_mirror.sql`: typed mirror tables `identity_accounts`, `pq_rotations`, and `succession_accounts` (separate from the writable app-level `identities`/`successions`), with ADR-026 provenance columns and trigger-computed `mirror_hash`.
- `api/src/identity_indexer.rs` now decodes/upserts all five `terra_identity` account types; discriminators pinned to the identity IDL and verified against `sha256("account:<name>")[..8]`. Parsers fail closed on malformed `Identity`, `PqRotation`, and `Succession` fields; closed `PqRotation` PDAs are pruned after a complete header scan.
- New read routes `GET /identities/chain/{identity_hash}`, `GET /identities/chain/{identity_hash}/pq-rotation`, and `GET /identities/chain/{identity_hash}/successions` serve only mirrored rows (404 when absent, never fabricated zeros); `/mirror/audit` covers the three new tables.
- Gates: API **329/329** with a throwaway Postgres 16 + PostGIS (`0001`–`0070`), workspace clippy `--all-targets -D warnings` and fmt clean. Not deployed; migration `0070` not yet applied to Supabase. Detail: `sprints/075-identity-accounts-chain-mirror.md`.

## 2026-12-15 — Sprint 074: frontend lint debt cleared; ESLint becomes a CI gate

- `terra-web` now passes `eslint .` with **0 errors / 0 warnings** (was 27 errors + 10 warnings across 9 files). Fixes were real type/behaviour cleanups, not disables:
  - Introduced shared `JsonValue`, `SpatialExtent`, and `FetchedAsset` types in `src/lib/runtime.ts` replacing `any` across runtime, globe environment, `GlobePage`, and `TerraGlobe`; transform matrices are validated as 16-number arrays before use.
  - Extracted pure `parcelFocus` to module scope and moved `viewMode` state declaration above its setter in `src/lib/globeEnv.ts`; added missing store-action deps.
  - Moved async work into effect-local async callbacks with cancellation guards in `ChainLifecyclePanel`, `VerifierPage`, and `WorkerConsolePage`, eliminating synchronous setState-in-effect and use-before-declare errors; `VerifierPage` no longer needs a manual `useCallback`; `WorkerConsolePage` uses a module `timestamp()` helper instead of calling `Date.now()` in component scope and replaces the `&&` side-effect expression with an `if`.
  - Removed the render-time ref mutation in `TerraGlobe` (local `Set` built inside the effect) and copied cleanup refs to local variables inside the model effect; fixed the `finally` return in `GlobePage` and removed unnecessary hook deps; memoized `activeSignAllTransactions` in `wallet.tsx`; typed Anchor account lookup via `unknown` in `lifecycle.ts`.
- `.github/workflows/ci.yml` frontend job now runs `pnpm lint` between install and typecheck.
- Gates (local 2026-12-15): `eslint .` 0 problems; `tsc -b --noEmit` clean; `vitest run` **143/143**; `tsc -b && vite build && postbuild && check-bundle` PASS (entry 330.5 KB gz ≤ 360, Cesium lazy 1072.0 KB gz ≤ 1200, total 1915.4 KB gz ≤ 1950). Detail: `sprints/074-frontend-lint-debt-cleanup.md`.

## 2026-12-15 — Sprint 073: institutional identity + signature chain mirror

- Migration `0069_institutional_identity_mirror.sql`: typed `institutional_identities` and `institutional_signatures` tables with ADR-026 provenance columns and trigger-computed `mirror_hash`.
- New `api/src/identity_indexer.rs`: decodes `InstitutionalIdentity` and `InstitutionalSignature` Anchor accounts (discriminators pinned to the identity IDL and verified against `sha256("account:<name>")[..8]`), rejects malformed buffers/fields, reads both account types via header scan + batched fetch, and upserts with real transaction provenance; `run_indexer` polls the identity program after each registry poll without letting an identity failure break the registry mirror.
- `GET /institutional-identity/{identity_hash}` now serves the mirrored on-chain identity (404 when absent, never fabricated zeros); the verify view adds `onchain_signature` when the indexer has mirrored the signature record; `/mirror/audit` covers both new tables.
- Gates: API **321/321** with a throwaway Postgres 16 + PostGIS (`0001`–`0069`), workspace clippy `--all-targets -D warnings` and fmt clean. Not deployed; migration `0069` not yet applied to Supabase. Detail: `sprints/073-institutional-identity-chain-mirror.md`.

## 2026-12-14 — Sprint 072: institutional signing repaired + post-quantum; Option B root checkpoints (uncommitted)

- `terra_identity`: the seven institutional handlers now delegate to `instructions/institutional_signing` instead of duplicated inline copies; fixed self-referential `institutional_identity` PDA seeds in six contexts (add/remove/suspend/revoke/sign/verify), switched the shared signature record to `init_if_needed` so a second member can sign (previously always "account already in use"), bound `institutional_identity` + `action_hash` into the record, and added authority-only `set_institutional_threshold` (1..=`member_count`). New event + error appended at the end of the enum to keep existing codes stable.
- API `institutional_signing.rs`: every builder verifies the signed request (was `let _ = auth;`); new set-threshold/suspend/revoke builders; ML-DSA-44/65/87 member keys bound per (institution, member) with `POST /institutional-identity/pq-key`; `POST /institutional-sign/pq` verifies the canonical `terra.institutional.action.pq.v1` message and gates the wallet instruction; verify view lists PQ attestations; identity reads fail closed instead of returning fabricated zeros.
- Phase 3 on-chain anchor: `PqRootAnchor` PDA (`["pq_root_anchor"]`) + admin-only `publish_pq_root_anchor(epoch, root)` with monotonic epoch and zero-root rejection, event + BPF test; the API builds the unsigned publication from the latest dual-signed checkpoint (`POST /pq/root/anchor-instruction`, 409 on a single-signed row). Only the 48-byte root/epoch commitment goes on chain.
- Phase 3 Option B: `pq_root` checkpoints accept an ML-DSA-87 signature and require **both** ML-DSA-87 and SLH-DSA-SHA2-256s when `API_ROOT_ML_DSA_AUTHORITY_PUBKEY` is configured (legacy single-signature rows flagged `dual_signed=false`); migration `0068` stores both signatures; `/pq/root/status` reports the configuration.
- Migrations `0067` (institutional PQ keys/signatures) and `0068` (dual root signatures), verified on a throwaway Postgres `0001`–`0068`.
- IDL/TS regenerated with anchor 1.1.2: `terra_identity` now has 20 instructions, 5 accounts, 18 events (the institutional surface was missing entirely). `terra_registry` IDL/TS gained `publish_pq_root_anchor`, the `PqRootAnchor` account, the `PqRootAnchorPublished` event (body type included, or Anchor's event coder rejects the IDL) and errors 6276–6277; generated decoders now cover 84 account types, and the Surfpool lifecycle smoke passes 9/9.
- Gates: identity BPF **30/30**, API **315/315** with a DB, registry BPF **314/314**, clippy `--workspace --all-targets -D warnings` clean (all-targets test lints in `providers.rs`/`reconstruction.rs`/`settlement.rs`/`fusion.rs`/`indexer.rs`/`evidence.rs`/`world_registry.rs`/`security.rs` resolved), fmt clean, tsc clean, vitest **143/143**. Not deployed; Q-039 (PQ key rotation) and the founder root ceremony remain open. Detail: `sprints/072-institutional-signing-quantum.md`.

## 2026-12-14 — Sprint 071: ADR-030 Phase 4 — X25519MLKEM768 confidentiality envelope (uncommitted)

- `terra-crypto`: new `hybrid.rs` composes ML-KEM-768 with X25519 (public key 1216 B = ML-KEM ek ‖ X25519 pk; ciphertext 1120 B = ML-KEM ct ‖ ephemeral; secret key 96 B; randomness 64 B), combines both shared secrets through HKDF-SHA256 with a domain-separated `info` binding both public keys and the ML-KEM ciphertext, rejects non-contributory X25519, and zeroizes intermediates. New `confidential.rs` seals/opens `X25519MLKEM768 → HKDF → AES-256-GCM-SIV` with authenticated associated data. New registry algorithm id `8`; fail-closed errors appended.
- API: `EncryptedPayload.algorithm_id` (legacy default `0`), hybrid encrypt/decrypt/store helpers, `load_encrypted` dispatch; vault create accepts `hybrid_pubkey` and derives the stored algorithm server-side (hybrid → 8, ML-KEM → 9, classical → only 0), rejecting ambiguity/unknown ids; rotation accepts `new_algorithm_id` applied on execute (migration `0066`, unapplied). Conditional HSTS for `x-forwarded-proto: https`.
- On-chain: `terra_registry::vault` registers ids 0/8/9 and refuses unsupported ids; `VaultShardRotation` gains `new_algorithm_id` (`0` = keep) so an existing vault can upgrade to the hybrid envelope on rotation execute, with the instruction arg and events synced through the IDL/TS/decoder copies (account layout grows by one byte). `terra_identity` drops its unused `terra-crypto` dependency so publisher signing helpers stay out of SBF builds.
- Frontend client types for `hybrid_pubkey` / `new_algorithm_id`.
- Test-harness repairs: the eight BPF fixtures stale after the reputation-gated quorum vote and `CancelDispute` close-on-cancel now pass (suite **313/313**), and `scripts/run-localnet-e2e.sh` hands the Surfpool-funded signer to the smoke via `TERRA_DEPLOY_KEYPAIR` so the lifecycle E2E runs 9/9 locally without extra environment.
- Gates: crypto **37 lib + 6 ACVP** (1 ignored), **API 308/308** serial, with the DB-gated cases executed against a local Postgres with migrations `0001`–`0066` (two DB-backed vault tests plus a pre-existing components replay-cache fix), registry lib **170/170**, identity BPF **27/27**, full BPF integration **313/313**, Surfpool localnet lifecycle **9/9**, workspace clippy `-D warnings` clean, fmt applied, tsc clean, vitest **143/143**. Not deployed; migration 0066 unapplied on Supabase; PQ TLS is edge configuration; rotation of existing ciphertext remains. Detail: `sprints/071-pq-phase4-confidentiality.md`.

## 2026-12-12 — Sprint 069: ADR-030 Phase 2 — timelocked PQ rotation, identity mirror, manifest pinning (uncommitted)

- `terra_identity`: immediate `pq_keyset_rotate` replaced by timelocked trio `request_pq_rotation` (owner, epoch+1, `effective_at = now+72h`) / `cancel_pq_rotation` (owner-or-recovery) / `apply_pq_rotation` (anyone after timelock) on a temporary `PqRotation` PDA; events replaced accordingly; errors appended (6039–6041). `migrate_identity_pq` reallocates legacy 163 B identities to 203 B (unchecked load + prefix owner check, CPI rent top-up, zeroed append, idempotent). `bind_identity` explicitly zero-inits PQ/pending fields.
- Runtime exercise caught two real bugs: direct lamport debit in migrate (`ExternalAccountLamportSpend` → system-transfer CPI) and the Sprint 067 `jurisdiction_of` discriminator bug (pool always empty → `NoValidators`; fixed to deserialize full account data).
- IDL/TS hand-synced (identity: +2 Identity fields, `PqRotation`, 4 instructions, 3 events, errors to 6041); decoders regenerated, `--check` green. Both programs build locally via Agave `cargo build-sbf` (Anchor CLI build unreliable here).
- API: migration `0065` (applied to shared Supabase) mirrors `pq_keyset_root/epoch` on `identities`; `POST /identities/{wallet}/pq-rotation` (owner-signed, monotonic) records rotations; `POST /manifests/signed/pq` now pins `verified_at` when the mirror matches root+epoch and the caller is API authority (`pq_pin_matches` + tests). Frontend: `recordPqRotation` client + types.
- Gates: identity integration **27/27** (incl. 4 new PQ tests), registry targeted (expire_escrow 2/2, nominate 1/1), registry lib 169, identity lib 7, crypto 29+5+1 (1 ignored), **API serial 300/300** (412.6 s; earlier bg-chain failures traced to a shell-mangled `DATABASE_URL`, `sslmode=equie`), clippy/fmt clean, tsc clean, vitest 143/143. Detail: `sprints/069-pq-phase2-timelocked-rotation.md`.

## 2026-12-11 — Sprint 068: Phase 1 PQ publisher signing + `/manifests/signed/pq` routes (uncommitted)

- `terra-crypto`: ML-DSA-44/65/87 `*_sign_from_seed` + SLH-DSA-SHA2-256s sign-from-seed (domain-separated seed expansion, keygen-internal; no `verifying_key()` accessor in `slh-dsa 0.2`); `SigningFailed` error appended. Round-trip tests (SLH-256s ignored in debug — release/ceremony only).
- API Phase 1 PQ manifest store/list/get on migration `0062`: canonical verification with algorithm floor (`NATIVE_PQ_FIRST`), auth mirroring v1, `201/200` idempotent store, re-verify on read; `verified_at` NULL until Phase 2 (landed in 069).
- Gates: crypto 29 unit + 5 + 1 ACVP (1 ignored), PQ DB round-trip passed individually, clippy/fmt clean. Detail: `sprints/068-pq-phase1-signing-and-manifest-routes.md`.

## 2026-12-11 — Sprint 067: validator-audit fixes (conditional rights stored, escrow drain, treasury guard, same-country nomination) (uncommitted)

- Conditional rights now store deadline/description on-chain (`Rights.condition_deadline/condition_desc`); migrate copies, sub-ownership zeroes. Enforcement/sweep lifecycle still deferred.
- `expire_escrow` drains vault PDA lamports to caller (`escrow_vault` account added); `CancelDispute` closes dispute to signer; `distribute_rewards` guarded by new `InsufficientTreasury` (6275); `verify_and_slash` accepts `PENDING` (post-review) and `APPEALED` (post-appeal-deadline); cross-border checks require actual validator membership.
- Dispute bond comments corrected to reality: bond lamports are recorded, never collected (design gap remains).
- Identity: `RecoveryCannotSelfAssign`; guardianship revoke forbids self-assignment. Validator nomination enforces same-country pool + confirmer jurisdiction (self-declared profiles); legacy `add_validator` retained pending founder decision.
- IDL/TS/decoders resynced (registry + identity). Gates: registry lib 169, identity lib 7, clippy clean, tsc/vitest 143. Detail: `sprints/067-validator-audit-fixes.md` (incl. the `jurisdiction_of` correction found in 069).

## 2026-12-11 — Sprint 066: quantum hardening fixes

- Auth replay-cache tests serialized behind a test lock (flaky `replayed_request_is_rejected` fixed; 3 consecutive green runs).
- `POST /pq/root/checkpoints` rate-limited (5/60 s) before SLH-DSA verification; pure helper + unit test.
- Vault `create_vault` ML-KEM branch now encrypts the real stored ciphertext bytes with fresh CSPRNG randomness (was: hash of ciphertext, zero randomness); fails closed when bytes are gone.
- ML-KEM envelope nonce domain-separated from the AES key (never a key prefix); key KDF unchanged so stored envelopes still decrypt. Round-trip + tamper tests added.
- `compute_reputation` rewritten in `u128` (was truncating `u64` counters to `u16`); tests at 70k and 2^40 scale.
- `zeroize` enabled on `ml-dsa`/`slh-dsa` in `terra-crypto` (`ml-kem` already had it); ACVP KATs green. C7/C9 updated.
- Gates: API serial 291/291 vs Supabase (parallel vs shared DB 257/291, DB contention — pre-existing), registry lib 169/169, crypto 33, geo 45+1, workspace clippy `-D warnings` clean, fmt clean. Detail: `sprints/066-quantum-hardening-fixes.md`.

## 2026-12-08 — ADR-030 candidate: PQ supply-chain review + migration/IDL plan

- **Supply-chain review (new):** `CRYPTO_SUPPLY_CHAIN_REVIEW.md` audits the
  three RustCrypto crates behind `terra-crypto` (`ml-dsa 0.1.2`,
  `ml-kem 0.3.4`, `slh-dsa 0.2.0`) and their 54-package normal dependency

  graph. Licenses are all permissive; versions are checksum-pinned and
  unyanked; RUSTSEC-2025-0144 (`ml-dsa`) is patched and signing-side, so Terra's
  verify-only use is unaffected. **Decisive gap:** all three crates state they
  have never been independently audited, and `.github/workflows/ci.yml` has no
  `cargo audit`/`cargo deny` gate. Verdict: acceptable only for off-chain,
  verify-only candidate use, not for mainnet enforcement or root trust.
- **Migration/IDL plan (new):** `sprints/064-sprint-pq-migration-idl.md` fixes
  the cheap-transaction design. Solana's packet limit is **1,232 bytes**
  (`solana-packet 3.0.0`) while FIPS 204/205 signatures are 2,420–29,792 bytes,
  so no PQ signature is verified on-chain; `Identity` gains a 40-byte
  `pq_keyset_root/epoch` append (~0.000203 SOL at mainnet rent) with a
  timelocked `PqRotation` PDA, and v2 envelopes live in Postgres. The plan
  records the exact Rust/IDL deltas, phased rollout, rollback and mainnet gate.
- **Storage (additive, unused):** `api/migrations/0062_signed_manifests_pq.sql`
  creates `signed_manifests_pq`; no application code reads or writes it and v1
  `signed_manifests` is untouched.
- **ADR-030 corrected:** the alternatives section now cites the real 1,232-byte
  packet limit (was "4,096"), distinguishes the world-representation
  `terra.manifest.pq.v2` envelope from the on-chain `EvidenceManifest`, and
  points to the review + sprint. New risk R-051 records the unaudited supply
  chain and the residual classical on-chain authorization.
- **No runtime change:** ADR-030 remains `Proposed (candidate)`; no program,
  IDL, API route or verifier wiring changed. Q-036 moves the research half
  forward (arms/audit/wiring still pending).
- **Gates:** `cargo test -p terra-crypto` **33/33** (27 unit + 6 integration),
  `cargo clippy -p terra-crypto --all-targets -- -D warnings` clean,
  `cargo fmt --all -- --check` clean.

## 2026-12-08 — ADR-030 candidate: SLH-DSA-SHA2-256s verify adapter + NIST ACVP KAT

- `terra-core/crates/terra-crypto/src/suites.rs`: adds verify-only
  `SlhDsaSha2_256sVerifier` (64-byte public key, 29,792-byte signature) on
  RustCrypto `slh-dsa 0.2.0`. The trait `verify` is the empty-context external
  form; an inherent `verify_with_context` supports FIPS 205 context vectors.
  This is the hash-based leg of Option B at the root of trust, not an ordinary
  operation.
- `tests/nist_acvp_slhdsa.rs`: NIST ACVP known-answer test pinned from
  `usnistgov/ACVP-Server` commit `c719d09ba78c58c8a2083f0967c23fafb2e088bc`,
  `SLH-DSA-sigVer-FIPS205/internalProjection.json`, external/pure valid tc 309
  and invalid tc 310. No network access at test time. Signing is not exercised
  (too slow); coverage is verification plus malformed-length rejection.
- **Still not wired:** ADR-030 remains Proposed (candidate). No program, API
  or stored record calls the adapter; v1 Ed25519 stays authoritative.
- **Gates:** `cargo test -p terra-crypto` **27 unit + 6 integration = 33
  passed**; `cargo clippy -p terra-crypto --all-targets -- -D warnings`
  clean; `cargo fmt --all -- --check` clean. (Note: `slh-dsa` must keep its
  default features; `default-features = false` fails on its unconditional
  `pkcs8` dependency.)

## 2026-12-08 — ADR-030 candidate: real ML-DSA/ML-KEM adapters + NIST ACVP KATs

- `terra-core/crates/terra-crypto/src/suites.rs`: concrete verify-only
  `MlDsa44Verifier` / `MlDsa65Verifier` / `MlDsa87Verifier` and `MlKem768Kem`
  using RustCrypto `ml-dsa 0.1.2` and `ml-kem 0.3.4` (pure Rust, `alloc`
  only). ML-DSA rejects malformed keys/signatures fail-closed; an inherent
  `verify_with_context` supports FIPS 204 context vectors while the trait
  `verify` stays empty-context. ML-KEM accepts the canonical 64-byte seed and,
  under a narrow `#[allow(deprecated)]`, the FIPS 203 expanded decapsulation
  key for interop.
- `tests/nist_acvp.rs`: NIST ACVP known-answer tests pinned from
  `usnistgov/ACVP-Server` commit `c719d09ba78c58c8a2083f0967c23fafb2e088bc`
  — ML-DSA external/pure valid+invalid for 44/65/87, ML-KEM-768
  encapsulation, decapsulation and implicit rejection. No network access at
  test time.
- **Still not wired:** ADR-030 remains Proposed (candidate). No program, API
  or stored record calls the adapters; v1 Ed25519 stays authoritative.
- **Gates:** `cargo test -p terra-crypto` **26 unit + 5 integration = 31
  passed**; `cargo clippy -p terra-crypto --all-targets -- -D warnings`
  clean; `cargo fmt -p terra-crypto -- --check` clean.

## 2026-12-08 — ADR-030 candidate: post-quantum crypto-agility surface + `terra.manifest.pq.v2`

- **ADR-030 (Proposed, candidate; Q-036; R-049/R-050):** new workspace crate
  `terra-core/crates/terra-crypto` defines the verify-only `SignatureScheme`
  and `KeyEncapsulation` traits, a static algorithm registry with frozen wire
  IDs, lifecycle states and downgrade guards (`CryptoPolicy::NATIVE_PQ_FIRST`),
  a 32-byte multi-scheme `pq_keyset_root` / `pq_keyset_epoch` commitment helper,
  and the additive `terra.manifest.pq.v2` envelope. The envelope keeps the
  SHA-256 content address and signs `terra.manifest.signature.pq.v2\0 ||
  algorithm_id || keyset_epoch || keyset_root || SHA3-384(payload)`.
- **No runtime change:** the existing v1 Ed25519 path in
  `geo-engine/src/manifest.rs` and the `(content_address, publisher)` storage
  rule in migration `0044` remain authoritative. No PQ verifier is wired into
  the program or API; full keys are not stored on-chain; the Q-009 Groth16
  ceremony remains the immediate security gate.
- **Gates:** `cargo test -p terra-crypto` **22/22**,
  `cargo clippy -p terra-crypto -- -D warnings` clean,
  `cargo fmt -p terra-crypto -- --check` clean.

## 2026-11-27 — Q-033(b) staged rollout + Q-035(a) content-addressed geometry (founder authorized)

- **Q-033(b) stage 1 (ADR-028; REQ-060; R-047):** the founder funded a staged
  rollout with per-type acceptance tests. `scripts/generate-indexer-decoders.py`
  now decodes **every** account in `idl/terra_registry.json` (`ALL_ACCOUNT_NAMES`,
  `decode_any`, full discriminator map, 82 per-type acceptance tests); CI pins
  the generated `api/src/indexer_decoders.rs` with `--check`. New forward
  migration `0060_chain_accounts_generic_mirror.sql` (applied to Supabase) adds
  a `chain_accounts` mirror with ADR-026 provenance and a trigger-maintained
  hash. `mirror_account()` calls `decode_any()` before the eight typed
  projections, so every IDL account type is chain-derived and auditable while
  only the original eight have typed tables/routers. `AccountProvenance::verified()`
  now normalizes empty/whitespace signatures to `unverified()` — no code path
  can store `Some("")` as a real transaction.
- **Q-035(a) (ADR-029; REQ-061; R-048):** new on-chain account
  `ParcelGeometryArtifact` at PDA `["parcel_geometry_artifact", parcel,
  content_hash]` and instruction `register_parcel_geometry_artifact(content_hash,
  storage_uri)`; holder-only, idempotent for the same digest/URI, and rejects
  URI substitution. `Parcel`'s Borsh layout is unchanged. Forward migration
  `0061_parcel_geometry_artifacts.sql` (applied) adds the typed artifact mirror
  and `parcel_geometry_uploads`. Signed `PUT
  /api/v1/parcels/{parcel_pda}/geometry-artifact` stores raw GeoJSON under
  `sha256(bytes)` with a required `X-Content-SHA256`. Chain-only parcels are
  materialized only when the artifact has a real tx signature, the on-chain URI
  matches the stored ref, `sha256(bytes) == content_hash`, and the re-derived
  `sha256(JSON.stringify(coordinates[0])) == Parcel.geometry_hash`; otherwise
  no row is invented. `/mirror/audit` covers both new tables.
- **Gates:** `cargo check -p terra-registry` and `cargo check -p terra-api`
  clean; IDL regenerated (180 instructions / 83 accounts) after the program
  change and synced to `terra-web/src/idl`; decoder generator `--check` PASS;
  `cargo fmt --check` and `cargo clippy -- -D warnings` clean; full API suite
  **272/272** with `DATABASE_URL` against Supabase (migrations 0058–0061
  applied), registry lib tests **167/167**, frontend `tsc -b` + vitest
  **143/143** + `pnpm build:check` PASS. BPF integration test
  `register_parcel_geometry_artifact_is_content_addressed_and_holder_only`
  added (CI-authoritative locally: no AVX). Commit/merge to `main` authorized
  by the founder.

## 2026-11-27 — Indexer 1d/1e: IDL decoders + honest confirmation (committed; dev → main checkpoint)

- **Source-audit defects fixed (ADR-027; R-042–R-046):** hand-written Borsh
  offsets (u8/u16 instead of u32 LE) replaced by generated IDL decoders
  (`terra-core/scripts/generate-indexer-decoders.py` →
  `api/src/indexer_decoders.rs`), pinned in CI with `--check`; the read model
  now mirrors eight account types (added `Rights`, `ThreeDModel`,
  `SpatialSnapshot`) in two phases so FK-dependent rows follow their parents.
  `Rights.parcel` is resolved as the Parcel PDA and the holder is the real
  base58 wallet from `Rights.holder`, never the PDA. Parcel `chain_verified`
  now requires both a real transaction and a match between the on-chain
  `geometry_hash` and `sha256(JSON.stringify(coordinates[0]))` recomputed from
  the submitted GeoJSON stored by forward migration `0059_parcel_source_geometry.sql`
  (applied to Supabase). Rows without source bytes or with a mismatched hash
  stay `FALSE`/`NULL`/`NULL`; chain-only parcels are never fabricated because
  `parcels.geometry` is `NOT NULL` and guarded.
- **Forward migration `0058_indexer_mirror_honesty.sql` (applied to Supabase):**
  adds `rights.onchain_id` + partial unique index and includes it in the
  rights mirror hash; corrects `verification_attestations_onchain` defaults
  to `FALSE`/NULL/NULL and downgrades pre-existing bogus provenance.
  `/mirror/audit` now covers `claims_onchain` with the 0057 trigger hash; its
  parcels and rights recomputation SQL was updated for 0059/0058. No applied
  migration was rewritten (ADR-011).
- **Metered-RPC hardening:** the 15 s hard-coded full-account poll became
  env-driven (`TERRA_INDEXER_ENABLED`, `TERRA_INDEXER_POLL_SECS`,
  `TERRA_INDEXER_RPC_TIMEOUT_SECS`, `TERRA_INDEXER_MAX_BACKOFF_SECS`,
  `TERRA_INDEXER_BATCH_SIZE`; defaults 60 s/30 s/300 s/100), with a header-only
  discriminator scan, batched `getMultipleAccounts`, and exponential backoff.
- **Gates:** `python3 scripts/generate-indexer-decoders.py --check` PASS;
  `CARGO_INCREMENTAL=0 cargo check -p terra-api` clean;
  `CARGO_INCREMENTAL=0 cargo test -p terra-api` **182/182** with `DATABASE_URL`
  against Supabase; `git diff --check` clean. Frontend unchanged, so frontend
  gates were not re-run. Founder later authorized the commit/merge; this work
  is included in the 2026-11-27 `dev → main` checkpoint.

## 2026-11-27 — Chain indexer P0 hardening (committed; dev → main checkpoint)

- **Source-audit defects fixed in `api/src/indexer.rs`:** (1) the indexer
  queried `claims_onchain` although no migration created it — the first Claim
  PDA would fail `SELECT id FROM claims_onchain`, `?` would abort the entire
  15 s poll, and every later account (including parcels) would stop mirroring;
  (2) spatial-asset and geometry-version upserts never wrote
  `chain_verified`/`chain_slot`/`chain_signature`; (3) all upserts bound an
  empty-string signature and the poll-time slot, so `chain_verified` meant
  "seen during a scan". Fixed by forward migration
  `0057_claims_onchain_mirror.sql` (applied to Supabase; 20 columns verified
  including provenance + `mirror_hash` trigger), per-account error isolation,
  and `AccountProvenance` resolved from `getSignaturesForAddress` (newest
  non-failing transaction) and bound on INSERT/UPDATE for all five decoded
  account types. Failed lookups write `FALSE`/`NULL`/`NULL`, never fabricated
  confidence. ADR-026; R-039–R-041; REQ-055 updated. No applied migration was
  rewritten (ADR-011) and no founder-gated backend control was changed.
- **Two latent bugs exposed by the new DB-backed test:** geometry INSERT had
  24 target columns but only 23 value expressions (missing `chain_signature`),
  and `asset_pubkey` was hex while its FK requires base58
  `spatial_assets_onchain.pubkey` — geometry-version mirroring had never
  succeeded against PostgreSQL. Both fixed in the same forward change.
- **Gates:** `CARGO_INCREMENTAL=0 cargo check -p terra-api` clean;
  `CARGO_INCREMENTAL=0 cargo test -p terra-api` **173/173** with `DATABASE_URL`
  against Supabase (7 new indexer tests, including 3 DB-backed). Only 3
  pre-existing `runtime.rs` `unused_must_use` warnings. Frontend files
  unchanged, so frontend gates not re-run. Founder later authorized the
  commit/merge; this work is included in the 2026-11-27 `dev → main` checkpoint.

## 2026-11-27 — Branch sync + public-demo bundle hygiene; audit findings registered (no backend changes)

- **Branch sync (founder request):** local `dev` tracked `origin/main` by mistake.
  Reset upstream to `origin/dev` and pushed the one pending commit
  (`2cbfb55..dfc65de`, `ci/test: run push CI on main only; improve smoke bundle
  warning`). `dev = origin/dev = origin/main = dfc65de`; local `main` remains
  `7b930ef` (untouched). GitHub Pages publishes from `dev`.
- **Frontend-only production config guard:** `src/lib/constants.ts` now resolves
  endpoints through `resolvePublicEndpoint` — loopback API bases and keyed RPC
  URLs are stripped from production builds (dev/E2E keeps them; explicit
  `VITE_ALLOW_EMBEDDED_RPC_KEY=1` opt-in exists). New `constants.test.ts` (5
  cases), and `scripts/check-bundle.mjs` §5 fails `dist/` containing a loopback
  API base or embedded key. `deploy-pages.yml` no longer passes the Helius
  secret; it uses public devnet RPC and `pnpm build:check`. Verified:
  `tsc -b` clean, vitest **143/143**, `build:check` PASS (entry 327.8 kB gz,
  Cesium 1072 kB gz lazy, total 1907.8 kB gz); built `dist/` contains
  `https://api.devnet.solana.com` + the hosted API base and no dev
  endpoints/keys. The previously published key must be **rotated** by the
  founder (it is public in old bundles) — R-034.
- **Book reconciliation (documentation only):** the premium-category
  discrepancy is a scope confusion, not a contradiction — the off-chain
  artifact-retrieval guarantee exists (`api/src/routes/runtime.rs:462-491`,
  CI-tested with `DATABASE_URL`); the on-chain validator-selection guarantee /
  protocol-side candidate discovery remains pending (A11 note, CURRENT §Next
  up). Registered the pasted audit findings not already covered by R-003,
  R-006, R-011, R-022–R-024, R-029 and Q-009 as R-034–R-038 + Q-032: OSM not
  loaded, evidence durability unprovisioned, VRF oracle unset, free-tier
  spin-down of maintenance/indexer, and deployer-key concentration. ZK
  ceremony/audit, bounded pause/multisig, reviewer randomization, RFC-005
  governance, external audit/fuzzing and time-warp CI remain founder-gated
  and were **not** implemented in this frontend-only change.
- **Honest gate note:** `pnpm exec eslint .` reports 27 pre-existing errors
  (10 warnings) in 8 files; ESLint is not a CI gate. Not fixed here — recorded
  as frontend debt, does not affect build/tests.

## 2026-11-23 — Full doc sync: edition 2024 migration + MVP demo release + test baselines

- **Edition 2024 migration** (`1d495d5`): all 5 workspace crates migrated from
  Rust edition 2021 to 2024 — `terra-core/Cargo.toml` (workspace.package),
  `programs/terra_registry/Cargo.toml`, `programs/terra_identity/Cargo.toml`,
  `api/Cargo.toml`, `geo-engine/Cargo.toml`, `zk-membership/Cargo.toml`.
  `cargo check --workspace` clean; all tests green (registry lib 164/164,
  API 166/166, identity 23/23, geo 45/45+1, zk-membership 6/6).
- **MVP demo release** (`15af9fc`): terra-web v0.1.0 — `/demo` scenario
  player, `/mvp` Intent 5 flow, `/verify`, `/atlas`, `/lab` all functional;
  `tsc` clean, vitest 138/138, build:check PASS (entry 303 KB gz, Cesium
  1098 KB gz, total 1908 KB gz). Built for GitHub Pages at `TERRA_BASE_PATH=/terra/`
  (dist originally prepared for static subpath hosting; canonical host is now Vercel).
- **Test baselines updated**: registry lib 164 (was 154), API 166 (was 151),
  geo 45/45+1 (was 42/42+1), identity 23/23, zk-membership 6/6 (new),
  frontend vitest 138/138 (was 134/134).
- **AGENT_GUIDE.md gates** updated: edition 2024, added zk-membership test
  target, updated geo baseline.

## 2026-11-23 — Book-of-intents audit reconciliation (claims 1–7 verified against code)

- **Verified closed in code (committed in the 2026-11-27 checkpoint):** `transfer_admin`/`accept_admin` two-step admin handoff (`validator_registry.rs:177-222`); `remove_validator` admin-only in bootstrap, peer-consensus requires endorsement quorum (`validator_registry.rs:424-494`); `set_validator_active` deactivation blocked in peer-consensus (`recovery.rs:83-87`); `check_quorum_reachable` counts live `ValidatorActivityTracker` accounts with `ACTIVITY_WINDOW_SECS` liveness (`recovery.rs:117-158`); `aggregate_signature` stores detached Ed25519 validator signatures over `credential_endorsement_message`, and `verify_credential` requires the prover's signature over `credential_proof_statement` — both offline-verifiable (`zk/mod.rs:711-790, 809-883`); `prove_replica` fails closed (503) without `VRF_ORACLE_PUBKEY`, SHA-256 fallback removed (`api/src/routes/providers.rs:661-729`); `verify_ownership_proof` requires `disclosure_type == MEMBERSHIP (0)`, matching circuit and API (`zk/mod.rs:505-508`; `zk-membership/src/circuit.rs:95`; `api/src/routes/zk_proofs.rs:428`).
- **Fixed (non-breaking docs):** `config.rs` `vrf_oracle_pubkey` comment no longer describes a removed SHA-256 fallback; `IMPLEMENTATION_STATUS.md` B4 row corrected (PoP requires the pinned oracle key, fail-closed).
- **Still open (security-consequence decisions → founder authorization; not implemented here):** `pause_program` indefinite, no expiry (R-022); ZK production ceremony + external circuit audit + G2 subgroup checks (Q-009/Q-006); reviewer VRF randomization for security/privacy assignments (REQ-032/Q-014); off-chain privacy enforcement middleware not started (R-023/R-024, Q-016); `security.rs` RFC-016 core has 9 native tests only — not in the 308-test BPF/CI suite (Q-006 mainnet gate); 7-day unbonding / 90-day guardianship grace / 48h injection timelock guard-tested but never time-executed against real clock (Q-001 devnet); slashing economics never adversarially simulated (R-003); audit is internal.
- No commits made (AGENT_GUIDE §7: commit only when the founder asks).

## 2026-11-23 — Audit hardening: PoP fail-closed, real credential signatures, admin handoff

- **Storage PoP fails closed** (`api/src/routes/providers.rs`) — removed the
  SHA-256(challenge || content_address) fallback. Without `VRF_ORACLE_PUBKEY`,
  `challenge_replica`/`schedule_pop_challenges` issue nothing and
  `prove_replica` returns 503; a digest did not prove continued possession.
- **Threshold credentials carry real signatures** (`zk/mod.rs`, `lib.rs`) —
  `sign_credential` now takes a detached Ed25519 signature over a canonical
  `credential_endorsement_message` (domain + request hash + purpose +
  disclosure + region + prover), verified through the runtime precompile.
  `ThresholdCredential.aggregate_signature` stores the concatenated 64-byte
  signatures in signer order, so third parties can verify them offline. The
  old pubkey||request_hash concatenation was not a signature.
- **Admin handoff + peer guards** (`validator_registry.rs`, `recovery.rs`) —
  two-step `transfer_admin`/`accept_admin`; in peer-consensus mode the admin
  can no longer remove a validator unilaterally or deactivate one via
  `set_validator_active`; `check_quorum_reachable` counts live
  `ValidatorActivityTracker` accounts instead of `validators.len()`.
  Bounded pause + multisig upgrade authority remain open (R-022).
- **Disclosure drift closed** — on-chain `verify_ownership_proof` accepts only
  `MEMBERSHIP` (0), matching the circuit/API; the lab panel now reflects this.
- **ZK tooling/docs** — `make zk-dev-setup` / `make zk-info` / `make test-zk`;
  `scripts/zk-ceremony.sh` now refuses to run until a constraint-equivalent
  circom port exists (the production circuit is arkworks-native); Q-009,
  A14, R-006/R-022, README, runbook, and the deep audit report updated.
- **Removed** the non-compiling `zk_prover_verifier_e2e_zkey` block: it used a
  nonexistent zkey, an empty Merkle path, and a placeholder circuit, and
  duplicated the real-circuit E2E.

## 2026-11-21 — Full end-to-end Groth16 ZK membership proof pipeline

- **ZK prover→verifier E2E** (`programs/terra_registry/tests/integration.rs`:
  `zk_membership_prover_verifier_e2e`) — register zone set, pin VK hash via
  `update_verification_key_hash`, generate ownership root with Poseidon Merkle
  root (`generate_ownership_root`), arkworks generates a real Groth16 proof
  (`Groth16::<Bn254>::create_random_proof_with_reduction` over
  `terra-zk-membership::MembershipCircuit`), on-chain `verify_ownership_proof`
  accepts via `alt_bn128` pairing equation; tampered proofs rejected at the
  pairing equation (line 520).
- **`terra-zk-membership/src/circuit.rs`** — zone field decoded mod-Fr so
  arbitrary 32-byte `zone_set.key()` identifiers map to valid BN254 scalars;
  new test `test_zone_bytes_greater_than_modulus` (ADR-025).
- **`terra-zk-membership/src/bin/zk-info.rs`** — prints `verification_key_hash`
  / encoded frame to wire setup into `update_verification_key_hash`.
- **`terra-core/scripts/zk-dev-setup.sh`** — generates dev-only
  proving/verifying keys and emits an env file pinning `SHA-256(VK frame)`
  (`.zk/` gitignored; ceremony tooling remains dev-only).
- **Registers:** `IMPLEMENTATION_STATUS.md` A14 → `1 – IMPLEMENTED AND
  VERIFIED` (BPF suite now **308/308**); `REQUIREMENTS_TRACEABILITY.md` REQ-012
  → status 1 with named E2E test; `RISK_REGISTER.md` R-006 updated; Q-009
  → status 1 (consumers mapped); `ARCHITECTURAL_DECISIONS.md` ADR-025 added.
- Tests: registry BPF **308/308** (incl. new ZK E2E), zk-membership **6/6**,
  mvpVerifier **8/8**. Clippy/fmt clean. No `target/` or `.zk/` artifacts
  committed.

- **Migration 0055** (`0055_provider_settlement_multi_asset.sql`) — replaces
  `CHECK (currency='USDC')` with a `settlement_assets` registry; renames
  `*_micro_usdc` columns to `*_micro_units`; adds `currency` to leaves and binds
  it into the leaf hash (`terra:settlement:leaf:v2`); clears pre-launch test
  epochs because the hash domain changed.
- **Default asset is native SOL** — no issuer, no country. USDC/EURC are opt-in
  rows; adding any rail is an `INSERT`, not a redeploy.
- **Provider choice** — `storage_providers.payout_currency` plus signed
  `POST /providers/{id}/payout-currency`; `NULL` means the default. Epoch close
  only includes providers whose effective currency matches, so a non-default
  rail never pays someone who did not opt in.
- **API** — `GET /providers/settlement/assets`; `currency` on close/proof/claim;
  renamed rate/min/total/amount fields.
- **Risk register R-033** — payment-layer issuer censorship documented;
  "censorshipless" is not claimed for payout rails, only for the data plane.
- Tests: API 164/164 (was 161; adds currency-bound leaf rejection and
  opt-in-only epoch membership).

## 2026-11-16 — Sprint B: Real write path — delete `tx_prep.rs`, IDL/client `program.methods`, fix identity PDAs

- **`tx_prep.rs` deleted** — all server-side placeholder transaction builders removed; every write now uses client-side IDL `program.methods` with real PDAs, discriminators and signers.
- **Identity PDA fix** — `identityPda`/`successionPda` now derive on `terra_identity` program ID (was incorrectly on `terra_registry`).
- **IDLs generated and synced** — `idl/terra_registry.json` (176 instructions), `idl/terra_identity.json` (8 instructions); `make idl` / `build.sh` sync generated IDLs into tracked `idl/` directory; web copy refreshed by `build.sh`.
- **UI wired** — `/console` and parcel panels wired to the real write loop.
- Commit `76d85df`.

## 2026-11-16 — Sprint C: Chain indexer + DB-vs-chain mirror audit

- **`api/src/indexer.rs`** (new) — polls `terra_registry` program accounts, decodes Anchor `Parcel` + `VerificationAttestation` accounts by discriminator, upserts mirror rows with `chain_verified=true`, `chain_slot`, `chain_signature`; spawns as background tokio task from `main.rs`.
- **Migration 0051** (`0051_chain_verified_columns.sql`) — adds `chain_verified`/`chain_slot`/`chain_signature` to `parcels`, `rights`, `spatial_assets_onchain`, `geometry_versions_onchain`, `three_d_models_onchain`, `spatial_snapshots_onchain`.
- **`GET /mirror/audit`** extended — covers 7 tables + `verification_attestations_onchain`, reports `unverified_rows` per table and flags `chain-unverified` drift.
- **Migration 0052** (`0052_verification_attestations_mirror.sql`) — mirror table for `verification_attestations_onchain` (was missing from migration 0048).
- Commit `ac754f6`.

## 2026-11-16 — Sprint E (completed): Routing/economics hardening — VRF routing, anti-spam bond, premium-category routing

- **VRF-verified routing** — `geo-engine/src/reach.rs` `route_between` Dijkstra with `from_node_id`/`to_node_id` node-id topology on `RoadSegment`; API `GET /geo/route` returns `geometry`, `distance_m`, `segment_ids`; `route_task` instruction takes `vrf_randomness` argument; `prove_replica` verifies `SHA-256(challenge + content_address)` via Ed25519 precompile; oracle independence enforced (`oracle ≠ winner/candidate/requester`); Q-007 resolved.
- **Anti-spam bond** — `storage_providers.stake_bond` + `wallet_address` (migration 0053); refundable bond slashed on failed PoP.
- **Premium-category routing** — `GET /providers` supports `premium_category` filter (only bonded providers with `stake_bond > 0`); `GET /providers/replication-audit` enforces N-of-M ≥2 provider classes.
- **Reliability derived from challenge results** — `reliability_score` derived from `last_proof_at` in `prove_replica`, not self-declared at 1.0.
- Commit `8cd7aa9`.

## 2026-11-16 — Sprint F (completed): Evidence durability — IPFS backend, quarantine + TTL

- **`StorageBackend` enum** (`Local`/`Ipfs`/`S3`) in `api/src/storage.rs` — IPFS pinning via `IPFS_API_URL`/`IPFS_GATEWAY_URL` env vars; S3-compatible (incl. Cloudflare R2) via `S3_BUCKET`/`S3_REGION`/`S3_ENDPOINT`/`S3_ACCESS_KEY`/`S3_SECRET_KEY` env vars; content-addressed storage via `store_content_addressed`.
- **Quarantine + TTL** on `evidence_uploads` — `quarantined`, `quarantine_reason`, `ttl_seconds`, `expires_at` columns (migration 0053).
- **Honest labeling** — `storage.rs` documents that Local-only backend is the only production path until IPFS/S3 is configured and funded.
- Migration 0053 (`0053_evidence_durability_and_provider_economy.sql`) — all new columns + check constraints + indexes.
- Commit `0f0a052`.

## 2026-11-17 — Sprint E/F completion — VRF oracle pinning, settlement rail, real MVP verifier

- **`api/src/config.rs`**: Added `VRF_ORACLE_PUBKEY` env var + config field; `AppState` now carries `vrf_oracle_pubkey`.
- **`api/src/routes/providers.rs`**: `prove_replica` verifies Ed25519 signature from the oracle authority when `VRF_ORACLE_PUBKEY` is set; falls back to legacy `SHA-256(challenge + content_address)` when unset. `CreateProviderRequest` accepts `stake_bond` + `wallet_address`; `ProviderRow` exposes them. `ListProviders` supports `premium_category` filter (only bonded providers). `CreateReplicaRequest`/`ReplicaRow` expose `content_address`, `access_count`, `bytes_served`.
- **`api/src/routes/runtime.rs`**: `GET /runtime/assets` increments `access_count` per replica returned; new `POST /runtime/assets/{id}/{version}/access` records `bytes_served` after client fetch confirmation.
- **`terra-web/src/lib/runtime.ts`**: `fetchComponentAsset` calls `recordAssetAccess` after successful fetch; new `recordAssetAccess` function calls `POST /runtime/assets/{id}/{version}/access`.
- **MVP verifier**: `MvpFlowPage.tsx` performs real Ed25519 verification (scene grounding, VC digest, dual-sign residency) — not just format checks.
- **Settlement rail**: `provider_settlement_epochs` + `provider_settlement_leaves` tables (migration 0054) for Merkle-claim USDC payouts.
- Commit `9736a14`.

## 2026-11-17 — Fix: Accuracy pass on DEEP_AUDIT_REPORT.md

- Corrected BPF results (307/307 passing, not 229/307).
- Fixed ZK proof status (terra-zk-membership implemented, not a placeholder).
- Fixed IPFS backend status (wired via `IPFS_API_URL`/`IPFS_GATEWAY_URL`, not "not implemented").
- Verified program IDs match `declare_id!`.
- Commit `d58ff85`.

## 2026-11-17 — Docs: Sync Book of Intents with delivered Sprints B, C, E (partial), F

- `work/CURRENT.md` — Sprint B/C marked delivered; Sprint E partially delivered (VRF routing + anti-spam bond + premium-category routing); Sprint F delivered (IPFS backend option + quarantine + TTL).
- `IMPLEMENTATION_STATUS.md` — B4 (VRF routing), B16 (migration 0047/0048), B18 (stake_bond/wallet_address/content_address), E4 (sprints 001–062); verification baselines updated (BPF 229→307/307, vitest 130/130).
- `REQUIREMENTS_TRACEABILITY.md` — REQ-053 delivered; REQ-054 delivered; REQ-055 delivered; REQ-056 SPECIFIED ONLY (Q-001); REQ-057 PARTIALLY IMPLEMENTED; REQ-058 PARTIALLY IMPLEMENTED; REQ-059 RESEARCH REQUIRED.
- `OPEN_QUESTIONS.md` — Q-007/Q-008 already IMPLEMENTED AND VERIFIED; Q-013 CODE HALF IMPLEMENTED; Q-019/Q-020/Q-021 DECISION PROPOSED.
- Commit `2c01803`.

## 2026-11-16 — Sprint A: Surfpool localnet + full lifecycle smoke

- **Committed generated IDLs** under `terra-core/idl/`:
  `terra_registry.json` (176 instructions; sha256
  `8ef100d7eda246ddc03eca4bb557362b33b4d2087fd5709ce101c5bb1000de8e`) and
  `terra_identity.json` (8 instructions; sha256
  `78f766ebbbf42869eec593951888cfad759cde4b8f78bf563f4bad5261c49865`).
  `make idl` and `build.sh` now sync generated IDLs into the tracked `idl/`
  directory; `build.sh` still refreshes the web copy.
- **Surfpool runbook** (`terra-core/txtx.yml`,
  `terra-core/runbooks/deployment/`) pins instant Surfnet deployment for local
  and CI use. This is a Surfnet-only shortcut; the real RPC deploy path is
  exercised on devnet in Sprint D.
- **`terra-core/tests/localnet_e2e.ts`:** nine lifecycle phases against
  deployed programs, built only from the IDL and client-side
  `program.methods` — registry bootstrap; two validators with
  profile/availability/reputation; parcel + ownership + granted USAGE right;
  claim + evidence + two observations; two attestations + quorum verify;
  task requirement/fee policy/quote/coverage/fund/route/result/reward;
  spatial asset + 2-of-2 geometry verification + snapshot; sale escrow
  create/deposit/accept + `surfnet_timeTravel` settlement; second parcel
  dispute + two-validator freeze.
- **`terra-core/scripts/run-localnet-e2e.sh`:** starts Surfpool offline,
  creates an ephemeral payer/authority keypair when absent, stages IDLs, waits
  for both program accounts, runs the smoke, dumps logs on failure, and tears
  down.
- **CI:** `lib-tests` uploads both SBF artifacts; new `localnet-e2e` job
  installs pinned Surfpool 1.7.0, downloads the artifacts, and runs the same
  script. No AVX requirement.
- **Book:** REQ-053…REQ-059 added; sprint notes 056–062 written; CURRENT.md
  rewritten (previous ledger archived). Verified locally: 9/9 phases passing
  (normal HOME and clean HOME), and CI run `43855396029` is green (all five
  jobs including Localnet Lifecycle E2E). No public-cluster claim yet.

## 2026-11-15 — Sprint 055: Runtime scene resolution grounded in signed manifests

- **`api/migrations/0047_runtime_signed_manifest_binding.sql`:** adds nullable
  `signed_content_address` to `world_manifests`, binding a runtime manifest to a
  verified publisher-signed `terra.manifest/v1` envelope in `signed_manifests`.
- **`api/src/routes/runtime.rs`:** `GET /runtime/scene/{manifest_id}` resolves
  from the re-verified signed envelope when a binding exists (fail-closed: a
  missing or unverifiable bound envelope is an error, never a silent fall back
  to mutable rows); each scene node carries the object's `content_address`; the
  legacy `manifest_objects` path remains for unbound manifests. Extracted
  `load_verified_signed_manifest` shared with `GET /manifests/signed/{address}`.
  Scene resolution stays read-only (no `scene_graphs`/`scene_nodes` writes on
  GET).
- **`terra-web/src/lib/runtime.ts`:** `SceneNodeRow` carries `content_address`.
- New DB-gated tests: `resolve_scene_grounded_in_signed_manifest` (scene nodes
  match the signed payload with content addresses) and
  `resolve_scene_bound_to_missing_envelope_errors` (fail-closed).
- Verified locally: API **153** (incl. the 2 new signed-scene tests), registry
  **154**, vitest **126**, tsc/fmt/clippy clean, frontend build:check within
  budget. Commits pending (working tree).

## 2026-11-15 — Sprint 054: Runtime trust anchoring, data-plane addressing, CI repair

- **CI repair:** migration `0046` used `//` comments, which PostgreSQL rejects;
  the registry and identity SDK tests compared `&&str == str`; the runtime
  asset SQL kept literal `\` continuations; the ProgramTest security suite ran
  before the SBF artifacts were built; and the jurisdictional-restriction test
  Borsh-encoded `Option<i64>` in 8 bytes instead of 9. All fixed — CI had been
  red since Sprint 048.
- **`components.rs`:** removed Sprint 052's invalid comparison of the canonical
  `geometry_digest` with the raw artifact SHA-256; added `resolve_package_id`
  so artifact PUT and GET accept `component_id` text or UUID; private artifact
  auth now signs the path actually requested; upload tests sign the exact body.
- **`runtime.rs`:** `GET /runtime/assets/{id}/{version}` returns up to five
  ranked replicas with `content_address` (Terra `component_artifacts` first,
  provider `checksum` fallback); scene resolution is read-only and now selects
  `spatial_extent`; added two DB-gated tests.
- **`terra-web/src/lib/runtime.ts`:** client verifies fetched provider bytes
  against `content_address`, skips providers with no address, falls back to the
  data-plane artifact, and requires `x-content-sha256` on artifact responses.
- **Protocol boundary:** `POST /components` rejects simulated/designed/proposed/
  speculative provenance; added ADR-024 and `docs/app-overlay-anchoring.md`.
- Verified locally: API **151**, registry **154**, vitest **126**, tsc/fmt/
  clippy clean (DB-backed tests skip without `DATABASE_URL`). Commits
  `1a35af6`, `448b3ad`, `71637e3`, `f5a993a`, `4ed19ab`; CI run
  `43770888271` green — API **151** (PostgreSQL + migrations), registry
  **154**, identity **7**, RFC-016 security **9**, RFC-012 **21**, geo
  **42**, BPF integration **307**, frontend tsc/vitest **126**/build green.

## 2026-11-14 — Sprint 053: Remove `terra-geom-v1`, keep only `terra-geom-v2`

- Deleted `geo-engine/src/canonical.rs` (v1) and its re-exports; `sdk_meta`,
  RFC-013/RFC-015, `canonical-geometry-digest.md`, READMEs and status registers
  now name `terra-geom-v2` only. `reconstruction.rs` uses
  `geometry_digest_hex_v2`; migration 0035 remains as an applied historical
  record.
- Commit `9f05f83`. Gate: workspace check/clippy/fmt clean; `terra-geo` lib
  42 passed. CI run `43630959959` exposed the migration and registry test
  failures repaired in Sprint 054.

## 2026-11-14 — Sprint 052: Proof-of-possession for component artifact replicas

- **`terra-core/api/migrations/0046_provider_proof_of_possession.sql`** (new): adds
  `last_challenge` (TEXT) and `last_proof_at` (TIMESTAMPTZ) columns to
  `provider_replicas` for content-addressed artifact proof-of-possession
  (RFC-017 §2)
- **`terra-core/api/src/routes/providers.rs`**: adds
  `POST /providers/{id}/replicas/{replica_id}/challenge` — generates and stores
  a random challenge for a replica provider; and
  `POST /providers/{id}/replicas/{replica_id}/prove` — verifies
  `SHA-256(challenge + content_address)` proof submitted by the provider,
  updating `last_proof_at` on success
- **`terra-core/api/src/routes/components.rs`**: `upload_component_artifact`
  now verifies the uploaded content address against the component's declared
  `geometry_digest` (RFC-015 rule 1: digest integrity at upload time); public
  component artifact uploads now require signed authentication (no public
  write)
- Verified: `cargo check --workspace` clean; `cargo clippy --workspace -- -D
  warnings` clean; `cargo fmt --all --check` clean
- **Correction (Sprint 054):** the `geometry_digest` comparison was invalid —
  it is the canonical geometry digest, not the SHA-256 of raw artifact bytes.
  The check was removed; `validate_with_geometry` remains the rule-1 gate.
  The claim that frontend verification anchored to a signed manifest was also
  overstated; Sprint 054 adds recorded-content-address verification.

## 2026-11-14 — Sprint 050: Fix submit_component auth (REQ-026/B15)

- **`terra-core/api/src/routes/components.rs`**: `submit_component` now requires
  `auth: SignedRequest` and verifies the Ed25519 signature against
  `API_AUTHORITY_PUBKEY` before inserting a component package. Previously any
  caller could submit a component without authentication (B15 gap).
- Added `signed_submit_request()` test helper that constructs a properly signed
  `SignedRequest` (SHA-256 body hash + Ed25519 signature over
  `POST\n/api/v1/components\n{body_hash}\n{timestamp}`).
- Updated all 3 `submit_component` test call sites to pass the signed request
  and use `ApiAuthority(Some(key))`.
- Verified: `cargo check --workspace` clean; `cargo clippy --workspace -- -D
  warnings` clean; `cargo fmt --all --check` clean

## 2026-11-14 — Sprint 051: Security hardening — submit_component auth, SecurityRequest.subject, PrivacyState writes, complete_assignment auth

- **`terra-core/api/src/routes/components.rs`**: `submit_component` requires
  `auth: SignedRequest` and verifies the Ed25519 signature against
  `API_AUTHORITY_PUBKEY` before inserting a component package (Sprint 050 fix
  carried into this sprint's commit set).
- **`terra-core/programs/terra_registry/src/security.rs`**: `SecurityRequest.subject`
  now set to `requester.key()` on `submit_security_request` (was `Pubkey::default()`);
  `finalize_decision` now writes a `PrivacyState` account for the subject with
  `state`, `remedy`, and `restriction_request` fields.
- **`terra-core/api/src/routes/workers.rs`**: `complete_assignment` now requires
  `auth: SignedRequest` and verifies the Ed25519 signature against
  `API_AUTHORITY_PUBKEY` (fail-closed).
- Verified: `cargo check --workspace` clean; `cargo clippy --workspace -- -D
  warnings` clean; `cargo fmt --all --check` clean

## 2026-11-13 — Sprint 049: SDK standard shift — terra-identity + terra-registry SDKs declared + RFC protocol alignment

- **`terra-core/programs/terra_identity/src/lib.rs`**: new `sdk_meta` module declaring the Terra
  Identity SDK (`terra-identity` v0.1.0) identity per directive §3 / §12 — SDK
  name, version, capabilities (identity-binding, succession, guardianship),
  schema versions (RFC-006, Identity PDA v1, Succession PDA v1), direct crate
  dependencies (anchor-lang), security assumptions, upgrade/migration behavior;
  unit test `sdk_metadata_is_well_formed`
- **`terra-core/programs/terra_registry/src/lib.rs`**: new `sdk_meta` module
  declaring the Terra Registry SDK (`terra-registry` v0.1.0) identity per
  directive §3 / §12 — SDK name, version, capabilities (parcel registry, rights
  model RRR, time-bound rights, validator registry, derived jobs, security),
  schema versions (RFC-007, RFC-008, Parcel PDA v1, Rights PDA v1, Succession
  PDA v1), direct crate dependencies (anchor-lang), security assumptions,
  upgrade/migration behavior; unit test `sdk_metadata_is_well_formed`
- **`docs/rfc-006-cross-border-identity-bridge-protocol.md`**: §1 references
  `terra-identity` SDK as canonical Identity account implementation
- **`docs/rfc-007-dispute-resolution-parcel-freeze-protocol.md`**: §1 references
  `terra-registry` SDK as canonical Dispute/Parcel/Rights PDA implementation
- **`docs/rfc-008-parcel-subdivision-amalgamation-protocol.md`**: §1 references
  `terra-registry` SDK as canonical Parcel/Rights/SubdivisionRecord PDA implementation
- Verified: `cargo check -p terra-registry -p terra-identity` clean;
  `cargo clippy -p terra-registry -p terra-identity -- -D warnings` clean;
  `cargo fmt -p terra-registry -p terra-identity -- --check` clean

## 2026-11-13 — Sprint 048: SDK standard shift — terra-geo SDK v0.1.0 declared + RFC-015/protocol alignment

- **`terra-core/geo-engine/src/lib.rs`**: new `sdk_meta` module declaring the Terra
  Geo SDK (`terra-geo` v0.1.0) identity per directive §3 / §12 — SDK name,
  version, capabilities (geometry digest terra-geom-v1/v2, RFC-015 component
  package conformance validator, signed manifests, quadtree discovery), schema
  versions (RFC-015, terra-geom-v1/v2, terra.manifest/v1), direct crate
  dependencies, security assumptions, and upgrade/migration behavior; unit test
  `sdk_metadata_is_well_formed` verifies the declaration
- **`docs/rfc-015-spatial-component-package.md`**: §5 names `terra-geo` SDK v0.1.0
  as the canonical RFC-015 conformance validator implementation; adds §5.1 SDK
  standard declaration; marks terra-geom-v2 promotion and conformance-validator
  location as resolved
- **`docs/book-of-intents/chapters/11-distributed-spatial-reconstruction-and-assembly.md`** §11.3: references the `terra-geo` SDK v0.1.0 as the canonical RFC-015 conformance validator implementation
- **`docs/book-of-intents/IMPLEMENTATION_STATUS.md`**: section C adds row C6
  (SDK standard declaration, status 1)
- Verified: `cargo check --workspace` clean; `cargo clippy --workspace -- -D
  warnings` clean; `cargo fmt --all --check` clean; `cargo test -p terra-geo
  --lib` 49 passed (incl. new `sdk_metadata_is_well_formed` test)

## 2026-11-13 — Sprint 047: Fix UUID/component_id mismatch in artifact retrieval

- **`terra-core/api/src/routes/components.rs`**: `GET /components/{id}/artifact`
  now accepts `Path<String>` instead of `Path<Uuid>`. When the path segment is
  not a valid UUID it is treated as a `component_id` text and resolved to the
  package UUID via `SELECT id FROM component_packages WHERE component_id = $1`.
  This fixes the frontend fallback path: `fetchComponentArtifact(componentId)`
  passes a text component_id (e.g. `parcel-1`), not a UUID.
- **`terra-core/api/src/routes/components.rs`**: new test
  `artifact_retrieval_by_component_id_text` submits a component, uploads an
  artifact, and retrieves it by component_id text.
- **`terra-web/src/lib/runtime.test.ts`**: `fetchComponentArtifact` test now
  asserts the fetch URL uses the text component_id as-is
  (`/components/comp-001/artifact`).
- Verified: `cargo check -p terra-api` clean; `cargo clippy -- -D warnings`
  clean; `cargo fmt --check` clean; `tsc -b --noEmit` clean; vitest 26/26.

## 2026-11-13 — Sprint 046a: REQ-046a cost-asymmetric anti-spam + ADR-022 node-local admission (docs only)

- **`docs/book-of-intents/REQUIREMENTS_TRACEABILITY.md`**: added **REQ-046a** — cost-asymmetric anti-spam: bonds + reputation-weighted throughput, not hard caps; honest volume never punished (status 4 – SPECIFIED ONLY; RFC-014 §6; Q-022 bond sizing).
- **`docs/book-of-intents/ARCHITECTURAL_DECISIONS.md`**: ADR-022 extended — rate limits/quotas are each provider's LOCAL policy (SubmissionPolicy defaults advisory); the protocol supplies economic Sybil resistance (bonds, fees, reputation, slashing); no mandatory central rate limiter (directive §10).

## 2026-11-13 — Sprint 046: Protocol architecture directives — RFC-014 economics + RFC-017 secure evidence intake (docs only)

- **`docs/rfc-014-protocol-economics-contributor-rewards.md`** (new): Protocol
  Economics & Contributor Rewards. Three layers (treasury inflow exists /
  RewardPolicy policy / RewardClaim outflow), cap-weighted allocation,
  utility_weight = 0 until accepted-and-used, refundable staging bond, Sybil
  resistance without fixed global caps, Q-005 securities hard gate (no token /
  fee-yield / passive yield until counsel sign-off). Backward-compatible,
  append-only, chain-agnostic; Solana one adapter.
- **`docs/rfc-017-secure-evidence-and-accountable-validation.md`** (new): Secure
  Evidence Intake, Rendition & Accountable Validation. Invariants: document
  bytes never on-chain/in-RDBMS; signed original never modified; untrusted
  content never parsed in the API process; no self-declared trust; no OS/vendor
  lock-in; append-only. Intake pipeline (limits → quarantine → sandbox scan/CDR
  → accept/purge), disclosure tiers T0–T3, per-session rendition + forensic
  marking, sealed session attribution (threshold opening t-of-n key-holders),
  vendor-neutral Assurance Profiles AP-0..AP-3, capture-resistant viewer
  requirements, leak-tracing procedure, anti-coercion guards, acceptance tests,
  5-phase roadmap.
- **Amendments:** RFC-016 §11 Evidence Retention & Erasure (TTL, purge, key
  destruction, keyed commitments instead of plain PII hashes, no anchor until
  accepted); RFC-010 §15 Compromise fast-path (emergency freeze during RECOVERY
  grace; registry.admin cancel/revoke → council/court quorum, founder-gated);
  RFC-007 §9.5 Recovery-wallet compromise freeze trigger + sealed-attribution
  opening as dispute evidence; RFC-012 §6 rule 16 Task classes declare a minimum
  Assurance Profile; Terra File directive §7 sensitive layers never default-on,
  identity documents excluded from exports unless explicitly authorized.
- **Book registers:** REQ-041..052 (status 4 – SPECIFIED ONLY); ADR-022
  (treasury outflow-only economics); ADR-023 (quarantine + rendition, Assurance
  Profiles not OS mandates); R-027..R-032 (document-borne RCE/DoS, attestation
  bypass, securities, governance capture, mark removal/collusion, excluding
  low-resource validators); Q-019 (reward-governance council), Q-020 (Assurance
  Profile per task class), Q-021 (vendor-neutral attestation for global access).
- **Verification gate (Phase 0 — docs only):** exact body-limit/timeout values
  confirmed from code (`api/src/config.rs`: `MAX_BODY_BYTES` default 64 MiB,
  `REQUEST_TIMEOUT_SECS` default 60 s; `api/src/main.rs` security headers +
  413/408 tests); storage backend confirmed (`StorageBackend::Local` only, no
  quarantine/isolation, no retention/TTL/purge path — R-027 documents the gap).
  No code changed; no counts invented.

## 2026-11-13 — Sprint 045: Terra Atlas frontend (investor-facing planetary observation surface)

- **`terra-web/src/components/atlas/AtlasPage.tsx`** (new): investor-ready
  `/atlas` experience wrapping `GlobePage` with violet gradient mesh, glass
  window system, and guided investor tour. Route `/atlas` now points to
  `AtlasPage` (replacing bare `GlobePage`).
- **`terra-web/src/components/atlas/WindowSystem`/`AtlasWindow`** (new):
  draggable, resizable, focusable glass windows with minimize-to-dock and
  `localStorage`-persisted layout; lazy-loaded per route (Cesium stays out of
  initial graph per R-012); mobile bottom sheets `<768px`.
- **`terra-web/src/components/atlas/AssetInspector.tsx`** (new): 3D Gaussian
  Splat inspector via three.js `Points` + custom shader — no SharedArrayBuffer,
  no cross-origin isolation. Synthetic demo splat `demo-house.splat` (2.5 kB)
  labeled honestly; GLB/static fallbacks.
- **`terra-web/src/components/atlas/WalletPanel.tsx`** (new): Phantom-style
  assets/rights panel; simulated data labeled honestly; optional read-only
  Phantom connect (address + devnet balance via public RPC; no program calls,
  no signing).
- **`terra-web/src/components/atlas/LayersPanel.tsx` + `ProvenancePanel.tsx`**
  (new): map layer toggles + evidence lineage with honest status chips.
- **`terra-web/src/components/atlas/InvestorTour.tsx`** (new): 6-stop guided
  narrative overlay, skippable/replayable/reduced-motion safe.
- **`terra-web/src/lib/atlasStore.ts`** (new): zustand window layout store.
- **`terra-web/src/index.css`**: dark surfaces, violet accent, ambient gradient
  mesh, glassmorphic panels; `prefers-reduced-motion` fallback.
- **`terra-web/src/lib/locale.tsx`**: new `atlas*` keys in en/fr/ru/zh.
- **`terra-web/public/models/demo-house.splat`** (new): 2.5 kB synthetic splat.
- Verified: `tsc` clean; eslint clean; vitest **120/120**; `build:check` PASS
  (entry 308.8 kB gz ≤ 360; Cesium lazy 1098.5 kB ≤ 1200; total 1882.8 kB gz ≤ 1900).
- No `terra-core` changes; no fake chain data; all simulated surfaces labeled.

## 2026-11-13 — Sprint 043: worker identity takeover fix (REQ-038)

- **`terra-core/api/src/routes/workers.rs`**: `register_worker` no longer overwrites
  `wallet_address` on `ON CONFLICT (worker_id)` — a worker's wallet is set once at
  creation and cannot be hijacked by re-registering under a different wallet.
  Closes the REQ-038 identity-takeover vector where any caller could re-register
  an existing worker under their own wallet.
- Verified: `cargo check -p terra-api` clean; `cargo clippy -- -D warnings` clean;
  `cargo fmt --check` clean.

## 2026-11-13 — Sprint 042: P0 security & trust-chain fixes (REQ-026/026a/027/028/029–040)

- **`terra-core/programs/terra_registry/src/security.rs`**: Fixed PDA seed circular reference in `create_review_case`/`finalize_decision` (was deriving PDA from the account's own key, making review pipeline unexecutable); `finalize_appeal` now requires committee reputation + `appeal.decision == decision.key()` binding (was permissionless); added `emergency_lift` instruction with `close = requester` (was a censorship gadget with no lift path); added `AppealDecisionMismatch` and `ProtectionExpired` `TerraError` variants; added `EmergencyProtectionLifted` event.
- **`terra-core/api/src/routes/components.rs`**: `validation_state` forced to `'pending'` server-side (submitters could self-declare `independently_valid`); `upload_component_artifact` now verifies `x-body-hash` against actual request body SHA-256 (replay-with-swapped-body protection).
- **`terra-core/api/src/routes/components.rs`**: Added `sha2` dependency import for body hash verification.
- **`.github/workflows/ci.yml`**: Added `cargo test -p terra-registry --test security` to CI (`lib-tests` job) — security tests were previously never executed.
- **`terra-core/programs/terra_registry/src/lib.rs`**: Updated `finalize_decision` dispatcher to pass `nonce` and `requester` instruction args.
- **`terra-core/programs/terra_registry/tests/security.rs`**: Updated `review_case_pda` to derive from `[b"review_case", requester, nonce]` (was `[b"review_case", request.key()]`).
- **Verified:** `cargo check` clean; `cargo clippy -- -D warnings` clean; `cargo fmt --check` clean; frontend `tsc` clean; vitest **120/120**; eslint no new errors on changed files; `pnpm build:check` PASS.
- Evidence: `sprints/042-p0-security-trust-chain-fixes.md`; `IMPLEMENTATION_STATUS.md` (A37, B15); `REQUIREMENTS_TRACEABILITY.md` (REQ-029–040).

## 2026-11-13 — Sprint 041: Terra File protocol architecture directive

- **`docs/book-of-intents/TERRA_PROTOCOL_DIRECTIVE.md`** (new): long-term
  protocol architecture directive covering the Terra File `.terra` portable
  spatial world package (§5–10), modular SDK boundaries (§3), progressive and
  backward-compatible evolution (§4), Rust-first SDK strategy (§12),
  reconstruction/surveying/quality (§13), creative construction (§14),
  asynchronous world updates (§15), memory reconstruction (§16), full
  decentralization (§17), open interoperability (§18), required work process
  (§19) and required first deliverables (§20).
- Overlap check against existing docs: §1 vision → `TERRA_VISION.md`;
  §17 decentralization → `TERRA_VISION.md` §5 + `ARCHITECTURAL_DECISIONS.md`;
  §18 interoperability → chapters 11/13 + `rfc-015`. All other sections (§2–4,
  §5–16, §12, §19–20) are new concepts not previously documented — captured in
  this single doc rather than scattered edits.
- Wired into `SUMMARY.md` (registers) and `BOOK_OF_INTENTS.md`
  (Documents/Registers).

## 2026-11-13 — Sprint 040: wire quadtree discovery + culling/SSE LOD into GlobePage

- **`terra-web/src/lib/viewport.ts`**: added `destinationPoint` (great-circle
  destination point) and `cameraViewBounds` (projects the camera frustum to a
  ground bounding box for deriving quadtree cover cells from camera bounds).
- **`terra-web/src/pages/GlobePage.tsx`**: `viewportRef` + `nodeBounds(node)`;
  `refreshCoverCellsForCam` (`cameraViewBounds` → `getQuadCover`) invoked on
  scene-graph resolution; `culledNodes` state recomputed via `selectVisible`
  (frustum/occlusion/range cull + SSE LOD) on camera move; `coverCells` passed
  to `TerraGlobe`.
- **`terra-web/src/components/map/TerraGlobe.tsx`**: new `coverCells` prop;
  runtime-node render loop skips nodes whose `spatial_extent` bounding box does
  not intersect any cover cell (coarse quadtree pre-cull).
- **`terra-web/src/lib/viewport.test.ts`**: +5 tests (`destinationPoint`,
  `cameraViewBounds`); viewport suite now 29 tests.
- **Verified:** `tsc -b` clean, vitest **120/120** (was 115/115), eslint no new
  errors, `pnpm build:check` PASS (entry 300.2 / initial 305.5 / Cesium
  1098.5 / total 1868.7 kB gz).
- Evidence: `sprints/040-viewport-globe-wiring.md`;
  `IMPLEMENTATION_STATUS.md` header/D12/baselines;
  `REQUIREMENTS_TRACEABILITY.md` REQ-028;
  `work/CURRENT.md` items 4–5; ROADMAP.md Stage 4 item.

## 2026-11-13 — Sprint 039: frustum/occlusion culling + screen-space-error LOD

- **`terra-web/src/lib/viewport.ts`** (new): pure, dependency-free viewport /
  culling module per Chapter 13 §13.6 — `screenSpaceError`, `lodFromScreenSpaceError`,
  frustum cull (`outsideHorizontalFov`/`outsideVerticalFov`), occlusion/backface
  cull (`isOccluded`), combined `cullComponent`/`selectVisible`, and WGS84
  geometry helpers (`haversineDeg`, `bearingDeg`, `metersPerDegreeLat/Lon`).
- **`terra-web/src/lib/viewport.test.ts`** (new): 24 unit tests covering geometry,
  SSE, LOD clamping, and all cull reasons; no Cesium, no network.
- **Verified:** `tsc -b` clean, vitest **115/115** (was 91/115; +24), eslint no
  new errors, `pnpm build:check` PASS (entry 300.2 / initial 305.5 / Cesium
  1098.5 / total 1866.9 kB gz).
- Evidence: `sprints/039-frustum-culling-sse-lod.md`;
  `IMPLEMENTATION_STATUS.md` header/D12/baselines;
  `REQUIREMENTS_TRACEABILITY.md` REQ-028;
  `work/CURRENT.md` item 5; ROADMAP.md Stage 4 item.

- **`getQuadCell(lon, lat, level?)`** (`runtime.ts`): `GET /spatial/cell` — the
  quadtree cell containing a point, mirroring the API `CellResponse` schema.
- **`getQuadCover(min_lon, min_lat, max_lon, max_lat, level?)`** (`runtime.ts`):
  `GET /spatial/cover` — the quadtree cells intersecting a bounds rectangle,
  south-to-north / west-to-east order, mirroring `CoverResponse`. Stateless
  control-plane lookups; no database dependency on the client.
- Both use the existing `request` helper (retries, timeout, `API_BASE`).
- **Verified:** `tsc -b` clean, vitest **91/91** (was 86/86; +5 quadtree
  discovery tests), eslint no new errors (8 pre-existing `no-explicit-any` in
  `runtime.ts`, unchanged), `pnpm build:check` PASS
  (entry 300.2 / initial 305.5 / Cesium 1098.5 / total 1866.9 kB gz).
- Evidence: `sprints/038-quadtree-discovery-client.md`;
  `IMPLEMENTATION_STATUS.md` header/D12/baselines;
  `REQUIREMENTS_TRACEABILITY.md` REQ-028;
  `work/CURRENT.md` items 4–5; ROADMAP.md Stage 4 item.

- **Migration 0045** (`terra-core/api/migrations/0045_component_artifacts.sql`):
  `component_artifacts(component_package_id PK → component_packages,
  content_address, storage_ref, storage_backend, content_type, size_bytes)`
  plus a `content_address` index. Content-addressed storage for component package
  bytes.
- **`PUT /components/{id}/artifact`** (`components.rs`): stores raw bytes under
  the SHA-256 content address; optional `X-Content-SHA256` declared digest is
  normalized (`sha256:` prefix) and checked before storage; identical bytes are
  idempotent, different bytes → `409 Conflict`; public components get immutable
  cache headers.
- **`GET /components/{id}/artifact`** (`components.rs`): enforces privacy
  access, loads bytes by `storage_ref`, re-hashes and rejects digest mismatch.
- **`StorageBackend::store_content_addressed`** (`storage.rs`): stores under
  `content/sha256/aa/bb/<hex>`, idempotent.
- **Bug fixes exposed by new DB-backed tests:** `submit_component` had 35
  columns vs 36 placeholders (stray `$36` left from migration 0041's
  `component_version` column — now takes its DEFAULT `'v1'`); `creation_timestamp`
  parsed from RFC3339 into `DateTime<Utc>` instead of bound as text to a
  `TIMESTAMPTZ` column; `dependencies`/`overlap_ids` coerced `None → []` for
  `TEXT[] NOT NULL` columns.
- **Frontend:** `fetchComponentArtifact(componentId)` in `runtime.ts`
  (`GET /components/{id}/artifact` with client-side digest re-verification) and
  `fetchComponentAsset` falls back to the data-plane artifact endpoint when no
  provider replica serves the bytes.
- **Verified:** `cargo test -p terra-api` **147 passed** (2 DB-backed artifact
  roundtrip + 2 storage unit tests), `cargo clippy` + `cargo fmt` clean, `tsc -b`
  clean, vitest **86/86** (was 83/83), `pnpm build:check` PASS
  (entry 300.2 / initial 305.5 / Cesium 1098.5 / total 1866.9 kB gz). DB-backed
  component-artifact tests ran against local PostgreSQL (`terra_dev`).
- Evidence: `sprints/037-data-plane-component-artifacts.md`;
  `IMPLEMENTATION_STATUS.md` B15/B15a/D12/E4/baselines/E5;
  `work/CURRENT.md` item 4; ROADMAP.md Stage 4 item.

- **`GET /manifests/signed`** (`638912a`): lists persisted signed envelopes by
  optional `region_id` and exact `q/level/x/y` cell, with `limit` defaulting to
  20 and clamping to 1–100. Returns metadata only; callers fetch the envelope
  by content address.
- **Validation:** a malformed cell is rejected with `400` before the query; the
  DB roundtrip test now also asserts the stored manifest is listed.
- **Verified:** `cargo test -p terra-api` **143 passed**, workspace clippy and
  fmt clean. Pagination, parent/prefix discovery, and data-plane component
  storage remain.
- Evidence: `sprints/036-signed-manifest-discovery.md`; Chapter 12
  §12.8/table/status; Chapter 13 table; Chapter 14; REQ-027;
  `IMPLEMENTATION_STATUS.md` B16/B20/C5; `work/CURRENT.md`; ADR-021 evidence.

## 2026-11-13 — Sprint 035: signed manifest persistence + content-addressed retrieval

- **Migration 0044** (`795c60d`): `signed_manifests` stores verified envelopes
  keyed by `(content_address, publisher)`, with region/cell/version indexes; the
  migration is additive and leaves mutable `world_manifests` untouched.
- **`POST /manifests/signed`** (`795c60d`): verifies a pre-signed
  `terra.manifest/v1` envelope and stores it; returns `201` on first store and
  `200` on an idempotent repeat.
- **`GET /manifests/signed/{address}`** (`795c60d`): fetches by `sha256:…`,
  re-verifies payload and signature, and rejects a digest mismatch as a server
  error.
- **ADR-021:** the API is not a publisher signer; signing stays external, and
  Terra-operated key custody (KMS/HSM/offline) remains to be chosen.
- **Verified:** `cargo test -p terra-api` **142 passed** (3 new, including an
  env-gated DB roundtrip that runs in CI), `cargo test -p terra-geo --lib`
  **48 passed, 2 ignored**, workspace clippy and fmt clean. Data-plane component
  storage remains.
- Evidence: `sprints/035-signed-manifest-persistence.md`;
  `ARCHITECTURAL_DECISIONS.md` ADR-021; Chapter 12 §12.8/§12.13; Chapter 13
  §13.8; Chapter 14; REQ-027; `IMPLEMENTATION_STATUS.md` B16/B20/C5;
  `work/CURRENT.md`.

## 2026-11-13 — Sprint 034: restore CI formatting and clippy gates

- **`9ab419d`:** `cargo fmt --all` across five API files; formatting was the
  only failure in CI `43454803577`.
- **`f9f0a0d`:** clear the workspace clippy backlog without behavior changes:
  deprecated `TimeoutLayer::new` → `with_status_code(REQUEST_TIMEOUT, …)`,
  remove unused runtime items/import, drop needless borrows and an `i32` cast,
  and simplify `component_package.rs` lints.
- **Verified:** `cargo fmt --all -- --check` and `cargo clippy -- -D warnings`
  clean; `cargo test -p terra-api` **139 passed**; `cargo test -p terra-geo
  --lib` **48 passed, 2 ignored**. CI `43460062612` is fully green, including
  SBF builds and BPF integration; no behavior changed.
- Evidence: `sprints/034-ci-format-and-clippy-gates.md`; `work/CURRENT.md`.

## 2026-11-13 — Sprint 033: API quadtree discovery + signed manifest verification

- **`GET /spatial/cell?lon=&lat=&level=`** (`496ec49`): returns the stable
  quadtree cell and bounds; defaults to level 12, rejects invalid coordinates
  or levels with `400`. No database access.
- **`GET /spatial/cover?min_lon=&min_lat=&max_lon=&max_lat=&level=`**
  (`496ec49`): returns ordered intersecting cells, defaults to level 10, and
  enforces the library's 65,536-cell cap.
- **`POST /manifests/verify`** (`496ec49`): validates a `terra.manifest/v1`
  envelope (payload invariants, publisher key, Ed25519 signature, canonical
  content address) and returns the address/region/version/object count. It
  persists nothing and needs no signing key.
- **Verified:** `cargo check -p terra-api` passes (5 m 08 s);
  `cargo test -p terra-api endpoint` **6 passed** (133 filtered; 4 cell/cover +
  2 manifest tests); `cargo test -p terra-geo --lib` still 48/48 (+2 ignored);
  rustfmt clean on changed files. Full API suite and BPF/SBF not run.
- **Still missing:** signing-key custody, signed persistence, content-addressed
  retrieval/storage, scene-path cell use, and live-cluster verification (B6).
  C4/C5 stay `3 – PARTIALLY IMPLEMENTED`; B16 stays `2`.
- Evidence: `sprints/033-api-discovery-and-manifest-verification.md`; Chapter
  12 §12.8/§12.13; Chapter 13 §13.3/§13.8; Chapter 14; REQ-027;
  `IMPLEMENTATION_STATUS.md` B16/B20/C4/C5; `work/CURRENT.md`; `CHANGELOG.md`.

## 2026-11-13 — Sprint 032: spatial index decision + signed content-addressed manifests

- **ADR-020:** control-plane 2D discovery uses a deterministic **quadtree over
  EPSG:4326** with stable `q/{level}/{x}/{y}` IDs (level 0 = world, max level
  30, 65,536-cell covering cap). S2/H3 is deferred to a future
  visualization-tile adapter; octree/BVH remains the 3D-volume structure.
- **`geo-engine/src/spatial_index.rs`** (`db22de0`): validated `GeoBounds`,
  `QuadCell` point/parent/children/bounds, conservative `covering_cells`, and
  edge clamping so boundary objects are never missed.
- **`geo-engine/src/manifest.rs`** (`db22de0`): `terra.manifest/v1` payloads
  addressed by SHA-256 and signed with Ed25519 over
  `terra.manifest.signature.v1\0 || payload_digest`. Objects bind component
  versions, content digests, storage references, bounds, LODs 0–4, and
  validation state. Validation rejects tampering, duplicates, out-of-range
  LODs, and objects outside the region cell.
- **Verified:** `cargo check -p terra-geo` passes; `cargo test -p terra-geo
  --lib` **48 passed, 2 ignored** (15 new: 7 spatial-index, 8 manifest);
  `cargo fmt -p terra-geo -- --check` clean. `component_package.rs` rustfmt is
  a separate formatting-only commit (`40b6633`).
- **Not done:** API still stores mutable unsigned rows and does not serve signed
  envelopes, content addresses, or quadtree lookups; no live-cluster
  verification (B6). C4/C5 stay `3 – PARTIALLY IMPLEMENTED`.
- Evidence: `sprints/032-spatial-index-signed-manifests.md`;
  `ARCHITECTURAL_DECISIONS.md` ADR-020; Chapter 12 §12.4/§12.8/§12.13; Chapter
  13 §13.3/§13.8; REQ-027; `IMPLEMENTATION_STATUS.md` C4/C5/B16; `work/CURRENT.md`.

## 2026-11-12 — Sprint 031: RFC-016 registry dispatch repair

- **Fixed the E0432 left by `9bb31f4`:** Anchor's `#[program]` macro resolves
  `Context<…>` against the crate root, so the eleven generated
  `__client_accounts_*` modules for the RFC-016 security contexts are now
  re-exported there with `#[doc(hidden)] pub(crate) use security::{…}`
  (`41fe53d`). Plain `pub use` fails with E0365 because the generated modules
  are only crate-public.
- **Formatted the RFC-016 files** that had never been rustfmt'd
  (`src/security.rs`, `tests/security.rs`, `3a6c0a1`); formatting only.
- **Verified:** `cargo check -p terra-registry` passes in 33.6 s;
  `cargo fmt -p terra-registry -- --check` clean. No BPF/SBF suite was run.
- A37 stays `2 – IMPLEMENTED, NOT FULLY VERIFIED`: dispatch resolves, but the
  security instructions still have no BPF tests and are not deployed (B6).
- Evidence: `sprints/031-rfc-016-dispatch-repair.md`; `IMPLEMENTATION_STATUS.md`
  A37; `work/CURRENT.md`.

## 2026-11-12 — Sprint 030: Google-Earth-style immersive atlas

- **Immersive atlas route** (`48286af`, with `d2d3d25` + `cd93c25` follow-ups): `body.atlas-immersive` floats the
  global header and a `100dvh` map; added the glass search pill, left tool rail
  (Layers, Stories, Register, Measure, Share, Fullscreen), basemap quick-switch
  and coordinate status bar. Cesium/Leaflet/Three remain the only renderers.
- **Responsive land panel:** floating 400px panel (440px ≥1800px) on desktop;
  `76dvh` bottom sheet at ≤860px with scrim, Escape/close, and a swipe-down
  handle that dismisses past 90px. Mobile opens with the sheet closed.
- **Search:** bundled coordinates/gazetteer resolve instantly; an explicit
  online Photon row appears when nothing local matches. Fresh visits default to
  satellite imagery (`d2d3d25`); saved Streets/Terrain choices still win.
- **2D↔3D camera preservation:** the Cesium morph captures cartographic camera
  position and restores it on `morphComplete`; repeated toggles stayed at
  `3.8480°, 11.5021° · 400,000 m` in verification.
- **Navigation HUD:** WASDQE + X/Y/Z pads fold behind one dock button on the
  atlas (`collapsibleHud`); DemoPage keeps the always-on HUD.
- **Responsive fixes:** icon-only compact menu, mark-only header ≤560px,
  compact language selector, landscape control row at ≤860px × ≤560px; no
  horizontal overflow at 360×640 … 1920×1080 or 844×390.
- **Verified:** tsc clean; vitest **83/83**; `build:check` PASS (entry 300.2 /
  initial 305.5 / Cesium 1098.5 / total 1866.7 kB gz). Live Pages runs
  `43289772629` + `43290890798` + `43292573392` green; desktop/phone atlas, satellite/streets,
  search, 2D/3D, bottom sheet, `/demo` and `/stories` checked in headless
  Chrome. Only direct-document 404s (Pages SPA fallback) and `/api/v1/*` fail.
- Evidence: `sprints/030-immersive-atlas-ux.md`; `IMPLEMENTATION_STATUS.md`
  D19 + frontend baselines; `work/CURRENT.md`; `terra-web/README.md`.

## 2026-11-12 — Sprint 029: merge `origin/dev` + GitHub Pages publication

- **Merged** local `dev` with `origin/dev` (`92613c8`); upstream low-tier
  building fix `4eb7c5a` plus local Book commits `eef0087`; no conflicts.
- **Published the frontend** at <https://terra-nu-five.vercel.app/> from
  `dev`: `base=/terra/` (env-driven), `%BASE_URL%` Cesium base, router
  basename, postbuild `404.html` + `.nojekyll`, new
  `.github/workflows/deploy-pages.yml`; Pages enabled with `build_type=workflow`
  and the `github-pages` branch policy extended to `dev`.
- **Fixed base-path assets:** `lib/assets.ts` for `continents.geojson` and GLB
  models (Cesium + Three fallback), router `Link` for playground
  `/transactions` links; bundle gate accepts prefixed asset URLs.
- **Verified live** in headless Chrome: welcome/atlas/demo/stories render with
  keyless Esri/OSM tiles and demo parcels, deep links resolve through
  `404.html`; only `/api/v1/*` returns 404 (API intentionally not deployed).
- `terra-web/README.md` rewritten to the actual route/page/router/IDL state;
  `work/CURRENT.md` reconciled; sprints 027/028 marked committed; evidence
  `sprints/029-merge-and-pages-publication.md`.

## 2026-11-05 — Sprint 025/026: REQ-026/027/028 + RFC-016 implementation; Sprint 027/028: atlas fixes + doc reconciliation

- **REQ-026 implemented** (`IMPLEMENTED, NOT FULLY VERIFIED`): `geo-engine/src/component_package.rs`
  (RFC-015 conformance validator + `terra-geom-v2` 3D digest), migrations 0035
  (`component_packages`) + 0041 (`component_version`), `api/src/routes/components.rs`
  (`POST /components`, `GET /components/{id}`, `GET /components`), `api/src/routes/assemblies.rs`
  (`POST /assemblies`, `GET /assemblies/{id}` with objects + conflicts, list, add objects,
  add conflicts, `PUT /assemblies/{id}/status`), migration 0038.
- **REQ-027 implemented** (`IMPLEMENTED, NOT FULLY VERIFIED`): migration 0036
  (`world_manifests` + `manifest_objects`), `api/src/routes/manifests.rs` (create, get with
  objects, list by region, upsert objects), frontend `terra-web/src/lib/runtime.ts` manifest
  resolver + scene graph manager.
- **REQ-028 implemented** (`IMPLEMENTED, NOT FULLY VERIFIED`): migrations 0037
  (`storage_providers` + `provider_replicas` + `provider_capabilities`), 0039
  (`runtime_scene_graphs` + `scene_nodes` + `asset_cache`), 0040 (`worker_registration`),
  0042 (`derived_job_leases`), 0043 (`scene_node_validation_state`); `api/src/routes/providers.rs`
  (provider discovery + fallback + replication), `api/src/routes/runtime.rs` (`/runtime/scene`,
  `/runtime/scene/{lod}`, `/runtime/assets` with fallback, `/runtime/lod`, `/runtime/cache`),
  `api/src/routes/workers.rs` (worker registration + heartbeat staleness + job assignment),
  frontend `runtime.ts` (LOD 0–4, provider fallback, asset retrieval) + `runtime.test.ts`,
  `WorkerConsolePage.tsx`.
- **RFC-016 on-chain security core implemented** (`IMPLEMENTED, NOT FULLY VERIFIED`):
  `src/security.rs` (1070 lines) — 11 PDAs + 11 instructions + 13 `TerraError` codes,
  registered in `lib.rs`; REQ-029…REQ-040 → `IMPLEMENTED, NOT FULLY VERIFIED`.
- **Sprint 027 — Atlas 16-point requirement audit (frontend fixes):** `ThreeAtlasFallback.tsx`
  restored missing `return <div ref={hostRef}>` host (was returning `void`); `TerraGlobe.tsx`
  typed `ring.map` destructuring + typed runtime accessor for `moveWest/East/South/North/Up/Down`
  + WASD keyboard handler; `GlobePage.tsx` `failedRegionsRef` dedupes `sceneError` banner
  retries + manual "Create manifest" retry clears the failure; removed 3 empty files
  (`ThreeNavOverlay.tsx`, `TerraFlightPad.tsx`, `__write-probe.ts`).
- **Sprint 028 — Doc reconciliation (all `.md` layer-focused):** IMPLEMENTATION_STATUS.md
  audit basis → `244ed7e`/2026-11-05, vitest **83/83**, bundle entry **305.1 kB gz** /
  Cesium **1098.5 kB gz** / total **1864.3 kB gz**, geo-engine **33 (+2 ignored)**; added
  A37–A40 (RFC-016), B15–B19 (REQ-026/027/028 + workers), D12–D18 (runtime client, 3D
  model rendering, atlas verification, progressive tier loading, front-view/single sidebar,
  backend-down graceful degradation, worker console); REQUIREMENTS_TRACEABILITY
  REQ-026/027/028 → `IMPLEMENTED, NOT FULLY VERIFIED`; chapters 11/12/13/14 +
  `rfc-015` + BOOK_OF_INTENTS/SUMMARY → `IMPLEMENTED, NOT FULLY VERIFIED` with
  "why this chapter exists" updated to reflect implemented code; work/CURRENT.md
  reconciled to 2026-11-05; ADR-016 resolved (`terra-geom-v2` integrated); R-012/R-021
  re-verified; ROADMAP stages relabeled; new sprint notes `sprints/025-*.md` …
  `sprints/028-*.md` per the Book's one-`.md`-per-sprint convention.
- Verification this date: API 133/133, geo-engine 33 (+2 ignored), registry lib 153/153,
  vitest 83/83, `tsc -b` clean, `pnpm build:check` PASS, eslint matches pre-existing
  baseline (3 errors + 3 warnings on `GlobePage.tsx`/`TerraGlobe.tsx`, unchanged).
- All REQ-026/027/028 + RFC-016 code is **local-verified only** — B6 devnet funding
  (Q-001, deployer wallet 0 SOL) blocks live-cluster verification.

## 2026-11-02 — RFC-016 Protocol Security, Decentralization, Privacy & Censorship Resilience

- New `docs/rfc-016-protocol-security-decentralization-privacy.md` — full security
  directive: no-single-point-of-control principles; measurable decentralization
  model (12 categories); on-chain security registry (SecurityRequest,
  PrivacyRequest, JurisdictionalRestrictionRequest, SecurityReviewCase,
  PrivacyState, SecurityDecision, SecurityAppeal, SecurityAuditEvent); distributed
  validator review (local+global, verifiable randomization, anti-collusion);
  privacy request lifecycle (authentication → scope → classification → emergency
  check → distributed review → quorum → appeal → finalized); privacy remedies
  and state versioning; scoped jurisdictional restrictions; security incentives
  (rewards, collateral, slashing with due process, reporting, anti-collusion);
  storage independence and censorship resilience; on-chain vs off-chain
  responsibility split; abuse prevention (privacy-as-censorship, proportionality,
  public-interest evidence preservation); audit rule (inspect actual code before
  designing); implementation phases 0–5; acceptance criteria (RFC-016 §11);
  18 non-negotiable design rules.
- Code-grounded gap analysis vs existing mechanisms:
  fraud_governance.rs (random committee, no jail, appeals — fraud-specific only),
  routing.rs (multi-factor + random winner), staking.rs (slashing/appeal/collateral),
  validator_registry.rs (admin bootstrap + `paused` = central points — R-022),
  evidence_manifest.rs (evidence-specific), cross_border.rs (treaty-binding,
  not per-data restriction), recovery.rs (validator injection, not privacy
  protection).
- Registers: IMPLEMENTATION_STATUS (A27/A28/A29 security+privacy specs; B14 API
  privacy enforcement; E5 threat model + gap analysis); RISK_REGISTER (R-022
  centralized governance, R-023 privacy-as-censorship, R-024 jurisdictional
  overreach, R-025 storage unavailability/censorship, R-026 reviewer collusion);
  OPEN_QUESTIONS (Q-013..Q-018); ARCHITECTURAL_DECISIONS (ADR-017 on-chain vs
  off-chain, ADR-018 privacy-state semantics, ADR-019 jurisdictional boundaries);
  ROADMAP Stage 4.5 + verification gates; BOOK_OF_INTENTS index + navigation;
  SUMMARY; AGENT_GUIDE permanent requirements.
- Documentation only — no application code changed; no gate required.

## 2026-11-02 — Chapter 14 Implementation Preparation Plan (REQ-020…REQ-028 code-area mapping)

- New `chapters/14-implementation-preparation.md` — dependency-ordered code-area
  mapping for every missing requirement: foundational changes (component package
  migration + router, manifest migration + router, provider migration + router),
  dependent changes (assembly resolver, scene graph, LOD manager, asset
  retrieval), founder-gated changes (institutional identity, residency, liens),
  and a code-area inventory of what exists to build on (SpatialAsset,
  ThreeDModel, Reconstruction API, Derived compute, Task economics, Routing,
  Geo-engine, Frontend LOD/terrain, API routers, Migrations).
- Dependency order: founder decisions (Q-003/Q-004) → component package → 3D
  digest (terra-geom-v2 integrate-or-deprecate) → manifest → providers →
  assembly → runtime → frontend streaming.
- Explicit "what must NOT be built yet" list (marketplace, speculative token,
  mainnet, terra-geom-v2 in production, fractional investment, institutional
  identity/residency/liens implementation).
- Documentation only — no application code changed; no gate required.

## 2026-11-02 — RFC-015 Spatial Component Package + remaining Part XIV diagrams + Part XVI principles

- New `rfc-015-spatial-component-package.md` — Spatial Component Package schema
  (component ID, physical entity ID, relationships, geometry artifact, format,
  digest algorithm version, CRS, elevation reference, transform, bounding volume,
  resolution/LOD, evidence refs, engine identity/version, provenance,
  accuracy/uncertainty, validation state, version lineage) + 8 conformance rules
  (REQ-026, `SPECIFIED ONLY`).
- Added Diagram 3 — central coordination & decentralized storage (Chapter 12 §12.2.1).
- Added Diagram 6 — component update lifecycle (Chapter 12 §12.9.1).
- Added Diagram 7 — financial lifecycle (Chapter 5 §5.6.1).
- Completed Diagram 8 — dependency roadmap (ROADMAP.md).
- Added Part XVI — 15 non-negotiable design principles to `BOOK_OF_INTENTS.md`.
- All 8 Part XIV technical diagrams now present across Chapters 11, 12, 13, 5 and ROADMAP.
- Documentation only — no application code changed; no gate required.

## 2026-11-02 — Executive summary + Chapter 13 lazy-loading diagram + Chapter 3 traceability (sprint 024 follow-up)

- Added `Executive summary` appendix to `BOOK_OF_INTENTS.md` answering the eight
  master-instruction questions directly: what Terra has, what is missing, what
  is incorrectly described/implemented, how independently stored objects become
  one synchronized world representation, how runtime discovery/lazy loading/
  progressive visualization work, how engines and workers communicate, how the
  financial system pays for work and encourages coverage, what to build first,
  what to not build yet.
- Added `13.2.1 Diagram — global lazy loading levels` (mermaid flowchart,
  L0–L4) to `chapters/13-global-spatial-data-delivery-and-progressive-visualization.md`.
- Concretized `chapters/03-3d-spatial-intelligence.md` §3.9 acceptance criteria:
  SpatialAsset/GeometryVersion anchor mapping for Chapter 11;
  `lod.ts`/`cesiumTerrain.ts` → L0–L4 mapping for Chapter 13; `terra-geom-v2`
  integrate-or-deprecate decision recorded in ADR-016.
- Updated `IMPLEMENTATION_STATUS.md` E4 row to chapters 01–13.
- Documentation only — no application code changed; no gate required.

## 2026-11-02 — Sprint 012: API security response headers

- New `security_headers` middleware in `terra-core/api/src/main.rs`, applied to
  the production router via `axum::middleware::from_fn` (outermost layer, after
  CORS + Trace).
- Headers: `X-Content-Type-Options: nosniff`, `X-Frame-Options: DENY`,
  `Referrer-Policy: no-referrer`, `Permissions-Policy: camera=(), microphone=(),
  geolocation=()`. JSON-only API surface (plus multipart ingest) → no CSP needed.
- Rationale: defense-in-depth on the unauthenticated mirror (CORS locked; R-016
  fail-closed privileged auth) so browsers cannot MIME-sniff, frame, or leak
  referrer context from API responses.
- Evidence: `CARGO_INCREMENTAL=0 cargo test -p terra-api` → **130/130** (was
  **128**; +2 new tests in `main.rs`:
  `tests::ok_response_carries_security_headers`, `tests::error_response_also_carries_security_headers`).
- No SOL required.

## 2026-11-02 — Sprint 013: API request body-size limit

- New `MAX_BODY_BYTES` env config (bytes; default **64 MiB**) in
  `terra-core/api/src/config.rs`, consumed by `RequestBodyLimitLayer`
  (`tower-http` `limit` feature) applied to the production router in
  `terra-core/api/src/main.rs`.
- Oversized bodies → **413 Payload Too Large** (Content-Length pre-check).
- Rationale: defense-in-depth on the unauthenticated mirror; caps request
  flooding into handlers/storage before body reads. Default covers multipart
  OSM ingest (PBF) and photo evidence uploads.
- Evidence: `CARGO_INCREMENTAL=0 cargo test -p terra-api` → **132/132** (was
  **130**; +2 new tests: `tests::oversized_content_length_rejected_with_413`,
  `tests::within_limit_is_accepted`).
- No SOL required.

## 2026-11-02 — Sprint 014: Frontend logic unit tests (LOD + codec)

- New frontend test suites: `terra-web/src/lib/lod.test.ts` (LOD level derivation
  from height + leaflet zoom, clamping, level table) and `terra-web/src/lib/codec.test.ts`
  (byte→hex, hex→bytes, UTF-8 encode).
- Evidence: `pnpm exec vitest run` → **52/52** (was **44/44**; +8 new tests);
  tsc/eslint/vite build/bundle-check all green.
- No SOL required.

## 2026-11-02 — Sprint 015: API request timeout

- New `REQUEST_TIMEOUT_SECS` env config (default **60 s`) in
  `terra-core/api/src/config.rs`, consumed by tower-http `TimeoutLayer` applied
  to the production router (`api/src/main.rs`); default response **408 Request
  Timeout**.
- Rationale: defense-in-depth on the unauthenticated mirror — caps handler
  execution time per request before compute/storage work runs unbounded.
- Evidence: `CARGO_INCREMENTAL=0 cargo test -p terra-api` → **133/133** (was
  **132**; +1 new test: `tests::slow_request_times_out_with_408`).
- No SOL required.

## 2026-11-02 — Sprint 022: Frontend logic unit tests — activity store + API GeoJSON parse

- New frontend test suites: `terra-web/src/lib/activityStore.test.ts` (dedup by
  run-scoped id, newest-first ordering, 200-item cap, source preservation) and
  `terra-web/src/lib/api.test.ts` (`parseGeoJSON` null/valid/invalid handling).
- Evidence: `pnpm exec vitest run` → **65/65** (was **56/56**; +9 new tests);
  tsc/eslint/vite build/bundle-check all green.
- No SOL required.

## 2026-11-02 — Sprint 021: Book consistency catch-up + requirements traceability (REQ-025)

- REQUIREMENTS_TRACEABILITY: added REQ-025 row — API runtime defense-in-depth
  (security headers + body-size limit + request timeout); status 1
  (IMPLEMENTED AND VERIFIED) with source paths, named tests, suite evidence
  (API 133/133). Added in the same change set as the hardening sprints, per the
  acceptance-criteria rule.
- BOOK_OF_INTENTS.md / SUMMARY.md: work & sprints indexes extended with
  sprints 018, 019, 020 (previously stale at sprint 017); SUMMARY REQ range
  refreshed to REQ-001…REQ-025.
- IMPLEMENTATION_STATUS.md: E4 evidence annotation updated (sprints 001–020).
- Doc-only change; no gate required.

## 2026-11-02 — Sprint 020: Frontend/UX polish — welcome offline badge

- `WelcomePage.tsx`: render an offline badge (`t('apiOffline')`) in the hero when
  the activity feed state is `offline`.
- Evidence: frontend full gate green (tsc · eslint · vite build · vitest **56/56** ·
  bundle PASS).

## 2026-11-02 — Sprint 019: Frontend/UX polish — demo header source chip

- DemoPage header: added catalogue-source chip (`scenarioChecking` / `apiCatalogue` /
  `builtinCatalogue`) alongside the existing demo badge and engine-status link.
- Evidence: frontend full gate green (tsc · eslint · vite build · vitest **56/56** ·
  bundle PASS).

## 2026-11-02 — Sprint 018: Book index consistency pass (part 2)

- Central index (`BOOK_OF_INTENTS.md`) and `SUMMARY.md` work & sprints lists extended
  with sprints 016 and 017; E4 evidence annotation updated (sprints 001–017).
- Doc-only change; no gate required.

## 2026-11-02 — Sprint 017: Frontend logic unit tests (protocol status)

- New frontend test suite: `terra-web/src/lib/protocolStatus.test.ts` (status
  levels/tracks, meta tables, `statusCounts` aggregation incl. custom modules).
- Evidence: `pnpm exec vitest run` → **56/56** (was **52/52**; +4 new tests);
  tsc/eslint/vite build/bundle-check green.
- No SOL required.

## 2026-11-02 — Sprint 016: Book index consistency pass

- Central index (`BOOK_OF_INTENTS.md`) and `SUMMARY.md` "Work & sprints" sections
  updated to list sprints 001–015 (previously stale at 001–002).
- Doc-only change; no behavior change, no SOL required.

## 2026-10-31 — v0.1.0 (constitution established)

- Repository audit at commit `775e20a` (dev): 100+ registry instructions
  inventoried, identity program, ~25 API routers, migrations 0001–0032,
  geo-engine (`reach.rs` Dijkstra, `terra-geom-v1` digest), frontend story
  module incl. client-side road routing (`story/roads.ts`).
- Executed: vitest **44/44** (timeline/roads/demo/url suites). Cargo suites
  recorded as historical baselines with re-verify flags (BPF count
  re-confirmed in source: 307).
- Created the constitutional registers: TERRA_VISION, IMPLEMENTATION_STATUS
  (7-status vocabulary), REQUIREMENTS_TRACEABILITY (REQ-001…REQ-024),
  ARCHITECTURAL_DECISIONS (ADR-001…ADR-013), OPEN_QUESTIONS (Q-001…Q-012),
  RISK_REGISTER (R-001…R-015), RESEARCH_REFERENCES, ROADMAP (Stages 0–5),
  AGENT_GUIDE, CHANGELOG; root entry point `BOOK_OF_INTENTS.md`.
- Wrote Chapters 02–08 as evidence-grounded specifications (replacing planned
  dead links): Ch3/Ch4/Ch7 cite real code (`spatial_*`, `routing.rs`,
  `reach.rs`, `story/roads.ts`); Ch2/Ch5/Ch6/Ch8 are honest `PROPOSED` specs
  with building blocks + acceptance criteria + research gates. Link check: 0
  broken.
  `IMPLEMENTED AND VERIFIED` client-side; server `/geo/route` does not exist →
  Q-007; geo road-graph topology server-side is `PARTIALLY IMPLEMENTED`).
- Marked institutional identity, residency credentials, liens, fractional
  investment, transaction lineage as `PROPOSED`/`RESEARCH REQUIRED` per
  directive §13 — no code exists; building blocks identified.

## 2026-10-31 — RFC-014 Phase 04 (incremental derived compute, REQ-019)

- Migration `0033_derived_jobs.sql`: `derived_jobs` (UNIQUE `processing_key`
  = SHA-256(kind ‖ input_hash), status pending|running|done|failed|stale) +
  `derived_job_dependencies` adjacency edges. New router `routes/derived.rs`
  at `/api/v1/derived/jobs`: atomic create-or-reuse (`INSERT … ON CONFLICT …
  DO UPDATE … RETURNING`, fresh-vs-existing via returned id), idempotent
  complete, status-guarded fail, recursive-CTE invalidation (job + transitive
  dependents → `stale`; stale rows retained for audit).
- Wired into reconstruction: `job_complete` records a `reconstruction-draft`
  ledger row keyed on `(parcel_id, capture points)` — identical computations
  collapse onto one row while geometry drafts stay per-job.
- Executed evidence: API suite **117/117** (7 new derived tests); live smoke
  **16/16** signed endpoint checks; reconstruction flow twice with identical
  points → 2 drafts, **1** ledger row, both draft hashes = ledger
  `result_hash` (`77f2b688…`) — same key ⇒ same output.
- Registers updated: IMPLEMENTATION_STATUS (B8, B1/B2, API baseline 117),
  ROADMAP Stage 1 item 2 (exit met), work/CURRENT.md, sprints/003.

## 2026-11-02 — Request authentication hardening (R-016/R-017)

- Privileged handlers now verify Ed25519 signatures against
  `API_AUTHORITY_PUBKEY` and fail closed when it is unset: derived
  `complete`/`fail`/`invalidate`; reconstruction `create`, `lease`,
  `progress`, `complete`, `anchor` (lease also binds `x-wallet` when sent).
  Previously these parsed `SignedRequest` and discarded it (`let _ = auth;`).
- Shipped `terra-core/api/examples/sign_request.rs` (no new deps): emits
  `Authorization`/`x-timestamp`/`x-body-hash`/`x-wallet` for the documented
  payload `METHOD\nPATH\nBODY_SHA256\nTIMESTAMP`; contract added to
  AGENT_GUIDE §6.
- Evidence: API **117/117**; unsigned → 401, wrong key → 401, authority key →
  200; Phase 04 smoke re-run **16/16** under verification (sprints/004).

## 2026-11-02 — RFC-014 Phase 05 (external read-only replay, REQ-018)

- `routes/stories.rs`: `GET /stories/{id}/replay` (versioned replay document,
  `terra.story-replay/v1`, `read_only: true`, `definition_hash`),
  `GET /stories/{id}/replay.geojson` (`application/geo+json`: stops as Point,
  routes as LineString), `GET /stories/schema/replay` (JSON Schema 2020-12
  pinned by `$id`). All read-only and unauthenticated — presentation data,
  never proof.
- Stability policy: v1 additive-only; breaking change mints v2 at a new path.
- Evidence: API suite **121/121** (4 new replay tests); live smoke — replay
  fields verified, GeoJSON content-type, schema pinned, editing the story
  changed `definition_hash`, missing ids → 404.
- Book: Chapter 09 (+ SUMMARY/BOOK index), REQ-018/REQ-019 → status 1,
  IMPLEMENTATION_STATUS B2 + API baseline 121, ROADMAP Stage 1 item 3 met,
  work/CURRENT.md, sprints/005.

## 2026-11-02 — Verification refresh (Stage 1 item 4)

- Re-executed every suite against current sources: API **121/121**, registry
  lib **153/153**, registry BPF integration **307/307** (295.9 s, after
  `anchor build --skip-lint` refreshed stale `.so` artifacts), identity
  **23/23**, geo **12 passed + 1 ignored** (suite grew from the 6 baseline),
  frontend vitest **44/44**. Baseline table re-dated.
- R-008 confirmed: the CI job "On-chain Program Tests" runs lib/rfc012/geo
  but not the 307-test BPF integration suite (it needs built `.so` artifacts
  first). E1 → `PARTIALLY IMPLEMENTED`; this is the remaining Stage 1 exit
  item.
- Book: ROADMAP item 4 partially met, IMPLEMENTATION_STATUS baselines + E1,
  RISK R-008 annotation, work/CURRENT.md, sprints/006.

## 2026-11-02 — Research: institutional bootstrap (Q-003) and residency attestation (Q-004)

- Consulted external sources and recorded them in RESEARCH_REFERENCES with
  dates, claims, and fact-vs-interpretation separation (sprint 023).
- **Q-003:** five DNS-anchored identity designs studied (Open-Attestation
  DNS-TXT ADR; IETF Groundmark; Froglet attestation service; HAVID; MetaMail
  DON). Trust-minimising designs converge on: DNS as discovery only + external
  attestation service that re-verifies live + N-of-M consensus + reputation
  gating. A pure DNS-TXT root is weaker than a council and must not be the sole
  gate for `register_institutional_identity`.
- **Q-004:** six jurisdictions surveyed (Portugal, Queensland AU, DC US, New
  York US, Monaco, Luxembourg). Every one requires two independent proofs of
  address from distinct sources and a recency window; **none** issues a
  selective-disclosure credential. A dual-signed residency attestation is a
  novel instrument whose recognition cannot be assumed.
- Both questions moved `6 → 5 – PROPOSED` (research done, founder decision
  pending). REQ-020 and REQ-021 remain `PROPOSED` with no source or test — no
  code written, per the research gates.
- Registers updated: RESEARCH_REFERENCES (2 entries), OPEN_QUESTIONS (Q-003,
  Q-004), chapters/02 §2.3, chapters/08 §8.6, sprints/023.

## 2026-11-02 — Stage 3: planned-capability specifications promoted to `SPECIFIED ONLY`

- Chapters 2 (REQ-021), 6 (REQ-022), and 8 (REQ-020) moved
  `PROPOSED → SPECIFIED ONLY`, each carrying a ⚠ founder review flag; INT-005
  updated likewise. REQUIREMENTS_TRACEABILITY rows for REQ-020/021/022 moved to
  `4 – SPECIFIED ONLY` with the spec paths cited (no source, no test — no code
  written, per the research gates).
- Chapter 5 (REQ-023) stays `PROPOSED` — Q-005 is a hard securities-law gate and
  no specification can substitute for written legal research.
- ROADMAP Stage 3 exit met except founder review of the three flags.
- Doc-only; no gate required.

## 2026-11-02 — Request authentication hardening (R-016/R-017)

- **R-016 (H).** `complete_job`, `fail_job`, `invalidate_job` (`derived.rs`)
  and `create_reconstruction_job`, `lease_reconstruction_job`, `job_progress`,
  `job_complete`, `draft_anchor_confirmed` (`reconstruction.rs`) discarded the
  `SignedRequest` with `let _ = auth;` — they parsed and replay-checked the
  headers but never verified the signature against a key. Any caller that could
  reach the API (e.g. behind a gateway that strips auth) could complete, fail, or
  invalidate arbitrary jobs.
- **Fix:** one-line `auth.verify(&key, method, path)?` per handler, mirroring
  the existing pattern in `parcels.rs:228-232`; fail-closed when
  `API_AUTHORITY_PUBKEY` is unset. `lease_reconstruction_job` additionally
  verifies the claimed worker wallet when one is supplied.
- **Verification:** API restarted with a configured authority key; unsigned
  `complete` → **401** (was 200); signed smoke → **16/16**; draft ledger →
  2 drafts / 1 row / 1 hash. `cargo test -p terra-api` → **117/117**. Behavior
  unchanged except the trust boundary.
- Registers updated: RISK_REGISTER (R-016, R-017), work/CURRENT.md, sprints/004.

## 2026-11-02 — CI green: SBF build + 307-test BPF suite wired (R-008 resolved, Stage 1 exit)

- `.github/workflows/ci.yml`: the "On-chain Program Tests" job now installs
  Solana `v3.1.14` (pinned to the `solana-program-test` 3.1.x line in
  Cargo.lock), builds both program artifacts with `cargo build-sbf`, and runs
  the 307-test registry BPF integration suite single-threaded.
- First attempt used release `stable`; its SBF output was rejected by the
  pinned runtime ("Program is not deployed / Unsupported program id"),
  failing all tests. Pin `v3.1.14` and bump it together with
  `solana-program-test`.
- Evidence: CI run `41474466105` green — Frontend 32s, API Build Check 39s,
  API Tests 3m6s, On-chain Program Tests 5m18s including BPF integration.
- R-008 resolved; E1 → `IMPLEMENTED AND VERIFIED`; ROADMAP Stage 1 exit met.
  Stage 2 (devnet truth) is now blocked only on founder funding (Q-001).

## 2026-11-02 — Frontend local verification; funding deferred to last (founder directive)

- Verified the product surface locally with **zero SOL**: `/welcome`,
  `/stories` (3 offline demos + 1 saved story), `/demo` (verification
  scenario reaches `VERIFIED`, 12 events / 9938 ms, 3-reviewer replay),
  `/story/demo-road-journey` (Cesium route + 31 s timeline). Headless Chrome
  screenshots; no console errors or failed requests.
- **Founder directive:** devnet funding (Q-001) is the last step, not the
  next. ROADMAP Stage 2 carries a sequencing note; CURRENT.md next-up is
  reordered to local product work first, funding last. Q-001 itself is
  unchanged (founder decision).
- Evidence: sprints/007.

## 2026-11-02 — AI provenance on geometry drafts (REQ-024, R-014 resolved)

- Migration 0034 adds `provenance_kind` (`deterministic` / `ai-inference` /
  `ai-assisted`) and model provider/name/version/confidence to
  `geometry_drafts`; existing rows default to `deterministic`.
- `POST /reconstruction/jobs/{id}/complete` validates provenance fail-closed:
  model fields require an AI kind, AI kinds require model name + version,
  confidence must be finite in `[0,1]`. DB constraints mirror the invariants.
- Evidence: API **128/128** (7 new tests); live smoke **13/13** (AI metadata
  persisted + returned by `GET …/draft`; four ambiguous payloads → 400;
  deterministic default clean); psql constraint checks reject bypasses.
- Book: REQ-024 → status 1, R-014 resolved, IMPLEMENTATION_STATUS B3/B10 +
  API baseline 128, ROADMAP post-exit note, sprint 008. No SOL required.

## 2026-11-02 — Book volume 10 (derived compute, request auth, AI provenance)

- New chapter documenting the three boundaries kept separate this session:
  cache dedup (same key ⇒ same output, not truth), Ed25519 request
  authenticity (authority, not identity), and AI provenance (description,
  not verification). Includes failure-mode table and acceptance evidence.
- Index/SUMMARY updated; E4 evidence now lists chapters 01–10; sprint 009.
  Documentation only — no behavior change.

## 2026-11-02 — Bundle discipline gate (R-012)

- `terra-web/scripts/check-bundle.mjs` enforces route-level lazy loading after
  `vite build`: no Cesium in the initial graph, and gzip ceilings for the
  entry chunk (340 kB), initial graph (360 kB), Cesium chunk (1200 kB) and
  total JS (1900 kB).
- Measured: entry **295 kB gz**, initial **301 kB**, Cesium **1098 kB** (lazy),
  total **1678 kB**. A lowered-budget copy exits 1, so the failure path works.
- CI frontend job now runs `pnpm build:check` (it previously type-checked and
  unit-tested but never built the app). R-012 mitigated; D6 added; sprint 010.
  No SOL required.

## 2026-11-02 — Architecture spec sprint 024: distributed reconstruction, world runtime, progressive delivery

- New chapter `chapters/11-distributed-spatial-reconstruction-and-assembly.md` —
  spatial component package (RFC-015 planned), multi-engine reconstruction
  workflow, component registration/alignment/conflict handling, immutable
  versioning and assembly (REQ-026, `SPECIFIED ONLY`).
- New chapter `chapters/12-world-runtime-and-synchronized-rendering.md` —
  control plane vs data plane, World Representation Manifest, spatial index,
  scene graph, synchronized rendering runtime, provider discovery/fallback,
  synchronization/consistency/failure behavior (REQ-027, `SPECIFIED ONLY`).
- New chapter `chapters/13-global-spatial-data-delivery-and-progressive-visualization.md` —
  hierarchical lazy loading levels, spatial request resolution, provider
  discovery, progressive rendering, LOD/streaming formats, device-adaptive
  rendering (REQ-028, `SPECIFIED ONLY`).
- Deep update `chapters/03-3d-spatial-intelligence.md` — spatial object identity
  and relationships, coordinate frames, geometry versioning, AI provenance,
  acceptance criteria.
- Update `chapters/05-fractional-investment.md` — reconstruction financing vs
  fractional ownership; no automatic property rights from compute/funding.
- Update `chapters/10-derived-compute-and-provenance.md` — connection to
  distributed reconstruction, resource metering, evidence lineage.
- Registers: BOOK_OF_INTENTS index, SUMMARY, REQUIREMENTS_TRACEABILITY (REQ-026
  to REQ-028), ROADMAP Stage 3/4, ARCHITECTURAL_DECISIONS (ADR-014/015/016),
  RISK_REGISTER (R-018 to R-021), OPEN_QUESTIONS (founder decisions), CHANGELOG.
- New sprint record `sprints/024-architecture-spec.md`.
- Documentation only — no application code changed; no gate required.

## 2026-12-23 — Hosted DB 0080, Filebase S3/IPFS public evidence upload, devnet claims E2E, /buildings hub

- **Hosted DB:** verified Supabase `qgtstweelyankeqftepx` at **80/80** migrations (max version `0080`) with tables for wallet bindings, institutional PQ rotation, member PQ rotation and `signed_manifests_pq`; no pending hosted migrations remain. Updated README/runbook/smoke status from 0071 to 0080.
- **Production evidence storage:** provisioned private Filebase bucket `terra-evidence` (`https://s3.filebase.com`) using `scripts/provision-evidence-storage.sh`; canary write/read/delete passed and public IPFS CID fetch verified. `api/src/storage.rs` treats Filebase S3 as `s3-ipfs` with 2 durable paths (S3 + IPFS pin) so production guard passes without a separate Kubo endpoint; `storage::tests` 10/10 (added Filebase test). Added Rust API OSM fallback to bundled `terra-core/data/liechtenstein-latest.osm.pbf` when `OSM_PBF_PATH` is unset.
- **Live public IPFS upload:** added `api/evidence-upload.ts` (JSON base64 → Filebase S3 SigV4 PUT → `ipfs://<cid>` + `https://ipfs.filebase.io/ipfs/<cid>`), updated `terra-web/src/lib/evidenceUpload.ts` generic adapter to send JSON base64, set Vercel production env `S3_*`, `IPFS_GATEWAY_URL`, `VITE_IPFS_GATEWAY`, `VITE_EVIDENCE_UPLOAD_URL=/api/evidence-upload`, deployed `vercel deploy --prod`. Live probe returned CID `QmRNCUsVjDBAgHqSmcX628Lxqgm41FeSgABD3nmjuK5W1L` with matching SHA-256 and gateway fetch.
- **Devnet claims E2E (public IPFS):** ran `scripts/claims-e2e.sh` with `EVIDENCE_UPLOAD_URL=https://terra-nu-five.vercel.app/api/evidence-upload`; PASS on devnet claim `y97veQzSm11X8wwzEjeJv7q1hhuhVuaXE5av3vDbL9R` (owner `5MEaL9…`, validators `G8V4Cw…` / `HFFjFV…`): real claim create → evidence anchored with `ipfs://QmPmnbCP…` → owner self-review rejected → 2 independent approvals → VERIFIED. Live public `/parcel/y97ve…` shows 2/2 VERIFIED, IPFS badge, and browser hash re-check `Hash matches the fetched artifact.`
- **Buildings page:** replaced `/buildings` stub with a real building hub/detail page (`terra-web/src/pages/BuildingPublicPage.tsx`): fetch `/geo/buildings` in Live mode, explicit bundled Yaoundé pilot fallback when live OSM is unavailable, search, footprint SVG preview, area/height/roof/material metrics and provenance footnotes; `/building/:osm_id` detail view links back to atlas.
- **Messaging honesty:** Claims Board now states the 2-approval `ClaimReview` quorum is the lightweight permissionless path while staked/reputation/anti-collusion routing (`routing.rs`, `staking.rs`) is the separate higher-assurance path used by the vGIS PoC; footer records devnet beta, soak running, capped value, no token, no privacy claims (`BETA_PRIVACY_CLAIMS=false`). Local preview label kept explicit.
- **Q-006 dry-run status (not marked executed):** pinned registry has 4 peer-consensus validators with no validator keypairs available locally, so `deposit_stake` cannot be signed on the soak baseline; on-chain `verify_and_slash` enforces a 24 h review period, and the deployed pattern tier is 5%/20%/35%/60%/100% vs the ratified 10%/100% — record/founder decision needed before claiming the rows executed.

