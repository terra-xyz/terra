# Sprint 099 — Replaceable issuer interface, honest identity claims, reconstruction accuracy discipline & evidence access

**Date:** 2026-12-25 (reconciled 2026-12-26) · **Status:** reference modules,
tests, docs, Rust accuracy engine wiring and follow-up frontend labs wired;
committed in the recovered `main` history (`e442000` → `ec1bac3`), with
2026-12-26 additions (TDUN federation/recovery/reenrollment/undocumented labs,
signed verification/intake/validator pages, browser-local attestation store,
signed `GET /api/v1/documents/queue`) in the local working tree pending
commit/push. No real NFC SDK or production CSCA list, no live isolated intake
sandbox (default processor fails closed 503), no threshold pilot executed,
migrations `0081`/`0082` not hosted-applied.

## Trigger

Architecture guidance following Sprint 098:

1. TDUN must not promise mathematically perfect one-human-one-identity;
   government documents are never mandatory for basic A0 participation.
2. Passport NFC should be an optional issuer capability behind a replaceable
   issuer interface, not an identity foundation. OCR extracts, never decides
   personhood; issuers never control identity/wallet; biometrics stay out of the
   global uniqueness preimage; no centralized biometric database; device-local
   passkeys remain the default.
3. Reconstruction accuracy claims need discipline: GSD alone is not accuracy;
   separate relative accuracy, absolute accuracy, resolution and uncertainty;
   uncontrolled phone capture never automatically gets centimeter grade; fixed
   GCP count is not universally sufficient; thresholds are verifier defaults,
   not protocol guarantees.
4. Adopt the evidence-to-asset pipeline, five essential protections (Sybil
   resistance, evidence provenance, privacy, quality assurance, dispute
   resolution), and the principle that public participation does not mean
   unrestricted public access to all original uploads.

## Implementation

### Replaceable issuer interface (`terra-web/src/lib/issuer.ts`)

- `IssuerCapability`: optional replaceable adapter per evidence type and issuer
  domain (`icao-nfc-passport`, `national-id`, `birth-certificate-ocr`,
  `institutional-credential`, `community-attestation`).
- `issueFromCapability`: runs a capability and enforces output issuer identity,
  evidence type and scope match.
- `IssuerRegistry` (`createIssuerRegistry`, `registerIssuer`, `findIssuer`,
  `listIssuersFor`): per-domain Ed25519 registrations, duplicate rejection,
  32-byte public-key validation, supported-evidence enforcement.
- `IssuerAttestationDraft` / `SignedIssuerAttestation`: canonical JSON signed
  with Ed25519 (`signIssuerAttestation`, `verifyIssuerAttestation`).
- `processIssuerAttestation`: rejects unknown domains, tampering, invalid or
  empty validity windows, scope mismatch, insufficient required assurance and
  short commitments; returns a domain-scoped uniqueness signal, authorized
  disclosed attributes (`requestedAttributes ∩ authorizedAttributes`), denied
  list and flags. Issuer-supplied `wallet` / `primary_admin` / recovery fields
  are not part of the signed/returned contract and are never disclosed.
- `composeIssuerUniqueness`: federated composition over accepted issuer-domain
  signals.
- **Issuer lifecycle & offline sync:** registrations carry `status`
  (`active`/`suspended`/`compromised`/`revoked`); non-active issuers fail
  closed. `revokeIssuerAttestation`/`isIssuerAttestationRevoked` keyed by
  canonical payload digest (`issuerAttestationDigestHex`).
  `exportIssuerStatusSnapshot`/`applyIssuerStatusSnapshot` sync statuses and
  revocations to offline verifier registries.
- `icao.ts` `createIcaoIssuerCapability`: optional ICAO NFC adapter behind
  `IssuerCapability`; TDUN core does not depend on the ICAO module. AA-verified
  reads yield `A2`; the explicit Passive-Authentication + DG2 fallback yields
  `A1` with `not_aa_verified`.
- **Recovery:** `evaluateTotalLossReenrollment` requires the same physical
  document (SOD dedup key) and issuer DG2 face-match under a new holder secret,
  returns `bindingKind: 're-binding'` / `recoveredSameIdentity: false` with a
  fresh nullifier; `tdun.ts` `recoverSecret` reconstructs `K` from any
  threshold subset of guardian shares (3-of-5 tested) and rejects
  below-threshold/duplicate shares.
