# RFC-006: Cross-Border Identity Bridge Protocol

> Part of Terra — read the north star [`VISION.md`](VISION.md) first; repo status: [`../README.md`](../README.md).

## 1. Status

- **Status:** Rev. B upgraded — Partially implemented: Sprint 088 personhood MVP + Sprint 089 (RFC-006 Rev. B P0/P1) scoped nullifiers, issuer lifecycle, MHE endorsements, recovery continuity, timelocked governance, API mirror/offline sync queue + local `/offline` presentation/queue workspace UI with live signed sync push/fetch + payload-backed server queue merge + installable PWA shell (manifest/service worker/icons) + local `/passkey` PWA passkey custody workspace wired to the in-memory signer flow with mocked-WebAuthn/tx-signing tests (2026-12-18), identity↔wallet bindings (`IdentityWalletBinding`, PWA-first `primary_admin` model), PRF-encrypted wallet seed custody, and TDUN federated/threshold modes. 2026-12-25 amendment adds the replaceable issuer interface reference (`issuer.ts`, with ICAO NFC as one optional capability under `icao.ts`), undocumented A0–A2 evaluation (`undocumented.ts`), folds the secure ID-document intake requirements into this RFC (RFC-017 remains unused), and states the honest uniqueness claim. **Audits are advisory only** (AI-run internally, never a coding prerequisite or feature gate); TDUN threshold mode is a reference implementation and one-human-one-identity is not claimed at Aadhaar-level guarantees until it is piloted. Cross-border bridge (`cross_border.rs`) remains implemented from Rev. A.
- **Revision:** Rev. B (2026-12-17, amended 2026-12-18, 2026-12-25) — merged identity core + TIP/MHE/TVCP/TDUN modules inside `terra_identity` (no new program; no new RFC; RFC-017 remains unused and its ID-document intake requirements are folded into §1.B.6 here). Supersedes Rev. A guidance for personhood, credentials, recovery and offline use; §5–§14 cross-border bridge sections remain valid. 2026-12-18 amendments: identity≠wallet decoupling (`primary_admin` + `IdentityWalletBinding`, PWA-first), deterministic non-biometric TDUN preimage + threat model, PRF-encrypted seed custody, de-versioned TDUN mode names, advisory-only audit wording. 2026-12-25 amendments: replaceable issuer interface (`issuer.ts`), optional ICAO NFC capability (pinned CSCA, active/passive authentication, DG2 face-match, SOD document dedup key, hybrid native bridge), undocumented A0–A2 path, ID-document intake pipeline, total-loss re-enrollment, threshold pilot/demo plan, honest uniqueness claim.
- **Created:** 2026-09-03 (Rev. A); Rev. B 2026-12-17; amended 2026-12-18
- **Target Phase:** 7 (Regional Expansion) at earliest; personhood pilot-ready on devnet
- **Supersedes:** None (upgrades this RFC in place)
- **SDK:** `terra-identity` crate — canonical implementation of Identity account (`bind_identity`, succession, guardianship, institutional signing, PQ rotation, personhood/MHE); see `programs/terra_identity/src/lib.rs` (`sdk_meta`)

## 1.B Rev. B — Personhood, Credentials, MHE, TDUN and Offline-First

> **Verdict.** Merge Position A's shippable reuse-first execution spine with
> Proposal B's semantics (MHE distinct actions, issuer-failure survival,
> acceptance testing) and add the offline-first layer. All new work is four
> **modules inside `terra_identity`**, not four new protocols or a new program.
> Policy lives at verifier/application boundaries; the protocol never bans users.
>
> **No new RFC.** RFC-017 remains unused; its ID-document intake requirements are folded into §1.B.6 of this RFC, which is the identity contract.
> RFC-003 (vault shards), RFC-010 (guardianship/recovery), RFC-011 (ZK) and
> `pq_rotation.rs` / `terra-crypto` are reused as assets.
>
> **Honest claim.** Terra provides persistent identity and increasingly strong
> personhood assurance. It does not claim mathematically perfect
> one-human-one-identity enforcement. Government documents are never mandatory
> for basic A0 participation, and passport NFC is an optional issuer capability,
> not the identity foundation.

### 1.B.1 Identity core and lifecycle
- Self-sovereign identity document (did:pkh/did:key), hash anchored on chain.
  `identity` key ≠ `control` key ≠ `wallet` key; creation requires no issuer,
  no vouch and no document (A0).
- **Identity ≠ wallet; one person = many wallets.** An `Identity` is long-lived
  reputation/credential/parcel history keyed by `identity_hash`. Its root
  authority is `Identity.primary_admin` (renamed from `owner`); `recovery` is a
  separate backup authority. Additional wallets are linked through
  `IdentityWalletBinding` PDAs (`["identity_wallet_binding", identity, wallet]`)
  with roles `PRIMARY_ADMIN = 0` / `OPERATOR = 1` / `READ_ONLY = 2` (lower
  number = higher privilege), optional `expires_at`, `revoked_at`, and a cap of
  `MAX_IDENTITY_WALLETS = 16`. `Identity.wallet_count` tracks active bindings.
  A wallet can never be the primary admin binding for two identities; the
  primary admin binding is created by `bind_identity` and cannot be revoked
  directly (`revoke_identity_wallet` rejects it; rotate `primary_admin` through
  succession/guardianship instead). Delegated bindings are invalidated when
  `primary_admin` rotates (bindings store the granting `admin` and
  `terra_identity::helpers::is_identity_authority` checks `admin` is current,
  role allows the action, binding is unrevoked and unexpired). Registry
  handlers delegate authorization to `is_identity_authority` with bindings in
  `remaining_accounts`.
- **PWA-first.** The primary client is the installable PWA: WebAuthn/passkey
  user verification with a platform authenticator is the default login and
  wallet-unlock path; no browser extension, native app or seed phrase is
  required to start. If the authenticator has no PRF extension, the client
  falls back to the separate recovery path (below) instead of weakening KDF
  assumptions.
- Key rotation uses existing `bind_identity` + `pq_rotation` (timelocked 72 h,
  hybrid PQ envelope). Lifecycle states are derived from existing fields:
  `ACTIVE` / `ROTATING` (pending `PqRotation`) / `RECOVERY_PENDING`
  (`pending_revocation = true`) / `SUCCESSION` (`pending_new_admin` set and
  pending `Succession`).
- Four questions stay separate: *real human?* and *same human?* belong to the
  uniqueness module; *claim trustworthy?* to credentials + evidence;
  *authorized?* to verifier policy. Never collapse them into one score.

### 1.B.2 Assurance levels and sensitivity matrix (policy at edges)
A0–A3 are orthogonal to validator capability levels 0–3. Assurance gates
operations, never existence.

| Operation | Minimum | Additional factors |
|---|---|---|
| Create identity, observe, submit evidence, draft claims | **A0** | none — free basic participation |
| Endorse others, recovery guardian | A1 | issuance caps, expiry |
| Validator attestation | A1 + capability | evidence history, stake (RFC-005) |
| Notarized/professional attestation | A2 | domain credential |
| Rights transfer, high-value escrow release | A3 | k independent domains + jurisdiction credential + dispute window (RFC-007) |
| Governance actions | A3 + role | council membership, timelock |

Formal/legalized areas bind jurisdiction credentials via §5; informal areas
use A1–A2 community MHE + physical evidence + validator quorum. Undocumented
people follow the explicit A0–A2 path in §1.B.6 (no document required for A0;
A1 from independent community roots; A2 adds birth-certificate OCR confirmed by
a validator plus a physical-evidence validator quorum). Verifiers set
thresholds — Terra supplies signals and never confers legal title and never
excludes a person from A0 existence.

**Wallet-binding note (2026-12-18).** Creating an identity and adding/revoking
its own `IdentityWalletBinding` records are A0 (they are local key-management
actions, not claims about the person). A delegated `OPERATOR` wallet may act
with the identity's assurance only for the operations its role and binding
expiry/revocation state permit; `READ_ONLY` can present and verify but never
sign state-changing protocol actions. Wallet count/role never inflate assurance
or uniqueness; one person with many wallets still maps to a single uniqueness
subject.

### 1.B.3 MHE — Introduction / Endorsement / Verification
Three distinct signed relationship-edge actions, never interchangeable:
**Introduction** (I know this person), **Endorsement** (claim-scoped support),
**Verification** (evidence-linked check against an EvidenceManifest).
Accounts/instructions implemented in `terra_identity`:
`RelationshipEdge`, `RelationshipBudget`; `introduce`,
`reject_introduction` (target's right), `endorse_claim`, `verify_claim`,
`revoke_relationship`. Parameters are admin-configurable through
`PersonhoodParameters` (bounded; never identity freezing) with per-epoch caps
(30-day epoch), expiry (default 2 years, minimum 7 days) and rejection/revocation.
Anti-circularity: open-source scorer (SybilRank/Advogato-class, reference
implementation in `terra-web/src/lib/assurance.ts`); distinct assurance roots,
jurisdiction spread and interaction history; no universal reputation score.
Consequences are scoped capability demotion + appeal/rehab (`fraud_governance.rs`),
never protocol-level user bans.

### 1.B.4 Credentials and issuer lifecycle
W3C VC 2.0 payloads stay off-chain; on-chain records only hashes/status/expiry
(SAS-schema-compatible). `PersonhoodIssuer` states:
- `ACTIVE`: may attest/renew.
- `SUSPENDED`: no new attestations; existing credentials still verify with a
  flag (verifier policy decides).
- `REVOKED`: existing credentials marked compromised; verifiers decide per
  sensitivity; **not terminal** — admin may reactivate after review.
Issuer registration is **permissionless** (issuer signs/pays); the registry
admin curates status/labels and parameters only. An issuer controls its own
attestations, never the holder's identity or `Identity.primary_admin` (and
never any `IdentityWalletBinding` the holder creates). An issuer cannot freeze,
rotate, add/revoke wallets for, or take over a holder's identity; credential
revocation only affects credential verification policy.

