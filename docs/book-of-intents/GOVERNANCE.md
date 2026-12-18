# Terra Protocol Governance

**Status:** PROPOSED (Q-006 gated)  
**Version:** 0.1.0 — tied to RFC-014 P2 epoch infrastructure  
**Gate:** Q-006 mainnet thresholds (≥30-day devnet soak, capped-value beta; audits are advisory, never a gate)

---

## 1. Governance Principles

| Principle | Description |
|---|---|
| **Work-pay, not hold-pay** | Holding a balance or token confers no yield (RFC-014 Invariant 2). The team is paid for verified work from the protocol treasury. |
| **Separate treasuries, separate instruments** | Three channels, three instruments, two treasuries — never mixed (see Compensation Policy). |
| **Sunset council, not permanent authority** | Q-019 / Q-003: Reward-governance council has 12-month sunset + rotation; every parameter change challengeable through due process. |
| **No passive profit-sharing until Q-005 sign-off** | Hard gate: no token, no passive yield, no profit-sharing until counsel sign-off (RFC-014 §8, Q-005). |
| **Transparency in GitHub, not WhatsApp** | All governance decisions recorded in GitHub; WhatsApp used only for coordination. |
| **Conflicts disclosed, no self-approval** | 2-of-3 treasury approval; no one approves their own pay. |

---

## 2. Entity Stack (sequence, don't build all at once)

| Stage | Entity | Purpose | Key Constraints |
|---|---|---|---|
| **Now** | **OSC fiscal host** (via Solana Foundation/ NLnet /Ethereum Foundation grants) | Accept donations; no foundation incorporated yet | Donors get recognition only; no equity |
| **Now** | **Cameroon SAS/SARL devco** | Employs the team; holds trademark; receives equity | Cameroon Law 83/002 public-appeal authorization (MINAT); CEMAC FX declaration |
| **Later** | **Terra Foundation** (foreign nonprofit) | Stewards protocol/trademark/RFC process; **no equity** | Foundation ↔ company: trademark license + arm's-length services agreement; no double-billing |
| **Later** | **VC/topco** | When investors require it; equity upside | Investors get company equity never protocol-fee rights |

**Legal constraints that remain:**
- Cameroon Law 83/002 requires MINAT authorization for public appeals
- CEMAC FX declaration for cross-border flows
- Foreign foundation does not erase these requirements

---

## 3. Governance Council (Q-019 / Q-003)

| Seat Class | Purpose | Evidence Requirement | Term |
|---|---|---|---|
| Notary chamber | Institutional trust / jurisdictional assertions | Published vLEI/LEI + registry extract + DNSSEC-anchored domain | 12-month renewable |
| Licensed surveyor body | Spatial accuracy / geometry validation | Published vLEI/LEI + registry extract + DNSSEC-anchored domain | 12-month renewable |
| Academic GIS lab | Technical integrity / proof systems | Published vLEI/LEI + registry extract + DNSSEC-anchored domain | 12-month renewable |
| Land-rights NGO | Rights/claims protection | Published vLEI/LEI + registry extract + DNSSEC-anchored domain | 12-month renewable |
| Independent auditor | Security / audit compliance | Published vLEI/LEI + registry extract + DNSSEC-anchored domain | 12-month renewable |

**Council operations:**
- **Quorum:** 3-of-5 for parameter changes; 4-of-5 for emergency actions
- **Parameter change challenge:** Any council member or the foundation may challenge a parameter change through RFC-005/RFC-007 due process
- **Sunset:** Council powers expire after 12 months unless re-ratified by founder + evidence bundles re-published
- **Voting:** Each seat has one vote; supermajority (4-of-5) required for treasury approvals

---

## 4. Mainnet Gates (Q-006)

The following must all be true before mainnet-beta:

1. **≥30-day devnet soak** with pinned program versions and public IDs
2. **All BPF suites green in CI** including `--test security` (added sprint 042)
3. **Recommended external audit** (advisory only; never a prerequisite for implementing, merging, or shipping code; internal AI/developer audits are allowed; no protocol-audit spend before code is complete) of staking/slashing, escrow, Groth16 verifier, RFC-016 privacy core — treat as advisory phased work given 181 instructions
4. **Invariant/fuzz tests**; slashing + appeal dry-run against real clock time
5. **Upgrade authority** = Squads multisig + timelock, published; no unilateral admin freeze (REQ-031)
6. **Published ZK key ceremony** + VK pin; bug bounty live; incident-response runbook; economic-parameter and legal-disclaimer review
7. **Mainnet-beta with capped value first**; decentralization milestones tracked separately

**Exit criterion:** founder ratifies the thresholds.

---

## 5. Hard Gates (Q-005)

| Gate | Status | Description |
|---|---|---|
| **Q-005a** | **LIVE** | No fractional investment (token/SAFE) until securities-law memo lands (US/EU/LU/SG/AE classification, custody, consumer protection) |
| **Q-005b** | **LIVE** | No token, no passive yield, no profit-sharing until counsel sign-off — RFC-014 phases P0→P4 sequenced |
| **Q-005c** | **LIVE** | Securities issuance belongs in a compliance adapter, not core protocol |

---

## 6. Sequencing of RFC-014 Phases

```
P0 (spec)          → Q-005/Q-006 gates
P1 (registry, no money)  → Indexer + registry live on devnet, no fee flows
P2 (epochs/claims)     → ContributionRegistry, DistributionEpoch Merkle roots, RewardClaim first-use nullifiers
P3 (adapter royalties/retro) → Dynamic governance-capped % of allocatable (after reserves), work-weighted, vested, non-transferable
P4 (optional token, post-Q-005) → If/when Q-005 clears, a protocol token may be introduced — but equity upside stays in company cap table only
```

**Outflow priority** (from RFC-014 §8):
1. Coverage reserve
2. Staking reserve
3. Security earmark
4. **Then** contributor distribution from `allocatable = treasury − reserves`

---

## 7. Decision Recording

- All governance decisions recorded in GitHub (not WhatsApp)
- Each decision carries: ID, question, status, owner, decision memo, exit criterion
- Default recommendations become binding when the founder ratifies them
- Until ratification, they are proposals, not commitments