- **Evidence access + intake:** `evidenceAccess.ts` (pure policy: anonymous
  public participation never reads originals, defaults to Tier 0; originals
  require consent + legitimate purpose; restricted sensitivity limited to
  authority). Rust `document_intake.rs`, `routes/documents.rs`, migration
  `0082_document_intake_and_accuracy.sql` and TTL purge implement encrypted
  quarantine, fail-closed default processor (503), distinct-validator Tier 0
  confirmation, quota and purge/key-destroy with audit. Default processor
  remains unavailable until a real isolated sandbox is deployed.

### Reconstruction accuracy discipline (`terra-web/src/lib/reconstructionAccuracy.ts`)

- `controlDistribution`: requires ≥3 located survey/RTK points, adequate
  bounding-box span and non-collinearity; returns `well-distributed`,
  `clustered` or `unknown` (duplicate/clustered/collinear points rejected).
- `assessReconstructionAccuracy`: returns `resolution`, `relative`, `absolute`
  ({value, grade, independentlyValidated, controlDistribution}), `uncertainty`,
  warnings and human-readable labels kept separate.
- GSD/resolution alone never establishes accuracy; unsupported claimed absolute
  accuracy is ignored/warned; absolute certification requires well-distributed
  survey/RTK control **and** independent checkpoints; uncontrolled phone capture
  is forced to `unverified` with an explicit warning; missing CRS/elevation
  reference/calibration/checkpoints/uncertainty produce warnings; invalid
  resolution throws.
- Thresholds are documented as configurable verifier-side reference defaults, not
  protocol/consensus guarantees. **2026-12-26 reconciliation:** the Rust
  `terra-geo::reconstruction_accuracy` engine assessment is wired into
  reconstruction job completion (`GET/POST /api/v1/reconstruction/...` stores
  `accuracy_assessment`) and component-package submission
  (`assess_package_accuracy` in `routes/components.rs`); it remains
  verifier-configurable and is not a protocol guarantee.

### Documentation amended in place

- **RFC-006:** honest uniqueness claim; replaceable issuer interface flow,
  registry/attestation/attribute-authorization/privacy constraints; ICAO NFC
  reframed as optional capability; implementation map, acceptance test and
  P3.1 phasing updated.
- **RFC-013:** §2.1 end-to-end evidence-to-asset pipeline, four accuracy
  properties, discipline rules, five protections and access principle.
- **RFC-015:** §4.1 accuracy/resolution/uncertainty/access semantics and
  independent-validation rules; reference module scope stated.
- **Book Chapter 11:** §11.8 pipeline, accuracy discipline, five protections and
  evidenced access principle.
- **AGENT_GUIDE:** permanent rules for honest identity claims, replaceable
  issuer/optional NFC/OCR/biometrics/passkeys and reconstruction accuracy,
  pipeline/protections/access.
- **ADR-033** appended (extends ADR-032); **CHANGELOG** updated.

## Verification

- Targeted tests: `vitest run issuer.test.ts reconstructionAccuracy.test.ts
  icao.test.ts undocumented.test.ts tdun.test.ts assurance.test.ts
  evidenceAccess.test.ts reconstruction.test.ts offlineBundle.test.ts` →
  **54/54 passed** (8 files).
  - `issuer.test.ts`: registry/evidence-type matrix and disabled-domain duplicate
    rejection; tamper/unknown/expired/scope/assurance failures; compromised /
    suspended / revoked issuer fail-closed and other domains unaffected;
    canonical digest revocation; offline verifier snapshot sync; authorized-only
    attribute disclosure and dropped wallet/admin fields; capability mismatch
    rejection; optional ICAO adapter with `not_aa_verified`.
  - `reconstructionAccuracy.test.ts` (7 tests): GSD/claim not verification;
    fixed two-GCP insufficient; clustered/collinear/duplicate/consumer-only
    control rejected; well-distributed survey + holdout checkpoints gets
    centimeter; uncontrolled phone never centimeter; invalid resolution throws
    and missing/invalid checkpoints unverified; meter grade and uncertainty
    preserved separately.
  - `icao.test.ts`: total-loss re-enrollment is a `re-binding` with a fresh
    nullifier (same document dedup key, new subject commitment); failed
    face-match/different document/scope mismatch reject; 3-of-5 guardian share
    recovery reconstructs the same secret/OPRF/nullifier and rejects
    below-threshold/duplicate shares.
  - `evidenceAccess.test.ts` (5 tests): anonymous public participation never
    gets originals and defaults to Tier 0; consent + legitimate purpose for
    originals; owner management; sensitive/restricted requesters; unrelated
    purpose and derived-rendition behavior.
