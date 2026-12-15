# Sprint 068 — Phase 1 PQ publisher signing + API manifest routes (terra-crypto sign-from-seed, `/manifests/signed/pq`)

Date: 2026-12-11. Direction: fully post-quantum with cheap transactions
(founder instruction, this session) — ADR-030 Phase 1 (plan in
`064-sprint-pq-migration-idl.md`). Full PQ signatures stay **off-chain**
(Solana packet limit 1,232 B vs 2,420–29,792 B signatures); this sprint
adds the publisher-side signing primitives and the API storage/verify
surface. No commit was made (founder authorization required).

## Intent

1. `terra-crypto` was verify-only: publishers (geo-engine ceremonies,
   founder root-of-trust) had no in-repo way to *produce* ML-DSA /
   SLH-DSA signatures from a seed.
2. Migration `0062_signed_manifests_pq` existed with no routes reading
   or writing it; `terra.manifest.pq.v2` envelopes had no API surface.

## Changes

| File | Change |
| --- | --- |
| `crates/terra-crypto/src/error.rs` | Appended `CryptoError::SigningFailed` (no existing code renumbered). |
| `crates/terra-crypto/src/suites.rs` | `ml_dsa_44/65/87_sign_from_seed(&[u8;32], msg)` via `SigningKey::from_seed` (returns `(public_key, signature)`). SLH-DSA: `expand_slh_seed` (SHA3-256, domain `terra.slh-dsa.keygen.v1\0` ‖ seed ‖ label) derives `sk-seed`/`sk-prf`/`pk-seed`; `slh_dsa_sha2_256s_sign_from_seed` runs `slh_keygen_internal` (the `slh-dsa 0.2` crate exposes no `verifying_key()` accessor — the verifying key is the last 64 B of `SigningKey::to_bytes()`). Module doc updated: verification-only API plus explicit publisher helpers. |
| `crates/terra-crypto/src/suites.rs` (tests) | `ml_dsa_sign_from_seed_roundtrips` (44/65/87 sizes 1312/2420, 1952/3309, 2592/4627 + tamper rejected), `slh_dsa_sign_from_seed_128s_roundtrips_fast_path` (Sha2-128s, fast parameters), `slh_dsa_256s_sign_from_seed_roundtrips` marked `#[ignore]` — 256s sign+verify is too slow in the debug profile; run in release for ceremony drills. |
| `api/src/routes/manifests.rs` | PQ v2 routes under `/manifests/signed/pq`: `POST` (store), `GET` (list), `GET /{address}` (fetch). `verify_pq_manifest` canonicalizes `ManifestPayload::to_bytes()`, parses `ManifestEnvelopeV2Wire`, selects the verifier by `AlgorithmId` (ML-DSA-44/65/87, SLH-DSA-256s), enforces `CryptoPolicy::NATIVE_PQ_FIRST` (below-floor algorithms rejected), then cryptographic verification incl. publisher↔keyset-root binding. Store auth mirrors v1 (Ed25519 `SignedRequest` authority/wallet OR PQ headers via `verify_pq_from_headers`). Insert into `signed_manifests_pq` (migration 0062) with `ON CONFLICT (content_address, keyset_root) DO NOTHING` → 201 created / 200 existing; GET re-verifies and recomputes the `sha256:` content address before returning. **`verified_at` left NULL** — chain pinning is Phase 2 (Sprint 069). |
| `api/src/routes/manifests.rs` (tests) | `pq_envelope_for` helper (protocol-honest probe-sign + single-entry keyset root); tests: valid envelope accepted, tampered payload rejected, epoch-tamper rejected, foreign keyset root rejected, ML-DSA-44 below-floor rejected, DB round-trip (201→200, list shape, `verified == false`, cleanup). |

## Verification (executed locally 2026-12-11/12, edition 2024)

| Gate | Result |
| --- | --- |
| `cargo fmt --all` | applied clean |
| `cargo test -p terra-crypto` | **29 unit** (incl. new ML-DSA sign round-trips + SLH-128s fast-path round-trip) + 5 ML-DSA ACVP + 1 SLH-DSA ACVP passed; **1 ignored** (SLH-DSA-256s round-trip, debug-slow) |
| `cargo test -p terra-api pq_` (targeted) | pure verify tests passed; `pq_signed_manifest_store_and_retrieve_roundtrip` passed individually vs Supabase (201→200, `verified == false`). Background-chain serial runs failed all DB tests at connect due to a mangled `DATABASE_URL` extraction in the shell layer (`sslmode=require` → `equie`, found in Sprint 069) — not a code failure; corrected serial recorded under Sprint 069. |
| `cargo clippy --workspace -- -D warnings` | clean (exit 0) |
| `cargo test -p terra-registry --lib` / `-p terra-identity --lib` | 169/169, 7/7 (no regressions in the combined tree) |

## Gaps / next

- **SLH-DSA-256s signing is only exercised by an ignored test.**`Sha2_128s`
  fast-path round-trips in CI time; the production 256s parameter set
  needs a release-profile ceremony drill before founder root signing.
  *(Drill executed 2026-12-12, Sprint 070: `cargo test -p terra-crypto
  --release slh_dsa_256s -- --ignored` passed in 3.17 s.)*
- **`verified_at` pinning absent** (by design at Phase 1): rows are
  stored only after full cryptographic verification and reads re-verify,
  but nothing yet checks the envelope against the on-chain `Identity`
  commitment. Sprint 069 (Phase 2) wires this.
- **No frontend PQ manifest client** yet; routes are API-only.
- **Seed custody is out of scope for the API.** Sign-from-seed helpers
  take raw 32-byte seeds; publishers hold them offline. The API never
  receives seeds or signing keys — verify-only, as before.
- v1 `signed_manifests` remains authoritative until Phase 2 pinning
  lands (ADR-030 coexistence; no v1 behaviour changed).
