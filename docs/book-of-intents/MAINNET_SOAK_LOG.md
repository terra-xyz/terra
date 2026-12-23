# Terra Mainnet Soak Log — Q-006

**Status:** OPEN — soak clock running on pinned devnet baseline
**Founder ratification:** 2026-12-21 (Q-006 decision text in `OPEN_QUESTIONS.md` and `GOVERNANCE.md`)
**Soak start (UTC):** 2026-12-21
**Earliest 30-day close (UTC):** 2027-01-20 (30 full days; no program upgrade during window)
**Gate owner:** Founder (mainnet deployment remains founder-only until all Q-006 gates close)

This log exists because a soak against a drifting binary version is worthless. The
clock below runs only against the exact program IDs, ProgramData accounts, slots,
and executable `.so` SHA-256 hashes pinned in §1. Any program upgrade **stops the
clock**; the founder must re-pin and record whether a new 30-day window starts.

---

## 1. Pinned devnet baseline (2026-12-21)

| Program | Program ID | ProgramData account | Deployed slot | Deploy tx | Executable `.so` SHA-256 | Code baseline |
|---|---|---|---|---|---|---|
| `terra_registry` | `GaEDbktvpZ3qiqp4PmFgHwDSa6JsFfVjXFqNb2nTbage` | `5kQ8U55AmNJWiHmJyTqkgQ1unVoiSDCzxbVJ1iecFJFc` | `533679132` | `4Bs43i5os8UPokAPdPX9QTZYGJoEfSm753csXTnvNShGmhKFyiYRSJcEJW55etcRjTLJ13wDALDBEZ88C7vmvefA` | `c67c0cca76bb0f5d479bb9cfd38dbb62eaa66580649cb734c90ca072e89d82c6` | Sprint 087 claim evidence manifest/artifact baseline (`874965d` series) |
| `terra_identity` | `HyjpaHY9yQg1KneLZGjpLDQfP9WV4LUEbNZcb7C4Vo6p` | `FybWj67mJVdDdJv6FBiCY1aEMTMz17ZNjDxLDRmytpTx` | `534097876` | `dRX2brE9W2US2Gwf76PkeQZ1Xqt76pf6cdzhvJoMCASVyGDcGkXr2PrnXvJdH7ZxEeEDVxUsPCaK8TFJieJtsh2` | `9bea08f089c844f4ebe2838680443f1bb9839d0a6d7ad56fc4afcd27729d9bdf` | RFC-006 Rev. B scoped personhood/MHE baseline (`80101c7` / docs-only `566a182`) |

- **Verification:** both executable dumps were fetched from devnet on 2026-12-21
  (`solana program dump -u devnet …`) and their SHA-256 hashes match the table
  above; both ProgramData accounts are SBPFv3 (`e_flags = 3`) and both carry the
  same Squads vault upgrade authority (see §4).
- **Honest scope note:** the local tree is ahead of the pinned devnet binaries
  (`main` `849835e` plus the Q-037/Q-039/Q-006 work, migrations `0072`–`0079`).
  Those local changes are **not** part of this soak until deployed, re-pinned,
  and the clock is annotated/reset. Hosted Supabase remains at migration `0071`
  at soak open; do not claim hosted 0072–0079.
- **What is being soaked:** exactly the pinned devnet binaries above plus the
  hosted API/Pages environment already smoke-tested on 2026-12-15 (`14/14`), with
  the remaining Q-032 provisioning gaps recorded honestly (`osm_loaded:false`,
  `VRF_ORACLE_PUBKEY` unset, ephemeral Render storage, no always-on scheduler,
  paid store/VRF config still open).

---

## 2. Ratified mainnet gate checklist (money-free amendments)

Founder ratification (2026-12-21) accepts the default checklist with these four
amendments:

1. **Honest pinned soak clock.** ≥30-day soak on a pinned devnet commit/program
   IDs/ProgramData/executable SHA-256s, with a dated public log (this file).
   Upgrades stop the clock; re-pin before restarting.
