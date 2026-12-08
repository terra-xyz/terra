# Sprint 064 — PQ migration & IDL plan (cheap transactions, mainnet-ready)

**Date:** 2026-12-08 · **Status:** `4 – SPECIFIED ONLY` for the runtime plan.
Phase 1 storage schema (`api/migrations/0062_signed_manifests_pq.sql`) is
present but **no application code reads or writes it**. **Blocked on founder
ratification of ADR-030** before any verifier is wired or any program/IDL
change lands. · **Related:** ADR-030, Q-036, R-049, R-050, R-051,
[CRYPTO_SUPPLY_CHAIN_REVIEW.md](../CRYPTO_SUPPLY_CHAIN_REVIEW.md).

## Goal

Make Terra **quantum-ready** for the records that must survive generations,
while keeping **transactions cheap** and the protocol **mainnet-ready**. The
constraint that shapes everything: *post-quantum signatures are far larger than
a Solana transaction, and on-chain PQ verification is not economically viable.*
So the chain stores **commitments**, and full keys/signatures live off-chain
where they are verified.

## 1. What is already done (evidence)

| Piece | Location | State |
| --- | --- | --- |
| Verify-only PQ traits + registry + policy floor | `crates/terra-crypto/src/{signature,kem,algorithm,keyset,envelope}.rs` | implemented, tested |
| ML-DSA-44/65/87 verifiers, ML-KEM-768 KEM, SLH-DSA-256s verifier | `crates/terra-crypto/src/suites.rs` | implemented, NIST ACVP KATs |
| ML-DSA/ML-KEM KATs | `crates/terra-crypto/tests/nist_acvp.rs` | 5 tests |
| SLH-DSA-SHA2-256s KAT | `crates/terra-crypto/tests/nist_acvp_slhdsa.rs` | 1 test |
| Supply-chain review | `docs/book-of-intents/CRYPTO_SUPPLY_CHAIN_REVIEW.md` | complete, conditional verdict |

Gates: `cargo test -p terra-crypto` **33 passed**; clippy `-D warnings` clean;
`cargo fmt --all -- --check` clean.

## 2. The cost reality (measured 2026-12-08)

### 2.1 Signature/key sizes vs a Solana transaction

Solana's packet limit is **1,232 bytes** (`solana-packet 3.0.0`:
`PACKET_DATA_SIZE = 1280 - 40 - 8`). Encoded sizes from the pinned crates:

| Algorithm | Public key | Signature | Fits one tx (≤1,232 B)? |
| --- | --- | --- | --- |
| ML-DSA-44 | 1,312 B | 2,420 B | **no** |
| ML-DSA-65 | 1,952 B | 3,309 B | **no** |
| ML-DSA-87 | 2,592 B | 4,627 B | **no** |
| SLH-DSA-SHA2-256s | 64 B | 29,792 B | **no** |
| ML-KEM-768 (ek / ct) | 1,184 B | 1,088 B | ciphertext alone, not with keys |

Even the smallest ML-DSA signature is ~2× a whole transaction, and SLH-DSA is
~24×. Splitting a signature over several transactions would cost multiple
signatures, fees and round-trips, and on-chain verification compute would
dominate the budget. **Conclusion: no FIPS 204/205 signature is verified
on-chain in the mainnet design.**

> Correction: ADR-030's alternatives section said "4,096-byte transaction".
> The actual packet limit is 1,232 bytes; this plan supersedes that sentence.

### 2.2 Rent (mainnet-beta, `solana rent --url mainnet-beta`, CLI 3.1.14)

Mainnet rent-exempt is **5,080 lamports/byte** (`0.00000508 SOL`); devnet is
2,575 lamports/byte. Account sizes are struct bytes + 8-byte Anchor
discriminator + 128-byte account overhead.

| Change | Bytes added | Rent delta | At $200/SOL |
| --- | --- | --- | --- |
| `Identity.pq_keyset_root` (32) + `pq_keyset_epoch` (8) | +40 | **0.000203 SOL** | ~$0.04 |
| Append 33 B to an evidence manifest | +33 | **0.000168 SOL** | ~$0.03 |
| *Alternative:* sibling PDA for the 40-B keyset | new account | 0.000894 SOL | ~$0.18 (4.4×) |
| *Alternative:* sibling PDA for a 33-B anchor | new account | 0.000859 SOL | ~$0.17 (5.1×) |

