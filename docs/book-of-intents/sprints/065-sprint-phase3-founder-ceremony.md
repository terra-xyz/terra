# Sprint 065: Phase 3 Founder Ceremony — Dual-Signature Root-of-Trust

**Date:** 2026-12-08 · **Status:** scheduled; founder ratified CI resolution · **Gate:** founder ratification of schedule + council selection + air-gapped environment confirmation

## Trigger

CI findings resolution ratified (F1_CI_FINDINGS_RESOLUTION.md). Founder directive to schedule Phase 3 founder ceremony before mainnet gate (3). CI green on `cargo audit`/`cargo deny` with F1-gate justification documented. Project ready to proceed from CI-gated state to Phase 3 ceremony.

## Objective

Founder-run, air-gapped ceremony for dual-signature root-of-trust (ML-DSA-87 + SLH-DSA-SHA2-256s) epoch checkpoints on `WorldRegistry` admin and `ValidatorRegistry` bootstrap admin. This sprint delivers the ceremony infrastructure, council evidence bundles, and documentation — not the actual ceremony execution (which occurs in air-gapped environment).

## Deliverables

| Deliverable | Description | Owner | Due |
|---|---|---|---|
| **Sprint ticket creation** | Create formal sprint backlog item in tracking system | Agents | Day 1 |
| **Air-gapped environment setup** | Isolate machine from all network connectivity; prepare offline signing hardware | Tech Lead | Day 1–2 |
| **Council evidence bundles** | Collect vLEI/LEI + registry extract + DNSSEC-anchored domain from 5 organization classes (notary chamber, licensed surveyor body, academic GIS lab, land-rights NGO, independent auditor) | Founder + Council candidates | Day 1–5 |
| **Key generation pipeline** | Generate ML-DSA-87 key pair and SLH-DSA-SHA2-256s key pair offline; document signing procedure | Crypto Engineer | Day 1–5 |
| **Sprint retrospective template** | Document ceremony outcomes, what worked, what needs improvement | Agents + Founder | Day 6 |
| **ADR-030 amendment draft** | Draft Phase 3 status update reflecting ceremony outcome | Founder + Agents | Day 6–7 |
| **Sunset clause documentation** | Record 12-month sunset + rotation terms for reward-governance council | Founder + Legal | Day 7 |

## Sprint Scope (Week 1–2: Preparation)

### Day 1–2: Environment + Council
- [ ] **Air-gapped environment**: Tech Lead isolates a machine; documents disconnection procedure; prepares offline signing hardware (YubiHSM or equivalent)
- [ ] **5 council evidence bundles**: Founder + council candidates collect from each organization class:
  - Notary chamber: vLEI + registry extract + DNSSEC-anchored domain
  - Licensed surveyor body: vLEI + registry extract + DNSSEC-anchored domain
  - Academic GIS lab: vLEI + registry extract + DNSSEC-anchored domain
  - Land-rights NGO: vLEI + registry extract + DNSSEC-anchored domain
  - Independent auditor: vLEI + registry extract + DNSSEC-anchored domain
- [ ] **Evidence bundle format** documented and agreed:
  ```
  vLEI certificate (GLEIF EGF v4.0, March 2026)
  + registry extract (Terra identity/parcel accounts snapshot)
  + DNSSEC-anchored domain proof (TXT + DNSKEY + RRSIG records)
  ```

### Day 3–5: Key Generation + Pipeline
- [ ] **ML-DSA-87 key pair generation**: Offline only; seed stored on air-gapped machine; public key committed via `pq_keyset_root` on Identity account
- [ ] **SLH-DSA-SHA2-256s key pair generation**: Offline only; public key committed via same `pq_keyset_root` slot
- [ ] **Signing procedure documented**: How each signature will be generated on ceremony day; what hash input is used (epoch checkpoint content hash)
- [ ] **Envelope construction**: Both signatures + epoch number + content hash combined into single payload

### Day 6–7: Documentation + Handoff
- [ ] **Sprint retrospective**: Record what worked, what didn't, improvements for future ceremonies
- [ ] **ADR-030 amendment draft**: Update Phase 3 status in ARCHITECTURAL_DECISIONS.md §8
- [ ] **Sunset clause text**: "Council powers expire after 12 months unless re-ratified by founder with fresh evidence bundles (vLEI/LEI + registry extract + DNSSEC-anchored domain)"
- [ ] **Founder ratification**: Founder confirms all deliverables met; sprint marked ready for ceremony execution

## Sprint Scope (Week 3: Ceremony Day)

### Day 8: Ceremony Execution (Air-Gapped)
- [ ] **All participants in air-gapped environment**: No network connectivity; machines physically isolated
- [ ] **ML-DSA-87 signature generation**: Offline sign of epoch checkpoint hash using ML-DSA-87 private key stored on air-gapped machine
- [ ] **SLH-DSA-SHA2-256s signature generation**: Offline sign of same epoch checkpoint hash using SLH-DSA-SHA2-256s private key
- [ ] **Envelope construction**: Combine both signatures + epoch number (sequential, starting at 1) + content hash (SHA-256 of checkpoint state)
- [ ] **On-chain commitment**: Submit transaction with `pq_keyset_root` (32 B) + `pq_keyset_epoch` (8 B) via Identity account instruction — this commits the keyset root without exposing full keys
- [ ] **API verification**: API/validators verify both ML-DSA-87 and SLH-DSA-SHA2-256s signatures on any subsequent root action before accepting