2. **Real-clock RFC-005 dry-run inside the soak.** Schedule the slashing/appeal
   and unbonding dry-run early so the 7-day RFC-005 unbonding clock completes
   inside the 30 days. Reconfirm RFC-005 parameters: **10% first-offense slash
   (`1000 bps`)**, **100% repeat-offense slash (`10000 bps`)**, **7-day
   unbonding (`604800 s`)**, 7-day appeal window, no delegation.
3. **Upgrade authority = Squads multisig + timelock now.** 2-of-3
   founder-controlled keys today, migrating to the Q-003 3-of-5 sunset council
   when that slate exists; no unilateral admin freeze (REQ-031). Published in §4.
4. **Money-free gates.** External audit stays **advisory only**, post-code-
   complete and post-grant — never a coding or mainnet gate. "Bug bounty live"
   means the published disclosure program (`security.txt` + `SECURITY.md`), with
   funded rewards deferred to grant income. Capped-value beta caps are explicit
   protocol parameters in §3. Production ZK ceremony (Q-009) is a tracked
   pre-privacy-claims item, not a blocker for a capped-value beta that makes no
   privacy claims.

All BPF suites green in CI (including `--test security`), invariant/fuzz checks,
incident-response runbook, economic-parameter/legal-disclaimer review, and
decentralization milestones remain on the default checklist.

---

## 3. Capped-value beta parameters (ratified defaults)

No protocol token, no passive yield, no fractional-investment/securities product
(Q-005 hard gates remain live). The beta is capped by explicit parameters; lowering
them is always allowed, raising them requires a recorded founder decision:

| Parameter | Ratified value | Enforcement intent |
|---|---|---|
| `BETA_MAX_ESCROW_PER_JOB_LAMPORTS` | `10_000_000_000` (10 SOL) | Per-job/per-escrow value ceiling |
| `BETA_MAX_AGGREGATE_ESCROW_LAMPORTS` | `100_000_000_000` (100 SOL) | Aggregate beta escrow exposure ceiling |
| `BETA_MAX_TASK_BOUNTY_LAMPORTS` | `1_000_000_000` (1 SOL) | Per-task bounty ceiling |
| `BETA_MAX_VALIDATOR_STAKE_LAMPORTS` | `10_000_000_000` (10 SOL) | Per-validator stake ceiling in beta |
| `BETA_PRIVACY_CLAIMS` | `false` | No privacy claims until Q-009 production ceremony + VK pin |
| `BETA_TOKEN` | `none` | Q-005 gate: no token/securities issuance |

---

## 4. Upgrade authority handoff (published 2026-12-21)

Squads v4 program on devnet: `SQDS4ep65T869zMMBKyuUq6aD6EgTu8psMjkvj52pCf`

| Field | Value |
|---|---|
| Multisig PDA | `5ZpFgGu4xCnQVvjFSWfWzauXfcXqiCvurNUrCcyBnj1y` |
| Vault PDA (index 0, upgrade authority) | `A8N9N3z8yBdd8cqGD9enJBZjXjPcT8CEYUrtcWFzUNt1` |
| Threshold / timelock | **2-of-3**, **`259200` s (72 h)** |
| Config authority | `null` (autonomous: config changes also go through multisig) |
| Members (pubkeys only) | `AK3LmJmQijTJbsqj1PGt1hfXtdHirhNZybhPrYeRPvs3` (deployer), `8L6Ki3ceYtaRBsKYC1N4nv2eQ1a7FqtDm6LzFnqBDnwr`, `5EoZzv9gEt9NMKERgyAALNJ1JQ1iRuRAqnJsrLEV4uXa` |
| Multisig creation tx | `5bWvWx7Pwtuzy528axpx9gQ3dZxGXJiGRGBKDamGk51KMmUyCtTc2yeTEvEvtBsqVpVS6QoGsVU2kVTg2ogTRdw2` |
| `terra_identity` authority transfer tx | `2ndCiYN1dDLtUX9Wcdr9uMwpxDvHX3bVYBX8xjGfDMnm5XqL2qr4mvcHwJKM4UsicTPw7JJp3peRKftyEptK6DZN` (slot `535564028`, 2026-12-21T16:33:30Z) |
| `terra_registry` authority transfer tx | `3Smq47Sxq5po1mk1j1JvJqnKww6gB5muBFc9FYFaNB7BeEH8vDkKir1N1XhqGuGFSbSpgAzX5FLYgkshkGocWkhm` (slot `535564028`, 2026-12-21T16:33:30Z) |

