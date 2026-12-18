# CRYPTO_SUPPLY_CHAIN_REVIEW — post-quantum crates behind `terra-crypto`

**Date:** 2026-12-08 · **Reviewer:** automated agent review (not an independent
auditor) · **Scope:** the three RustCrypto post-quantum crates and their
transitive graph as used by `terra-core/crates/terra-crypto` · **Related:**
ADR-030 (Proposed, candidate), Q-036, R-049, R-050, R-051.

**Status of this document:** the *review* is complete (evidence gathered and
dated). It does **not** make the crates audited, and it does **not** authorize
wiring them into the program, API, or stored records. ADR-030 remains
`Proposed (candidate)`.

---

## 1. What is being reviewed

Direct dependencies of `terra-crypto` (`crates/terra-crypto/Cargo.toml`):

| Crate | Version | Role in Terra | Features enabled |
| --- | --- | --- | --- |
| `ml-dsa` | `0.1.2` | FIPS 204 ML-DSA-44/65/87 **verification** | `default-features = false`, `alloc` |
| `ml-kem` | `0.3.4` | FIPS 203 ML-KEM-768 **encapsulate/decapsulate** | `default-features = false`, `alloc` |
| `slh-dsa` | `0.2.0` | FIPS 205 SLH-DSA-SHA2-256s **verification** | default features (required, see F4) |

All three are maintained under the RustCrypto umbrella:

- `ml-dsa`, `slh-dsa` — `https://github.com/RustCrypto/signatures`
- `ml-kem` — `https://github.com/RustCrypto/KEMs`

`terra-crypto` itself is `verify`/`encapsulate` only and never holds a signing
key (ADR-021). The full adapters and their NIST ACVP KATs are in
`crates/terra-crypto/src/suites.rs`, `tests/nist_acvp.rs`, and
`tests/nist_acvp_slhdsa.rs`.

---

## 2. Method and commands run (2026-12-08)

| Check | Command / source | Result |
| --- | --- | --- |
| Exact pinned versions + checksums | `Cargo.lock` | three crates present, checksums recorded |
| Runtime dependency graph | `cargo tree -p terra-crypto -e normal --prefix none` | **54** packages at review time (9 direct + 45 transitive); **88** after the Sprint 071 Phase 4 additions (`aes-gcm-siv`, `hkdf`, `x25519-dalek`, direct `zeroize`) — see §10 |
| Duplicate crate families | same, grouped by name | **8** names ship two versions |
| License field of every package | `cargo metadata` + `license` | all permissive (see §5) |
| Crate metadata (release, downloads, yank) | `https://crates.io/api/v1/crates/<crate>` | none yanked; see §3 |
| Upstream audit statement | each crate `README.md` | **all three say "never been independently audited"** |
| RustSec advisories | `api.github.com/repos/rustsec/advisory-db/contents/crates/<crate>` | 1 advisory for `ml-dsa`; none found for the others (see §4) |
| Build scripts | `ls <crate>/build.rs` | none of the three has a build script |
| MSRV / edition | `cargo info` | Rust **1.87**, edition 2024 |

Environment: `solana-cli 3.1.14` (Agave), Rust via workspace (no
`rust-toolchain.toml` pin — see F6).

---

## 3. Inventory and maintenance signals

| Crate | Latest 0.1.x/0.3.x | Published | Downloads (all / recent 90d) | Yanked | License | MSRV |
| --- | --- | --- | --- | --- | --- | --- |
| `ml-dsa` | `0.1.2` | 2026-10-31 | 7,815,546 / 5,319,199 | no | Apache-2.0 OR MIT | 1.87 |
| `ml-kem` | `0.3.4` | 2026-10-31 | 20,929,405 / 14,456,971 | no | Apache-2.0 OR MIT | 1.87 |
| `slh-dsa` | `0.2.0` | 2026-12-03 | 1,972,694 / 1,082,133 | no | Apache-2.0 OR MIT | 1.87 |

Interpretation: high adoption, recent releases, no yanks, and a coherent
organization. Popularity is **not** a security argument; it only makes silent
breakage less likely.

---

## 4. Advisory check

| Crate | Advisory | Affected? | Notes |
| --- | --- | --- | --- |
| `ml-dsa` | **RUSTSEC-2025-0144** (CVE-2026-22705, GHSA-hcp2-x6j4-29j7) — timing side-channel in `decompose` | **No** | Patched in `>= 0.1.0-rc.3`; Terra pins `0.1.2`. The flaw is in **signing** (`high_bits`/`low_bits` on secret-derived values). Terra only verifies; no secret key is present. |
| `ml-kem` | none found | — | No advisory directory in RustSec DB as of 2026-12-08. |
| `slh-dsa` | none found | — | Same. |
| transitives | none found for `module-lattice`, `kem`, `signature`, `hybrid-array`, `pkcs8`, `der`, `spki`, `shake`, `sha3` | — | GitHub contents API returned 404 (no directory) for each. |

