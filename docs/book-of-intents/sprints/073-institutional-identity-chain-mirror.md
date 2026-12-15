# Sprint 073 — Institutional identity chain mirror

Date: 2026-12-15. Sprint 072 left one explicit gap: the API had no chain
mirror for `terra_identity` institutional accounts, so
`GET /institutional-identity/{identity_hash}` failed closed with a pointer to
the PDA instead of returning real state. This sprint adds a typed,
provenance-tagged indexer projection for the two institutional account types
and wires the read routes to it. No on-chain program change.

## Storage — `api/migrations/0069_institutional_identity_mirror.sql`

| Table | Contents |
| --- | --- |
| `institutional_identities` | One row per `InstitutionalIdentity` PDA: `identity_hash` (hex, unique), `name`, `authority_wallet`, `members` JSONB, `member_count`, `required_signatures`, `status`, `created_at`, `updated_at`, ADR-026 provenance columns (`chain_verified`, `chain_slot`, `chain_signature`), `mirrored_at`, and a trigger-computed `mirror_hash` over all fields. |
| `institutional_signatures` | One row per `InstitutionalSignature` PDA: `institutional_identity` (PDA), `action_hash`, `signer_wallets` JSONB, `signer_count`, `signed_at`, provenance columns, `mirrored_at`, trigger-computed `mirror_hash`, unique `(institutional_identity, action_hash)`. |

Rows are written only by the indexer from decoded on-chain bytes; no client
route writes them.

## Indexer — `api/src/identity_indexer.rs`

- Parses Anchor `InstitutionalIdentity` and `InstitutionalSignature` buffers
  with discriminators pinned to the identity IDL and verified in a unit test
  against `sha256("account:" + name)[..8]`. Trailing Anchor padding is
  tolerated; wrong discriminator, truncation, invalid UTF-8, oversized name,
  `member_count`/`signer_count` outside `1..=8`, a zero member inside the
  declared range, `status > 2`, or a threshold outside `1..=member_count` is
  rejected (fail closed). Default padding slots are dropped from the JSON
  member/signer lists.
- Uses the same two-phase RPC read as the registry indexer (header-only
  8-byte discriminator scan, then batched `getMultipleAccounts`) and resolves
  provenance via `getSignaturesForAddress`. Without a real non-failing
  transaction the row is stored `chain_verified = FALSE`, `chain_slot = NULL`,
  `chain_signature = NULL`.
- `run_indexer` polls the identity program after each successful registry
  poll. An identity poll failure logs a warning and does not break or back off
  the registry mirror; per-account decode/DB failures are isolated.

## Read routes — `api/src/routes/institutional_signing.rs`

- `GET /institutional-identity/{identity_hash}` now returns the mirrored
  fields (`pda`, `identity_hash`, `name`, `authority_wallet`, `members`,
  `member_count`, `required_signatures`, `status` + `status_label`,
  `created_at`, `updated_at`, provenance and `mirrored_at`, `available`,
  `note`) and returns **404** when no row is mirrored. It never fabricates
  zeros.
- `GET /institutional-signature/verify/{identity_hash}/{action_hash}` keeps
  the unsigned verify instruction plus off-chain PQ signatures and now also
  includes `onchain_signature` — the mirrored on-chain signature record
  (`pda`, signer wallets/count, `signed_at`, provenance) when present, `null`
  otherwise.

## Audit — `api/src/routes/mirror.rs`

`GET /mirror/audit` now also covers `institutional_identities` and
`institutional_signatures`: recomputes the same hash SQL as the migration
triggers and flags unverified rows exactly like the other mirror tables.

## Verification (executed locally 2026-12-15)

| Gate | Result |
| --- | --- |
| `cargo test -p terra-api -- --test-threads=1` with `DATABASE_URL` (throwaway Postgres 16 + PostGIS, migrations `0001`–`0069`) | **321/321 passed** (4 new decoder unit tests, 1 institutional mirror route test, 1 audit hash test) |
| `cargo clippy --workspace --all-targets -- -D warnings` | clean |
| `cargo fmt --check` | clean |

## Gaps / next

- Migration `0069` is applied only to the throwaway local test cluster, not to
  hosted Supabase yet; nothing is deployed.
- The mirror reflects the last indexer poll (60 s default); reads report
  provenance so a client can see whether a real transaction was resolved.
- Other `terra_identity` account types (`Identity`, `PqRotation`,
  `Succession`) are still not mirrored by the typed indexer (the generic
  registry mirror only covers the registry program).
- Institutional credential semantics (REQ-020) remain gated on Q-003/Q-004;
  PQ key rotation remains Q-039.
