# Sprint 075 — Identity, PQ rotation, and succession chain mirrors

Date: 2026-12-15. Sprint 073 added typed mirrors for the two institutional
`terra_identity` account types; the remaining three `Identity`, `PqRotation`,
and `Succession` accounts were still not typed-mirrored (the generic registry
mirror only covers `terra_registry`). This sprint extends the identity indexer
to all five account types, adds typed storage and fail-closed read routes for
the remaining three, prunes closed rotation PDAs, and audits the new tables.
No on-chain program change.

## Storage — `api/migrations/0070_identity_accounts_mirror.sql`

| Table | Contents |
| --- | --- |
| `identity_accounts` | One row per `Identity` PDA: `identity_hash` (hex, unique), `owner`, `recovery`, `parcel_count`, `created_at`, `updated_at`, `pending_revocation`, `pending_new_owner`, `revoke_after`, `pq_keyset_root`, `pq_keyset_epoch`, ADR-026 provenance columns (`chain_verified`, `chain_slot`, `chain_signature`), `mirrored_at`, and a trigger-computed `mirror_hash`. |
| `pq_rotations` | One row per live `PqRotation` PDA: `identity` (PDA, unique), `new_root`, `new_epoch`, `requested_at`, `effective_at`, `requested_by`, provenance columns, `mirrored_at`, trigger-computed `mirror_hash`. |
| `succession_accounts` | One row per `Succession` PDA: `identity` (PDA), `successor`, `kind`, `requested_at`, `effective_at`, `grace_secs`, `required`, `validations_count`, `validators` JSONB, `endorsers` JSONB, `endorsers_count`, provenance columns, `mirrored_at`, trigger-computed `mirror_hash`, unique `(identity, successor)`. |

These tables are deliberately separate from the app-level writable
`identities` / `successions` tables from migration `0006`: every new row is
written only by the indexer from decoded on-chain bytes, so no client route can
masquerade as chain-derived state.

## Indexer — `api/src/identity_indexer.rs`

- Decodes all five `terra_identity` account types. All five discriminators are
  pinned to the identity IDL and verified in a unit test against
  `sha256("account:" + name)[..8]`.
- Parsers fail closed on malformed buffers:
  - `Identity`: zero `identity_hash`/`owner`, invalid bool byte, or pending
    revocation without a nonzero target and `revoke_after > 0` is rejected. A
    zero `recovery` wallet is accepted (guardianship revocation clears it).
  - `PqRotation`: zero `identity`/`new_root`/`requested_by`, epoch `0`, or
    `effective_at < requested_at` is rejected.
  - `Succession`: zero `identity`/`successor`, `kind > 4`, invalid and duplicate
    validators/endorsers, threshold outside `1..=validators.len()`,
    guardianship kinds (`3`/`4`) with threshold below `3`, endorsers outside the
    declared validator set, or `validations_count != endorsers_count` /
    `> required` are rejected. Default zero validator padding is dropped.
- The header scan accepts any of the five discriminators and fetches full
  accounts in batches; upserts use the same ADR-026 provenance resolution and
  per-account isolation as Sprint 073.
- After a complete header scan, `prune_pq_rotations` deletes mirrored
  `pq_rotations` rows whose PDA is absent from the scan. Cancel/apply close the
  on-chain `PqRotation` PDA, so a missing row is a closed rotation rather than
  a stale mirror. `Identity` and `Succession` PDAs are not closed on-chain.

## Read routes — `api/src/routes/identities.rs`

- `GET /identities/chain/{identity_hash}` serves `ChainIdentityView` from
  `identity_accounts` (owner, recovery, counts/timestamps, pending revocation
  fields, PQ keyset root/epoch, provenance). Returns **404** with the derived
  PDA when the mirror has no row; never fabricates zeros.
- `GET /identities/chain/{identity_hash}/pq-rotation` returns the live pending
  rotation for the identity (joined through `pq_rotations.identity` →
  `identity_accounts.pda`), or **404** when none is mirrored/pending.
- `GET /identities/chain/{identity_hash}/successions` requires the identity
  itself to be mirrored (404 otherwise) and lists its `succession_accounts`
  ordered by `requested_at DESC, successor`, including `kind_label`
  (`successor`, `recovery`, `transfer`, `guardianship`,
  `court-appointed-guardian`).
- Existing app-level identity/succession write routes are unchanged.

## Audit — `api/src/routes/mirror.rs`

`GET /mirror/audit` now also covers `identity_accounts`, `pq_rotations`, and
`succession_accounts`, recomputing the same hash SQL as the migration triggers
and reporting hash mismatches plus unverified rows.

## Verification (executed locally 2026-12-15)

| Gate | Result |
| --- | --- |
| `cargo test -p terra-api -- --test-threads=1` with `DATABASE_URL` (throwaway Postgres 16 + PostGIS, migrations `0001`–`0070`) | **329/329 passed** (6 new identity_indexer unit/prune tests, 1 chain-mirror route test, 1 audit hash test) |
| `cargo clippy --workspace --all-targets -- -D warnings` | clean |
| `cargo fmt --all -- --check` | clean |

## Gaps / next

- Migration `0070` is applied only to the throwaway local test cluster, not to
  hosted Supabase yet; nothing is deployed. Migrations `0066`–`0070` remain
  unapplied on Supabase.
- The mirror reflects the last indexer poll (60 s default); reads report
  provenance so a client can see whether a real transaction was resolved.
- All five `terra_identity` account types are now typed-mirrored; the generic
  `chain_accounts` table still covers only `terra_registry` accounts.
- Institutional credential semantics (REQ-020) remain gated on Q-003/Q-004; PQ
  key rotation remains Q-039; devnet program upgrades and the founder root
  ceremony remain pending.