### 1.B.5 Scoped nullifiers (privacy first)
```
N_{d,s} = H(domain_d || subject_commitment || scope_s)
PDA seeds: ["nullifier", domain, scope, N]      // first-use anti-replay
```
- `subject_commitment` is the deterministic uniqueness preimage for the domain:
  a high-entropy holder secret/commitment (see §1.B.6), **never** raw biometrics
  or an irrevocable biometric template. Only `N_{d,s}` and its first-use state
  reach the chain; the preimage and the holder secret stay off-chain.
- Public events and frontend redact nullifiers (events emit no nullifier;
  evidence cards show status/provider, not the identifier).
- `ScopedPersonhoodAttestation` PDA:
  `["personhood_attestation", identity, domain, scope]`.
- `ScopedNullifier` PDA: `["nullifier", domain, scope, nullifier]`.
- Sprint 088 accounts (`PersonhoodAttestation`, `PersonhoodNullifier`) remain
  readable/verifiable as legacy domain `d0` via `verify_legacy_personhood`;
  no new global nullifiers can be minted.

### 1.B.6 Uniqueness — TDUN federated mode and TDUN threshold mode
TDUN domain tag: `TDUN_DOMAIN = "terra.tdun"` (no version suffix; the single
sender implementation lives in `terra-web/src/lib/tdun.ts`). There is no
"v1/v2" naming: the two modes are **TDUN federated mode** (ship) and **TDUN
threshold mode** (reference implementation).

**TDUN federated mode (no new cryptography).** Holder secret `K`
(vault-protected); per-issuer pairwise commitment
`C_i = H("terra.tdun.pairwise" || issuer_i || K)` so issuers cannot link across
domains. Each issuer dedups within its domain; a verifier composes `k`
independent domains across jurisdictions with `composeFederatedUniqueness`
(returns `FederatedUniquenessResult` from `DomainUniquenessSignal`s) in
`tdun.ts`. Honest limit: duplicates are costly/detectable, not impossible.
The holder secret `K` is a deterministic, high-entropy, non-biometric secret
(e.g. derived from a document/chip secret plus holder randomness held in the
vault) — biometrics are **never** the OPRF or commitment preimage.

**TDUN threshold mode — threshold OPRF + threshold Ed25519 (reference
implemented; advisory audit, not a ship gate).**
1. k-of-n independent uniqueness nodes bound via cross-border treaties
   (`CrossBorderBinding`), diverse jurisdictions, hold Shamir shares of `sk`.
2. **Deterministic non-biometric preimage.** The uniqueness input is a
   deterministic, high-entropy secret `x` derived from a holder-held secret
   (`x = H(TDUN_DOMAIN || "personhood" || K)` where `K` is the high-entropy
   secret, never a biometric and never low-entropy PII). Scans (passport/NFC
   chip, MRZ, document data) happen at the issuer or in secure hardware; only
   the resulting commitment/hash is sent to nodes, and only hashes/scoped
   nullifiers go on-chain. Public passport chip fields and the MRZ are
   **not** automatically secret — anyone who reads or knows the document can
   know them, so they may be used only as inputs to a high-entropy secret
   derivation (with holder secret/salt), never alone as the uniqueness
   preimage. The threat model must cover document duplication (same document
   data used by another person → nullifier collision if the secret matches,
   and fraud evidence if not), issuer compromise (a compromised issuer can
   enroll bogus subjects but cannot learn `x`/`K`, and its historical
   credentials remain independently revocable), and collusion (≥k nodes or
   issuer+node collusion can link/fabricate enrollments; mitigate with
   jurisdiction diversity, rotation, transparency logs and appeals).
3. Nodes evaluate 2HashDH OPRF shares over ristretto255 with DLEQ correctness
   proofs; holder verifies and interpolates → `y = PRF_sk(x)`. No node learns
   `x` or `K`.
4. `N_s = H(y || scope)`; federation FROST-threshold-signs (Ed25519) the
   statement `(y, commitment, scope)`.
5. On-chain: standard Ed25519 verification (Solana precompile-ready; no
   BLS12-381/new syscalls) + scoped nullifier first-use. Any duplicate
   enrollment through any issuer produces the same `y` → rejected. Recovery
   restores `K` from Shamir shards → same `y` → identity continuity.
6. Residual risk: ≥k node collusion; mitigate with jurisdiction diversity,
   rotation, transparency logs, appeals. `terra-web/src/lib/tdun.ts` provides
   the reference implementation with tests. External cryptographic/privacy
   audit is advisory and may be run internally by AI/developers; it is **not**
   a prerequisite for implementing or shipping the A2 MVP. Do not claim
   one-human-one-identity at Aadhaar-level guarantees until TDUN threshold
   mode is piloted and independently evaluated; label it honestly as a
   reference mode.

**Honest uniqueness claim (2026-12-25 amendment).** Terra provides persistent
identity and increasingly strong personhood assurance; it does not claim
mathematically perfect one-human-one-identity enforcement. An A0 identity does
not prove a unique human enrolled only once, and a passport-only system cannot
establish global human uniqueness (one person can hold multiple documents,
nationalities or renewals). TDUN makes duplicate identities costly and
detectable, MHE adds social relationships/endorsements, and scoped nullifiers
prevent reuse within the relevant domain and scope. Government documents are
never mandatory for basic participation; such a rule would undermine TDUN's
unconditional A0 existence. Claims must state their assurance level and domain
honestly rather than implying global perfection.

**Replaceable issuer interface (reference implemented in
`terra-web/src/lib/issuer.ts`).** Passport NFC is one issuer capability, not the
foundation of identity. The generic interface supports multiple evidence types
(`icao-nfc-passport`, `national-id`, `birth-certificate-ocr`,
`institutional-credential`, `community-attestation`) and multiple independent
issuer domains through one flow:

1. A person presents a credential or document.
2. A local or authorized issuer verifies the evidence (`IssuerCapability.verify`).
3. The issuer creates a signed attestation (`IssuerAttestationDraft` /
   `SignedIssuerAttestation`: issuer identity/domain, subject commitment,
   optional document dedup key, assurance, attributes, flags, validity window and
   scope).
4. TDUN processes the attestation (`processIssuerAttestation`) and produces the
   appropriate domain-scoped uniqueness signal (`composeIssuerUniqueness` for
   federated thresholds).
5. The application receives only the attributes and assurance it is authorized
   to request (`requestedAttributes` ∩ `authorizedAttributes`), never the full
   credential.

`IssuerRegistry` (`registerIssuer`/`findIssuer`/`listIssuersFor`) holds
per-domain Ed25519 public keys and supported evidence types. Attestation
verification rejects tampering, unknown domains, invalid windows, scope
mismatch, insufficient assurance and capability output mismatches. The issuer
**never controls the holder's identity or wallet**: there are no
wallet/`primary_admin`/recovery fields in the contract, and unknown extra fields
(collaborating/malicious payloads) are never signed, returned or disclosed. OCR
only extracts information — it never decides whether someone is a real person.
Biometrics stay out of the global uniqueness preimage; no centralized biometric
database is created; device-local passkeys remain the default. ICAO NFC plugs in
as the optional `createIcaoIssuerCapability` adapter; TDUN core does not depend
on the ICAO module. Issuer registrations carry an operational status
(`active`/`suspended`/`compromised`/`revoked`; non-active issuers fail closed),
attestations can be revoked by canonical payload digest, and
`exportIssuerStatusSnapshot`/`applyIssuerStatusSnapshot` sync status and
revocations to offline verifier registries. This module is a reference contract
with tests, not yet wired to on-chain accounts or API routes.

**ICAO NFC issuer domain — optional issuer capability (reference implemented in
`terra-web/src/lib/icao.ts`).** `createIcaoIssuerCapability` adapts this domain
to the generic replaceable issuer interface; TDUN does not depend on it.
- Reuse open ICAO/NFC circuit tooling (ZKPassport Apache-2.0 SDK or Rarimo
  Active Authentication circuits) rather than writing a circuit; register it as
  an issuer domain under `TDUN_DOMAIN` (`ICAO_NFC_ISSUER_DOMAIN = "icao.nfc"`,
  document protocol `icao-9303`).
- **Pinned CSCA list.** Terra pins its own copy of the ICAO CSCA master list
  (`createPinnedCscaList`: version, publication time, per-country SHA-256
  fingerprint, validity window, revocation); never trust a vendor registry root
  directly. A new list version is required for rotation. Only certificates in
  the pinned list and valid at issuance time are trusted (`isCscaTrusted`).
- **Passive vs Active Authentication.** Passive Authentication (SOD integrity
  + CSCA chain) is mandatory. Active Authentication is preferred and yields
  `aaStatus = "verified"`; chips that do not support it, or reads that do not
  perform it, use the documented fallback via Passive Authentication +
  strict DG2 face-match and MUST carry the explicit flag `aaStatus =
  "not_aa_verified"` / `aaVerified = false`. A performed-but-failed AA proof is
  always rejected. High-assurance verifiers may set `requireActiveAuthentication`
  and require `aaStatus = "verified"`.
- **Strict face-match.** The issuer must perform face-match against the
  passport DG2 photo (`performed`, `passed`, `reference === "dg2"`); a match
  older than `maxFaceMatchAgeSeconds` (default 24 h) is rejected. Biometric
  templates/reference photos are never stored on-chain and never become the
  uniqueness preimage.
