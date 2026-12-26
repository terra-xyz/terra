# AGENT_GUIDE — Operating Manual for AI Agents and Contributors

This Book is Terra's memory. You can continue the project from it without the
founder repeating anything. Follow this manual exactly.

## 0. Permanent agent rule

Before asking the founder anything: (1) consult this Book, (2) inspect the
relevant code, (3) determine whether the answer is reachable independently.
Ask only for decisions that genuinely require founder authority or personal
intent. Never ask the founder to repeat something documented here.

## 1. Read order (first session in this repo)

1. [BOOK_OF_INTENTS.md](BOOK_OF_INTENTS.md) — structure + status vocabulary.
2. [TERRA_VISION.md](TERRA_VISION.md) — non-negotiables.
3. [IMPLEMENTATION_STATUS.md](IMPLEMENTATION_STATUS.md) — what is real.
4. [ROADMAP.md](ROADMAP.md) — what is next.
5. [work/CURRENT.md](work/CURRENT.md) — active execution state.
6. Relevant intent + chapter + the registers below.

## 2. Evidence rules (non-negotiable)

- Never claim a feature is implemented because docs describe it, a struct or
  instruction exists, or a previous summary said so. Verify code **and** tests.
- Every capability statement cites: file path + test (or an honest gap).
- Use only the 7 statuses. If unsure, use the *lower* status and note why.
- When repository access fails, report the limitation — never fabricate an
  audit. (This Book's audit basis is always recorded at the top of
  IMPLEMENTATION_STATUS.md.)
- Geometry hashes commit to representations, not real-world truth. Never write
  prose that blurs protocol results with legal rights (RISK R-005).

## 3. Working cycle (every substantial change)

```
RESEARCH → UNDERSTAND → COMPARE → IDENTIFY GAPS → FORM INTENT → DESIGN
  → DOCUMENT → TRACE TO CODE → DEFINE TESTS → REVIEW SECURITY
  → VALIDATE → UPDATE THE BOOK
```

Code-first discipline: specs live in the Book; code lives in
`terra-core`/`terra-web`; both move together in one change.

## 4. Update protocol (what to touch when code changes)

| Change | Update |
| --- | --- |
| Feature completed/tested | IMPLEMENTATION_STATUS row → status 1 with test name; REQUIREMENTS_TRACEABILITY row; CHANGELOG |
| New decision | ARCHITECTURAL_DECISIONS.md (append-only) |
| New risk | RISK_REGISTER.md |
| New unknown | OPEN_QUESTIONS.md |
| External source consulted | RESEARCH_REFERENCES.md (date + claims supported) |
| Sprint finished | `sprints/NNN-*.md` record + work/CURRENT.md |
| Stage exits | ROADMAP.md stage status |

Do not rewrite unaffected chapters. Keep changes modular; SUMMARY.md is
navigation only and never stores state.

## 5. Decision authority

**Decide autonomously (then record):** wording/formatting; chapter
reorganization; deduplication; resolving doc inconsistencies using stronger
code evidence; adding explanations/diagrams; proposing architecture
improvements; adding acceptance criteria; updating statuses when evidence
justifies; logging alternatives; small reversible technical choices that
preserve VISION principles.

**MUST stop and request founder authorization:** changing TERRA_VISION §1–§3;
irreversible protocol/economic commitments; mandatory centralized dependencies;
tokenomics; legal claims on the founder's behalf; production/mainnet deploys;
major breaking changes; exposing private information; anything with substantial
legal/financial/security consequence unresolved from evidence.

While a founder question is open: continue all independent work; keep the
question registered (OPEN_QUESTIONS.md).

## 6. Repository map & gates

```
terra-core/programs/terra_registry   on-chain program (instructions in lib.rs; modules per protocol area)
terra-core/programs/terra_identity   identity/succession/guardianship program
terra-core/api                       Axum REST mirror + stories/geo/reconstruction routes; migrations/
terra-core/geo-engine                road graph, sealed-reach Dijkstra, geometry digest
terra-core/crates/terra-crypto       ADR-030 candidate: real ML-DSA-44/65/87 + SLH-DSA-SHA2-256s + ML-KEM-768 adapters, algorithm registry, hybrid X25519MLKEM768 envelope (wired into API manifests/vaults and on-chain vault rotation); CRYPTO_SUPPLY_CHAIN_REVIEW.md documents 54-package graph, audit gaps; sprint 064 records 40-byte Identity append + off-chain v2 envelopes + mainnet gate
terra-core/zk-membership             membership proofs crate (consumers: see Q-009)
terra-web/                           React 19 + Vite + Cesium app (no Tailwind; hand-rolled CSS)
docs/                                RFCs + VISION (historical); docs/book-of-intents/ = this Book
```