**Limitation:** "no advisory" is not a proof of safety. The RustSec DB only
records known issues. There is no SAST, fuzzing, or side-channel analysis in
this review.

---

## 5. Licenses and build reproducibility

- Every package in the 54-package normal graph at review time (88 after
  Sprint 071) is permissively licensed:
  `Apache-2.0 OR MIT` (majority), `MIT`, `BSD-2-Clause OR Apache-2.0 OR MIT`
  (`zerocopy`), `BSD-3-Clause` (`subtle`), `Unlicense OR MIT` (`memchr`),
  `(MIT OR Apache-2.0) AND Unicode-3.0` (`unicode-ident`).
- No copyleft, no source-available, no unknown licenses.
- No git dependencies; all crates come from crates.io. `Cargo.lock` pins
  versions **and** checksums, so `cargo build --locked` is reproducible.
- None of the three crates has a `build.rs`; there is no native C or external
  toolchain in the crypto path.
- `proc-macro2`, `quote`, `syn`, and `zerocopy-derive` are build-time only.

**Caveat:** `terra-core` has no `rust-toolchain.toml`; CI uses
`dtolnay/rust-toolchain@stable`. A future compiler can change codegen. Pin a
toolchain (or at least a `rust-version` floor) before treating builds as
reproducible.

---

## 6. Terra-specific usage analysis

1. **Verify-only, no server-side signing key.** The API and program never hold
   an ML-DSA/SLH-DSA signing key, so signing-side side channels and key
   exfiltration are out of scope for the current adapters. This also means the
   RUSTSEC-2025-0144 class of bug cannot be triggered in Terra's current use.
2. **Fail-closed length checks.** Each adapter rejects a wrong public-key or
   signature length before calling the primitive, and maps well-formed invalid
   signatures to `CryptoError::SignatureVerificationFailed`
   (`src/suites.rs`). `time` measurements below show the cost is bounded.
3. **Measured cost (release build, this machine, 2026-12-08):**

   | Operation | Encoded sizes | Time per op |
   | --- | --- | --- |
   | ML-DSA-44 verify | pk 1,312 B · sig 2,420 B | ~190 µs |
   | ML-DSA-65 verify | pk 1,952 B · sig 3,309 B | ~283 µs |
   | ML-DSA-87 verify | pk 2,592 B · sig 4,627 B | ~393 µs |
   | SLH-DSA-SHA2-256s verify | pk 64 B · sig 29,792 B | ~2.85 ms |
   | ML-KEM-768 encapsulate | ek 1,184 B · ct 1,088 B | ~171 µs |
   | ML-KEM-768 decapsulate | dk 2,400 B (expanded) | ~237 µs |

   These numbers are order-of-magnitude evidence for the migration plan, not a
   benchmark suite. They also show why no PQ signature fits a Solana
   transaction (see sprint 064 §2).
4. **`slh-dsa` allocates large intermediates on the stack.** Its crate docs
   warn: “allocates signatures and intermediate values on the stack, which may
   cause problems for environments with limited stack space.” Verify on a
   process with a small stack; do not call it from a deeply nested async task.
5. **`ml-kem` canonical key is the 64-byte seed.** The crate deprecates the
   expanded 2,400-byte decapsulation key. Terra keeps the seed canonical and
   only parses the expanded form under a narrow `#[allow(deprecated)]` for NIST
   ACVP interop (see ADR-030 evidence).

---

## 7. Findings

| # | Finding | Severity | Recommendation |
| --- | --- | --- | --- |
| F1 | **No independent audit.** All three READMEs state the implementations have never been independently audited. | **High** | This is an advisory recommendation for Q-036 (internal AI/developer audits are allowed; external audit is never a coding gate and no protocol-audit spend is committed before code is complete). A funded independent review is recommended before high-value production enforcement/root-of-trust use; adapters are currently wired off-chain with documented residual risk, and should be labelled honestly. |
| F2 | **CI does not run an advisory scan.** `.github/workflows/ci.yml` has lint/test/bundle jobs but no `cargo audit`, `cargo deny`, or `cargo vet`; no `deny.toml`. | **High** | Add a `cargo audit --deny warnings` job and a `cargo deny check licenses advisories bans sources` job; fail CI on new advisories. Add a monthly scheduled run. |
| F3 | **Two parallel hash stacks.** `terra-crypto` pins `sha2 0.10`/`sha3 0.10`, while the PQ crates use `sha2 0.11`/`sha3 0.12`, yielding duplicate `digest`, `block-buffer`, `crypto-common`, `keccak` versions. | Medium | Move `terra-crypto` to `sha2 0.11`/`sha3 0.12` so the graph collapses; remeasure and re-run the KATs. This reduces audit surface and binary size. |
| F4 | **`slh-dsa` cannot build with `default-features = false`.** Its unconditional `pkcs8` dependency needs `pkcs8/alloc`, so Terra enables default features, pulling `pkcs8`/`der`/`spki`. | Low | Accept for now; document why. Revisit if the crate makes `pkcs8` optional. Track in Q-036. |
| F5 | **No `zeroize` on KEM secrets.** `ml-kem` (and `module-lattice`) expose a `zeroize` feature that Terra did not originally enable. | **Addressed (Sprints 066/071)** | `zeroize` enabled on `ml-kem`/`ml-dsa`/`slh-dsa`; the hybrid Phase 4 path (`hybrid.rs`/`confidential.rs`) also zeroizes the concatenated IKM, derived keys and shared secrets. Custody of the 96-byte hybrid secret key is still an operational design item. |
| F6 | **No pinned Rust toolchain.** No `rust-toolchain.toml`; MSRV 1.87 for the PQ crates. | Low | Add a workspace `rust-version = "1.87"` and pin CI to a known-good toolchain. |
| F7 | **No SBOM / provenance attestation.** Builds are checksum-pinned but there is no generated SBOM, `cargo vet` audit set, or SLSA provenance. | Medium | Generate a `cargo sbom`/CycloneDX artifact in CI and (optionally) adopt `cargo vet` for a curated trust set. |