- **Holder secret `K`.** `K = H("terra.tdun.holder-secret" || chipSecret ||
  holderRandomness)` with at least 16 bytes from each contribution; the MRZ or
  public chip fields alone are rejected (`deriveHolderSecret`). Scans stay
  on-device/at the issuer; only the subject commitment, hashes and scoped
  nullifiers leave the boundary.
- **Document-level dedup.** `documentDedupKey = H("terra.tdun.document" ||
  H(SOD signature))`. The same physical document presented through two issuer
  domains produces the same SOD signature and therefore the same key
  (`documentDedupKey`); a document's attestation includes only the key hex, not
  the SOD/MRZ/chip data. **Privacy caveat:** this key is a cross-issuer
  correlation handle — never publish it raw on-chain; use it only inside a
  dedup set or as an OPRF input. Cross-document duplicates (e.g. passport +
  national ID of one person) are not cryptographically solvable: rely on MHE
  endorsement graphs, issuer-side face-match and federated k-domain thresholds,
  and publish the residual bound honestly with `residualSybilMultiplier(n)`
  (each independent document credential can mint a scoped identity).
- **Native/hybrid NFC wrapper.** Web NFC cannot perform ISO 7816 APDU passport
  reads and iOS/HarmonyOS browsers lack Web NFC, so the client uses a
  ZKPassport-style native/hybrid bridge interface (`IcaoNfcBridge`,
  `readIcaoDocument`) over iOS, Android, HarmonyOS Next and web shells. The
  bridge fails closed when unavailable and keeps raw reads on-device.
- Issuance evaluation returns `{ accepted, reasons, warnings, aaStatus,
  subjectCommitment, documentDedupKey, publicAttestation }`; public
  attestations contain no holder secret, biometrics, SOD bytes or MRZ.

**Undocumented people — explicit A0/A1/A2 path (reference implemented in
`terra-web/src/lib/undocumented.ts`).**
- **A0** is unconditional free existence: no document, vouch or issuer
  required; the protocol never excludes or bans a person.
- **A1** requires independent community roots (introductions and/or
  `personhood` endorsements): default 2 distinct `fromRoot`/`fromIdentity`
  roots; duplicate roots, revoked or expired edges do not count.
- **A2** requires A1 plus a birth-certificate OCR/AI extraction with a SHA-256
  commitment and validator confirmation, plus a physical-evidence manifest
  confirmed by an independent validator quorum (default 2 distinct roots,
  capability ≥1, matching manifest). AI extracts, the validator confirms or
  rejects; verifiers set thresholds (`minCommunityRoots`,
  `minValidatorQuorum`, `minValidatorCapability`,
  `requireBirthCertificateForA2`) and may decline A2 without ever blocking A0.
- Returned `{ level, reasons, missingForA2, protocolExcluded: false,
  communityRoots, validatorRoots }` is signal-only policy input.

**Secure ID-document intake pipeline (folded from RFC-017; RFC-017 remains
unused).** ID-document evidence uses this pipeline order: upload (authenticated,
quota) → size/page/pixel/expansion-ratio limits → magic-byte sniffing and
format allowlist → private encrypted quarantine with TTL → unprivileged
no-network sandbox → malware scan (encrypted originals decrypted only with
escrowed key inside the sandbox) → active-content disarm and safe rendition
(CDR) → OCR/AI extraction on the safe rendition only, with validator
confirmation → minimal provenance + keyed commitment; reject/expire purges
bytes and destroys the key, retaining only a non-identifying audit line.
Decrypted originals never enter the API process; raw document bytes never go
on-chain or into the relational database; the signed original is never modified.
Derived renditions carry per-session forensic marks; disclosure defaults to
Tier 0 attribute proofs. **Implementation status:** `api/src/document_intake.rs`
provides pure validation, crypto/sealing, quota constants, mock sandbox and
fail-closed default processor; `api/src/routes/documents.rs` wires
`POST /documents/upload`, `GET /documents/{id}`, `POST /documents/{id}/process`,
`POST /documents/{id}/confirm` and `POST /documents/{id}/reject` with migration
`0082_document_intake_and_accuracy.sql` and maintenance-loop TTL purge, storing
only ciphertext and returning Tier 0 attribute commitments. No real isolated
sandbox, CDR/malware engine or live threshold pilot is claimed yet: the default
processor returns `503 Unavailable` and keeps quarantine until one is deployed.

### 1.B.7 Recovery and continuity
RFC-003 vault shards hold `K`; RFC-010 guardianship supplies threshold ≥3,
≥90-day grace, court `case_hash`, revocation and appeal. Identity PDA and
scoped nullifier/attestation remain keyed to `identity_hash`, so succession or
guardianship `primary_admin` rotation preserves credentials and nullifier base
(tested in `personhood_survives_owner_recovery_rotation`). Guardians never gain
keys/funds. `pq_rotation` + `terra-crypto` provide algorithm agility.

**Wallet seed custody (implemented in `terra-web/src/lib/walletKey.ts`).** The
Solana wallet key is **never** derived directly from a WebAuthn PRF output or
biometrics. Creation generates a fresh random 32-byte Ed25519 seed and wraps it
in an AES-256-GCM envelope under a key derived with HKDF-SHA-256 from the
authenticator's PRF output (`WALLET_SEED_INFO = "terra.wallet.seed-encryption"`).
Unlocking requires a fresh WebAuthn assertion with user verification; the PRF
output never leaves the device and is used only as KDF input. A separate
recovery envelope encrypts the same seed under PBKDF2-SHA-256
(default 600,000 iterations) for paper/offline recovery, so losing the passkey
does not lose the seed. Authenticators without PRF capability are detected and
routed to the recovery path rather than a weaker wrap. Rotating the passkey
re-wraps the existing seed; rotating `primary_admin` does not change the seed's
ability to recover credentials/nullifiers.

**Total-loss re-enrollment.** Guardian shards restore `K` → same threshold OPRF
output `y` → same scoped nullifier → identity continuity. `recoverSecret`
reconstructs the secret from any threshold subset of shares (e.g. 3-of-5) and
rejects below-threshold or duplicate shares; re-splitting the recovered secret
produces the same OPRF output/nullifier. If `K` and all guardian shards are
lost, the same nullifier cannot be recomputed; the strongest available
re-binding is issuer-side face-match against the passport DG2 photo under a new
holder secret (`evaluateTotalLossReenrollment`: same SOD document dedup key, new
`subjectCommitment`, `bindingKind = "re-binding"`, `recoveredSameIdentity =
false`). The issuer/verifier policy decides whether to link the new enrollment
to prior history via MHE/endorsement evidence; it is not silent recovery and
never places a biometric template or global identifier on-chain. The old
secret/nullifier remains dead and a fresh document-level enrollment is required.

### 1.B.8 Offline-first layer
- **Custody:** PWA-first with passkeys/secure enclave where available (PRF
  HKDF-SHA-256 → AES-256-GCM seed envelope above); encrypted software key with
  PBKDF2 recovery envelope otherwise; paper-distributable vault shards work in
  unconnected villages.
- **Offline presentation:** holder signs a Verifiable Presentation locally;
  verifier checks cached issuer keys + cached status-list snapshots with a
  freshness TTL per sensitivity (low 7 days, medium 24 h, high 1 h; configurable).
  Verification is Ed25519 + JSON parse, local and fast.
  Reference: `terra-web/src/lib/offlineBundle.ts` (`issueOfflineCredential`,
  `createOfflinePresentation`, `verifyOfflinePresentation`, `offlinePresentationHash`).
- **Offline MHE + evidence:** signed bundles with monotonic nonce, device
  counter, timestamp, optional GNSS fix, `DeviceIdentity` attestation; queued
  locally and exchanged phone-to-phone/BLE/Wi-Fi Direct/USB or via community
  sync nodes (store-and-forward, delay-tolerant).
- **Sync/anchoring:** nullifier first-use enforced at anchor time; history is
  append-only; partition conflicts (nonce mismatch / double-enrollment) are
  detected at sync, flagged and resolved via dispute — never silent overwrite.
  API service: migration `0071` `offline_sync_queue`, `POST /api/v1/offline/sync`,
  `GET /api/v1/offline/sync/{wallet}`; client merge reference in `offlineBundle.ts`.
  Migration 0071 is applied to hosted Supabase (2026-12-17 14:56 UTC); hosted
  `identity_personhood_accounts` mirrors all new personhood/MHE account types.
- **Partition policy:** low-risk (observe/draft/endorse) fully offline; high-risk
  (rights transfer/escrow release) require anchored state + quorum. Uniqueness
  is eventual in partitioned environments — say so honestly.
- **Eclipse/spam:** multiple independent sync endpoints, signed checkpoints,
  replay-protected nonces, rate limits + fee policy (Phase 8); basic
  participation stays free/sponsorable. SMS/USSD gateway for feature phones is
  exploratory, not promised.

### 1.B.9 Governance
- `PersonhoodRegistry` admin transfer is **timelocked 72 h**
  (`transfer_personhood_admin` request → `accept_personhood_admin`; cancel via
  `cancel_personhood_admin_transfer`). Q-006 (2026-12-21) moved both program
  **upgrade authorities** to the Squads v4 2-of-3 multisig vault
  `A8N9N3z8yBdd8cqGD9enJBZjXjPcT8CEYUrtcWFzUNt1` (72 h timelock); the PersonhoodRegistry admin itself still
  needs handoff to Squads then the timelocked multi-jurisdiction council (7-seat
  illustrative target, not a guarantee).
- Admin scope: issuer status/labels, bounded MHE parameters, schema/version
  pointers; **never identity freezing**. Issuer admission permissionless;
  governance actions publicly auditable with appeal; transparency logs planned.

### 1.B.10 Threat model (summary)

