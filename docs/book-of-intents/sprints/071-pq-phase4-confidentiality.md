# Sprint 071 — ADR-030 Phase 4: X25519MLKEM768 confidentiality envelope (R-049)

Date: 2026-12-14. Direction: finish the one irreversible item in the
quantum-readiness plan. Vault and private-evidence ciphertext captured
today under a classical exchange can be decrypted after a quantum break,
and no later signature migration repairs that. This sprint adds the
hybrid `X25519MLKEM768 → HKDF-SHA256 → AES-256-GCM-SIV` envelope, wires
it into the vault mirror, registers it on-chain through
`VaultRecord.algorithm_id`, and adds the HTTP hardening needed once the
API sits behind TLS. No deployment was performed; no commit was made
(founder authorization required).

## What already existed

- `terra-crypto` had ACVP-verified ML-KEM-768 encapsulation/decapsulation
  adapters and an `AlgorithmId` registry with free ids `8` and `9`.
- Vault creation already supported an ML-KEM-768-only envelope
  (`algorithm_id = 9` after this sprint; legacy rows store `0`) using
  ML-KEM + AES-256-GCM, with fresh CSPRNG randomness since Sprint 066.
- `VaultRecord.algorithm_id` existed on-chain and in the `vaults` mirror.
- Nothing composed X25519 with ML-KEM, nothing used AES-GCM-SIV, and the
  API had no way to register a hybrid envelope.

## Wire format (internal Terra format, frozen)

```text
public key  = ML-KEM-768 ek (1184) ‖ X25519 public (32)      = 1216 bytes
ciphertext  = ML-KEM-768 ct (1088) ‖ X25519 ephemeral (32)   = 1120 bytes
secret key  = ML-KEM-768 seed (64) ‖ X25519 secret (32)      =   96 bytes
randomness  = ML-KEM encapsulation seed (32) ‖ X25519 scalar (32) = 64 bytes
```

The two shared secrets are concatenated and expanded with HKDF-SHA256
using `terra.x25519mlkem768.combine.v1\0` plus both public keys and the
ML-KEM ciphertext in `info`. A non-contributory X25519 exchange (low-order
public key) is rejected. This ordering is a Terra format, not a claim of
wire compatibility with any TLS `X25519MLKEM768` deployment.

The derived 32-byte secret is expanded again with
`terra.confidential.aes256gcmsiv.v1\0`, the algorithm id, and the KEM
ciphertext into an AES-256-GCM-SIV key and nonce. GCM-SIV is nonce-misuse
resistant; fresh encapsulation already gives a fresh key, so this is
defence in depth. Associated data is authenticated but not encrypted.

## Changes