- Rust: `cargo test --manifest-path terra-core/Cargo.toml -p terra-api --bin
  terra-api document_intake` → **7/7 passed**; `... documents` → **7/7 passed**
  (DB-backed route tests compile and skip without `DATABASE_URL`).
- `tsc -b --noEmit` and targeted `eslint` on all changed TS/TSX files: clean.
- Full frontend suite: **391/392 passed**, one pre-existing unrelated failure in
  `src/lib/pilotFixture.test.ts` (expected `348d7b9a`, got `f45efbdb` from
  unmodified `demoData.ts`).
- Full `eslint .`: two pre-existing errors in unmodified
  `src/lib/demoData.ts:44` and `src/pages/AllAssetsPage.tsx:18`.
- **2026-12-26 reconciliation:** those pre-existing failures were fixed in the
  recovered `ec1bac3` history. Final local gates after the TDUN/document/validator
  UI integration: frontend vitest **399/399** (53 files), `tsc -b --noEmit` and
  `eslint .` clean, `build:check` PASS (entry 343.1 KB gz / initial 364.7 KB gz /
  lazy Cesium 1025.0 KB gz / total **2079.5 KB gz**; total ceiling raised
  2060→**2090**, R-012). Rust: `cargo fmt --all -- --check` clean,
  `cargo clippy -p terra-api --all-targets -- -D warnings` clean, API **401
  passed** (all DB-gated document/queue tests skipped locally without
  `DATABASE_URL`), geo **62 passed + 1 ignored + 1 integration passed**. Hosted
  Supabase is at **0082** (`0081`/`0082` hosted-applied). Signed
  `GET /api/v1/documents/queue` was added for the validator dashboard but is not
  live on Render (deploy fails at instance startup — infra-wide issue); default
  processor still fails closed 503.

## Gaps / next steps

- Wire issuer capabilities to API/on-chain issuance flows and real NFC bridge
  implementations (Sprint 098 demo plan); deploy the isolated intake
  sandbox/CDR/malware engine behind the existing fail-closed processor; run an
  independent TDUN threshold pilot before any strong uniqueness claim.
- Integrate accuracy assessment into reconstruction jobs, RFC-015 validation
  policy and Atlas disclosure UI as verifier-configurable policy (never
  hard-coded protocol constants); preserve verifier/engine override audit trail.
- Enforce `evidenceAccess` policy and document-intake original restrictions
  across storage/API/UI; keep original uploads restricted by default.

## Files

- `terra-web/src/lib/{issuer.ts,issuer.test.ts,reconstructionAccuracy.ts,reconstructionAccuracy.test.ts,icao.ts,icao.test.ts,evidenceAccess.ts,evidenceAccess.test.ts,reconstruction.ts,reconstruction.test.ts}`
- `terra-web/src/pages/{TDUNPage,TDUNVerificationPage,DocumentVerificationPage,ValidatorDashboardPage}.tsx`
- `terra-core/api/src/{document_intake.rs,routes/documents.rs}`
- `terra-core/api/migrations/0082_document_intake_and_accuracy.sql`
- `terra-core/api/src/routes/{reconstruction.rs,components.rs}` and
  `terra-core/geo-engine/src/{reconstruction_accuracy.rs,component_package.rs,reconstruct.rs}`
- `docs/rfc-006-cross-border-identity-bridge-protocol.md`
- `docs/rfc-013-spatial-intelligence-pipeline.md`
- `docs/rfc-015-spatial-component-package.md`
- `docs/book-of-intents/chapters/11-distributed-spatial-reconstruction-and-assembly.md`
- `docs/book-of-intents/{AGENT_GUIDE.md,ARCHITECTURAL_DECISIONS.md,CHANGELOG.md}`
- `docs/book-of-intents/sprints/{098-icao-nfc-issuer-undocumented-intake.md,099-issuer-interface-and-reconstruction-accuracy.md}`