Appending fields is ~4–5× cheaper than a sibling PDA because the 128-byte
account overhead is paid once. But appending is a **layout change**: old
accounts must be reallocated before the new code reads them. Terra is
pre-mainnet, so the right move is to ship the final layout at mainnet and use a
guarded migration for any devnet accounts worth keeping. If mainnet were
already live, use a sibling PDA or a versioned account instead.

### 2.3 Verification cost off-chain (release build, this machine)

| Operation | Time |
| --- | --- |
| ML-DSA-65 verify | ~283 µs |
| SLH-DSA-SHA2-256s verify | ~2.85 ms |
| ML-KEM-768 decapsulate | ~237 µs |

Off-chain verification is cheap for the API; on-chain it is not.

## 3. Architecture: commitment on-chain, signature off-chain

```
publisher (off-chain key custody)
  │  signs canonical payload with ML-DSA-65 (ordinary) or
  │  ML-DSA-87 + SLH-DSA-256s (root of trust)
  ▼
terra.manifest.pq.v2 envelope  ──►  Postgres signed_manifests_pq
  { algorithm, keyset_epoch,          (full envelope, verified_at)
    keyset_root, content_address,
    payload_digest, pubkey, sig }     API verifies with terra-crypto
  │
  │  keyset_root + epoch are committed on-chain
  ▼
Identity PDA (terra_identity)
  pq_keyset_root: [u8;32]   ← SHA3-256 Merkle root over (scheme, pubkey)
  pq_keyset_epoch: u64      ← monotonic rotation counter
```

- **On-chain:** 40 bytes per identity; no PQ signature, no PQ verify, no key
  blob. This is what keeps transactions cheap.
- **Off-chain:** full public keys, signatures, rotation history in the v2
  envelope and Postgres. The API verifies with `terra-crypto`.
- **Why this is honest:** the chain pins *which* keyset was valid at *which*
  epoch. A later quantum break cannot retroactively forge a signature that
  matches the committed root and epoch. It does **not** make the classical
  owner key quantum-safe on-chain (see §7 residual risk).

### 3.1 Two different "manifest" surfaces (important clarification)

ADR-030's wording mixed these; the plan keeps them separate:

1. **World-representation signed manifest** (`terra.manifest/v1` →
   `terra.manifest.pq.v2`, `geo-engine/src/manifest.rs`, stored by the API in
   `signed_manifests`, migration 0044). This is the v2 envelope target.
2. **On-chain `EvidenceManifest`** (`terra_registry/src/evidence_manifest.rs`,
   RFC-012 Phase 5, task-bound artifact provenance with `root_hash`). This is a
   different account and is **not** changed by Phase 1/2. If task-bound
   evidence later needs an on-chain PQ anchor, add a sibling PDA or a
   pre-mainnet append with its own ADR.

## 4. Phased migration

### Phase 0 — primitives (done)

`terra-crypto` adapters + NIST ACVP KATs. No wiring. Evidence above.

### Phase 1 — off-chain v2 envelopes (after ADR-030 ratification)

Deliverables:

1. **Storage (present, unused):** `api/migrations/0062_signed_manifests_pq.sql`
   creates `signed_manifests_pq`, keyed by `(content_address, keyset_root)`,
   with the full envelope, `algorithm_id`, `keyset_epoch`, `payload_digest`,
   `publisher_public_key`, `signature` and a nullable `verified_at`. v1
   `signed_manifests` is untouched (coexistence, ADR-030 §6).
2. **Verification helper:** a small API function that:
   - parses the `terra.manifest.pq.v2` wire envelope;
   - recomputes the SHA-256 content address and SHA3-384 payload digest from
     the **same canonical payload bytes** as v1 (`ManifestPayload::to_bytes()`);
   - runs `ManifestEnvelopeV2::verify(payload, verifier, NATIVE_PQ_FIRST)`;
   - fetches the on-chain `Identity.pq_keyset_root/epoch` and requires
     `envelope.keyset_root == identity.pq_keyset_root` and
     `envelope.keyset_epoch == identity.pq_keyset_epoch`;
   - **binds the public key to the root** (see §4.1 — the current envelope
     does not do this);
   - stores only if every check passes, setting `verified_at`.
3. **Routes:** `POST /manifests/signed/pq` (verify-and-store) and
   `GET /manifests/signed/pq/{address}` (re-verify before returning), mirroring
   the v1 handlers in `api/src/routes/manifests.rs`.
4. **Tests:** valid round-trip, tampered payload, tampered signature, wrong
   algorithm, below-floor algorithm, epoch mismatch, root mismatch, unknown
   publisher. No network at test time; reuse the KAT-style fixtures.

