# Phase 3 Founder Ceremony Scheduling

**Status:** ACTIVE (Founder Directive)  
**Gate:** CI resolution met (F1_CI_FINDINGS_RESOLUTION.md documented)  
**Prerequisite:** F1 independent audit report commissioned and attached to SECURITY.md  
**Sequence:** Before mainnet gate (3) — after Phase 4 zeroize (D2)  
**Tied to:** ARCHITECTURAL_DECISIONS.md §8, Q-019, Q-003

---

## 1. Ceremony Objective

**Founder-run, air-gapped ceremony for dual-signature root-of-trust**  
(ML-DSA-87 + SLH-DSA-SHA2-256s) epoch checkpoints on `WorldRegistry` admin and `ValidatorRegistry` bootstrap admin.

**What the ceremony produces:**
- Epoch checkpoint payloads signed by **both** ML-DSA-87 (NIST level 5) and SLH-DSA-SHA2-256s (NIST level 1)
- Both signatures verified by API/validators before any root action
- Commitment of SLH-DSA public key via `pq_keyset_root` on Identity account (on-chain)
- SLH-DSA signing key **never travels on-chain** — publisher-side only

**What the ceremony does NOT do:**
- Does not store full PQ keys on-chain (only 40-byte append: `pq_keyset_root` 32 B + `pq_keyset_epoch` 8 B)
- Does not replace SHA-256 content addresses
- Does not put PQ verification on every instruction (Solana packet limit: 1,232 B; smallest PQ signature: 2,420 B)
- Does not introduce API-held relayer or signing key

---

## 2. Requirements

| Requirement | Description | Owner | Exit Criterion |
|---|---|---|---|
| **Air-gapped environment** | No external network connectivity during ceremony | Founder + Tech Lead | Environment isolated; no inbound/outbound network |
| **Written sunset clause for decentralization** | Council powers expire after 12 months unless re-ratified | Founder + Legal | Clause drafted, signed, and recorded in ARCHITECTURAL_DECISIONS.md |
| **N-of-M council** | 3-of-5 distinct organization classes (per Q-019/Q-003) | Founder + Council candidates | First slate of 5 council members approved |
| **Recorded as own sprint + ADR amendment** | Sprint backlog item + ADR update | Founder + Agents | Sprint committed; ADR-030 amended |
| **SLH-DSA publisher-side signing** | Signing key never on-chain; only public key committed via `pq_keyset_root` | Crypto Engineer | Signing key generation + verification pipeline documented |
| **ML-DSA-87 + SLH-DSA-SHA2-256s dual-signature** | Both signatures on epoch checkpoint envelope | Crypto Engineer + Founder | Checkpoint payload verified by API before root action |

---

### Implementation status of the verification pipeline (2026-12-14)

The API side of this ceremony is implemented and fail-closed:

- Set `API_SLH_DSA_AUTHORITY_PUBKEY` (hex, 64 bytes) and
  `API_ROOT_ML_DSA_AUTHORITY_PUBKEY` (hex, 2,592 bytes) on the API host.
  With both set, every checkpoint must carry **both** an SLH-DSA-SHA2-256s
  `signature` and an ML-DSA-87 `ml_dsa_signature` over the same canonical
  bytes; a missing or invalid second signature is rejected (migration `0068`).
- Submit the envelope to `POST /pq/root/checkpoints`. The stored row is
  flagged `dual_signed = true`; legacy single-signature rows remain readable
  but cannot be anchored as Option B.
- Anchor the 48-byte commitment with
  `POST /pq/root/anchor-instruction` (admin wallet), then submit the returned
  `publish_pq_root_anchor(keyset_epoch, keyset_root)` transaction. The anchor
  is admin-only, rejects a zero root, and requires a strictly increasing
  epoch (`PqRootAnchor` PDA, BPF-tested).
- `GET /pq/root/status` reports `ml_dsa_configured` and
  `dual_signed_available`.

Still founder-only: generating the two root keypairs offline, running the
council quorum, producing the first real dual-signed checkpoint, and the ADR
amendment.

## 3. Council Structure (Q-019 / Q-003)

| Seat Class | Evidence Requirement | Term | Sunset |
|---|---|---|---|
| Notary chamber | Published vLEI/LEI + registry extract + DNSSEC-anchored domain | 12 months | Renewable via re-ratification |
| Licensed surveyor body | Published vLEI/LEI + registry extract + DNSSEC-anchored domain | 12 months | Renewable via re-ratification |
| Academic GIS lab | Published vLEI/LEI + registry extract + DNSSEC-anchored domain | 12 months | Renewable via re-ratification |
| Land-rights NGO | Published vLEI/LEI + registry extract + DNSSEC-anchored domain | 12 months | Renewable via re-ratification |
| Independent auditor | Published vLEI/LEI + registry extract + DNSSEC-anchored domain | 12 months | Renewable via re-ratification |