Gates (run before claiming green; machine is resource-constrained — sequential
builds only, `CARGO_INCREMENTAL=0` for cargo):

```
npm run test --workspace=terra-web    # 399 baseline (53 files)
npm run lint --workspace=terra-web    # ESLint 0 errors/0 warnings
./node_modules/.bin/tsx --test server/auth.test.ts   # 7 baseline (local preview auth)
cd terra-web && ./node_modules/.bin/tsc -b --noEmit && ./node_modules/.bin/eslint . && ./node_modules/.bin/vitest run && ./node_modules/.bin/tsc -b && ./node_modules/.bin/vite build && node scripts/postbuild.mjs && node scripts/check-bundle.mjs
CARGO_INCREMENTAL=0 cargo test -p terra-api          # 401 baseline; DB cases need DATABASE_URL (skipped otherwise)
cargo test -p terra-registry --lib                    # 172 baseline
cargo fmt --all -- --check && cargo clippy -- -D warnings   # Rust 1.100.1; keep local stable updated
anchor build --skip-lint            # BPF suites load target/deploy/*.so and
                                    # fail loudly on a stale/missing build (CI Solana 3.1.14 v0)
cargo test -p terra-registry --test integration -- --test-threads=1   # 319 baseline
cargo test -p terra-identity --test integration                       # 41 baseline (+ 8 lib)
cargo test -p terra-geo             # 62 passed + 1 ignored + 1 integration
cargo test -p terra-zk-membership   # 6 baseline
cargo test -p terra-crypto          # 37 lib + 6 NIST ACVP KATs (+1 ignored)
```

