# Sprint 098 — ICAO NFC issuer domain, undocumented A0–A2 path, folded ID-document intake, threshold pilot & demo plan

**Date:** 2026-12-25 (reconciled 2026-12-26) · **Status:** reference modules,
tests, docs and follow-up UI wired; committed in the recovered `main` history
(`e442000` → `ec1bac3`), with frontend reference labs added 2026-12-26 (local
working tree pending commit/push). No on-chain program/IDL change, no real NFC
SDK dependency, no production CSCA list, no threshold pilot executed, default
document processor remains fail-closed (503). Follow-up replaceable issuer
interface, honest claims and reconstruction-accuracy work is recorded in
`sprints/099-issuer-interface-and-reconstruction-accuracy.md`.

## Trigger

RFC-006 Rev. B defined TDUN federated/threshold modes and the non-biometric
holder secret, but had no ICAO NFC issuer domain, no SOD document dedup design,
no concrete undocumented-person pipeline, and RFC-017's secure intake
requirements were specced but unused. The founder confirmed:

1. Fold the ID-document intake requirements into RFC-006 (keep RFC-017 unused).
2. Use a native/hybrid wrapper (ZKPassport style) to support iOS, Android,
   HarmonyOS Next and other OS/devices.
3. The issuer domain needs a documented fallback (Passive Authentication +
   explicit `not_aa_verified` flag) and a strict face-match requirement.
4. Proceed and add tests.

## Implementation

### Shared TDUN primitives (`terra-web/src/lib/tdun.ts`)

- `deriveHolderSecret(chipSecret, holderRandomness)` → `K = H("terra.tdun.holder-secret" || chipSecret || holderRandomness)`; rejects contributions shorter than 16 bytes so MRZ/public fields alone cannot become the uniqueness preimage.
- `tdunUniquenessInput(K)` → `x = H("terra.tdun" || "personhood" || K)` (32-byte `K`).
- `scopedNullifier(y, scope)` → `N_s = H(y || scope)`.
- `documentDedupKey(sodSignature)` → `H("terra.tdun.document" || H(SOD signature))`; same key for the same physical document across issuer domains, domain-separated from a raw SOD hash.
- `residualSybilMultiplier(n)` → honest residual cross-document bound with explanation.

### ICAO NFC issuer domain (`terra-web/src/lib/icao.ts`)

- `createPinnedCscaList` / `isCscaTrusted`: Terra's own pinned CSCA master-list entry validation (version, publication time, country, SHA-256 fingerprint, validity window, revocation, duplicates); vendor registry roots are never trusted directly.
- `evaluateIcaoIssuance(read, cscaList, policy)`:
  - mandatory Passive Authentication + valid SOD + pinned/current CSCA + unexpired document;
  - strict issuer-side DG2 face-match (`performed`, `passed`, `reference === "dg2"`, freshness default 24 h);
  - Active Authentication preferred → `aaStatus = "verified"`; non-AA chips/reads accepted only via Passive Authentication + face-match with explicit `aaStatus = "not_aa_verified"` / `aaVerified = false` and warning; failed AA rejected; verifier policy may set `requireActiveAuthentication`;
  - holder secret derivation rejects low-entropy inputs;
  - emits a redacted `publicAttestation` (no holder secrets, SOD bytes, MRZ or biometrics) with document dedup key hex.
- `IcaoNfcBridge` / `readIcaoDocument`: one interface for native/hybrid adapter wrappers across `ios`, `android`, `harmonyos-next` and `web` shells; fails closed when unavailable and rejects protocol/issuer mismatch. Web NFC-only passport APDU reading is explicitly not assumed.
- Landing plan for open circuit reuse (ZKPassport Apache-2.0 / Rarimo Active Authentication circuits) is recorded in RFC-006; no new circuit was written.

### Undocumented A0–A2 path (`terra-web/src/lib/undocumented.ts`)

- `evaluateUndocumentedAssurance`:
  - A0 unconditional free existence, `protocolExcluded: false`;
  - A1 requires independent community roots (introductions or `personhood` endorsements; default 2 distinct roots; inactive edges and duplicate roots ignored);
  - A2 requires A1 + birth-certificate OCR extract with 64-hex commitment and validator confirmation + physical-evidence manifest confirmed by an independent validator quorum (default 2 distinct roots, capability ≥1, matching manifest);
  - verifier policy overrides thresholds (`minCommunityRoots`, `minValidatorQuorum`, `minValidatorCapability`, `requireBirthCertificateForA2`); returns signal-only `{ level, reasons, missingForA2, ... }`.