| Attack | Mitigation | Residual |
|---|---|---|
| Sybil / voucher farms | issuance caps, expiry, independence checks, open scorers, institution-seeded MHE | probabilistic |
| Collusion rings | k independent domains/jurisdictions, graph analysis | costly/detectable |
| Cross-issuer duplicates | TDUN federated composition → threshold OPRF mode | federated mode eventual detection |
| Document duplication / shared document data | high-entropy holder secret + document/issuer commitment; same secret → same nullifier rejected; mismatch → fraud evidence | issuer verification quality |
| Cross-document duplicates (passport + national ID) | MHE endorsement graphs, issuer face-match, federated k-domain thresholds; publish residual `residualSybilMultiplier(n)` honestly | not cryptographically solvable; residual multiplier |
| SOD document dedup key correlation | domain-separated key never published raw; used only inside a dedup set / OPRF input | cross-issuer metadata correlation if mishandled |
| AA unsupported / not performed | Passive Authentication + strict DG2 face-match + explicit `not_aa_verified` flag; high-assurance verifier policies may require AA | cloned-chip risk on non-AA documents |
| OCR/AI extraction error or malicious document | extraction only from sandboxed safe rendition; validator confirms/rejects before commitment; raw bytes off-chain | validator error/collusion |
| NFC bridge / device compromise | native/hybrid bridge fails closed, reads on-device, raw read never uploaded | device compromise |
| Issuer compromise/failure | suspended ≠ revoked; credential review; identity survives; issuer never controls `primary_admin` | verifier policy |
| TDUN node collusion (≥k) | jurisdiction diversity, rotation, transparency logs, appeals | social/legal layer |
| Biometric template leak | biometrics never the preimage; high-entropy document/chip secret + holder secret; scans at issuer/secure hardware, only hashes/scoped nullifiers on-chain | issuer-side data handling |
| PRF output leak / seed theft | random seed wrapped under HKDF(PRF) AES-256-GCM; user verification required; separate PBKDF2 recovery envelope | device security |
| Delegated wallet abuse | `IdentityWalletBinding` roles, expiry, revocation, stale-admin check, cap 16; primary admin not revocable | operator key hygiene |
| Governance capture | timelock, multisig diversity, appeals, bounded admin (no freeze) | social layer |
| Recovery hijack | grace period, notification, dispute (RFC-010) | guardian selection |
| Correlation/tracking | scoped nullifiers, event redaction, pairwise presentations | metadata analysis |
| DoS/spam | nonces, rate limits, fee policy/staking, coverage subsidies | free-tier abuse budgeted |
| Partition double-enroll | first-use-at-anchor, append-only queue, conflict flag/dispute | eventual uniqueness |
| Key theft | rotation, guardians, vault shards | device security |
| Quantum | `pq_rotation` + hybrid envelope (existing) | migration timing |

### 1.B.11 Implementation map (Sprint 089 / Rev. B P0–P2 + 2026-12-18 identity/wallet refactor)
- `programs/terra_identity/src/instructions/personhood.rs`: scoped attest/renew/revoke/verify,
  legacy verify, permissionless issuer registration, issuer lifecycle fix,
  admin timelock, bounded MHE parameters.
- `programs/terra_identity/src/instructions/endorsements.rs`: MHE
  introduce/reject_introduction/endorse_claim/verify_claim/revoke_relationship.
- `programs/terra_identity/src/instructions/wallet_binding.rs` +
  `helpers.rs::is_identity_authority` / `require_identity_authority`:
  `add_identity_wallet` / `revoke_identity_wallet`, role/expiry/revocation/stale-admin
  checks, cap `MAX_IDENTITY_WALLETS = 16`; registry authorization delegates via
  `remaining_accounts` bindings (recovery remains separately allowed for vault
  creation).
- `state.rs` / `errors.rs` / `events.rs` / `constants.rs` / `lib.rs`:
  `Identity.primary_admin` / `pending_new_admin` / `wallet_count`,
  `IdentityWalletBinding`, instruction contexts, redacted events, error codes,
  SDK metadata, generated IDL.
- `tests/integration.rs`: scoped nullifier isolation/duplicate rollback, issuer
  suspension/revocation survival + reactivation, admin timelock, parameter
  bounds, MHE caps/reject/revoke/actions, recovery continuity, plus
  `wallet_binding_lifecycle_roles_and_cap`,
  `wallet_binding_delegates_operator_authority_and_checks_role_expiry_revocation`,
  `wallet_binding_is_stale_after_primary_admin_succession`.
- `terra-web/src/lib/personhood.ts`: scoped nullifier/PDA helpers, RPC status
  lookup (legacy domain d0 fallback), on-chain `bind_identity`, no nullifier display.
- `terra-web/src/lib/walletKey.ts` + `custodyWorkspace.ts` + tests and
  `PasskeyWalletPage.tsx` (`/passkey` workspace) + `wallet.tsx`/`passkeySigner.ts`
  in-memory passkey signer: random Ed25519 seed, WebAuthn PRF HKDF-SHA-256 →
  AES-256-GCM envelope, independent PBKDF2 recovery envelope, capability
  detection, user-verification create/unlock flow, encrypted bundle import/export,
  recovery-only fallback, active `useWallet()` signing/sending after unlock
  (seed never persisted/displayed), plus `public/manifest.webmanifest`,
  `public/sw.js`, and installable PWA icons.
- `terra-web/src/lib/assurance.ts`, `tdun.ts`, `offlineBundle.ts`, `offlineWorkspace.ts` + tests:
  assurance matrix, MHE scorer, TDUN federated/threshold reference, offline
  presentation/sync conflict detection, and the local `/offline` workspace
  (`OfflineIdentityPage.tsx`: builder/verifier/queue-merge UI, no network calls).
- `terra-web/src/lib/icao.ts` + `icao.test.ts`: ICAO NFC issuer domain
  reference — pinned CSCA list (`createPinnedCscaList`/`isCscaTrusted`),
  Passive Authentication + Active Authentication states with explicit
  `not_aa_verified` fallback flag, strict fresh DG2 face-match, holder secret
  `K` (`deriveHolderSecret`), SOD document dedup key, residual sybil
  multiplier, redacted public attestation, and `IcaoNfcBridge`/`readIcaoDocument`
  native/hybrid wrapper interface across iOS, Android, HarmonyOS Next and web
  shells. `tdun.ts` adds `tdunUniquenessInput`, `scopedNullifier`,
  `documentDedupKey`.
- `terra-web/src/lib/issuer.ts` + `issuer.test.ts`: replaceable
  `IssuerCapability` contract, domain registry (`registerIssuer`/`findIssuer`/
  `listIssuersFor`), signed attestation issue/verify, authorized-attribute
  disclosure, capability identity/scope enforcement, and federated uniqueness
  composition. Issuer operational status (`setIssuerStatus`, non-active issuers
  fail closed), canonical-digest attestation revocation
  (`revokeIssuerAttestation`), and offline-syncable status/revocation snapshots
  (`exportIssuerStatusSnapshot`/`applyIssuerStatusSnapshot`). ICAO NFC is
  exposed as an optional capability adapter (`createIcaoIssuerCapability` in
  `icao.ts`); issuer payloads carry no wallet or identity-authority fields, and
  unknown extra fields are dropped.
- `terra-web/src/lib/undocumented.ts` + `undocumented.test.ts`: A0
  unconditional existence, A1 independent community roots, A2 confirmed
  birth-certificate OCR commitment + independent physical-evidence validator
  quorum with verifier-configurable thresholds and `protocolExcluded: false`.
- `terra-web/src/lib/evidenceAccess.ts` + `evidenceAccess.test.ts`: pure
  verifier-side evidence access policy — anonymous public participation never
  reads originals and defaults to Tier 0 attribute proofs; originals require
  consent + legitimate purpose; restricted sensitivity is limited to authority
  requests; derived renditions follow sensitivity.
- ID-document intake: folded requirements in RFC-006 §1.B.6 implemented in
  `api/src/document_intake.rs`, `api/src/routes/documents.rs`, migration
  `0082_document_intake_and_accuracy.sql` and maintenance-loop TTL purge
  (default processor fails closed with 503; no live isolated sandbox/CDR engine
  claimed yet).
- `api/migrations/0071_identity_personhood_mhe_offline.sql`,
  `api/migrations/0072_identity_wallet_bindings.sql` (identity column renames,
  `wallet_count`, `identity_wallet_bindings` mirror + hash triggers),
  `api/src/identity_indexer.rs` (generic provenance mirror + wallet binding
  decoder/upsert), `api/src/routes/identities.rs` (`primary_admin`,
  `wallet_count`, `new_admin`, `GET /chain/{identity_hash}/wallets`),
  `api/src/routes/mirror.rs` (identity wallet binding audit/test),
  `api/src/routes/offline.rs` (signed sync queue + conflict detection, with
  DB-backed append-only/conflict regression test).