- **Verification:** `solana program show <id> --url devnet` reports
  `Authority: A8N9N3z8yBdd8cqGD9enJBZjXjPcT8CEYUrtcWFzUNt1` for both programs.
- **Key custody:** the two additional member keypairs and the multisig create key
  are stored locally in `terra-core/deploy-backup/squads-*.json` (gitignored,
  mode `0600`). Only public keys are recorded here; secrets are never committed.
- **Handoff plan:** 2-of-3 founder keys now; migrate to the Q-003 3-of-5 sunset
  council when the slate exists. This also satisfies Q-032's no-single-key
  authority requirement (funding split across authority keys still tracked).

---

## 5. Scheduled real-clock RFC-005 slashing / unbonding dry-run

Schedule begins **day 1 of the soak** so the 7-day unbonding and 7-day appeal
window both complete inside the 30-day window. Evidence transcript will be linked
here as each row completes (do not mark passed before execution).

| Date (UTC) | Soak day | Action | Expected result | Status |
|---|---|---|---|---|
| 2026-12-22 | Day 1 | Create/confirm a devnet stake-pool test context; Track A: `deposit_stake` 1 SOL then `initiate_unbonding`; Track B: `deposit_stake` 2 SOL | Track A enters `unbonding_amount` with `unbonding_starts_at`; immediate `withdraw_stake` rejected (7-day clock not elapsed) | **BLOCKED / PARTIAL** — stake pool `DmPPf774m3VU9KNw1FqTFDwnDpn3oTsNZgnJgvf52tNc` created 2026-12-23 tx `KXWnkHpCNSjvoJPbQWdY9XQstMhPi4P3DNcbpRFP9XcTEP4ksoXtfKg7qrz65Xx29rHfejhSDM8DuiQd5TNE2wP`. Deposit/unbonding NOT executed: pinned registry has 4 peer-consensus validators and none of their signing keypairs are available; `deposit_stake` requires a registry validator signer. |
| 2026-12-23 | Day 2 | Track B: file `report_equivocation` / `report_validator_offense`, then `verify_and_slash` | First offense slashes **10% (`1000 bps`)**; `slash_history` increments; status records the offense | **BLOCKED + SPEC DISCREPANCY** — no Track B stake exists so a report cannot be filed. Also on-chain `verify_and_slash` enforces a 24 h `REVIEW_PERIOD_SECS` after filing (same-day verify reverts `SettlementNotYetEffective`), and the pinned program's `compute_pattern_slash_bps` first-offense tier is **5% (`500 bps`)**, not the ratified 10%/100% (`FIRST_OFFENSE_SLASH_BPS`/`REPEAT_OFFENSE_SLASH_BPS` constants are unused). Founder decision/upgrade required before mainnet. |
| 2026-12-23 | Day 2 | Track B: call `dispute_slashing` on the first-offense report | Status becomes `APPEALED`; appeal deadline is 7 days later (2026-12-30); no premature final dismissal | **BLOCKED** — no pending report exists (see above). |
| 2026-12-24 | Day 3 | Track B second-offense path: file/verify a repeat offense on remaining stake | Repeat offense slashes **100% (`10000 bps`)** of remaining stake; capped remaining balance cannot go negative | SCHEDULED |
| 2026-12-29 | Day 8 | Track A: `withdraw_stake` after 7 real-clock days | Succeeds only after `unbonding_starts_at + 604800 s`; stake returns to validator and account closes | SCHEDULED |
| 2026-12-30 | Day 9 | Track B: resolve/dismiss appeal window after 7 days; record transcript | 7-day appeal window enforced against real clock; 10%/100% tiers and 7-day unbonding reconfirmed for Q-006 | SCHEDULED |
| 2027-01-20 | Day 30 | End-of-soak audit: verify pinned hashes unchanged, CI green, no unrecorded upgrades, all rows above complete | Soak gate may close; founder alone decides mainnet launch | SCHEDULED |

