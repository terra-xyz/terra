# Sprint 076 — Evidence verification status and worker re-registration guard

Date: 2026-12-15.

Sprint F's exit gate required that evidence "verified" is impossible with fewer
than two live replicas, but the API only stored quarantine/TTL fields on
`evidence_uploads` and never derived or exposed a verification status.
Separately, the stale ledger listed scheduled PoP challenges as pending even
though the maintenance loop already ran them, and Sprint 043's note claimed a
conflicting-wallet worker re-registration was rejected when the SQL actually
kept the original wallet while accepting the conflicting caller's capabilities.

## Code

### Evidence verification — `api/src/routes/evidence.rs`

- Verification is **derived live** from `provider_replicas` joined to
  `storage_providers`; there is no self-declared or stored status column. A
  replica counts only when its `content_address` matches the upload's
  `content_hash` (case-insensitive, optional `sha256:` prefix stripped), the
  replica is available, the provider is active, and `last_proof_at` is within
  24 hours.
- `verified` requires **at least two distinct provider classes**
  (`provider_type`) among qualifying replicas — two providers of the same class
  do not satisfy the rule, matching the N-of-M replication audit. Quarantine
  always wins: a quarantined upload is reported `quarantined`, never `verified`.
- `GET /api/v1/evidence/{id}/verification` returns the derived status, counts,
  qualifying provider classes, freshness window, required classes (2), and
  every matching replica with its `qualifies` flag. Unknown ids return 404.
- `EvidenceUploadRow` now exposes `verified`, `verification_status`
  (`verified` / `unverified` / `quarantined`), and `verified_replica_count` on
  upload response reads, list, and get; `GET /evidence/{id}/file` uses the same
  shared read query. Losing a proof (staleness), deactivating a provider,
  marking a replica unavailable, or quarantining immediately downgrades reads.

### Worker re-registration — `api/src/routes/workers.rs`

- `POST /workers` upsert now updates only when the incoming wallet matches the
  stored wallet (`ON CONFLICT ... WHERE worker_registrations.wallet_address =
  EXCLUDED.wallet_address`). A same-wallet re-registration updates capabilities,
  status, heartbeat and timestamp while preserving the worker id and wallet.
- A conflicting-wallet re-registration returns **409 Conflict** and leaves the
  stored row (wallet, capabilities, status) untouched, instead of accepting the
  caller's capabilities or taking over the identity.

### Reconciled (no code change)

- Scheduled PoP challenges and TTL purge were already wired: `api/src/main.rs`
  runs `purge_expired_evidence` and `schedule_pop_challenges(…, 50)` on a 15-min
  maintenance tick, with DB-backed tests in `routes/evidence.rs` and
  `routes/providers.rs` plus the fail-closed no-oracle-key test. Book/CURRENT
  statements calling scheduled PoP "pending" were stale and are corrected here.

## Verification (executed locally 2026-12-15)

| Gate | Result |
| --- | --- |
| `cargo test -p terra-api routes::evidence -- --test-threads=1` with `DATABASE_URL` | 17/17 passed (new DB-backed multi-class/fresh-PoP/inactive/quarantine test + pure status test) |
| `cargo test -p terra-api routes::workers -- --test-threads=1` with `DATABASE_URL` | 2/2 passed (same-wallet update; conflicting-wallet 409 + preserved row) |
| `cargo test -p terra-api -- --test-threads=1` with throwaway Postgres 16 + PostGIS, migrations `0001`–`0070` | **333/333 passed** |
| `cargo fmt --all -- --check` | clean |
| `CARGO_INCREMENTAL=0 cargo clippy --workspace --all-targets -- -D warnings` | clean |

## Gaps / next

- No migration was required: verification is computed from existing
  `provider_replicas`/`storage_providers` data (migrations 0037/0046/0049/0053).
- Uploads remain `unverified` until independent replicas are registered and
  pass PoP; the upload route itself does not auto-create replica rows, and
  `auto_register_replicas` remains unused.
- Hosted devnet still lacks `VRF_ORACLE_PUBKEY` and durable object-store
  credentials (Q-032/R-035), so live challenges/verification stay fail-closed.
- `POST /workers` remains unauthenticated (the existing console calls it
  without signed headers); the conflict guard prevents identity takeover but
  does not prevent a caller from registering new worker ids. *(Resolved in
  Sprint 077: worker mutations require wallet signatures and the console signs
  with the connected wallet.)*
- No deployment; migrations `0066`–`0070` remain unapplied on Supabase.