### 1.B.12 Acceptance tests (concrete)
| Scenario | Expectation | Test |
|---|---|---|
| Issuer unavailable/suspended/revoked | historical credential still verifies; no new mint; admin can reactivate after review | `personhood_scoped_attestation_nullifier_isolation_and_issuer_lifecycle` |
| Device lost / recovery | `primary_admin` rotation preserves identity PDA + scoped nullifier; new admin can revoke | `personhood_survives_owner_recovery_rotation` |
| Wallet bindings / many wallets | role cap 16, reactivation counts, primary admin not revocable, operator authority delegated + expiry/revocation/stale-admin checks | `wallet_binding_lifecycle_roles_and_cap`, `wallet_binding_delegates_operator_authority_and_checks_role_expiry_revocation`, `wallet_binding_is_stale_after_primary_admin_succession` |
| PRF seed custody | random seed not derived from PRF; wrong PRF rejected; fresh user verification required; recovery envelope decrypts same seed | `walletKey.test.ts` |
| Fake endorsements / circularity | distinct actions, dedup by identity/root, epoch caps, expiry, target rejection/revocation | `mhe_relationships_are_distinct_capped_rejectable_and_revocable`, `assurance.test.ts` |
| No documents / no network | low-risk offline presentation verifies with cached keys/status TTL; high-risk stale status rejected | `offlineBundle.test.ts` |
| Duplicate enrollment | same domain+scope+nullifier for second identity rejected + rolled back; offline sync flags conflict without overwrite | `personhood_scoped...`, `offlineBundle.test.ts` |
| Event/UI leakage | nullifier absent from public personhood event schemas and Portfolio UI; events carry domain+scope only | `personhood.test.ts` event/UI privacy tests |
| Legacy readability | Sprint 088 accounts still verify as legacy domain d0 (even with admin status revoked); revoked legacy attestation fails closed | `legacy_personhood_accounts_remain_verifiable_as_domain_d0` |
| Offline sync append-only | API dedupes identical nonce, flags nonce mismatch and cross-wallet double-enrollment conflicts, preserves both versions, rejects non-wallet signatures | `offline_sync_queue_dedupes_and_flags_conflicts_without_overwrite` (DB-backed API test) |
| Recovery continuity | same nullifier base after succession/guardianship | `personhood_survives_owner_recovery_rotation` |
| Governance capture | non-admin/timelock/parameter bounds enforced | `personhood_admin_transfer_timelock_and_parameters_bounds` |
| TDUN federated/threshold reference | federated composition counts distinct domains; any k-subset produces same OPRF output; tampered DLEQ rejected; threshold Ed25519 verifies as standard Ed25519 | `tdun.test.ts` |
| Sybil ring | three introductions sharing one assurance root count as one signal and do not promote past A0 | `assurance.test.ts` Sybil-ring test |
| ICAO NFC issuer domain | pinned CSCA only; AA fallback emits explicit `not_aa_verified`; failed AA rejects; strict fresh DG2 face-match; SOD/Passive/expiry/low-entropy K reject; same SOD yields same dedup key across issuers; duplicate same document yields same nullifier rejected on first use | `icao.test.ts` |
| Hybrid NFC wrapper | iOS/Android/HarmonyOS Next/web shells through one interface; unavailable, wrong protocol and issuer mismatch fail closed | `icao.test.ts` |
| Holder secret + residual sybil bound | chip secret + holder randomness required (≥16 bytes each), deterministic; cross-document multiplier published honestly | `icao.test.ts` |
| Undocumented A0–A2 | A0 unconditional; A1 needs independent community roots; A2 adds OCR-confirmed birth certificate + independent validator quorum; verifier thresholds; never excluded | `undocumented.test.ts` |
| Replaceable issuer interface | multiple independent issuer domains and evidence types (document, institutional, community); signed attestation tamper/unknown/expired/scope/assurance rejects; only requested ∩ authorized attributes disclosed; issuer-supplied wallet/admin fields dropped; capability mismatch/rejection rejected; ICAO NFC adapter is optional | `issuer.test.ts` |
| Issuer compromise + revocation + offline sync | compromised/suspended/revoked issuer fails closed while other domains keep working; revoked attestation digest rejected; offline verifier registry syncing the status/revocation snapshot rejects the same attestation | `issuer.test.ts` |
| Total-loss re-enrollment | same physical document creates a fresh holder secret/nullifier labeled `re-binding`, not same-nullifier recovery; failed face-match, different document and scope mismatch reject | `icao.test.ts` |
| Guardian share recovery | any 3-of-5 shares reconstruct the same secret and OPRF nullifier; below-threshold and duplicate shares reject | `icao.test.ts` |
| Evidence access by consent/sensitivity/purpose | anonymous public participation never reads originals and defaults to Tier 0; originals require consent + legitimate purpose; restricted sensitivity limited to authority | `evidenceAccess.test.ts` |
| ID-document intake | encrypted quarantine + fail-closed processor; reject/expiry purge ciphertext and destroy wrapped key; Tier 0 commitments hide raw OCR values; quota enforced; no bytes/storage refs/keys in views | `documents::tests` + `document_intake::tests` |

### 1.B.13 Phasing (audits advisory, never a code gate)
- **P0 (implemented Sprint 089):** scoped nullifiers, issuer lifecycle fix,
  redacted events/UI, timelocked admin + bounded parameters, permissionless issuer.
- **P1 (implemented Sprint 089):** MHE edges, assurance scorer, recovery
  continuity tests, offline presentation/queue reference + API queue.
- **P2 (implemented/TDUN federated mode):** credentials/issuer lifecycle,
  federated composition; A2 MVP ships now without waiting for an audit.
  Yaoundé formal + informal pilot still founder/orgs gated.
- **P2.5 (implemented 2026-12-18):** identity↔wallet decoupling
  (`IdentityWalletBinding`, `primary_admin`), PWA-first PRF-encrypted seed
  custody, API mirror/route updates.
- **P3 (reference implemented, advisory audit only):** TDUN threshold OPRF +
  FROST-like threshold Ed25519. Audits are advisory recommendations that AI may
  run internally; **no audit is a prerequisite for code implementation or A2
  MVP shipping**, and no protocol-audit spend is committed before code is
  complete.
- **P3.1 (reference implemented 2026-12-25):** replaceable issuer interface
  (`issuer.ts`) with optional ICAO NFC capability (`icao.ts`), undocumented
  A0–A2 path (`undocumented.ts`) + folded ID-document intake pipeline; contract
  tests pass. Not wired to on-chain accounts/API routes and not yet piloted with
  real independent nodes or a production CSCA list.
- **P3.2 (plan):** threshold pilot with real independent nodes and a 2–4 week
  organization demo (passport tap → ZK proof → devnet nullifier → duplicate
  rejected on-chain → lost-phone 3-of-5 guardian recovery → same identity →
  A1 community-endorsement enrollment), documented in
  `sprints/098-icao-nfc-issuer-undocumented-intake.md`. Pilot criteria:
  independent node operators/jurisdictions, published CSCA list version,
  duplicate/recovery/rejection evidence, honest `not_aa_verified` labeling,
  residual sybil-multiplier reporting, and no Aadhaar-level claim.
- **P4 (planned):** OpenID4VCI/VP, cross-jurisdiction federation, privacy review,
  full RFC-017 intake sandbox/CDR/TTL wiring for ID documents.
- **Do not:** create RFC-017; require biometrics/vouching/deposit for basic A0;
  publish a global nullifier; ban users at protocol level; claim
  one-human-one-identity at Aadhaar-level guarantees before TDUN threshold mode
  is piloted; make an audit a prerequisite for implementing code; build a new
  program/chain.

## 2. Summary

This RFC specifies the **Cross-Border Identity Bridge Protocol** — a jurisdiction-scoped extension to Terra's existing Identity account that enables a person in Country A to transact on a parcel in Country B without exposing Country A's raw credential to Country B's validators. The design adds a jurisdiction tag and a zero-knowledge membership proof to the existing `identity_hash` model. Country A issues a W3C Verifiable Credential (or equivalent), the holder generates a ZK proof of membership in that jurisdiction's credential set, and Country B's validators verify the proof on-chain without ever seeing the underlying ID number, name, or photo. Revocation is handled by a jurisdiction-scoped authority that can invalidate a binding if the original credential is revoked.

**Primitive-spirited framing:** This is not a new identity system. It is a natural extension of the existing Identity account — the addition is a jurisdiction tag plus a zero-knowledge membership proof, not a new credential.

**Warnings:**
- ZK circuit design is a specialized skill, not a library import. Building and auditing a correct ZK-SNARK/STARK circuit is a multi-month specialization. The circuits specified here are design-level; they require formal specification, independent audit, and test-vector validation before implementation.
- Surveillance and sanctions surface: cross-jurisdiction identity binding touches KYC/AML law and export-control concerns. Legal review is mandatory before any pilot deployment.

## 3. Threat Model

### 3.1 Adversary Classes

| Class | Description | Mitigation |
|-------|-------------|------------|
| **Rogue jurisdiction authority** | Country A issues a credential to an ineligible person | ZK proof is bound to a specific credential commitment; revocation is immediate on-chain |
| **Colluding validators** | k validators in Country B verify a forged proof | ZK-SNARK verification is trustless on-chain; validators cannot bypass the proof |
| **Credential harvester** | Harvests identity_hash + jurisdiction_tag to correlate across countries | identity_hash is a salted hash, not the raw credential; ZK proof reveals nothing about the credential |
| **Replay attacker** | Reuses a valid ZK proof across jurisdictions or after revocation | Proof includes jurisdiction_tag and nullifier; on-chain nullifier prevents reuse; revocation check is mandatory |
| **Cross-jurisdiction sybil** | Creates multiple bindings for the same credential | Nullifier derived from credential commitment prevents double-binding |
| **Platform operator** | API server or infrastructure provider | ZK proof is verified on-chain; operator never sees the credential or proof inputs |
| **Future adversary** | Harvests proofs today, waits for cryptographic break | Post-quantum migration path via algorithm_id (STARK fallback) |
| **Jurisdiction exit attacker** | Country A revokes Alice's ID but Alice already transacted in Country B | Revocation check is mandatory at verification time; grace period before binding becomes invalid |

### 3.2 In Scope