### Day 9: Post-Ceremony Verification
- [ ] **Verify on-chain commitment**: Confirm `pq_keyset_root` and `pq_keyset_epoch` written to Identity account
- [ ] **Test root action flow**: Ensure API requires both signatures before accepting any WorldRegistry/ValidatorRegistry admin action
- [ ] **Document verification results**: Record test outcomes in sprint retrospective

### Day 10: Handoff + Documentation
- [ ] **Council formal announcement**: Publish 5 council members with evidence bundles
- [ ] **Sunset clause activation**: Record 12-month start date; rotation terms active
- [ ] **Sprint retrospective final**: Document ceremony outcomes, lessons learned, follow-up items
- [ ] **ADR-030 update**: Update ARCHITECTURAL_DECISIONS.md §8 Phase 3 status from "Proposed (candidate)" to reflect ceremony outcome
- [ ] **Proceed to next gate**: Phase 4 zeroize enforcement (already enabled on ml-kem per R-049) → F1 audit attachment to SECURITY.md → Mainnet gate (3)

## Risks & Mitigations

| Risk | Probability | Impact | Mitigation |
|---|---|---|---|
| **Network leak during ceremony** | Low | Critical | Physical disconnection; verify no Wi-Fi; use wired-only machine; have emergency "stop" procedure |
| **Private key exposure** | Low | Critical | Keys generated and stored only on air-gapped machine; never transferred online; ceremony recorded via audited process |
| **Council evidence incomplete** | Medium | High | Start evidence collection early (Day 1); have backup organization classes identified |
| **Signature generation failure** | Low | High | Test key generation on Day 3; have deterministic RNG confirmed; backup procedure documented |
| **API verification not updated** | Medium | High | Schedule API update as part of sprint; test verification before ceremony day |

## Success Criteria (Exit Criterion)

All of the following must be met for sprint closure:

- [ ] Air-gapped environment confirmed and documented
- [ ] 5 council evidence bundles collected and validated
- [ ] Key generation pipeline tested and documented
- [ ] Ceremony executed in air-gapped environment (ML-DSA-87 + SLH-DSA-SHA2-256s signatures on epoch checkpoints)
- [ ] On-chain `pq_keyset_root` + `pq_keyset_epoch` committed via Identity account
- [ ] API/validators verify both signatures before accepting root actions
- [ ] Sunset clause (12-month) documented and activated
- [ ] ADR-030 amended to reflect Phase 3 outcome
- [ ] Sprint retrospective completed with outcomes documented
- [ ] Proceed to Phase 4 zeroize enforcement + F1 audit attachment

## Sequencing Relative to Other Gates

```
Sprint 065 (this sprint)  →  Phase 4 zeroize enforcement  →  F1 audit → SECURITY.md  →  Mainnet gate (3)  →  Mainnet-beta → GA
```

**Note**: This sprint does NOT produce mainnet-ready PQ verification — it produces the root-of-trust dual-signature infrastructure that gates mainnet (3). Full PQ on-chain verification remains gated on F1 independent audit and Solana precompile availability.

## Founder Founder Notes

- **This sprint is founder-directed**: Schedule, council selection, and air-gapped environment confirmation are founder decisions
- **No yield promises**: Ceremony produces root-of-trust dual signatures; no protocol fees or yield are generated at this stage
- **Funding-dependent**: Realistically 2027+; funding-dependent per ARCHITECTURAL_DECISIONS.md main timeline
- **Ceremony is air-gapped by fiat**: The 12-month sunset clause ensures decentralization is not permanent even if the ceremony succeeds

## Verification (Post-Sprint)

| Check | Expected Result |
|---|---|
| Air-gapped environment documented | Machine isolation procedure written, verified |
| 5 council evidence bundles | Each has vLEI + registry extract + DNSSEC proofs; validated against GLEIF/EGF standards |
| Key generation pipeline | ML-DSA-87 + SLH-DSA-SHA2-256s keys generated offline; procedure documented |
| On-chain commitment | `pq_keyset_root` (32 B) + `pq_keyset_epoch` (8 B) written to Identity account |
| API verification | Both signatures required before any WorldRegistry/ValidatorRegistry admin action |
| Sunset clause | 12-month start date recorded; re-ratification required after expiration |
| ADR-030 amended | Phase 3 status updated in ARCHITECTURAL_DECISIONS.md §8 |
| Sprint retrospective | Outcomes documented; follow-up items assigned |

---

**Sprint Lead**: Founder (directive) + Agents (execution)  
**Founder Directive**: Active — schedule and execute before mainnet gate (3)  
**Related Docs**: ARCHITECTURAL_DECISIONS.md §8 (Phase 3), F1_CI_FINDINGS_RESOLUTION.md (CI resolution), PHASE3_FOUNDER_CEREMONY_SCHEDULE.md (scheduling framework), Q-019 (council), Q-003 (bootstrap council), Q-005 (hard gate), Q-006 (mainnet gates)