# Terra Founding Team Charter

**Status:** PROPOSED (founder ratification required)  
**Vesting:** 4y/1y-cliff for all including founder (IP assignment to devco)  
**Governing entity:** Cameroon SAS/SARL devco (employs team, holds trademark)  
**IP assignment:** All IP assigned to devco; founder + team contributors sign assignment

---

## 1. Team Seats (5–7 total)

| Seat | Role | Primary Responsibility | Min Assurance Profile |
|---|---|---|---|
| **Protocol Lead** (you) | Protocol economics, RFC-014 sequencing, founder-facing | Protocol lead, economics design, grant pursuit | AP-2 (identity-document review) |
| **Protocol Engineer** | Rust/Anchor developer, `economy.rs` implementation | `task_economics.rs`, FeePolicy, treasury flows, RFC-014 P1-P2 wiring | AP-2 |
| **Backend/Infra** | Q-032 fixes, deployment, ops | `/health`, `osm_loaded`, S3 credentials, VRF oracle key, scheduler | AP-1 (WebAuthn/FIDO2) |
| **Frontend/Stranger-E2E** | Phantom connect, parcel registration, evidence upload, dispute UI | `terra-web` stranger flow, vitest tests, IDL sync | AP-1 |
| **Ops/Finance Lead** (adult, possibly diaspora) | OSC payouts, compliance, key management, monitor + scheduler | OSC Development Fund payouts, key splitting, 2nd admin for OSC, financial compliance | AP-1 |
| **Geo/3D** (when funded) | Spatial intelligence, 3D intelligence pipeline | `03-3d-spatial-intelligence`, mirror routing, geo-engine | AP-0/AP-1 |
| **QA/Security** (when funded) | CI hardening, cargo-audit/cargo-deny, threat modeling | `RISK_REGISTER.md`, vulnerability remediation, fuzz tests | AP-1 |

**Minimum viable team (5 seats):** Protocol Lead, Protocol Engineer, Backend/Infra, Frontend/Stranger-E2E, Ops/Finance Lead.

---

## 2. Vesting & Compensation

| Instrument | Source | Treasury | Vesting |
|---|---|---|---|
| **Guild compensation** | Protocol treasury (RFC-014 core guild) | On-chain protocol treasury | 4y/1y-cliff, work-weighted, vested, non-transferable |
| **Company salaries** | Commercial entity payroll | Company cap table | 4y/1y-cliff, market-rate, cash |
| **Equity (founders/investors)** | Company SAFE/shares | Company cap table | 4y/1y-cliff, vesting schedule separate from guild |
| **Recognition (donors/sponsors)** | OSC Development Fund / grants | OSC Development Fund | No vesting; recognition only |

**Key rules:**
- **4y/1y-cliff vesting for everyone** including the founder
- **IP assignment to devco** — all contributors sign IP assignment over to the devco
- **2-of-3 treasury approval** for any pay decision; no one approves their own pay
- **Guild share ≠ equity** — guild compensation is work-weighted, vested, non-transferable; equity is company cap table
- **Decisions in GitHub, not WhatsApp** — WhatsApp for coordination only
- **Conflicts disclosed** immediately when they arise

---

## 3. Governance Interaction Rules

| Rule | Description |
|---|---|
| **No self-approval** | No team member approves their own pay or guild allocation |
| **2-of-3 treasury approval** | Any pay decision requires 2-of-3 signatories (founder + ops/finance lead + protocol engineer) |
| **GitHub record** | All pay decisions, vesting changes, and guild allocations recorded in GitHub |
| **WhatsApp coordination only** | Day-to-day coordination on WhatsApp; all decisions must have GitHub record |
| **Conflict disclosure** | Any conflict of interest (e.g., team member also a grant applicant) must be disclosed before any pay decision |
| **Sunset review** | Vesting and compensation terms reviewed at 2y and 3y marks |

---

## 4. Entity & Trademark

| Asset | Holder | Arrangement |
|---|---|---|
| **Trademark** | Cameroon SAS/SARL devco | Holds Terra trademark; licensed to Terra Foundation (later) arm's-length |
| **Protocol domain** | Terra Foundation (future) | Stewards protocol name/trademark/RFC process; no equity |
| **Company cap table** | devco shareholders | Founder + investors; equity separate from protocol guild |
| **OSC Development Fund** | OSC fiscal host | Receives donations; donors get recognition; no equity rights |

**Arm's-length principle:** Foundation ↔ company: trademark license agreement + services agreement. No work double-billed between Fund + guild + payroll.

---

## 5. Exit Criteria (Founder Ratification)

The charter becomes binding when the founder ratifies it with all 5–7 seats filled and the following recorded in GitHub:
- [ ] All 5–7 team seats assigned and vesting started
- [ ] IP assignment documents signed by all contributors
- [ ] 2-of-3 treasury approval framework active
- [ ] GitHub decision log complete
- [ ] OSC fiscal host configured for donations
- [ ] Cameroon MINAT authorization obtained (if public appeals planned)