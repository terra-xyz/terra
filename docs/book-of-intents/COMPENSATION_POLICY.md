# Terra Compensation Policy

**Status:** PROPOSED (Q-005 hard gate; Q-006 gates ratified 2026-12-21 with pinned soak + dry-run open)
**Core principle:** Three channels, three instruments, two treasuries — never mixed.

---

## 1. Three Payment Channels

| Channel | Recipient | Instrument | Treasury |
|---|---|---|---|
| **Donors/sponsors** | Recognition for supporting Terra | **Donation** (no return, no equity) | **OSC Development Fund** (via Solana Foundation, NLnet, Ethereum Foundation grants) |
| **Grants/fellowships** | Deliverables per workstream | **Non‑dilutive grant** (deliverables‑funded) | Grant recipient's own fellowship fund / OSC Development Fund |
| **VC/institutions** | Equity upside | **SAFE/shares** (company cap table) | **Company cap table** (separate from protocol treasury) |
| **Your team** | Pay for verified work | **Guild compensation + salaries** | **On‑chain protocol treasury** + **company payroll** |

**No channel crosses into another's instrument.** Donors never get equity; investors never get protocol-fee rights; team never receives passive yield from holding.

---

## 2. Guild Compensation (RFC-014 Core)

| Component | Description | Treasury | Gate |
|---|---|---|---|
| **Core guild share** | Dynamic, governance-capped % of *allocatable* (treasury − reserves), work-weighted, vested, non-transferable | On-chain protocol treasury (PDA `["task_treasury"]`) | Q-005 sign-off + Q-006 thresholds |
| **Fee pipe** | `MAX_FEE_BPS: u16 = 1_000` (10% cap). `fund_task_escrow` transfers fee to `task_treasury`. Coverage subsidies pay from that treasury. | On-chain protocol treasury | Always active (fee = 0 on devnet today) |
| **Outflow priority** | 1) Coverage reserve → 2) Staking reserve → 3) Security earmark → 4) **Then** contributor distribution from `allocatable = treasury − reserves` | On-chain protocol treasury | RFC-014 §8 |
| **RewardPolicy** | `RewardPolicy { core_guild_bps, adapter_royalty_bps, retro_grants_bps, security_bps, coverage_reserve_lamports, staking_reserve_lamports, per_epoch_contributor_cap, vesting_secs }` invariant: `core+adapter+retro+security ≤ 10_000 bps` | On-chain protocol treasury | Q-019 council + Q-005/Q-006 gates |
| **First‑use nullifier** | `RewardClaim` with first‑use nullifier prevents double-claiming | On-chain protocol treasury | RFC-014 P2 epoch infrastructure |

**Today (devnet):** Fees = 0. No guild payouts. Team paid via **Fund stipends + individual grants/bounties** (Superteam Earn, Colosseum, Solana Foundation, LVLUP).

**Future (post-mainnet-beta):** Guild payouts (P2) activate **only** when fee inflows exist post‑mainnet‑beta and Q-006 gates pass.

---

## 3. Company Salaries

| Component | Description | Source |
|---|---|---|
| **Market-rate salaries** | Cash compensation for full-time roles | Commercial entity payroll (devco cap table) |
| **4y/1y-cliff vesting** | Same vesting term as guild compensation | Company payroll |
| **Separate from guild** | Salaries are cash; guild is work-weighted, vested, non-transferable | Company payroll vs on-chain treasury |

**Ops/Finance Lead** receives salary from company payroll + oversees OSC Development Fund payouts.

---

## 4. Equity Upside (Investors/Founders)

| Recipient | Instrument | Cap table | Vesting |
|---|---|---|---|
| **Founders** | Company SAFE/shares | devco cap table | 4y/1y-cliff |
| **Investors** | SAFE/shares (Series A etc.) | Company cap table | 4y/1y-cliff, separate from guild |
| **Team members** | Company options (if any) | devco cap table | 4y/1y-cliff, separate from guild |

**Critical separation:** Investors get **company equity** only. They receive **never** protocol‑fee rights or guild compensation. Protocol fee rights belong to the on-chain treasury, not the company cap table.

---

## 5. Recognition (Donors/Sponsors)

| Recipient | Instrument | Treasury | Visibility |
|---|---|---|---|
| **Individual donors** | Public recognition | OSC Development Fund | `FUNDING.md` ledger, grant acknowledgments |
| **Grant recipients** | Deliverables acknowledgment | Grant fund / OSC Development Fund | `RESEARCH_REFERENCES.md`, sprint summaries |
| **No yield, no equity** | Never protocol-fee rights | Never company cap table | Explicitly stated in all donation forms |

**OSC 10% host fee** is a **cost**, not a "foundation fee" — don't confuse it with the on-chain `FeePolicy` treasury.

---

## 6. Policy Gates & Sequencing

| Gate | Condition | What activates |
|---|---|---|
| **Q-005** | Securities-law memo + counsel sign-off | Fractional investment (SAFE/token) may begin; but **no passive yield** from protocol fees until P2 |
| **Q-006** | All mainnet gates (≥30-day devnet soak, etc.; audits are advisory, never a gate) | Mainnet-beta with capped value |
| **RFC-014 P2** | Q-019 council seated + Q-005/Q-006 passed | Guild compensation activates from allocatable; reward epochs begin |
| **P3** | Adapter royalties + retro‑grants parameters set | Dynamic governance-capped % of allocatable distributed |
| **P4** | Optional token (post-Q-005) | If/when introduced, equity upside stays in company cap table only |

**Never promise yield today.** Fees = 0 on devnet. Pay the team via Fund stipends + individual grants/bounties — the only real money today.

---

## 7. Decision Recording

- All compensation decisions recorded in GitHub (not WhatsApp)
- Each decision carries: date, decision-maker, rationale, exit criterion
- Default policy binds when founder ratifies; until then it is a proposal
- WhatsApp for coordination only; all decisions must have GitHub record