| File | Change |
| --- | --- |
| `crates/terra-crypto/src/hybrid.rs` (new) | `X25519MlKem768Kem`: 1216 B public key, 1120 B ciphertext, 96 B secret key, 64 B randomness; domain-separated HKDF combiner; contributory-X25519 rejection; keypair-from-seed helper for custody tooling/tests. Tests cover round trip, tamper/wrong-key divergence, low-order rejection and malformed lengths. |
| `crates/terra-crypto/src/confidential.rs` (new) | `ConfidentialEnvelope`, `seal`, `open`; AES-256-GCM-SIV key/nonce expansion; fail-closed algorithm mismatch, nonce length, tamper and wrong-key paths. |
| `crates/terra-crypto/src/{lib,error,algorithm}.rs` | Exports; `NonContributoryKeyExchange`, `InvalidNonceLength`, `EnvelopeAuthenticationFailed`, `UnsupportedEnvelopeAlgorithm`; registry descriptor for `X25519_MLKEM768` (id 8). |
| `crates/terra-crypto/Cargo.toml` | `aes-gcm-siv 0.11`, `hkdf 0.13`, `x25519-dalek 2` (`static_secrets`), `zeroize 1`. |
| `api/src/storage.rs` | `EncryptedPayload.algorithm_id` (`serde(default)` = legacy); `store_serialized` backend refactor; `encrypt_with_hybrid` / `decrypt_with_hybrid` / `store_encrypted_hybrid`; `load_encrypted` dispatches `0`, `8`, and fails closed on unknown ids. Legacy rows still deserialize and decrypt. |
| `api/src/routes/vaults.rs` | Optional `hybrid_pubkey` (hex, 1216 B); server-derived `effective_vault_algorithm_id` (hybrid → 8, ML-KEM → 9, classical → only `0`); rejects ambiguous key material and unknown ids; rotation accepts optional `new_algorithm_id` (validated against the supported set, applied on execute). DB-backed tests: hybrid create seals stored bytes and opens them with the recipient secret key; rotation mirrors id 8, rejects the `0` keep sentinel, and execution applies id 8 to the vault with a version bump and `status = 1`. |
| `api/src/routes/components.rs` | Test-only fix: each signed artifact upload uses a distinct timestamp so the replay cache stops rejecting the idempotent re-upload leg of the DB roundtrip test (pre-existing failure, previously invisible because the test skips without `DATABASE_URL`). |
| `programs/terra_registry/tests/integration.rs` | Repaired 8 stale fixtures unrelated to Phase 4, so the BPF suite is green again: `cast_quorum_vote` is reputation-gated, so the seven quorum/finalize fixtures now register the voter and its `ValidatorReputation` PDA via a new `cast_quorum_vote_ix` helper; `dispute_cancel_by_filer` now asserts the cancelled dispute account is closed (Sprint 067 refunds rent and closes it) instead of reading a missing account. |
| `scripts/run-localnet-e2e.sh` | Hands the Surfpool-funded runbook signer to the smoke via `TERRA_DEPLOY_KEYPAIR`; previously the script funded one keypair while `tests/localnet_e2e.ts` generated a random unfunded payer, so every Payer→validator transfer failed locally. |
| `api/migrations/0066_vault_pq_rotation.sql` (new) | `vault_shard_rotations.new_algorithm_id SMALLINT NULL`; NULL keeps the current vault algorithm. Additive/forward-only. |
| `programs/terra_registry/src/vault.rs` | Supported algorithm constants `0`/`8`/`9` and `is_supported` guard; `create_vault` still refuses unregistered ids. `VaultShardRotation` gains `new_algorithm_id` (`0` = keep current), `initiate_shard_rotation` validates the target, and `execute_shard_rotation` applies it before bumping the version. |
| `programs/terra_registry/src/lib.rs` | Instruction wrapper takes `new_algorithm_id`; `ShardRotationInitiated` reports the requested target and `ShardRotationExecuted` reports the registered algorithm. |
| `idl/terra_registry.json`, `terra-web/src/idl/terraRegistry.ts`, `api/src/indexer_decoders.rs` | Hand-synced/regenerated for the new rotation field, instruction arg and event fields; decoder `--check` green. |
| `programs/terra_identity/Cargo.toml` | Removed the unused `terra-crypto` dependency so publisher signing helpers cannot leak into SBF builds (Phase 3 hygiene). |
| `api/src/main.rs` | Conditional `strict-transport-security` (`max-age=31536000; includeSubDomains`) when `x-forwarded-proto` reports `https` (honours a comma-separated proxy list); never emitted for cleartext. Tests for https, proxy list, http and absent header. |
| `terra-web/src/lib/api.ts` | `CreateVaultInput.hybrid_pubkey`, `InitiateRotationInput.new_algorithm_id`, `VaultShardRotation.new_algorithm_id`. |

## Verification (executed locally 2026-12-14)

The DB-backed runs used a throwaway cluster, never the shared database:
`initdb` → `pg_ctl` on a private socket/port → `CREATE EXTENSION postgis,
pgcrypto` → `sqlx migrate run --source api/migrations` (applies `0001`–`0066`),
then `DATABASE_URL=… cargo test -p terra-api -- --test-threads=1`. This also
proves migration 0066 applies cleanly on a fresh schema.