- Cross-border identity binding with jurisdiction-scoped ZK proofs
- Credential format translation (W3C Verifiable Credentials ↔ country-specific formats)
- Revocation propagation (Country A revokes → Country B's on-chain binding reflects this)
- Nullifier-based proof uniqueness (prevent double-binding, prevent proof reuse)
- On-chain verification of jurisdiction membership without personal data exposure

### 3.3 Out of Scope

- The actual credential issuance process in Country A (country-specific)
- KYC/AML compliance logic (application-layer concern, varies by jurisdiction)
- W3C Verifiable Credential schema design (standards-body concern)
- Cross-border parcel transfer logic (covered by future RFC)
- Validator identity verification (covered by ValidatorRegistry)

## 4. Cryptographic Choices

### 4.1 ZK Proof System: Groth16 (SNARK) or FRI-based (STARK)

- **Pilot:** Groth16 over BN254. Small proof size (~128 bytes), fast on-chain verification (~200k compute units).
- **Production:** FRI-based STARK if post-quantum resistance is required (no trusted setup, larger proofs).
- The `algorithm_id` field on `JurisdictionBinding` controls which verifier is called.

### 4.2 Hash Function: SHA-256

- Used for `identity_hash` (SHA-256 of credential, already established in Identity account)
- Used for nullifier derivation: `nullifier = SHA-256(credential_commitment || jurisdiction_tag || nonce)`
- Used for on-chain integrity checks

### 4.3 Nullifier Scheme

- Derive a unique nullifier from the credential commitment and jurisdiction tag.
- The nullifier prevents:
  - Double-binding: same credential cannot bind to two jurisdictions under the same identity
  - Proof reuse: a proof cannot be submitted twice (nullifier is recorded on-chain)
- Nullifier derivation: `nullifier = SHA-256(credential_commitment || jurisdiction_tag || domain_sep)`

### 4.4 Credential Commitment

- Country A generates a Pedersen commitment to the credential: `commitment = g^r * h^credential_hash`
- The commitment is published on-chain (or referenced via jurisdiction binding).
- The ZK proof proves knowledge of the opening of this commitment and that the committed credential is valid in Country A's registry.

### 4.5 Signature: Ed25519

- Solana native — all validator keys are Ed25519.
- Used for transaction signing (on-chain authorization).
- Used for off-chain protocol messages (jurisdiction authority coordination).

### 4.6 Post-Quantum Migration: Algorithm ID

- `u8` enum in `JurisdictionBinding`: `0 = Groth16 (BN254)`, `1 = FRI-STARK (post-quantum)`
- Only variant 0 is implemented for the pilot.
- Migration to variant 1 happens when a binding's proof is re-generated under the STARK circuit.

## 5. Data Model

### 5.1 Identity Account (existing; extended by Rev. B)

**PDA seed:** `["identity", identity_hash]`

| Field | Type | Description |
|-------|------|-------------|
| `identity_hash` | `[u8; 32]` | SHA-256 of credential (never raw) |
| `primary_admin` | `Pubkey` | Root authority wallet (renamed from `owner`; one person may hold many wallets via bindings) |
| `recovery` | `Pubkey` | Backup / recovery wallet |
| `parcel_count` | `u16` | Number of parcels currently owned |
| `created_at` | `i64` | Creation timestamp |
| `updated_at` | `i64` | Last update timestamp |
| `pending_revocation` | `bool` | True while a revocation/rotation request is pending |
| `pending_new_admin` | `Pubkey` | Timelocked successor `primary_admin` (renamed from `pending_new_owner`) |
| `revoke_after` | `i64` | Earliest time a pending revocation may execute |
| `pq_keyset_root` | `[u8; 32]` | Merkle root over the identity's multi-scheme PQ keyset |
| `pq_keyset_epoch` | `u64` | Monotonic PQ keyset rotation counter |
| `wallet_count` | `u8` | Active `IdentityWalletBinding` count including the primary admin binding (≤ `MAX_IDENTITY_WALLETS = 16`) |

Size: 204 B (`8 + INIT_SPACE`) — the Rev. B/wallet append is part of the layout.

> **Note:** The cross-border extension adds new PDAs that reference `identity_hash`; Rev. B additionally decoupled identity authority from a single wallet as described in §5.5.

### 5.2 Jurisdiction PDA (new)

**PDA seed:** `["jurisdiction", country_code]`

| Field | Type | Description |
|-------|------|-------------|
| `country_code` | `[u8; 16]` | ISO 3166-1 alpha-2 padded to 16 bytes (e.g., `b"KE\x00\x00..."` for Kenya) |
| `authority` | `Pubkey` | The jurisdiction authority wallet (issues/revokes credentials) |
| `jurisdiction_name` | `String` | Human-readable name (max 64 chars) |
| `credential_schema_cid` | `String` | IPFS CID of the W3C Verifiable Credential schema |
| `revocation_registry` | `Pubkey` | On-chain or oracle reference for revocation checks |
| `verification_key_hash` | `[u8; 32]` | SHA-256 of the ZK verification key for this jurisdiction's circuit |
| `algorithm_id` | `u8` | 0 = Groth16, 1 = FRI-STARK |
| `status` | `u8` | 0 = Active, 1 = Suspended, 2 = Withdrawn |
| `created_at` | `i64` | Registration timestamp |
| `updated_at` | `i64` | Last update timestamp |

### 5.3 JurisdictionBinding PDA (new)

**PDA seed:** `["cross_border_identity", jurisdiction_key, identity_hash]`

This is the core on-chain record that binds a person (via their identity_hash) to a jurisdiction with a ZK proof.

| Field | Type | Description |
|-------|------|-------------|
| `identity_hash` | `[u8; 32]` | The identity_hash from the existing Identity account |
| `jurisdiction_key` | `Pubkey` | The Jurisdiction PDA this binding belongs to |
| `credential_commitment` | `[u8; 32]` | Pedersen commitment to the credential (published by Country A's authority) |
| `nullifier` | `[u8; 32]` | Derived nullifier to prevent double-binding and proof reuse |
| `proof_data` | `Vec<u8>` | The serialized ZK proof (max 512 bytes) |
| `proof_version` | `u8` | Version of the proof circuit (for future upgrades) |
| `algorithm_id` | `u8` | 0 = Groth16, 1 = FRI-STARK |
| `revoked` | `bool` | Whether this binding has been revoked |
| `revoked_at` | `i64` | Timestamp of revocation (0 if not revoked) |
| `revoked_by` | `Pubkey` | Who revoked this binding (default = authority) |
| `bound_at` | `i64` | When the binding was created |
| `expires_at` | `i64` | Optional expiry (0 = no expiry) |
| `version` | `u32` | Monotonic counter, bumped on re-verification |

### 5.4 JurisdictionRevocationLog (emitted as event)

| Field | Type | Description |
|-------|------|-------------|
| `jurisdiction` | `Pubkey` | Jurisdiction PDA |
| `identity_hash` | `[u8; 32]` | The revoked identity |
| `binding` | `Pubkey` | The JurisdictionBinding PDA |
| `reason` | `String` | Human-readable reason (max 128 chars) |
| `revoked_by` | `Pubkey` | Who performed the revocation |
| `block_time` | `i64` | Solana block time |

### 5.5 IdentityWalletBinding PDA (new in Rev. B)

**PDA seed:** `["identity_wallet_binding", identity, wallet]`

| Field | Type | Description |
|-------|------|-------------|
| `identity` | `Pubkey` | Canonical `Identity` PDA this wallet acts for |
| `admin` | `Pubkey` | `primary_admin` in force when the binding was granted; stale once `primary_admin` rotates |
| `wallet` | `Pubkey` | Authorized wallet |
| `role` | `u8` | `0 = PRIMARY_ADMIN`, `1 = OPERATOR`, `2 = READ_ONLY` (lower = more privilege) |
| `added_at` | `i64` | Grant/activation timestamp |
| `expires_at` | `i64` | 0 = no expiry; otherwise session-key expiry (Unix seconds) |
| `revoked_at` | `i64` | 0 = active; non-zero = revoked Unix timestamp |

Instructions: `add_identity_wallet(identity, binding, authority, system_program)`
(primary admin only; role must be `OPERATOR`/`READ_ONLY`; reactivating a
revoked binding still requires and consumes a free wallet slot) and
`revoke_identity_wallet(identity, binding, authority)` (primary admin only;
primary admin binding cannot be revoked). `bind_identity` creates the primary
admin binding. Registry authorization checks delegated bindings passed in
`remaining_accounts` via `terra_identity::helpers::is_identity_authority`.

## 6. Instructions

### 6.1 `register_jurisdiction`

**Purpose:** Register a new jurisdiction (country/zone) in the system. Only the registry admin can register jurisdictions.

**Accounts:**
- `jurisdiction` (init, PDA `["jurisdiction", country_code]`)
- `authority` (signer, mut — pays rent; must be registry admin)
- `registry` (readonly — ValidatorRegistry account)
- `system_program`

**Args:** `country_code: [u8; 16]`, `jurisdiction_name: String`, `credential_schema_cid: String`, `revocation_registry: Pubkey`, `verification_key_hash: [u8; 32]`, `algorithm_id: u8`

**Guards:**
- `authority.key() == registry.admin` (only registry admin can register jurisdictions)
- `country_code` is non-zero (at least one non-zero byte)
- `credential_schema_cid` is non-empty
- `verification_key_hash != [0; 32]`
- `algorithm_id` is supported (0 or 1)
- `jurisdiction_name.len() <= 64`
- No jurisdiction PDA with this `country_code` already exists (init handles this)

**Effects:**
- Creates `Jurisdiction` account with the provided parameters
- `status = Active`
- `created_at = now`, `updated_at = now`

**Emits:** `JurisdictionRegistered`

### 6.2 `update_jurisdiction`

**Purpose:** Update jurisdiction parameters (e.g., rotate verification key, change status).

**Accounts:**
- `jurisdiction` (mut)
- `authority` (signer — must be jurisdiction.authority)
- `system_program`

**Args:** `new_verification_key_hash: Option<[u8; 32]>`, `new_revocation_registry: Option<Pubkey>`, `new_status: Option<u8>`

**Guards:**
- `authority.key() == jurisdiction.authority`
- At least one argument is `Some`
- If `new_status` is `Some`, value must be 0, 1, or 2

**Effects:**
- Updates the provided fields
- `updated_at = now`

**Emits:** `JurisdictionUpdated`

### 6.3 `bind_cross_border_identity`

**Purpose:** Bind an identity to a jurisdiction with a ZK proof. The prover demonstrates knowledge of a valid credential in the jurisdiction without revealing the credential itself.

**Accounts:**
- `binding` (init, PDA `["cross_border_identity", jurisdiction_key, identity_hash]`)
- `identity` (readonly — existing Identity account)
- `jurisdiction` (mut — Jurisdiction PDA)
- `prover` (signer, mut — pays rent; must be identity.primary_admin or identity.recovery)
- `system_program`

**Args:** `credential_commitment: [u8; 32]`, `proof_data: Vec<u8>`, `nullifier_nonce: [u8; 32]`, `expires_at: i64`

**Guards:**
- `prover.key() == identity.primary_admin || prover.key() == identity.recovery`
- `jurisdiction.status == Active`
- `proof_data.len() <= 512`
- `proof_data.len() > 0`
- `credential_commitment != [0; 32]`
- `nullifier_nonce != [0; 32]`
- `expires_at == 0 || expires_at > now`
- ZK proof verification passes against `jurisdiction.verification_key_hash` (off-chain verification delegated to application layer; on-chain stores the proof and relies on validator attestation — see §7)
- No existing binding with the same `identity_hash` and `jurisdiction_key` (init handles this)
- No nullifier collision (the derived nullifier is unique per credential commitment + jurisdiction)

**Effects:**
- Creates `JurisdictionBinding` account
- `nullifier = SHA-256(credential_commitment || jurisdiction_key || nullifier_nonce)`
- `revoked = false`
- `bound_at = now`, `version = 0`
- `identity.parcel_count` is NOT modified (this is a jurisdiction binding, not a parcel ownership change)

**Emits:** `CrossBorderIdentityBound`

### 6.4 `verify_jurisdiction_membership`

**Purpose:** A validator verifies that a binding is valid and the underlying credential has not been revoked. This is the on-chain check that Country B's validators perform before allowing a cross-border transaction.

**Accounts:**
- `binding` (mut — JurisdictionBinding PDA)
- `jurisdiction` (readonly — Jurisdiction PDA)
- `identity` (readonly — Identity account)
- `validator` (signer — must be in the registry)
- `registry` (readonly — ValidatorRegistry)
- `system_program`

**Args:** `off_chain_nonce: [u8; 32]`

**Guards:**
- `validator.key()` is in `registry.validators`
- `binding.revoked == false`
- `binding.jurisdiction_key == jurisdiction.key()`
- `binding.identity_hash == identity.identity_hash`
- `binding.expires_at == 0 || binding.expires_at > now`
- `off_chain_nonce != [0; 32]`
- Revocation check: the application layer must query `jurisdiction.revocation_registry` and confirm the credential is still valid. The on-chain instruction records the verification event but does NOT perform the revocation check itself (gas cost). The validator's signature attests that the check was performed off-chain.

**Effects:**
- `binding.version = binding.version.saturating_add(1)`

**Emits:** `JurisdictionMembershipVerified`

### 6.5 `revoke_jurisdictional_identity`

**Purpose:** Revoke a binding if the original credential has been revoked by Country A's authority. Can be called by the jurisdiction authority or by the identity primary admin themselves.

**Accounts:**
- `binding` (mut — JurisdictionBinding PDA)
- `jurisdiction` (readonly — Jurisdiction PDA)
- `identity` (readonly — Identity account)
- `authority` (signer — must be jurisdiction.authority or identity.primary_admin or identity.recovery)
- `system_program`

**Args:** `reason: String`

**Guards:**
- `authority.key() == jurisdiction.authority || authority.key() == identity.primary_admin || authority.key() == identity.recovery`
- `binding.revoked == false`
- `reason.len() <= 128`

**Effects:**
- `binding.revoked = true`
- `binding.revoked_at = now`
- `binding.revoked_by = authority.key()`
- `binding.version = binding.version.saturating_add(1)`

**Emits:** `JurisdictionIdentityRevoked`

### 6.6 `rebind_cross_border_identity`

**Purpose:** Re-bind after a verification key rotation or credential refresh. The old binding is superseded by a new one with an updated proof.

**Accounts:**
- `old_binding` (mut — existing JurisdictionBinding PDA)
- `new_binding` (init, PDA `["cross_border_identity", jurisdiction_key, identity_hash]` — same seeds, closes old)
- `identity` (readonly — Identity account)
- `jurisdiction` (mut — Jurisdiction PDA)
- `prover` (signer, mut — pays rent; must be identity.primary_admin or identity.recovery)
- `system_program`

**Args:** `credential_commitment: [u8; 32]`, `proof_data: Vec<u8>`, `nullifier_nonce: [u8; 32]`, `expires_at: i64`

**Guards:**
- `old_binding.identity_hash == identity.identity_hash`
- `old_binding.jurisdiction_key == jurisdiction.key()`
- `prover.key() == identity.primary_admin || prover.key() == identity.recovery`
- `jurisdiction.status == Active`
- `proof_data.len() <= 512`
- `proof_data.len() > 0`
- `credential_commitment != [0; 32]`
- `nullifier_nonce != [0; 32]`
- `expires_at == 0 || expires_at > now`
- ZK proof verification passes against `jurisdiction.verification_key_hash`
- Old binding must not be revoked (revoked bindings cannot be re-bound)

**Effects:**
- Close `old_binding` (lamports returned to prover)
- Create `new_binding` with updated proof, commitment, nullifier, and `version = 0`
- `bound_at = now`

**Emits:** `CrossBorderIdentityRebound`

## 7. Off-Chain Protocol

### 7.1 Jurisdiction Registration Ceremony

1. The registry admin coordinates with Country A's government or designated authority.
2. Country A provides:
   - A W3C Verifiable Credential schema (or equivalent) → uploaded to IPFS → CID.
   - A ZK circuit (prover + verifier) for proving membership in Country A's credential set.
   - The verification key (vk) → hashed → stored on-chain as `verification_key_hash`.
   - A revocation registry reference (on-chain or oracle).
3. The registry admin calls `register_jurisdiction` with the above parameters.
4. The jurisdiction is now active and can accept bindings.

### 7.2 Credential Issuance + Binding Ceremony

1. Alice lives in Country A and holds a valid national ID (credential).
2. Alice (or her agent) generates a Pedersen commitment to her credential: `commitment = g^r * h^credential_hash`.
3. Alice generates a ZK proof:
   - **Private inputs:** credential, randomness `r`, credential_hash
   - **Public inputs:** credential_commitment, jurisdiction_tag, nullifier
   - **Statement:** "I know a credential that is valid in Country A's registry and I have committed to it."
4. Alice calls `bind_cross_border_identity` on-chain with the commitment, proof, and a nullifier nonce.
5. The on-chain record stores the binding. Country B's validators can now verify Alice's jurisdiction membership without seeing Alice's credential.

### 7.3 Cross-Border Transaction Verification

1. Alice wants to transact on a parcel in Country B.
2. Alice presents her `identity_hash` and `jurisdiction_key` to Country B's validator.
3. Country B's validator:
   a. Fetches the `JurisdictionBinding` PDA from on-chain.
   b. Verifies the ZK proof against the jurisdiction's verification key (off-chain, using the vk).
   c. Queries the revocation registry to confirm Alice's credential is still valid.
   d. If both checks pass, calls `verify_jurisdiction_membership` on-chain to record the verification.
4. Country B's validator proceeds with the parcel transaction.

### 7.4 Revocation Ceremony

1. Country A revokes Alice's credential (e.g., identity theft, fraud, death).
2. Country A's jurisdiction authority calls `revoke_jurisdictional_identity` on-chain.
3. The binding is marked as revoked. Future verification attempts by Country B will fail the `binding.revoked == false` check.
4. Any in-flight transactions that relied on Alice's binding are invalid.

### 7.5 Credential Refresh Ceremony

1. Alice's credential in Country A expires or the verification key is rotated.
2. Alice generates a new ZK proof with updated parameters.
3. Alice calls `rebind_cross_border_identity` which closes the old binding and creates a new one.
4. Country B's validators see the updated binding and can continue verifying.

### 7.6 Side-Channel Requirements

- **Secure channel for proof generation:** Alice's ZK proof generation happens locally (client-side). The prover application must run on a trusted device.
- **Revocation oracle:** Country A must provide a reliable revocation oracle (on-chain program, oracle service, or signed CRL). The oracle must be queryable by Country B's validators.
- **Schema registry:** W3C Verifiable Credential schemas are stored on IPFS and referenced by CID. Schema updates require jurisdiction re-registration.

## 8. Collusion Resistance

### 8.1 Trust Minimization via ZK Proofs

- Country B's validators verify a ZK proof. The proof is a mathematical guarantee — validators cannot bypass it.
- Even if all validators in Country B collude, they cannot forge a valid proof without knowing Alice's credential.
- The only trust assumption is that Country A's jurisdiction authority correctly issues and revokes credentials.

### 8.2 Nullifier-Based Double-Binding Prevention

- The nullifier is derived from the credential commitment and jurisdiction tag.
- If Alice tries to create two bindings for the same credential in the same jurisdiction, the nullifier collides and the second `init` fails.
- If Alice tries to bind in two different jurisdictions, the nullifiers are different (jurisdiction_tag is part of the derivation), so both bindings are valid — this is the intended behavior.

### 8.3 Audit Trail

Every `verify_jurisdiction_membership` and `revoke_jurisdictional_identity` event is emitted on-chain with:
- The binding key
- The identity_hash
- The jurisdiction
- The validator who performed verification
- The block timestamp

This creates a public, immutable audit trail. Any observer can detect:
- Unusual frequency of cross-border verifications
- Revocation events and their timing
- Binding creation patterns

### 8.4 Authority Accountability

- The jurisdiction authority is a single point of trust. If Country A's authority is compromised, it can issue fraudulent credentials.
- Mitigation: the authority is a registered, auditable entity. Revocation events are public. Country B can require multiple independent revocation confirmations.
- Future improvement: threshold authority (multiple signers per jurisdiction) if trust requirements increase.

## 9. Liveness Guarantees

### 9.1 Binding Expiry

Bindings can optionally have an `expires_at` timestamp. If set, the binding becomes invalid after expiry. This prevents stale bindings from being used if the underlying credential may have changed.

### 9.2 Revocation Propagation

Revocation is immediate on-chain. Once `revoke_jurisdictional_identity` is called, the binding is marked revoked and all future verification attempts fail. There is no delay or grace period (unlike succession protocols).

### 9.3 Jurisdiction Status

A jurisdiction can be suspended or withdrawn:
- **Suspended:** No new bindings can be created. Existing bindings continue to work until revoked.
- **Withdrawn:** All bindings for this jurisdiction are effectively invalid (verification checks `jurisdiction.status == Active` implicitly through the binding's jurisdiction_key reference).

### 9.4 Offline Verification

Country B's validators can verify a ZK proof offline (the proof is self-contained). The on-chain `verify_jurisdiction_membership` call is an optional audit trail — the proof itself is the trust anchor.

## 10. Storage Architecture

### 10.1 On-Chain (Solana)

- `Jurisdiction` PDA: jurisdiction metadata, verification key hash, status
- `JurisdictionBinding` PDA: identity binding, ZK proof, nullifier, revocation state
- Events: all state transitions are emitted as events for indexing

### 10.2 IPFS

- Credential schemas: W3C Verifiable Credential schemas stored content-addressed
- Verification keys: the actual verification key bytes (the on-chain hash is for integrity)

### 10.3 Revocation Registry

- **Option A:** On-chain program maintained by the jurisdiction authority. Queries are on-chain (gas cost).
- **Option B:** Signed Certificate Revocation List (CRL) hosted by the jurisdiction authority. Validators fetch and verify the signature off-chain.
- **Option C:** Decentralized oracle (e.g., Pyth, Chainlink) for revocation data.

The choice is jurisdiction-specific and specified at registration time via `revocation_registry`.

### 10.4 PostGIS / Application Cache

- Local cache + indexing for the API layer.
- Reconstructable from on-chain data + IPFS.
- Not the source of truth — only a performance optimization.

## 11. Replay / Nonce Hygiene

### 11.1 Nullifier Uniqueness

The `nullifier` is derived deterministically from `credential_commitment || jurisdiction_key || nullifier_nonce`. The on-chain PDA seeds include the `identity_hash` and `jurisdiction_key`, ensuring:
- One binding per (identity, jurisdiction) pair
- The nullifier prevents proof reuse across different binding attempts

### 11.2 Nonce for Verification Events

The `off_chain_nonce` in `verify_jurisdiction_membership` must be unique per verification event. This prevents the same verification from being replayed to count multiple times.

### 11.3 Expiry Enforcement

If `expires_at` is set on a binding, the verification instruction checks `expires_at > now`. Stale bindings are rejected.

### 11.4 Version Bumping

Each `verify_jurisdiction_membership` call bumps `binding.version`. This allows validators to confirm they are verifying the latest state of the binding.

## 12. Post-Quantum Migration Path

### 12.1 Algorithm ID in JurisdictionBinding

The `algorithm_id` field is a `u8` enum:
- `0` = Groth16 over BN254 (current)
- `1` = FRI-based STARK (post-quantum)

### 12.2 Migration During Rebinding

When a post-quantum algorithm is ready for use:
1. The jurisdiction authority generates a new ZK circuit (STARK-based) with the same statement.
2. The jurisdiction updates its `verification_key_hash` and `algorithm_id` via `update_jurisdiction`.
3. Existing holders call `rebind_cross_border_identity` to generate a new proof under the STARK circuit.
4. The old Groth16-based binding is closed and the new STARK-based binding is created.

### 12.3 Timeline Considerations

- Groth16 is mature and widely deployed. Sufficient for the pilot (1-2 years).
- STARK-based proofs are larger (~50-200KB) but do not require a trusted setup.
- Migration should happen before the system scales beyond the pilot region.

## 13. Operational Security

### 13.1 ZK Circuit Review (advisory)

- Circuit review/audit is **advisory** — recommended, may be run internally by
  AI/developers, and is not a gate for implementing code or shipping pilot
  features. No protocol-audit spend is committed before code is complete.
- The circuit must prove: "I know a credential `c` such that `H(c)` is in the jurisdiction's registry and `commitment = g^r * h^{H(c)}`."
- The circuit must NOT leak: credential content, name, photo, or any personally identifiable information beyond the jurisdiction membership claim.

### 13.2 Verification Key Management

- The verification key is a critical trust anchor. If compromised, forged proofs become possible.
- The jurisdiction authority must store the proving key in a secure, air-gapped environment.
- Verification key rotation is supported via `update_jurisdiction` + `rebind_cross_border_identity`.

### 13.3 Revocation Oracle Security

- The revocation oracle must be highly available. If it goes offline, Country B cannot verify Alice's credential status.
- Mitigation: multiple oracle endpoints, fallback to signed CRLs, cached revocation data with TTL.

### 13.4 Jurisdiction Authority Key Management

- The jurisdiction authority's wallet (used to call `revoke_jurisdictional_identity`) must be secured with multi-sig or HSM.
- Compromise of this key allows arbitrary revocation of all bindings for that jurisdiction.

### 13.5 Client-Side Proof Generation

- Alice's ZK proof generation happens on her device. The proving key must never leave the device.
- The prover application should be open-source and auditable.
- Proof generation should use a hardware RNG for randomness.

## 14. Test Vectors

### 14.1 Jurisdiction Registration

- Registry admin: wallet A
- Country code: `b"KE\x00\x00\x00\x00\x00\x00\x00\x00\x00\x00\x00\x00\x00\x00"` (Kenya)
- Jurisdiction name: "Republic of Kenya"
- Credential schema CID: "QmKenyaSchema123..."
- Verification key hash: SHA-256 of the Kenya Groth16 verification key
- Algorithm: 0 (Groth16)
- Expected: Jurisdiction PDA created with correct fields, status = Active

### 14.2 Identity Binding with ZK Proof

- Identity: Alice (identity_hash = SHA-256("alice_credential_kenya"))
- Jurisdiction: Kenya (country_code = "KE")
- Credential commitment: random 32-byte Pedersen commitment
- Proof data: 128-byte mock Groth16 proof
- Nullifier nonce: random 32 bytes
- Expected: JurisdictionBinding PDA created with correct identity_hash, jurisdiction_key, credential_commitment, nullifier, proof_data

### 14.3 Cross-Border Verification

- Binding: Alice's Kenya binding
- Validator: wallet B (registered in ValidatorRegistry)
- Off-chain nonce: random 32 bytes
- Expected: JurisdictionMembershipVerified event emitted, binding.version incremented

### 14.4 Revocation

- Binding: Alice's Kenya binding (currently active)
- Authority: Kenya jurisdiction authority wallet
- Reason: "Credential revoked due to identity theft"
- Expected: JurisdictionIdentityRevoked event emitted, binding.revoked = true, binding.revoked_at = now

### 14.5 Verification After Revocation

- Binding: Alice's Kenya binding (revoked)
- Validator: wallet B
- Expected: `BindingRevoked` error

### 14.6 Double-Binding Prevention

- Alice tries to bind to Kenya twice with the same credential commitment
- Expected: `InitConstraintViolation` (PDA already exists) or nullifier collision error

### 14.7 Expiry Enforcement

- Binding: expires_at = now - 1 (expired)
- Validator: wallet B
- Expected: `BindingExpired` error

### 14.8 Unauthorised Revocation

- Revoker: wallet C (not jurisdiction authority, not identity primary admin)
- Expected: `NotAuthorizedToRevoke` error

### 14.9 Rebinding After Verification Key Rotation

- Existing binding: Alice's Kenya binding (algorithm_id = 0, Groth16)
- Jurisdiction updates verification_key_hash and algorithm_id = 1 (STARK)
- Alice calls `rebind_cross_border_identity` with new proof
- Expected: Old binding closed, new binding created with algorithm_id = 1

### 14.10 Collusion Scenario

- Validator B tries to verify a binding that belongs to a different jurisdiction
- Expected: `JurisdictionMismatch` error (binding.jurisdiction_key != jurisdiction.key())

---

## Handoff — status & next steps (2026-09-23)

**Done:** `cross_border.rs` register/update/bind/verify/revoke/rebind; Phase 1: `VerifyCrossBorder` constrained to admin or registered validators (SECURITY.md C-7).

**Next for this RFC:**
1. Advisory: run an independent/internal ZK credential circuit review before making production-privacy claims for bindings (paired with RFC-011); not a coding gate.
2. Keep uniqueness/ownership checks when extending binding PDAs; add cases to identity/registry BPF suites.
3. After program edits: `make idl`.
