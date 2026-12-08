# RESEARCH_REFERENCES

Sources grounding the Book. **Consulted** = read for a documented claim in this
repo (date recorded). **Planned** = identified, not yet read/summarized; no
claims in the Book may rest on a Planned source. No fabricated citations: if a
source is not listed here, the Book does not rely on it.

## In-repo primary sources (consulted 2026-10-31 unless noted)

| Source | Used for |
| --- | --- |
| `docs/VISION.md` | Canonical state transition; Stage 3 status; domain framing |
| `docs/rfc-003` … `docs/rfc-013` (vault shard, escrow, staking/slashing, cross-border, disputes, subdivision, time-bound credentials, guardian recovery, ZK ownership, global trust architecture, spatial pipeline) | Feature specs backing ADRs A3–A11, REQ-001…REQ-017 |
| `docs/canonical-geometry-digest.md` | terra-geom-v2 normalization rules (ADR-005/ADR-016; v1 removed) |
| `docs/remaining-accounts-matrix.md` | Account coverage audit |
| Source under `terra-core/programs/`, `terra-core/api/`, `terra-core/geo-engine/`, `terra-web/src/` | All IMPLEMENTATION_STATUS rows |
| Commit history to `775e20a` | Dates/evidence for ADRs and sprints |
| Animus Sprint Loops (github.com/crussella0129/Animus_Sprint_Loops, consulted 2026-10-31) | Book structure: intents/work/sprints; evidence-derived phase state |

## External sources — planned (targets, not yet consulted)