| Gate | Result |
| --- | --- |
| `cargo test -p terra-crypto` | **37 lib passed, 1 ignored** (SLH-256s debug-slow) + 5 ML-DSA/ML-KEM ACVP + 1 SLH-DSA ACVP passed |
| `cargo test -p terra-api -- --test-threads=1` (no DB) | **308/308 passed** (300 baseline + 6 new: 3 HSTS, hybrid envelope, legacy serde, vault algorithm derivation, + 2 DB-backed vault tests); DB-gated cases return early without `DATABASE_URL` |
| `cargo test -p terra-api -- --test-threads=1` (local Postgres 16 + PostGIS) | **308/308 passed**, this time with the DB-gated cases executing, against a throwaway cluster with migrations `0001`–`0066` applied: both DB-backed vault tests run (`create_vault_hybrid_envelope_registers_algorithm_8_and_decrypts`, `rotation_mirror_persists_hybrid_upgrade_and_rejects_keep_sentinel`, the latter now also exercising the authority-gated execute path) plus the existing artifact roundtrip (its replay-cache test bug fixed). This is **not** the shared Supabase project; migration 0066 remains unapplied there. |
| `cargo test -p terra-registry --lib` | **170/170 passed** (incl. new `vault_algorithm::is_supported` test) |
| `cargo test -p terra-identity --test integration` | **27/27 passed** after rebuilding `terra_identity.so` (no regression from the dependency removal) |
| `cargo build-sbf` (both programs, direct) | `terra_registry.so` + `terra_identity.so` built (exit 0) |
| `cargo test -p terra-registry --test integration shard_rotation` | 2/2 existing rotation tests pass with the new argument |
| `cargo test -p terra-registry --test integration upgrades_vault_algorithm` | **1/1 passed** (initiate id 8 → 2 endorsements → warp 7 d → execute → `VaultRecord.algorithm_id == 8`, version +1, rotation PDA closed) |
| full `terra-registry` integration suite | **313/313 passed** (1070 s, `--test-threads=1`, fresh `.so` artifacts). The 8 stale fixtures that previously failed were repaired, not suppressed: seven quorum/finalize tests now pass the reputation-gated `registry` + `ValidatorReputation` accounts, and `dispute_cancel_by_filer` asserts the post-Sprint-067 closed account. |
| `./scripts/run-localnet-e2e.sh` (Surfpool 1.7.0, offline) | **9/9 lifecycle phases passed** locally with the script-provided funded payer (`TERRA_DEPLOY_KEYPAIR`); both programs deploy from the runbook and the full parcel→quorum→task→escrow→dispute loop runs against the fresh `.so` files |
| `python3 scripts/generate-indexer-decoders.py --check` | decoders match the updated IDL |
| `cargo clippy --workspace -- -D warnings` | clean |
| `cargo fmt --all` | applied |
| `terra-web` `tsc -b` / `vitest run` | clean / **143/143 passed** |

`cargo clippy --workspace --all-targets` still reports pre-existing
test-only lints in files untouched by this sprint (`indexer.rs`,
`routes/evidence.rs`, `routes/fusion.rs`, `routes/providers.rs` (×3),
`routes/reconstruction.rs`, `routes/settlement.rs`) plus four unused
helper warnings in `tests/security.rs`; the shipped gate above is clean.
Both programs were rebuilt locally with `cargo build-sbf` before the BPF
runs (the test harness refuses stale artifacts), so the on-chain change is
verified against fresh `.so` files. The on-chain change is a **layout
growth of `VaultShardRotation` by one byte plus a new instruction
argument**, so it requires the next program upgrade; `create_vault`'s
layout is unchanged. The IDL and generated decoders were synced and
`--check` is green.

## Gaps / next

- **Not deployed.** No devnet program upgrade or migration 0066
  application against the shared database was performed (founder/upgrade
  authority + funding, Q-001).
- **Rotation layout grew.** `VaultShardRotation` is one byte larger and
  `initiate_shard_rotation` has a new argument. Any pending rotation
  accounts created by the old program cannot be deserialized after the
  upgrade (temporary PDAs); drain/cancel them before upgrading. The
  execute path that applies `new_algorithm_id` is covered by the new
  targeted BPF test `execute_shard_rotation_upgrades_vault_algorithm`
  (id 8 applied, version bumped, rotation PDA closed); CI remains the
  authoritative full-suite gate.