Current verified state (2026-12-26): `main` @ `ec1bac3` (6 recovered commits ahead of `origin/main`) plus local identity/document/TDUN work pending commit/push; frontend **399/399** (53 files), tsc/eslint clean, `build:check` PASS (entry 343.1 / initial 364.7 / lazy Cesium 1025.0 / total **2079.5 KB gz**; budgets 350/375/1200/**2090**); Rust fmt + `cargo clippy -p terra-api --all-targets -- -D warnings` clean; API **401** (DB-gated tests skipped without `DATABASE_URL`), geo **62 + 1 ignored + 1 integration**. Last deployed/CI-green commit remains `ee2c3d0` (CI `50902735651`; Pages/Vercel live build `assets/index-CN52gun5.js`). Hosted Supabase is at **0082** (repo `0001`–`0082`; migrations `0081_asset_ownership` and `0082_document_intake_and_accuracy` hosted-applied); default document processor fails closed **503** (no real isolated intake sandbox yet); Q-006 soak open `2026-12-21 → 2027-01-20`; devnet authority is Squads vault `A8N9N3z8yBdd8cqGD9enJBZjXjPcT8CEYUrtcWFzUNt1`. No production uniqueness claim; A0 unconditional; RFC-017 stays unused.

Local machine constraints (this dev box): limited disk headroom (check `df -h`
before installs; prune `terra-core/target/debug/incremental` / run `make prune`
when low; 8 GB RAM, load ~3). Never run heavy builds in parallel. In this workspace,
`npm run dev` runs `tsx server.ts` on `:3000` (local Express mirror with Ed25519
auth parity + Vite middleware); upstream `terra-api` uses `:8080` and Postgres is
documented in the root README. Devnet deployment requires SBPFv3 (`./build.sh` uses
`--arch v3`); CI still uses Solana 3.1.14 / SBPFv0 artifacts for the
`solana-program-test` suites.

### Signed requests (privileged endpoints)

The API verifies Ed25519 signatures on privileged mutations (R-016 —
fail-closed when `API_AUTHORITY_PUBKEY` is unset). Signed payload:

```text
{METHOD}\n{PATH}\n{BODY_SHA256_HEX}\n{TIMESTAMP_EPOCH_SECS}
```

Headers: `Authorization: Signature <base64>`, `x-timestamp`, `x-body-hash`,
and optionally `x-wallet` (base58 public key, bound by `verify_wallet`).
Replay window: ±60 s.

Do not hand-roll crypto in smoke scripts — emit headers with the shipped
client (R-017) and pipe them to `curl`:

```bash
cd terra-core
SIGNING_KEY=<base58 32-byte seed> \
  cargo run -q -p terra-api --example sign_request -- \
  POST /api/v1/derived/jobs '{"kind":"route","input_document":"{}"}'
# -> x-body-hash / x-timestamp / Authorization / x-wallet lines
```

Local dev: launch the API with `API_AUTHORITY_PUBKEY=<base58 pubkey>` to
enable privileged endpoints; without it they return 401 by design.

## 7. Commit discipline

- Work on `dev`; sprints open one `dev → main` checkpoint (Animus model).
- **Do not commit unless the founder asks.** When asked: focused commits,
  no target/ or generated artifacts, message cites gates run.
- Never rewrite applied migrations (ADR-011). Forward-fix only.

## 8. Definition of done (any feature)

1. Code + tests exist and gates run green.
2. IMPLEMENTATION_STATUS row = status 1 with evidence links.
3. REQUIREMENTS_TRACEABILITY row updated (or new REQ ID minted).
4. CHANGELOG entry. 5. Sprint record updated. 6. Honest labels (method,
   provenance, demo-vs-saved) everywhere user- or integrator-facing (ADR-010).

## 9. Permanent security & privacy requirements (RFC-016)

These apply to every agent session, forever — they are not optional and they
are not waived by a sprint deadline.

- **Never expose private information.** Do not log, print, commit, or return in
  an API response any identity document, private photograph, personal address,
  sensitive evidence, or protected spatial component. Raw private evidence never
  goes on-chain (RFC-016 ADR-018 / design rule 3).
- **Never bypass a finalized privacy decision.** An API or storage
  implementation must not serve restricted/private content, must not invent a
  privacy decision the protocol has not authorized (except a clearly defined
  temporary local safety measure that is recorded and expires), and must respect
  finalized PrivacyState transitions (RFC-016 ADR-018 / design rule 13).
- **Never claim decentralization without evidence.** Do not describe a service
  as decentralized merely because multiple accounts/servers exist. Assess
  genuine independence (organization, infrastructure, government, administrator)
  and record concentration-risk indicators (RFC-016 §2 / design rules 1, 2).
- **No single point of control.** Do not introduce a global shutdown switch, a
  mandatory central marketplace/frontend/API/storage provider, or an authority
  that can unilaterally disable unrelated jurisdictions or rewrite protocol
  history (RFC-016 §1 / design rules 1, 6, 7).
- **No public identity disclosure merely to request privacy.** Privacy
  requests must support privacy-preserving proof of standing (wallet signature,
  existing Terra identity credential, selective disclosure, ZK proof) without
  publishing identity documents (RFC-016 §4.2 / design rule 4).
- **No single validator deciding a high-impact privacy request.** Privacy and
  security decisions use distributed reviewer selection with verifiable
  randomness, quorum, local+global review, and independent appeals
  (RFC-016 §3.2 / design rule 5).
- **Privacy protection is not a censorship tool.** Do not use privacy/restriction
  mechanisms to erase legitimate fraud evidence, hide ownership disputes, or
  suppress public records; apply proportionality (least restrictive remedy) and
  component-level protection (RFC-016 §9 / design rule 9).
- **Governance capture requires authorization.** Do not make irreversible
  economic or governance commitments (upgrade authority, emergency pause, global
  restriction) without founder authorization (RFC-016 design rule 16).
- **Audit before designing.** When adding a security or privacy mechanism,
  inspect the actual code and tests first (fraud_governance.rs, routing.rs,
  validator_registry.rs, staking.rs, evidence_manifest.rs, cross_border.rs,
  recovery.rs, SECURITY.md). Reuse or extend existing mechanisms where safer;
  do not duplicate unnecessarily (RFC-016 Part IX / design rule 17).
- **Document the on-chain/off-chain boundary.** On-chain enforces the decision
  process; off-chain services implement enforcement and follow protocol
  authorization and privacy-state rules. Off-chain services cannot create
  protocol decisions by themselves (RFC-016 ADR-017 / design rule 18).

## 10. Permanent product & engineering rules (2026-12-18)

These are permanent and apply to every agent session.

- **Do not version unshipped features.** Version labels are only for a shipped,
  in-use implementation that cannot change without forcing existing users to
  migrate. While programming a feature, use the unversioned canonical name.
  Historical aliases exist only where an on-chain discriminator/PDA was already
  deployed; never add `v2`/`v3` merely because a feature is being reworked.
- **No new RFCs.** Amend the existing RFC that owns the subject in place
  (e.g. RFC-006 for identity/TDUN/credentials; RFC-012 for observation/evidence
  architecture). RFC-017 stays unused; its secure ID-document intake
  requirements are folded into RFC-006 §1.B.6.
- **Audits are advisory, never a gate.** Never make a cryptographic, privacy,
  financial, or protocol audit a prerequisite for implementing, merging, or
  shipping code, and never write "audit mandatory before production" as a
  blocker for feature work. AI/developers may run internal audits; paid
  external audits are advisory recommendations and no protocol-audit spend is
  committed before code is complete. Keep honest claims and risk labels.
- **Identity ≠ wallet; one person = many wallets.** `Identity.primary_admin` is
  the root authority; additional wallets use `IdentityWalletBinding` with
  roles/expiry/revocation/staleness checks. Never bind an identity's existence
  to one wallet or let an issuer control `primary_admin`.
- **PWA-first and non-biometric uniqueness.** WebAuthn passkeys with user
  verification are the default client custody path; a Solana wallet seed is
  random and PRF-encrypted (HKDF → AES-256-GCM) with a separate recovery
  envelope — never derived directly from PRF output or biometrics. TDUN uses a
  deterministic high-entropy non-biometric document/chip/secret preimage with a
  documented threat model (document duplication, issuer compromise, collusion);
  public passport chip fields/MRZ are not automatically secret. Scans stay at
  the issuer/secure hardware; only hashes/scoped nullifiers go on-chain.
- **ICAO NFC issuer domain + undocumented path (RFC-006 §1.B.6).** Reuse open
  ICAO/NFC circuits (ZKPassport/Rarimo) rather than writing one; pin Terra's own
  CSCA list; Passive Authentication is mandatory, Active Authentication is
  preferred with an explicit `not_aa_verified` fallback flag and failed AA is
  rejected; strict fresh DG2 face-match at the issuer. Hash the SOD signature
  as a domain-separated document dedup key but never publish it raw on-chain
  (use it in a dedup set/OPRF input). Support any device/OS through a
  native/hybrid bridge (`IcaoNfcBridge`), never assume Web NFC APDU access.
  Undocumented people keep unconditional A0 existence; A1/A2 use independent
  community roots + validator-confirmed birth-certificate OCR + physical
  evidence; verifiers set thresholds and the protocol never bans. Publish the
  residual cross-document sybil multiplier honestly and do not claim
  Aadhaar-level uniqueness before an independent threshold pilot.
- **Honest identity claim + replaceable issuer interface.** Terra provides
  persistent identity and increasingly strong personhood assurance; never claim
  mathematically perfect one-human-one-identity or that a passport proves global
  uniqueness (one person can hold multiple documents/renewals/nationalities).
  Government documents are never mandatory for basic A0 participation; passport
  NFC is an optional `IssuerCapability` adapter (`createIcaoIssuerCapability`),
  not TDUN's foundation. Flow: present evidence → local/authorized issuer
  verifies → signed attestation → TDUN domain-scoped uniqueness → application
  receives only authorized attributes/assurance. OCR extracts, never decides
  personhood; issuers never control identity/wallet (`primary_admin` or
  bindings); biometrics stay out of the global uniqueness preimage; no
  centralized biometric database; device-local passkeys remain the default.
- **Reconstruction accuracy, pipeline & evidence access.** GSD/resolution alone
  never establishes accuracy; report relative accuracy, absolute accuracy,
  resolution and uncertainty separately, considering camera calibration, image
  geometry, control-point distribution, CRS, elevation reference, processing
  quality and independent checkpoints. Phone capture without survey control
  must never automatically receive a centimeter-grade label; a fixed GCP count
  is not universally sufficient — spatial distribution and independent holdout
  checkpoints matter. Accuracy thresholds are verifier-side reference defaults
  (`reconstructionAccuracy.ts`), not protocol guarantees. Pipeline:
  capture/evidence intake → quality assessment → privacy processing →
  reconstruction → point cloud/mesh → segmentation → georeferencing + QA →
  RFC-015 package → independent validation → spatial asset versioning → Atlas.
  Contributions are not automatically trusted/verified/authoritative. Preserve
  the five protections (Sybil resistance, evidence provenance, privacy, quality
  assurance, dispute resolution). Public participation never means unrestricted
  public access to every original upload: access depends on consent,
  sensitivity and legitimate purpose (`evidenceAccess.ts` defaults anonymous
  public participation to Tier 0 attribute proofs and never exposes originals).
  Issuer compromise/suspension/revocation and attestation revocations must fail
  closed and propagate to offline verifier registries.
- **De-versioned canonical names.** `Observation` (multi-source;
  `submit_observation`, seed `observation`, event `ObservationSubmitted`) is
  canonical; the legacy claim-bound observation is `ClaimObservation`
  (`submit_claim_observation`, seed `claim_observation`). Geometry digest tag is
  `terra-geom`; manifest PQ schema/domain are `terra.manifest.pq` /
  `terra.manifest.signature.pq\0`; TDUN is `terra.tdun` with "TDUN federated
  mode" and "TDUN threshold mode". Do not reintroduce old `v2` names.
- **Changelog/ADR trail.** Record architecture decisions in
  `ARCHITECTURAL_DECISIONS.md` (append-only) and user-visible changes in
  `CHANGELOG.md`; update affected RFCs and the Book in the same change.