---

## 6. Dated soak log

| Date (UTC) | Day | Entry | Evidence |
|---|---|---|---|
| 2026-12-21 | Day 0 | Q-006 ratified with four amendments; pinned baseline published; 30-day soak clock opened; Squads v4 2-of-3 multisig (72 h timelock) created and both program upgrade authorities transferred to vault `A8N9N3z8yBdd8cqGD9enJBZjXjPcT8CEYUrtcWFzUNt1`; dry-run schedule opened. Decision code committed `cd781d6`, parallel-safe API test/docs sync `ee2c3d0`; CI run `50902735651` success all six jobs; Pages run `50900405095` success for `cd781d6`, live HTML serves `assets/index-CN52gun5.js`. Note: new local Q-037/Q-039 code is **not** deployed to devnet/hosted, so the pinned soak baseline above is unchanged; any future upgrade requires Squads execution + re-pin/restart. | This file §1–§5; tx signatures above; GitHub CI/Pages runs |
| 2026-12-23 | Day 2 | Hosted Supabase verified 80/80 migrations (max `0080`); Filebase bucket `terra-evidence` provisioned (S3 canary + IPFS CID gateway fetch PASS); Vercel production deployed public evidence upload `/api/evidence-upload` (live CID `QmRNCUsVjDBAgHqSmcX628Lxqgm41FeSgABD3nmjuK5W1L` SHA-256 matched); devnet claims E2E PASS with public IPFS evidence (`y97veQzS…` VERIFIED 2/2, browser hash re-check matches); CI run `51214931965` success for `8b3262c`. Hosted Render API process still older 2026-12-15 code — env update (`S3_*`, `IPFS_GATEWAY_URL`, `VRF_ORACLE_PUBKEY=8A35gWFeiMiyhZMzCRKYAdBoJybti8GpBvhdurzUPt5F`, `TERRA_ENV=production`) + redeploy needs Render dashboard/API token. **Dry-run rows Day 1/Day 2 remain NOT executed** (blocked: pinned `validator_registry` has 4 peer-consensus validators whose signing keypairs are not in the repo; `deposit_stake` requires validator signer; on-chain `verify_and_slash` requires 24 h review period; pinned slash pattern tiers are 5%/20%/35%/60%/100%, not the ratified 10%/100% — founder decision/upgrade required). | Live Vercel, Supabase `_sqlx_migrations`, `scripts/claims-e2e.sh` output, Filebase probe |

Add one dated row per day (or per material event): RPC/health check, CI status,
mirror/indexer discrepancy check, and any upgrade notice. An unrecorded upgrade
invalidates the soak window until re-pinned.

---

## 7. Pre-privacy-claims tracking — Q-009

The production ZK ceremony is **not** a blocker for a capped-value beta that makes
no privacy claims, but it remains a tracked **pre-privacy-claims** requirement:

- Required before any production-privacy claim: arkworks Groth16 MPC ceremony
  over `MembershipCircuit` with published transcript + drand beacon, **or** a
  constraint-equivalent circom port plus R1CS equivalence test; then pin
  `SHA-256(VK frame)` with `update_verification_key_hash` and publish the VK.
- `zk-ceremony.sh` refuses to run until the circuit port/equivalence prerequisite
  is satisfied; the dev single-party setup is forgeable and must never back a
  privacy claim.
- Until closed: beta is public-claims/non-privacy only (`BETA_PRIVACY_CLAIMS =
  false`), and `TERRA_ZK_MODE=disabled` remains the hosted default.

---

## 8. Related decision records

- `docs/book-of-intents/GOVERNANCE.md` §4 — ratified mainnet gates.
- `docs/book-of-intents/OPEN_QUESTIONS.md` — Q-006, Q-009, Q-037, Q-039.
- `docs/rfc-005-validator-staking-slashing-protocol.md` — governance reconfirm.
- `docs/book-of-intents/ARCHITECTURAL_DECISIONS.md` ADR-030 — Q-037 custody classes.
