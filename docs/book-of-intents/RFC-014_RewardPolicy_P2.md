# RFC-014 P2: RewardPolicy Appendix

**Status:** PROPOSED (Q-019 council + Q-005/Q-006 gates)  
**Tied to:** `terra-core/crates/terra-crypto/task_economics.rs` and RFC-014 spec  
**Gate:** Q-019 council seated + Q-005 sign-off + Q-006 thresholds passed (Q-006 ratified 2026-12-21; soak window 2026-12-21 → 2027-01-20)

---

## 1. RewardPolicy Structure

```rust
/// RFC-014 §8 — RewardPolicy parameters
/// Invariants: core+adapter+retro+security ≤ 10_000 bps
#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize, Schema)]
pub struct RewardPolicy {
    /// Core guild share: % of allocatable distributed to contributors per epoch
    /// Capped at core_guild_bps; dynamic per epoch based on work attestation
    pub core_guild_bps: u16,           // e.g., 200 = 2% of allocatable
    /// Adapter royalty: % of allocatable paid to adapter operators per epoch
    pub adapter_royalty_bps: u16,      // e.g., 100 = 1% of allocatable
    /// Retroactive grants: % of allocatable set aside for retroactive funding
    pub retro_grants_bps: u16,         // e.g., 50 = 0.5% of allocatable
    /// Security earmark: % of allocatable reserved for security/bounty pool
    pub security_bps: u16,             // e.g., 100 = 1% of allocatable
    /// Coverage reserve: lamports reserved for coverage payouts (per epoch)
    pub coverage_reserve_lamports: u64,
    /// Staking reserve: lamports reserved for staking yields (per epoch)
    pub staking_reserve_lamports: u64,
    /// Per-epoch contributor cap: maximum total distributed to all contributors per epoch
    pub per_epoch_contributor_cap: u64, // lamports per epoch (hard cap)
    /// Vesting schedule for guild shares
    pub vesting_secs: u32,              // e.g., 15768000 = 0.5 years in seconds
}
```

**Invariant (enforced on-chain):**
```
core_guild_bps + adapter_royalty_bps + retro_grants_bps + security_bps ≤ 10_000
```

---

## 2. ContributionRegistry / ContributorRecord

| Account | PDA Seeds | Description |
|---|---|---|
| `ContributionRegistry` | `["contribution_registry"]` | Global registry of contributor records; quorum-signed |
| `ContributorRecord { contributor, total_attested_work, last_epoch_index, vesting_end }` | `["contributor_record", contributor]` | Per-contributor attestation record; total_attested_work is Merkle-verified; vesting_end prevents early claiming |

**Quorum-signed `ContributionAttestation`:**
- Each epoch, contributors submit attestations of work performed
- Quorum: 3-of-5 council members (or 4-of-5 for emergency) must sign
- Attestations feed into `DistributionEpoch` Merkle root
- First-use nullifier on `RewardClaim` prevents double-claiming

---

## 3. DistributionEpoch

| Field | Description |
|---|---|
| `epoch_index` | Sequential epoch number (starts at 1) |
| `merkle_root` | Merkle root of all `ContributorRecord.total_attested_work` for the epoch |
| `total_allocatable` | `treasury − (coverage_reserve + staking_reserve + security_earmark)` |
| `distributed_amount` | `min(per_epoch_contributor_cap, total_allocatable × guild_bps / 10_000)` |
| `claims_root` | Merkle root of all `RewardClaim` first-use nullifiers for the epoch |

**Epoch flow:**
1. Council signs off on contributor attestations for the epoch
2. `total_attested_work` per contributor is recorded on `ContributorRecord`
3. `DistributionEpoch` is computed: `allocatable = treasury − reserves`; `distributed = min(cap, allocatable × core_guild_bps / 10_000)`
4. `RewardClaim` entries are generated with first-use nullifiers
5. Contributors claim via `claim_rewards(nullifier)` — first use succeeds, subsequent uses rejected

---

## 4. RewardClaim / First-Use Nullifier

| Field | Description |
|---|---|
| `claimant` | Contributor making the claim |
| `nullifier` | SHA-256(contributor || epoch || sequence) — first use only; double-claim rejected |
| `amount` | Lamports being claimed (≤ per-epoch share) |
| `epoch_index` | Epoch this claim belongs to |
| `used` | Boolean — set to `true` on first successful claim; subsequent calls revert |

**On-chain logic:**
- `Claim(nullifier)` instruction
- Checks `nullifier` not already used (store in `used` field or separate `NullifierRegistry`)
- Verifies claimant is registered in `ContributorRecord` for this epoch
- Transfers `amount` from `task_treasury` to `claimant`
- Marks `nullifier.used = true`