---

## 8. Verdict

**Conditionally acceptable for off-chain, verify-only candidate use; not yet
acceptable for mainnet enforcement or root-of-trust authorization.**

- The algorithms are NIST-final (FIPS 203/204/205) and the adapters pass pinned
  ACVP vectors.
- The direct crates are well-maintained, permissively licensed, checksum-pinned,
  and free of known advisories affecting Terra's verify-only use.
- The decisive gap is **F1 (no independent audit)**, reinforced by **F2 (no
  advisory CI scan)**. Both are cheap to start; independent external audit is
  recommended advisory only (never a coding gate), and no protocol-audit spend
  is committed before code is complete.
- This review is automated and is **not** a substitute for an independent
  auditor; it should be attached to the audit scope, not cited as the audit.

**Exit criteria to move Q-036 from research-complete to wiring-ready:**

1. Recommended independent crypto review of `ml-dsa`/`ml-kem`/`slh-dsa` (advisory only, not a coding gate; or a funded audit with a published report).
2. `cargo audit` + `cargo deny` (licenses/advisories/bans/sources) green in CI,
   plus a scheduled advisory run.
3. Hash-stack consolidation (F3) and zeroize decision (F5) recorded.
4. Pinned toolchain (F6) and SBOM (F7) in CI.
5. Founder ratifies ADR-030 and the migration plan in
   `sprints/064-sprint-pq-migration-idl.md`.

---

## 9. Evidence index

- `terra-core/crates/terra-crypto/Cargo.toml` — direct dependency pins.
- `terra-core/Cargo.lock` — versions + checksums.
- `terra-core/crates/terra-crypto/src/suites.rs` — adapters and length checks.
- `terra-core/crates/terra-crypto/tests/nist_acvp.rs` — ML-DSA/ML-KEM KATs.
- `terra-core/crates/terra-crypto/tests/nist_acvp_slhdsa.rs` — SLH-DSA KAT.
- RustSec advisory `RUSTSEC-2025-0144` (ml-dsa), fetched 2026-12-08.
- crates.io API metadata for `ml-dsa 0.1.2`, `ml-kem 0.3.4`, `slh-dsa 0.2.0`,
  fetched 2026-12-08.
- `slh-dsa` crate docs (`src/lib.rs`) — stack-allocation warning.
- `.github/workflows/ci.yml` — absence of advisory jobs.

---

## 10. Phase 4 dependency delta (2026-12-14, Sprint 071)

The confidentiality track added four runtime dependencies to
`terra-crypto`:

| Dependency | Version | Role | Notes |
| --- | --- | --- | --- |
| `aes-gcm-siv` | `0.11.1` | AES-256-GCM-SIV AEAD for the confidential envelope | RustCrypto AEAD; nonce-misuse resistant; permissive license |
| `hkdf` | `0.13.0` | HKDF-SHA256 combiner/expansion | RustCrypto KDF; matches the workspace `sha2 0.11` digest generation |
| `x25519-dalek` | `2.0.1` | Classical X25519 leg (`static_secrets` feature) | dalek-cryptography; permissive license; brings `curve25519-dalek` |
| `zeroize` | `1.9.0` | Explicit zeroization of intermediate secrets | now a direct dependency; already transitive |

`cargo tree -p terra-crypto -e normal --prefix none` now reports **88**
unique packages (was 54). The increase is concentrated in
`curve25519-dalek` and its arithmetic/`fiat` support crates pulled in by
`x25519-dalek`. All are crates.io dependencies pinned by `Cargo.lock`,
and licenses remain permissive. The four direct additions ship no build
script of their own; `curve25519-dalek` does have a build script (backend
configuration), so the crypto path is no longer entirely build-script
free.

This delta is **not** an audit. F1 (independent review) remains a
recommended advisory (never a coding gate), now covering the hybrid
combiner, the low-order-point rejection and the AEAD envelope as well as the
original PQ signature/KEM adapters. The `cargo audit`/`cargo deny` CI scan
(F2) remains the cheapest next visibility step and should cover the new graph.