- **Ciphertext was exercised only on a throwaway database.** The hybrid
  create/seal and rotation (initiate + execute) tests ran against a local
  Postgres 16 cluster with migrations `0001`–`0066`, not the shared Supabase
  project. Migration 0066 still needs founder-authorized application there.
- **PQ TLS is an edge concern.** HSTS is emitted by the API, but actual
  hybrid post-quantum TLS termination (Render/edge configuration) is not
  implementable in this repository. The envelope protects bytes at rest
  and in storage, not live connections to the API.
- **On-chain `algorithm_id` is a declaration.** The program cannot inspect
  ciphertext, so a direct program caller can still claim id `8` for
  non-hybrid bytes. The API path server-derives the id from the supplied
  key material; integrators bypassing the API are trusted not to mislabel.
- **Existing ciphertext is not retroactively protected.** Only new
  hybrid-envelope writes (and vaults explicitly rotated with
  `new_algorithm_id = 8`) are PQ-confidential. Vaults written before this
  sprint remain classical/ML-KEM-only until rotated.
- **Dependency graph grew.** `terra-crypto`'s normal graph is now **88
  packages** (was 54); see the Phase 4 delta in
  `CRYPTO_SUPPLY_CHAIN_REVIEW.md`. The F1 independent-audit gate still
  applies to the new `aes-gcm-siv`/`x25519-dalek`/`hkdf` path.
- **Zeroize is enabled but not proof.** Intermediate shared secrets and
  keys are zeroized; custody of the 96-byte hybrid secret key remains an
  operational design item (who holds it, how it is rotated/destroyed).
- **Phase 3 unchanged.** Founder dual-sign ceremony remains gated; this
  sprint does not move Phase 2 deployment either.

## Cutover checklist (founder-gated — none executed)

Everything here needs the upgrade-authority keypair + devnet SOL (Q-001) and
explicit founder authorization. Order matters: step 2 must happen while the
**old** program is still deployed.

1. **Fund the upgrade authority.** `scripts/deploy-devnet.sh` estimates
   ~15.7 SOL rent for both programs at current sizes and retries the devnet
   faucet; the local faucet request is rate-limited as of 2026-12-14.
2. **Drain pending rotations first.** `SELECT vault_pubkey,
   rotation_pubkey FROM vault_shard_rotations WHERE status = 0;` and cancel
   each through `POST /api/v1/vaults/{vault}/rotations/{rotation}/cancel` (or
   on-chain `cancel_shard_rotation`). `VaultShardRotation` grew by one byte,
   so an old-layout rotation PDA cannot be deserialized after the upgrade.
3. **Upgrade both programs.** `solana program deploy
   target/deploy/terra_registry.so --program-id
   GaEDbktvpZ3qiqp4PmFgHwDSa6JsFfVjXFqNb2nTbage --upgrade-authority
   <keypair>`, then the same for `terra_identity`
   (`HyjpaHY9yQg1KneLZGjpLDQfP9WV4LUEbNZcb7C4Vo6p`). Identity is unchanged,
   but rebuild both artifacts so a stale `.so` can never be exercised.
4. **Apply migration 0066** with the Supabase `DATABASE_URL`:
   `sqlx migrate run --source api/migrations`. It is additive and was
   verified clean on a fresh Postgres 16 + PostGIS cluster.
5. **Run the rotation-upgrade drill.** Create a classical vault, initiate a
   rotation with `new_algorithm_id = 8`, collect endorsements, execute after
   the 7-day timelock, and confirm `VaultRecord.algorithm_id == 8` on-chain
   and in the mirror. Re-encrypting the *ciphertext* is a
   client/custodian action: seal it to the recipient's 1216-byte hybrid
   public key, then submit the new hash/URI.
6. **Configure hybrid PQ TLS at the edge** (Render TLS group including
   `X25519MLKEM768` once supported) and confirm HSTS on the forwarded
   https request.
7. **Re-run the DB-backed gates** with the real `DATABASE_URL`
   (`cargo test -p terra-api -- --test-threads=1`) plus the BPF, identity and
   Surfpool jobs, and record the run in this file before calling Phase 4
   complete.