Cost: **0 lamports** (Postgres only). This is the fastest way to make
world-representation manifests PQ-verifiable without touching the chain.

#### 4.1 Gap to close first: bind the public key to the keyset root

`ManifestEnvelopeV2::verify` checks the signature with
`publisher_public_key`, but it does **not** prove that key is a leaf of
`keyset_root`. Without a binding, an attacker can present any key + any root.
Close it one of two ways:

- **Single-key publishers (ordinary):** define `keyset_root =
  keyset_leaf(algorithm, public_key)` using `pq_keyset_root(&[entry])`. The API
  recomputes the leaf and compares. Zero new fields.
- **Multi-scheme root keys (Option B):** the envelope carries the full sorted
  keyset (or a Merkle `keyset_proof`); the API recomputes `pq_keyset_root` and
  compares. Add a `keyset_proof` field only if the full keyset is too large.

Add this check to the API verifier **and** a `terra-crypto` unit test before
Phase 1 is considered complete.

### Phase 2 — on-chain Identity commitment + IDL (after ratification)

This is the only on-chain change required for quantum-readiness. It is a
**program state migration** and must be rehearsed on devnet.

**2.1 `terra_identity/src/state.rs` — append two fields (end of struct):**

```rust
#[account]
#[derive(InitSpace)]
pub struct Identity {
    pub identity_hash: [u8; 32],
    pub owner: Pubkey,
    pub recovery: Pubkey,
    pub parcel_count: u16,
    pub created_at: i64,
    pub updated_at: i64,
    pub pending_revocation: bool,
    pub pending_new_owner: Pubkey,
    pub revoke_after: i64,
    // --- PQ keyset commitment (ADR-030) ---
    /// SHA3-256 Merkle root over sorted (algorithm_id, public_key) leaves.
    pub pq_keyset_root: [u8; 32],
    /// Monotonic rotation counter; 0 = unbound.
    pub pq_keyset_epoch: u64,
}
```

`bind_identity` initializes `pq_keyset_root = [0; 32]` and
`pq_keyset_epoch = 0`; a later `request_pq_rotation` commits epoch 1.

**2.2 New instructions (timelock protects against a compromised classical key):**

| Instruction | Signer | Effect |
| --- | --- | --- |
| `request_pq_rotation(new_root, new_epoch)` | `owner` | creates `PqRotation` PDA `["pq_rotation", identity]` with `effective_at = now + PQ_ROTATION_DELAY` (suggest 72 h); requires `new_epoch == identity.pq_keyset_epoch + 1` and a non-zero root |
| `cancel_pq_rotation` | `owner` or `recovery` | closes the PDA, refunds rent |
| `apply_pq_rotation` | anyone (after `effective_at`) | writes `new_root/new_epoch` to `Identity`, closes the PDA |

`PqRotation` is a **temporary** PDA, so the steady-state cost is only the
+40 B on `Identity`; rent for the rotation account is refunded on
apply/cancel. Events (`PqRotationRequested/Applied/Cancelled`) let off-chain
monitors alert on suspicious rotations.

**2.3 Migration for existing accounts:**

Because the struct grows, old accounts are 163 B and will not deserialize as
203 B. Provide an admin-only `migrate_identity_pq` that
`realloc(203, false)` + zero-initializes the appended 40 B + tops up rent.
Order: upgrade program with the migration instruction, run it over all
identities, then enable the new read paths. On devnet, resetting state is
acceptable; the instruction is for accounts worth preserving.

**2.4 IDL and downstream regeneration (exact steps):**

```bash
cd terra-core
make idl                                   # regenerates idl/terra_registry.json + idl/terra_identity.json
cp idl/terra_identity.json ../terra-web/src/idl/terra_identity.json
cp idl/terra_registry.json ../terra-web/src/idl/terra_registry.json
# regenerate terra-web/src/idl/terraIdentity.ts / terraRegistry.ts with the
# generator that produced the committed files (none is checked in today — F8)
python3 scripts/generate-indexer-decoders.py          # registry accounts (unchanged in Phase 2)
python3 scripts/generate-indexer-decoders.py --check  # CI pin
```

IDL delta for `Identity`:

```json
{ "name": "pq_keyset_root",  "type": { "array": ["u8", 32] } },
{ "name": "pq_keyset_epoch", "type": "u64" }
```