| Source | Purpose | Gates |
| --- | --- | --- |
| World Bank — Land governance (LANDATA / Worldwide Governance Indicators, land administration) | Cross-country tenure problem evidence for INT chapters | Volume on land administration |
| FAO — Voluntary Guidelines on the Governance of Tenure (VGGT) | Customary vs statutory tenure framing (Cameroon context) | Q-004; Volume research |
| ISO 19152 — Land Administration Domain Model (LADM) | Interoperable rights/parcels/parties model; maps to RRR | REQ-013/REQ-022 specs |
| OGC — Simple Features / GeoPackage; CityGML; IndoorGML | Geometry, storage, 3D/indoor layer standards for RFC-013 extensions | 3D volume |
| Solana & Anchor official docs (version-matched 1.1.2) | Program security patterns; account validation checklists | Security review section |
| Jurisdictional securities guidance (e.g. securities regulators'/crypto frameworks) | Fractional investment legality | **Hard gate for REQ-023 (Q-005)** |
| Academic literature: diaspora property fraud; document forgery detection | Fraud pattern chapters; validator task taxonomies | Volume research |

## Consulted external sources (2026-11-02)

| Source | Date accessed | Claims supported | Gates |
| --- | --- | --- | --- |
| **Residency attestation — jurisdiction survey (Q-004).** Five jurisdictions examined: Portugal (Junta de Freguesia `Atestado de Residência`, Lei 7/2001; public-faith document, dual-attestation/witness rule patchy by freguesia size), Queensland, Australia (employer/doctor/educator/AEC letterhead + utility/lease/rates within 12 mo), DC DMV (two documents from distinct agencies, 60-day window, certified copies, no screenshots), New York CUNY (12-month continuous abode, two of items a–n, immigration-status carve-outs under Ed. Law 6206(7)), Monaco (Sovereign Ordinance 8.566/8.372; foreign nationals additionally hold a `carte de séjour` and declare on honour), Luxembourg (civil-registration Act of 19 Jun 2013; third-country nationals within 3 working days; utility/lease/administrative proof). | 2026-11-02 | **Fact:** every surveyed jurisdiction requires *two* independent proofs of address from distinct sources, a recency window (3–12 months), and a named attestor with a relationship to the subject. **Fact:** no surveyed jurisdiction issues a *selective-disclosure* credential — the resident always hands over the underlying document. **Interpretation:** a dual-signed residency attestation is a *novel* instrument; its recognition would need jurisdiction-specific legal review and cannot be assumed. | REQ-021 / Chapter 2 stays `PROPOSED` until ≥1 jurisdiction's recognition is evidenced in writing. |
| **DNS-anchored identity discovery (Q-003).** Open-Attestation ADR `decentralized_identity_proof_DNS-TXT.md` (DNS-TXT binds domain owner to a smart-contract address; DNSSEC adoption still not widespread, non-repudiation weak without it); IETF draft `draft-noss-jeftovic-groundmark-core-00` (Groundmark: `_agentid` TXT + HTTP Message Signatures RFC 9421, DNSSEC required, DNS is discovery not claims DB, no single point of control); Froglet `IDENTITY_ATTESTATION.md` (subject signs a bind statement, publishes `_froglet.<zone>` TXT, marketplace attestation service re-verifies live every 30 days, 180-day expiry, DoH from a non-local resolver); HAVID spec (cross-endorsement between X.509/DID/DNS without collapsing governance); MetaMail DON paper (N-of-M multi-sig among whitelisted oracles, 51% threshold, reputation-gated, Sybil-resistant because nodes are permissioned). | 2026-11-02 | **Fact:** DNS-TXT is a *discovery* layer, not a claims database — it publishes keys and points at attestations. **Fact:** without DNSSEC the binding is repudiable by the zone owner. **Fact:** trust-minimising designs converge on (a) DNS as discovery, (b) an external attestation service that re-verifies live, (c) N-of-M consensus, (d) reputation gating to resist Sybil capture. **Interpretation:** Terra's "Bootstrap Trust Council" (Chapter 8) maps onto pattern (c)/(d); a pure DNS-TXT root is weaker than a council and should not be the sole gate. | REQ-020 / INT-005 / Chapter 8 — informs the Q-003 answer below. |

## Consulted external sources (2026-12-08)

| Source | Date accessed | Claims supported | Gates |
| --- | --- | --- | --- |
| **Post-quantum standards and vectors (ADR-030 / Q-036).** NIST FIPS 204 (ML-DSA), FIPS 203 (ML-KEM) and FIPS 205 (SLH-DSA) final standards; RustCrypto `ml-dsa 0.1.2`, `ml-kem 0.3.4` and `slh-dsa 0.2.0` crate sources/docs (pure Rust, no_std + `alloc`); `usnistgov/ACVP-Server` commit `c719d09ba78c58c8a2083f0967c23fafb2e088bc`, files `ML-DSA-sigVer-FIPS204/internalProjection.json` (`signatureInterface: external`, `preHash: pure`, `isSample: false`), `ML-KEM-encapDecap-FIPS203/internalProjection.json` (`isSample: true`) and `SLH-DSA-sigVer-FIPS205/internalProjection.json` (`signatureInterface: external`, `preHash: pure`, `isSample: true`); `ml-dsa` / `ml-kem` test READMEs (vectors originally sourced from ACVP commit `65370b8`). | 2026-12-08 | **Fact:** FIPS 204 defines an external interface (`M' = 0 || len(ctx) || ctx || M`) and an internal `Verify_internal`; the pinned ACVP ML-DSA vectors are external/pure, so the adapter's trait `verify` uses the empty-context external form and exposes `verify_with_context` for vectors carrying a context. **Fact:** FIPS 203 defines a 64-byte seed and a 2400-byte expanded decapsulation key for ML-KEM-768; the crate marks the expanded form deprecated, so Terra keeps the seed canonical and accepts the expanded form only for NIST KAT interop. **Fact:** FIPS 205 defines SLH-DSA-SHA2-256s with a 64-byte public key and a 29,792-byte signature; the pinned ACVP vectors are external/pure, so the SLH-DSA adapter mirrors the ML-DSA context convention. **Interpretation:** NIST KATs validate the primitives; they are not a production ceremony, an independent audit, or runtime wiring. | ADR-030 (candidate); Q-036; R-049/R-050. |

| **Solana cost/size constraints (Sprint 064).** `solana-packet 3.0.0` source (`PACKET_DATA_SIZE = 1280 - 40 - 8 = 1232`); `solana-cli 3.1.14` `solana rent --url mainnet-beta` (5,080 lamports/byte) and `--url devnet` (2,575 lamports/byte) queried 2026-12-08; measured release-mode verify/KEM timings from the pinned crates. | 2026-12-08 | **Fact:** a Solana transaction packet is 1,232 bytes, so no FIPS 204/205 signature (2,420–29,792 B) fits; on-chain PQ verification is not viable in the mainnet design. **Fact:** appending 40 bytes to an account costs ~0.000203 SOL on mainnet versus ~0.000894 SOL for a separate 40-byte account (128-byte overhead paid once). **Interpretation:** the chain stores commitments; signatures and keys live and verify off-chain. | ADR-030; Sprint 064; R-051. |
| **PQ crate supply chain (CRYPTO_SUPPLY_CHAIN_REVIEW).** crates.io API metadata for `ml-dsa 0.1.2`, `ml-kem 0.3.4`, `slh-dsa 0.2.0` (released 2026-10-31/2026-10-31/2026-12-03; none yanked; Apache-2.0 OR MIT; MSRV 1.87); crate `README.md` security warnings (all three: "never been independently audited"); RustSec advisory `RUSTSEC-2025-0144` (ml-dsa, patched `>= 0.1.0-rc.3`, signing-side timing); RustSec advisory-db contents API for the transitive crates; `cargo tree -p terra-crypto -e normal` (54 packages, 8 duplicated crate names); `.github/workflows/ci.yml` (no `cargo audit`/`cargo deny` job). | 2026-12-08 | **Fact:** Terra's pinned versions are not affected by RUSTSEC-2025-0144 because it is a signing-side timing flaw and Terra verifies only. **Fact:** the three crates are unaudited per their own READMEs, and CI has no advisory gate. **Interpretation:** acceptable only for off-chain, verify-only candidate use; independent audit + advisory CI are gating items for mainnet. | Q-036; R-051; ADR-030. |

## Research output rule

Findings land here with: source, date accessed, claims supported, and links into
REQUIREMENTS_TRACEABILITY. Distinguish documented fact from interpretation in
the same entry. Legal conclusions require jurisdiction-specific evidence and
founder review (directive §5, §15).