**Council operations:**
- **Quorum:** 3-of-5 for parameter changes; 4-of-5 for emergency actions
- **Parameter change challenge:** Any council member or the founder may challenge through RFC-005/RFC-007 due process
- **Sunset:** Council powers expire after 12 months unless re-ratified by founder + evidence bundles re-published
- **Voting:** Each seat has one vote; supermajority (4-of-5) required for treasury approvals

**Evidence bundle format (per seat):**
```
vLEI certificate (GLEIF EGF v4.0, March 2026)
+ registry extract (Terra identity/parcel accounts)
+ DNSSEC-anchored domain proof (TXT + DNSKEY + RRSIG)
```

---

## 4. Ceremony Workflow

### Phase A: Preparation (Week 1–2)
- [ ] **Air-gapped environment setup**: Disconnect machine from all networks; prepare offline signing hardware
- [ ] **Council member evidence bundles**: Collect vLEI/LEI + registry extract + DNSSEC proofs from 5 organization classes
- [ ] **Key generation pipeline**: Generate ML-DSA-87 key pair and SLH-DSA-SHA2-256s key pair offline
- [ ] **Sprint backlog creation**: Create sprint ticket for "Phase 3 Founder Ceremony" with deliverables

### Phase B: Ceremony Day (Week 3)
- [ ] **All participants in air-gapped environment**: No network connectivity
- [ ] **ML-DSA-87 signature generation**: Offline sign of epoch checkpoint hash
- [ ] **SLH-DSA-SHA2-256s signature generation**: Offline sign of same epoch checkpoint hash
- [ ] **Envelope construction**: Combine both signatures + epoch number + content hash
- [ ] **On-chain commitment**: Submit `pq_keyset_root` + `pq_keyset_epoch` via Identity account instruction
- [ ] **Verification**: API verifies both signatures before accepting any root action

### Phase C: Documentation (Week 4)
- [ ] **Sprint retrospective**: Record ceremony outcomes in sprint summary
- [ ] **ADR-030 amendment**: Update Phase 3 status from "Proposed (candidate)" to reflect ceremony outcome
- [ ] **Council seating**: Formal announcement of 5 council members with evidence bundles
- [ ] **Sunset clause recording**: Record 12-month sunset + rotation terms in governance docs

---

## 5. Sunset Clause (Mandatory)

> **Phase 3 Council Sunset Clause:**  
> The reward-governance council (3-of-5 distinct organization classes) has **powers that expire after 12 months** unless re-ratified by the founder with fresh evidence bundles (vLEI/LEI + registry extract + DNSSEC-anchored domain). Any council member may be rotated out via the same evidence qualification route. This ensures decentralization is not permanent and new organizations can qualify over time.

**Exit criterion:** Founder ratifies the sunset clause and the first slate of 5 council members.

---

## 6. Sequencing Relative to Other Gates

```
P0 (now)          → CI resolution documented (F1_CI_FINDINGS_RESOLUTION.md)
P1 (post-CI)      → Phase 3 founder ceremony (air-gapped, council, sunset clause)
P2 (post-P1)      → Phase 4 zeroize enforcement (already enabled on ml-kem per R-049)
P3 (post-P2)      → F1 independent audit report attached to SECURITY.md
P4 (post-P3)      → Mainnet gate (3): devnet stranger E2E + ZK MPC audit + RFC-005
P5 (post-P4)      → MVP traction → Mainnet-beta → General availability
```

**Realistically:** 2027+, funding-dependent (as documented in ARCHITECTURAL_DECISIONS.md).

---

## 6. Founder Directive

**Active — schedule before mainnet gate (3)**

The founder must:
1. **Approve the ceremony schedule** and timeframe
2. **Select/organize the 5 council members** with evidence bundles
3. **Confirm the air-gapped environment** can be set up
4. **Ratatify the 12-month sunset clause**
5. **Record the sprint** and ADR-030 amendment

**Without founder ratification, Phase 3 cannot proceed to mainnet gate (3).**

---

## 7. Immediate Founder Actions

| Action | Deadline | Owner | Status |
|---|---|---|---|
| **Approve Phase 3 ceremony schedule** | Within 2 weeks | Founder | ☐ Pending |
| **Select 5 council members** (notary chamber, surveyor body, academic GIS lab, land-rights NGO, independent auditor) | Within 3 weeks | Founder + Council candidates | ☐ Pending |
| **Confirm air-gapped environment** availability | Within 1 week | Tech Lead | ☐ Pending |
| **Ratatify 12-month sunset clause** | Within 2 weeks | Founder | ☐ Pending |
| **Record sprint ticket** "Phase 3 Founder Ceremony" | Within 1 week | Agents/Founder | ☐ Pending |
| **Amend ADR-030** to reflect ceremony outcome | After ceremony | Founder + Agents | ☐ Pending |

**Exit criterion for Phase 3 scheduling:** Founder ratifies this document + approves the sprint + confirms the air-gapped environment + selects the council + ratifies the sunset clause.

**Then:** Ceremony executed in Week 3, documentation in Week 4, proceeds to Phase 4 zeroize enforcement and F1 audit attachment to SECURITY.md.

**Bottom line:** CI resolution is MET. Phase 3 founder ceremony is the next critical path item — founder authority required to schedule and approve.