plus the three new instructions and the `PqRotation` account. The checked-in
counts (currently 180 instructions / 83 accounts for `terra_registry`) change
only for `terra_registry` if the evidence manifest is also changed; Phase 2
touches `terra_identity` only, so `terra_registry` counts stay put.

**2.5 API mirror (Postgres):**

```sql
ALTER TABLE identities
    ADD COLUMN IF NOT EXISTS pq_keyset_root  TEXT NOT NULL DEFAULT '',
    ADD COLUMN IF NOT EXISTS pq_keyset_epoch BIGINT NOT NULL DEFAULT 0;
```

Extend `POST /identities` and `GET /identities/{wallet}` in
`api/src/routes/identities.rs` to carry the two fields, and add a
`POST /identities/{wallet}/pq-rotation` route that mirrors the on-chain
request. The on-chain account remains the source of truth.

Cost: **+0.000203 SOL per identity**, one-time; no per-transaction increase
for users who never rotate.

### Phase 3 — root-of-trust dual signatures (Option B)

- `WorldRegistry` admin and `ValidatorRegistry` bootstrap admin publish epoch
  checkpoints signed by **both** ML-DSA-87 and SLH-DSA-SHA2-256s.
- The checkpoint envelope carries both signatures; the API/validators verify
  both before any root action. This is the only Option B use.
- Founder-run ceremony, recorded as its own sprint + ADR amendment. SLH-DSA
  signing is publisher-side and intentionally not implemented in `terra-crypto`.

### Phase 4 — confidentiality track (R-049, time-critical)

- Vault and private-evidence ciphertext: `X25519MLKEM768` → HKDF → AES-256-GCM-SIV,
  registered on `VaultRecord.algorithm_id` (already present in
  `terra_registry/src/vault.rs`).
- Enable the `zeroize` feature on `ml-kem`/`module-lattice` before the API
  holds any decapsulation key (review finding F5).
- PQ TLS at the API/storage edge.
- This is the genuinely irreversible item: ciphertext captured today under a
  classical exchange cannot be repaired later.

## 5. Mainnet-readiness checklist

- [ ] ADR-030 ratified → status `Accepted`; Q-036 closed or re-scoped.
- [ ] Independent audit of the three crates (review F1) attached to the
      security report; `SECURITY.md` updated.
- [ ] CI: `cargo audit` + `cargo deny` + pinned toolchain + SBOM (review
      F2/F6/F7); `cargo test -p terra-crypto --locked` in CI.
- [ ] Hash-stack consolidation `sha2 0.11` / `sha3 0.12` (review F3);
      KATs re-run.
- [ ] Phase 1 routes live, with the keyset binding check (§4.1) and tests.
- [ ] Phase 2 program upgrade rehearsed on devnet: `migrate_identity_pq`
      over all accounts, `make idl`, web IDL/TS synced, decoder `--check`
      green, indexer mirrors the new fields.
- [ ] Gas/rent regression: an identity bind and a manifest publish stay within
      the published budget (+0.000203 / +0.000168 SOL).
- [ ] Rotation drill: request → wait → apply; request → cancel; suspicious
      rotation monitored.
- [ ] Founder ratifies the root-of-trust ceremony (Phase 3) and the
      confidentiality rollout (Phase 4).

## 6. Rollback and coexistence

- **v1 stays authoritative** until Phase 2 is ratified and rehearsed. v1
  envelopes remain readable forever; v2 rows are new rows, not replacements.
- Phase 1 is reversible: drop `signed_manifests_pq`, remove the routes; no
  on-chain state changes.
- Phase 2 is a program upgrade. Keep the previous `.so` and a state snapshot;
  the migration only appends zero bytes, so re-upgrading and ignoring the
  fields is safe for reads that do not use them.
- No change to SHA-256 content addresses, storage keys, or migration 0044.

## 7. Residual risk (must be stated, not hidden)

Until Solana offers an on-chain PQ precompile, **on-chain instruction
authorization remains classical**. The keyset commitment + rotation timelock +
recovery key + off-chain PQ-signed checkpoints reduce exposure, but a fully
quantum-broken classical owner key is still a risk. This plan is "quantum-ready
for records and roots", not "quantum-proof on-chain". Tracked as R-051.

## 8. Acceptance gates for this sprint (plan only)

- This document, the supply-chain review, and migration 0062 are committed.
- `cargo test -p terra-crypto` still 33/33; clippy and fmt clean.
- No program, IDL, API route, or verifier wiring changed.
- Founder reviews and either ratifies ADR-030 (starting Phase 1) or requests
  changes.
