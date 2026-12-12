# Sprint 066 — Quantum hardening fixes (auth flake, PQ rate limit, ML-KEM vault envelope, reputation overflow, zeroize)

Date: 2026-12-11. Direction: fully post-quantum (founder instruction, this
session). This sprint closes a set of hardening defects found in the
preceding audit cycle; several were already fixed in the working tree and
were reviewed, corrected, and verified here. No commit was made (founder
authorization required per AGENT_GUIDE).

## Intent

Close five defects that weaken the quantum/confidentiality track and test
trustworthiness, without changing any public API shape:

1. Flaky auth replay-cache tests racing on shared global state.
2. Unbounded SLH-DSA verification cost on `POST /pq/root/checkpoints`.
3. Vault creation encrypting a placeholder hash with zero randomness
   instead of the actual ciphertext bytes.
4. AES-GCM nonce derivation that would publish key bytes.
5. `u16` truncation in validator reputation scoring; disable-able
   `zeroize` on PQ secret material in `terra-crypto`.

## Changes

| File | Change |
| --- | --- |
| `api/src/auth.rs` | Test-only `CACHE_LOCK` serializes the 5 tests that clear/assert the global replay cache; poison-tolerant locking. |
| `api/src/routes/pq.rs` | Global 5 submissions / 60 s limit in front of SLH-DSA verification (`429` when exceeded); pure `rate_limit_allows` helper + unit test; poison-tolerant lock. |
| `api/src/routes/vaults.rs` | `create_vault` (ML-KEM branch) now loads the real ciphertext bytes from storage and uses fresh CSPRNG randomness (`rand::fill`, `rand` promoted to a normal dependency) instead of `[0u8; 32]` and the ciphertext hash. Fails closed (404) when the bytes are no longer stored. |
| `api/src/storage.rs` | AES key derivation factorized as `derive_aes_key` (unchanged `SHA256(shared_secret)`, so existing envelopes still decrypt); nonce now `SHA256(domain ‖ shared_secret)[..12]` via `derive_aes_nonce` — never a key prefix, still unique per fresh encapsulation. New tests: nonce≠key-prefix, ML-KEM envelope round-trip + tamper rejection (`ml-kem` dev-dependency). |
| `programs/terra_registry/src/verification/reputation.rs` | `compute_reputation` in `u128` (no `u16` truncation of `u64` counters, penalty capped at base); 2 unit tests incl. counters > `u16::MAX`. |
| `crates/terra-crypto/Cargo.toml` | `zeroize` feature enabled on `ml-dsa` and `slh-dsa` (defaults retained); `ml-kem` already had it. `Cargo.lock` updated. |
| `api/Cargo.toml` | `rand` moved dev→normal dependency; `ml-kem` added as dev-dependency for the envelope test. |
| `api/src/routes/runtime.rs` | Test-only: `let _ =` on 3 handler calls flagged `unused_must_use`. |

## Verification (executed locally 2026-12-11, edition 2024)

| Gate | Result |
| --- | --- |
| `cargo fmt --all` | applied clean |
| `cargo test -p terra-api auth` ×3 | 11/11 passed each run (flake fixed) |
| `cargo test -p terra-api` serial (`--test-threads=1`, `DATABASE_URL` from `api/.env` vs Supabase) | **291/291 passed** (501.9 s) |
| `cargo test -p terra-api` parallel vs same shared Supabase DB | 257 passed, 34 DB-backed failed — every failing test passes singly and serially; parallel contention on the shared dev DB (pre-existing, unrelated to this diff). CI uses an ephemeral migrated DB. |
| `cargo test -p terra-registry --lib` | **169/169** (167 + 2 reputation tests) |
| `cargo test -p terra-crypto` | 27 unit + 5 ML-DSA ACVP + 1 SLH-DSA ACVP passed (zeroize features do not break KATs) |
| `cargo test -p terra-geo` | 45 passed, 1 ignored |
| `cargo clippy --workspace -- -D warnings` | clean (exit 0) |
| Targeted: `ml_kem_envelope_round_trips_and_rejects_tampering`, `aes_nonce_is_not_a_prefix_of_the_aes_key`, `pq_submit_rate_limit_*`, `replayed_request_is_rejected` | passed |

All heavy commands were run sequentially in background processes per
AGENT_GUIDE (machine constraints); no parallel cargo invocations.

## What this does not change / known gaps

- The AES key KDF is unchanged for backward compatibility with stored
  envelopes; migrating to HKDF with domain separation for both key and
  nonce remains future work.
- Vault mirror `ciphertext_hash` still records the envelope content hash
  when ML-KEM encryption is applied (pre-existing behavior, preserved);
  reconciliation with the on-chain hash is deferred.
- The PQ submit limiter is global (single-tenant API): an unauthenticated
  flood can delay a legitimate checkpoint by up to one 60 s window —
  accepted tradeoff versus unbounded SLH-DSA CPU cost; checkpoints are
  infrequent, offline-signed events with 7-day validity.
- `zeroize` is enabled on `ml-kem`, `ml-dsa`, `slh-dsa`; the
  X25519MLKEM768 → HKDF → AES-256-GCM-SIV envelope (C7/C9) remains
  specified-only.
- No files were deleted by this sprint (`git status`: 9 modified, 0
  deleted). Historical deletions in the log are documented sprint
  removals (`tx_prep.rs` Sprint B, `terra-geom-v1` Sprint 053).

## Next

Sprint 067 (fully-quantum direction): triaged audit fixes on-chain
(conditional-rights condition storage, jurisdiction-verify membership,
appeal-uphold path, treasury guard, escrow/dispute account closure,
guardianship self-assignment) and convergence of validator onboarding
onto the founder's sequential model with same-country enforcement.