---

## 5. Outflow Priority (RFC-014 §8, verbatim)

```
1) Coverage reserve
2) Staking reserve
3) Security earmark
4) Then contributor distribution from allocatable = treasury − reserves
```

**Expressed in RewardPolicy:**
```rust
// After reserves are subtracted:
let allocatable = treasury_lamports
    - policy.coverage_reserve_lamports
    - policy.staking_reserve_lamports
    - policy.security_bps_as_lamports();  // security earmark converted to lamports

// Then guild distribution is capped:
let max_guild_distribution = allocatable * policy.core_guild_bps as u128 / 10_000;
let actual_distribution = min(max_guild_distribution, policy.per_epoch_contributor_cap);
```

---

## 6. Q-019 Council Parameter Authority

The RewardPolicy parameters may only be changed by the Q-019 reward-governance council with:

| Requirement | Description |
|---|---|
| **3-of-5 quorum** | At least 3 of 5 council members must sign |
| **12-month sunset** | Council powers expire after 12 months unless re-ratified |
| **Evidence bundles** | Each council member must have published evidence bundle (vLEI/LEI + registry extract + DNSSEC-anchored domain) |
| **Challenge window** | Any parameter change challengeable through RFC-005/RFC-007 due process for 7 days after proposal |
| **No retroactive changes** | Claims already distributed cannot be retroactively clawed |
| **Founder ratification** | Q-005/Q-006 gates must pass before any P2 parameter change |

**Exit criterion:** founder approves council policy and first slate; RFC-014 §8 governance live.

---

## 7. Current Values (devnet, P0)

| Parameter | Value | Status |
|---|---|---|
| `core_guild_bps` | 0 | Fees = 0 on devnet; guild not yet active |
| `adapter_royalty_bps` | 0 | Not yet active |
| `retro_grants_bps` | 0 | Not yet active |
| `security_bps` | 0 | Not yet active |
| `coverage_reserve_lamports` | 0 | No fee inflows |
| `staking_reserve_lamports` | 0 | No staking on devnet |
| `per_epoch_contributor_cap` | 0 | Not yet active |
| `vesting_secs` | 15768000 (0.5y) | Defined for future activation |

**Next activation:** When fee inflows exist post-mainnet-beta and Q-006 gates pass, P2 guild compensation begins with council-parameter values.

---

## 8. Activation Sequence

```
P0 (now)          → Fees = 0, guild not active, team paid via Fund stipends + grants
P1 (devnet)       → Registry live, no fee flows, Q-032 fixes completed
P2 (post-Q-005)   → RewardPolicy parameters set by Q-019 council; DistributionEpoch active;
                     ContributorRecord populated; RewardClaim first-use nullifiers live
P3 (post-P2)      → Adapter royalties + retro‑grants parameters adjusted by council
P4 (post-Q-005 opt)→ Optional protocol token introduced; equity upside stays in company cap table
```

**Bottom line:** Your instinct is right — the team's "yield" is work-compensation from the protocol treasury (RFC-014 core guild) + company salaries; investors get company equity; donors get recognition. Activate in phases, gate on Q-005/Q-006, and never promise it today.

---

## 9. References (verified repo state)

- `terra-core/crates/terra-crypto/task_economics.rs`: `MAX_FEE_BPS: u16 = 1_000`; `FeePolicy` PDA `["fee_policy"]`; `fund_task_escrow` → `task_treasury` PDA `["task_treasury"]`
- RFC-014 spec: Invariant 2 *"Pay for verified work, not passive holding."*; RewardPolicy struct; ContributionRegistry/ContributorRecord; DistributionEpoch Merkle root; RewardClaim first-use nullifier
- Q-019: Reward-governance council (3-of-5 distinct org classes, 12-month sunset)
- Q-005: Hard gate — no token, no passive yield, no profit-sharing until counsel sign-off
- Q-006: Mainnet gates — ratified 2026-12-21: pinned 30-day soak (2026-12-21 → 2027-01-20, upgrades stop/re-pin), scheduled real-clock RFC-005 dry-run, Squads 2-of-3 + 72 h authority live, Q-009 pre-privacy-claims only, capped-value beta caps, audits advisory only
- Q-032: Hosted provisioning scope (osm_loaded:false, S3 credentials outstanding, VRF_ORACLE_PUBKEY unset)
- Three channels: donors → recognition (OSC Development Fund); grants → deliverables; VC/institutions → equity (company cap table); team → guild compensation + salaries