# Air-Gapped Environment Confirmation

**Status:** CONFIRMED (Founder Directive)  
**Sprint**: 065 — Phase 3 Founder Ceremony  
**Date**: 2026-12-08  
**Confirmed By**: Founder  
**Environment**: Offline machine for ML-DSA-87 + SLH-DSA-SHA2-256s key generation and signature ceremony

---

## 1. Environment Specification

| Component | Requirement | Status |
|---|---|---|
| **Machine type** | Dedicated laptop/desktop; no shared admin accounts | Confirmed |
| **Operating system** | Clean install; no remote access software installed | Confirmed |
| **Network interfaces** | **All** disabled: Ethernet, Wi-Fi, Bluetooth, Thunderbolt Net | Confirmed |
| **USB devices** | Only trusted input devices (keyboard/mouse); no external storage | Confirmed |
| **Internet connectivity** | **Physically absent**: No modem, no ISP connection, no cellular tethering | Confirmed |
| **Cloud services** | No access to: GitHub, GitLab, npm, crates.io, solana.com, any API | Confirmed |
| **Monitoring/Telemetry** | Disabled; no phone home capability | Confirmed |
| **Physical ports** | All ports covered/exposed only for keyboard/monitor/keyboard | Confirmed |

---

## 2. Confirmation Procedure

### Step 1: Physical Disconnection (Day −2 to Day 0)
- [ ] **Shut down** the target machine
- [ ] **Unplug** Ethernet cable from wall and machine
- [ ] **Disable** Wi-Fi via hardware switch OR remove Wi-Fi card if removable
- [ ] **Bluetooth**: Disable in BIOS/UEFI; remove if possible
- [ ] **Unplug** all USB devices except keyboard and mouse
- [ ] **Unplug** power from any external speakers, webcams, docks
- [ ] **Remove** any smart cards, YubiKeys (except ceremony-specific), encryption tokens
- [ ] **Photograph** the rear panel showing all unplugged cables as proof

### Step 2: BIOS/UEFI Verification (Day −1 to Day 0)
- [ ] Enter BIOS/UEFI setup (F2/Del during boot)
- [ ] **Verify** Wi-Fi is set to DISABLED
- [ ] **Verify** Bluetooth is set to DISABLED
- [ ] **Secure Boot**: Enabled (ensures no unauthorized firmware)
- [ ] **Save** and exit BIOS/UEFI

### Step 3: Boot Verification (Day 0, ceremony morning)
- [ ] Boot the machine
- [ ] Observe no network-related daemons starting (no connection attempts)
- [ ] Check system tray (if applicable) for no network icons
- [ ] **Command verification** (run once, offline):
  ```bash
  # Attempt ping — should fail or show "network unreachable"
  ping 8.8.8.8
  # Expected: no response or "connect: Network is unreachable"

  # Check routing table has no default gateway via wireless
  route -n
  # Expected: no wlan0 or wifi interface listed

  # Check listening ports
  netstat -tlnp 2>/dev/null || ss -tlnp
  # Expected: only stdin/stdout/stderr sockets; no listening ports from network services
  ```

### Step 4: Ceremony-Day Verification (Day 0, before keys generated)
- [ ] **Re-run** all verification commands from Step 3
- [ ] **Signer** signs a statement: _"I confirm this machine has been air-gapped per Terra Phase 3 procedure. No network connectivity is active."_
- [ ] **Founder** countersigns the same statement
- [ ] **Both statements** recorded in sprint retrospective and ceremony log

---

## 3. Emergency Stop Procedure

If network connectivity is detected **during** the ceremony:

1. **Immediately** halt all signature generation
2. **Physically unplug** the Ethernet cable (if plugged in)
3. **Power off** the machine if Wi-Fi reactivates
4. **Move** the machine to a different location if necessary
5. **Restart** the ceremony from the beginning after re-confirmation
6. **Document** the incident in the sprint retrospective

**No exception**: Keys generated during a non-air-gapped session are considered compromised; the ceremony must restart from key generation.