### Documentation

- RFC-006 amended in place (2026-12-25): ICAO NFC issuer domain, native/hybrid bridge, SOD dedup privacy caveat, undocumented A0–A2, folded ID-document intake pipeline (RFC-017 remains unused), total-loss re-enrollment, threat model rows, implementation map, acceptance tests, pilot/demo phasing.
- ADR-032 appended; `AGENT_GUIDE.md` permanent rules updated; `CHANGELOG.md` updated.

### Tests

- New: `terra-web/src/lib/icao.test.ts` (13 tests), `terra-web/src/lib/undocumented.test.ts` (5 tests) — 18 new tests.
- Targeted run: `vitest run icao.test.ts undocumented.test.ts tdun.test.ts assurance.test.ts` → **26/26 passed**.
- Targeted `tsc -b --noEmit` and `eslint` on changed TS files → clean.
- Full frontend suite on this branch: **363/364 passed**, with one pre-existing unrelated failure in `src/lib/pilotFixture.test.ts` (`DEMO_ANCHORED_VERSIONS[1].geometryHash` expects `348d7b9a`, got `f45efbdb` in unmodified `demoData.ts`); full `eslint .` reports two pre-existing errors in unmodified `src/lib/demoData.ts` and `src/pages/AllAssetsPage.tsx`.
- **2026-12-26 reconciliation:** those pre-existing failures were later fixed in the recovered `ec1bac3` history; full frontend suite is now **399/399** (53 files), `tsc`/`eslint` clean, `build:check` PASS at total **2079.5 / 2090 KB gz** after wiring the identity reference labs into `TDUNPage`. Rust `cargo test -p terra-api -p terra-geo`: API **401 passed** (DB-gated tests skip without `DATABASE_URL`), geo **62 passed + 1 ignored + 1 integration**. No real NFC SDK, CSCA list or threshold pilot exists.

## 2–4 week organization demo plan (P3.2, not yet built)

| Week | Deliverable | Acceptance evidence |
|---|---|---|
| 1 | Hybrid NFC bridge spike (iOS/Android; HarmonyOS via native bridge) using a ZKPassport-style wrapper; pinned CSCA version; read passport SOD/DG2/AA; issuer-domain adapter wires `evaluateIcaoIssuance`. | Real passport read on two platforms; valid and tampered/expired/non-AA documents return expected `accepted`/`aaStatus`; raw data never leaves device. |
| 2 | Devnet issuer + scoped nullifier first-use anchor; UI flow from `/tdun` / `/document-verification`; duplicate rejection E2E. | Tap passport → proof → nullifier on devnet → second enrollment of same document rejected on-chain; public attestation shows `not_aa_verified` when AA absent. |
| 3 | Guardian recovery simulation (3-of-5 shards restore `K` → same OPRF/nullifier → same identity/history); total-loss re-enrollment path via issuer DG2 face-match under a new secret with policy linking. | Lost-phone simulation recovers same identity and history; total-loss path is a fresh nullifier and is labeled as re-binding, not silent recovery. |
| 4 | Undocumented A1 community endorsement flow (and optional A2 birth-certificate OCR + validator dashboard); demo script/polish with honest residual sybil multiplier and no Aadhaar-level claim. | Passport-less person enters at A0, reaches A1 via two independent roots; optional A2 shown only with confirmed birth cert + quorum; protocol never excludes. |

Pilot exit gate before any strong uniqueness claim: real independent node
operators and jurisdictions, published CSCA list version, duplicate/recovery
evidence, `not_aa_verified` labeling, residual multiplier reporting, and
reviewable transcripts. Audits remain advisory, never a code gate.

## Files

- `terra-web/src/lib/{tdun.ts,icao.ts,undocumented.ts,icao.test.ts,undocumented.test.ts}`
- `docs/rfc-006-cross-border-identity-bridge-protocol.md`
- `docs/book-of-intents/{ARCHITECTURAL_DECISIONS.md,CHANGELOG.md,AGENT_GUIDE.md}`
- `docs/book-of-intents/sprints/098-icao-nfc-issuer-undocumented-intake.md`
