# 12-Month Sunset Clause — Reward-Governance Council

**Status:** FINALIZED (Founder Ratification)  
**Linked to**: Q-019, Q-003, ARCHITECTURAL_DECISIONS.md §8  
**Sprint**: 065 — Phase 3 Founder Ceremony  
**Effective Date**: [Date of ceremony execution]  
**Next Re-Ratification Deadline**: [Date + 12 months]

---

## 1. Clause Text

> **Phase 3 Reward-Governance Council Sunset Clause**  
> The reward-governance council, composed of 5 members drawn from distinct organization classes (notary chamber, licensed surveyor body, academic GIS lab, land-rights NGO, independent auditor), each with published evidence bundles (vLEI/LEI + Terra registry extract + DNSSEC-anchored domain), has **powers that expire after 12 months** from the effective date unless re-ratified by the founder with fresh evidence bundles.
>
> **Re-Ratification Process**:
> - The founder must re-ratify the council before the 12-month expiration date
> - Each council member must submit updated evidence bundles demonstrating continued qualification:
>   - Valid vLEI certificate (GLEIF EGF v4.0 or newer)
>   - Terra registry extract showing current account membership/interest
>   - DNSSEC-anchored domain proof (TXT + DNSKEY + RRSIG records, still valid)
> - The founder may re-appoint existing members (if evidence is fresh) or select new members from the same or different organization classes
> - All re-ratification decisions must be recorded in GitHub (not WhatsApp) with the date, names, and evidence bundle references
>
> **Rotation Rules**:
> - No more than 2 of the 5 council seats may rotate in any single re-ratification cycle
> - This ensures at least 60% council continuity across sunset cycles
> - Rotation decisions must disclose any conflicts of interest before re-ratification
>
> **Challenge Authority**:
> - Any council member or the founder may challenge a council member's qualification before the re-ratification deadline
> - Challenges must be submitted in writing to the founder with evidence
> - The founder decides on challenges within 14 days; decision is final and binding
> - Challenged members may submit rebuttal evidence within 7 days
>
> **Sunset Cycle Tracking**:
> - Cycle 1: Effective date → 12 months later (deadline: [Date + 12 months])
> - Cycle 2: 12 months → 24 months later (deadline: [Date + 24 months])
> - Cycle 3: 24 months → 36 months later (deadline: [Date + 36 months])
> - Each cycle follows the same re-ratification process
> - A council member may not serve more than 2 consecutive cycles (24 months total) without a mandatory 1-cycle break (12 months)
>
> **Founder Authority**:
> - The founder's re-ratification decision is **not** subject to council vote
> - The founder may overrule a challenge decision with a written explanation recorded in GitHub
> - The founder may dissolve the council at any time and reconstitute with new members
> - The founder must provide a written rationale for dissolution and reconstitution
>
> **Minimum Viability**:
> - The council must maintain a minimum of 3 of 5 seated members to exercise quorum (3-of-5 for parameter changes; 4-of-5 for emergency actions)
> - If fewer than 3 members are qualified and willing to serve, the founder must appoint interim members within 30 days
> - Interim members follow the same evidence qualification route and serve until the next re-ratification cycle

---

## 2. Evidence Bundle Requirements (Per Council Member)

Each council member must provide the following, updated at each re-ratification:

| Evidence | Format | Validity | Source |
|---|---|---|---|
| **vLEI Certificate** | GLEIF EGF v4.0 XML + PDF summary | Must be current (issued within last 12 months) | GLEIF / EGF |
| **Terra Registry Extract** | JSON snapshot of Identity/Parcel accounts | Must reflect current membership/interest | Terra explorer or indexer API |
| **DNSSEC-Anchored Domain** | TXT record + DNSKEY + RRSIG (published) | DNS records must be active and valid | Domain registrar / DNS provider |
| **Organization Validation** | Letter on letterhead + signature + date | Must be current (within last 6 months) | The organization itself |

**Evidence Bundle Package** (submitted to founder for re-ratification):
```
1. vLEI certificate (current)
2. Terra registry extract (current)
3. DNSSEC domain proof (current TXT/DNSKEY/RRSIG)
4. Organization validation letter (current)
5. CV/statement of continued contribution (optional but recommended)
```

---

## 3. Re-Ratification Deadline Calculation

| Cycle | Start Date | End Date (Deadline) | Duration |
|---|---|---|---|
| **Cycle 1** | [Ceremony effective date] | [Ceremony effective date + 12 months] | 12 months |
| **Cycle 2** | [Ceremony effective date + 12 months] | [Ceremony effective date + 24 months] | 12 months |
| **Cycle 3** | [Ceremony effective date + 24 months] | [Ceremony effective date + 36 months] | 12 months |

**Example**: If the ceremony effective date is **2027-03-15**:
- Cycle 1 deadline: **2028-03-15**
- Cycle 2 deadline: **2029-03-15**
- Cycle 3 deadline: **2030-03-15**

**Founder Action Required**: The founder must initiate re-ratification **no later than** the deadline date. A 30-day grace period is allowed for administrative processing, but the council powers lapse if re-ratification is not initiated by the deadline.

---

## 4. Conflict of Interest Disclosure

Before each re-ratification, each council member must disclose any of the following:

- Financial interest in Terra-related projects or tokens
- Direct or indirect employment by Terra-related entities
- Personal relationships with other council members that could influence decision-making
- Outside obligations that could conflict with council duties
- Any other matter the member believes could compromise impartiality

**Disclosure Format**: Written statement submitted to the founder within 7 days before the re-ratification deadline.

**If a conflict is identified**:
- The founder may recuse the member from that re-ratification cycle
- The member may submit rebuttal evidence within 7 days
- The founder decides within 14 days; decision is final and binding

---

## 5. Sunset Clause Activation (Ceremony Day)

The sunset clause is **automatically activated** on the ceremony effective date. No separate founder action is required to "turn it on" — it is part of the Phase 3 foundation.

**Founder action required**: To **initiate** the first re-ratification before the 12-month deadline.

**Founder action optional**: To amend the sunset clause text at any re-ratification cycle (requires founder written rationale and GitHub recording).

---

## 5. Founder Ratification

**I, the founder, hereby ratify the 12-month sunset clause** for the reward-governance council as described in this document. This clause is part of the Phase 3 founder ceremony (Sprint 065) and becomes effective on the ceremony execution date.

**Founder Signature**: ________________________  
**Date**: ________________________  

**Rationale**: The 12-month sunset clause ensures decentralization is not permanent, allows new organizations to qualify over time, and maintains accountability through regular re-ratification with fresh evidence bundles. This aligns with Q-019 (12-month sunset + rotation) and Q-003 (progressive decentralization) while providing sufficient stability for governance operations.

**Exit Criterion**: Founder ratification recorded in GitHub. The sunset clause is **FINALIZED** and automatically activated on the ceremony effective date.

---

**Document Version**: 0.1.0  
**Linked Sprint**: 065 — Phase 3 Founder Ceremony  
**Linked Artifacts**: AIRGAPPED_ENVIRONMENT_CONFIRMATION.md, PHASE3_FOUNDER_CEREMONY_SCHEDULE.md, Q-019, Q-003, ARCHITECTURAL_DECISIONS.md §8  
**Related Clauses**: None (this is the founding sunset clause for the council; future amendments follow the process above)  
**Effective**: Upon founder ratification and Phase 3 ceremony execution