# Terra Protocol Governance

**Status:** Q-006 RATIFIED 2026-12-21; mainnet remains founder-only until the 30-day pinned soak and listed gates close
**Version:** 0.1.0 — tied to RFC-014 P2 epoch infrastructure
**Gate:** Q-006 mainnet thresholds (≥30-day pinned devnet soak, capped-value beta; audits are advisory, never a gate)
**Ratification log:** [`MAINNET_SOAK_LOG.md`](MAINNET_SOAK_LOG.md)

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

## 4. Mainnet Gates (Q-006) — RATIFIED 2026-12-21

**Founder decision text (signed ratification, 2026-12-21):**

> "I ratify the GOVERNANCE.md §4 default mainnet checklist with four amendments:
> (1) the ≥30-day devnet soak clock starts only on a pinned commit/program
> IDs/ProgramData/.so SHA-256 baseline, published in a dated soak log that this
> ratification opens (`MAINNET_SOAK_LOG.md`); any upgrade stops/re-pins the
> clock. (2) The real-clock RFC-005 slashing/appeal and unbonding dry-run is
> scheduled inside the 30-day soak, starting on day 1 so the 7-day unbonding
> completes within 30 days; reconfirm RFC-005's 10% first-offense / 100%
> repeat-offense slash tiers and 7-day unbonding. (3) Upgrade authority moves
> now to a Squads multisig + timelock — 2-of-3 founder-controlled keys today,
> migrating to the Q-003 3-of-5 sunset council when the slate exists; the tx is
> published; no unilateral admin freeze (REQ-031). (4) The money gates are
> money-free: external audit remains advisory only, post-code-complete and
> post-grant, never a coding or mainnet gate; 'bug bounty live' means the
> published disclosure program (`security.txt` + `SECURITY.md`) with funded
> rewards deferred to grant income; capped-value beta caps are explicit protocol
> parameters at ratification. The production ZK ceremony (Q-009) is a tracked
> pre-privacy-claims item, not a blocker for a capped-value beta that makes no
> privacy claims. Mainnet deployment remains founder-only after the soak and
> listed gates close."

The following must all be true before mainnet-beta:

1. **≥30-day devnet soak** on the pinned baseline (program IDs, ProgramData
   accounts, slots, executable `.so` SHA-256s in
   [`MAINNET_SOAK_LOG.md`](MAINNET_SOAK_LOG.md)); the clock is dated
   **2026-12-21 → 2027-01-20** and any program upgrade stops it until re-pinned.
2. **All BPF suites green in CI** including `--test security` (added sprint 042).
3. **Recommended external audit** — **advisory only**, post-code-complete and
   post-grant; never a prerequisite for implementing, merging, or shipping code;
   internal AI/developer audits are allowed; no protocol-audit spend before code
   is complete. Scope: staking/slashing, escrow, Groth16 verifier, RFC-016
   privacy core, phased given 181 instructions.
4. **Invariant/fuzz tests; real-clock slashing + appeal and 7-day unbonding
   dry-run inside the soak** — scheduled 2026-12-22 → 2026-12-30 per
   `MAINNET_SOAK_LOG.md` §5. RFC-005 governance reconfirmed: **10% first-offense
   slash (`1000 bps`)**, **100% repeat-offense slash (`10000 bps`)**, **7-day
   unbonding (`604800 s`)**, 7-day appeal window.
5. **Upgrade authority = Squads v4 multisig + 72 h timelock, published**; no
   unilateral admin freeze (REQ-031). Live as of 2026-12-21: 2-of-3 founder-
   controlled keys, multisig PDA `5ZpFgGu4xCnQVvjFSWfWzauXfcXqiCvurNUrCcyBnj1y`,
   vault/upgrade authority `A8N9N3z8yBdd8cqGD9enJBZjXjPcT8CEYUrtcWFzUNt1`,
   both program authority-transfer transactions published in
   `MAINNET_SOAK_LOG.md` §4; migrate to the Q-003 3-of-5 sunset council when
   the slate exists.
6. **Disclosure program live; incident-response runbook; economic-parameter and
   legal-disclaimer review.** "Bug bounty live" = published disclosure program
   (`/.well-known/security.txt` + `SECURITY.md`) with **funded rewards deferred
   to grant income**. Production ZK ceremony + VK pin (Q-009) is tracked as a
   **pre-privacy-claims** item (arkworks MPC + drand transcript, or circom port +
   R1CS equivalence test, then `update_verification_key_hash`), not a blocker
   for a capped-value beta that makes no privacy claims (`BETA_PRIVACY_CLAIMS =
   false`).
7. **Mainnet-beta with capped value first**; explicit ratified caps in
   `MAINNET_SOAK_LOG.md` §3 (`BETA_MAX_ESCROW_PER_JOB_LAMPORTS = 10 SOL`,
   `BETA_MAX_AGGREGATE_ESCROW_LAMPORTS = 100 SOL`,
   `BETA_MAX_TASK_BOUNTY_LAMPORTS = 1 SOL`,
   `BETA_MAX_VALIDATOR_STAKE_LAMPORTS = 10 SOL`, no token/Q-005 hard gates
   remain live). Decentralization milestones tracked separately.

**Exit criterion:** founder ratification recorded (2026-12-21); soak log opened;
Squads authority transactions published. Mainnet launch itself remains gated on
closing the 30-day soak and the remaining checklist items above.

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