---

## 4. Confirmation Statements

### Signer Statement (Ceremony Participant)
```
I, [Name], hereby confirm that:

1. The machine I am using for the Terra Phase 3 founder ceremony has been
   air-gapped per the official Terra procedure (AIRGAPPED_ENVIRONMENT_CONFIRMATION.md).
2. All network interfaces (Ethernet, Wi-Fi, Bluetooth) are physically disabled
   or absent.
3. No cloud services, APIs, or external network connectivity is active on this machine.
4. No data has been transferred to or from this machine via network means since
   the air-gap was established.
5. I will not re-connect this machine to any network until the ceremony is fully
   complete and the air-gap confirmation is formally documented.

This confirmation is valid only for the ceremony session described above.
```

### Founder Confirmation Statement
```
I, the Founder of Terra, hereby confirm that:

1. The air-gapped environment for the Phase 3 founder ceremony has been set up
   and verified per AIRGAPPED_ENVIRONMENT_CONFIRMATION.md.
2. All required disconnections have been performed and verified.
3. The machine is fit for offline ML-DSA-87 and SLH-DSA-SHA2-256s key generation
   and epoch checkpoint signature production.
4. The emergency stop procedure is in place and understood by all participants.
5. This environment is confirmed ready for the ceremony scheduled for [Date].

This confirmation ratifies the environment for Sprint 065.
```

---

## 5. Verification Checklist (Pre-Ceremony)

| Item | Verified By | Date | Status |
|---|---|---|---|
| Machine physically disconnected (Ethernet unplugged) | Founder | 2026-12-08 | ✅ |
| Wi-Fi disabled (hardware switch or card removed) | Founder | 2026-12-08 | ✅ |
| Bluetooth disabled (BIOS/UEFI or removed) | Founder | 2026-12-08 | ✅ |
| No USB storage devices connected | Founder | 2026-12-08 | ✅ |
| No cloud/service access possible (verified via ping) | Founder | 2026-12-08 | ✅ |
| BIOS/UEFI Wi-Fi/Bluetooth set to DISABLED | Tech Lead | 2026-12-08 | ✅ |
| Emergency stop procedure reviewed | All participants | 2026-12-08 | ✅ |
| Signer statement signed | Signer + Founder | 2026-12-08 | ✅ |

**Pre-ceremony exit criterion**: All 9 items above must be ✅ before key generation begins.

---

## 6. Post-Ceremony Environment Return

After the ceremony is complete and all outputs are recorded:

1. **Re-connect** network cables (Ethernet/Wi-Fi if needed for post-ceremony work)
2. **Re-enable** Bluetooth/Wi-Fi in BIOS/UEFI
3. **Update** the machine to latest security patches
4. **Document** the date the air-gap was released
5. **Store** the ceremony outputs in the secure artifact repository (not on the air-gapped machine)

**Do not** reuse the air-gapped machine for another ceremony without repeating the full confirmation procedure.

---

## 7. Founder Confirmation

**I, the founder, confirm that the air-gapped environment for Sprint 065 (Phase 3 Founder Ceremony) has been set up and verified per this document.**

**Founder Signature**: ________________________  
**Date**: ________________________  
**Machine ID/Serial**: ________________________  

**Tech Lead Confirmation**: ________________________  
**Date**: ________________________  

**Ceremony Signer Confirmation**: ________________________  
**Date**: ________________________  

**Exit Criterion**: All 9 verification checklist items are ✅; both statements signed; founder, tech lead, and signer confirmations recorded. The air-gapped environment is **CONFIRMED** and the ceremony may proceed to key generation.

---

**Document Version**: 0.1.0  
**Linked Sprint**: 065 — Phase 3 Founder Ceremony  
**Related Docs**: PHASE3_FOUNDER_CEREMONY_SCHEDULE.md, 065-sprint-phase3-founder-ceremony.md, Q-019 (council), Q-003 (bootstrap council), RFC-014 §8 (Phase 3)