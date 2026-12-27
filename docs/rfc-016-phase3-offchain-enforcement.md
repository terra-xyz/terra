# RFC-016 Phase 3 — Off-chain privacy enforcement and PQ root of trust

Status: **partially implemented** on `dev` (route-family enforcement completed 2026-12-18; baseline synced 2026-12-21 @ `ee2c3d0`: API 373/373 on Postgres `0001`–`0079`, identity BPF 41/41, frontend 319/319, Q-006 soak open, hosted Supabase still `0071`).
Scope: off-chain mirror/enforcement of on-chain privacy decisions, plus an
SLH-DSA root-of-trust checkpoint surface that keeps the expensive signature off
the hot path.

This document records what the API actually does. Where the implementation is
partial, it says so. It does not claim a global middleware, automatic storage
deletion, or an on-chain PQ verifier that does not exist.

## 1. Trust split

| Layer | Primitive | Cost | Role |
| --- | --- | --- | --- |
| Ordinary API auth | ML-DSA-65 (FIPS 204) | 1,952-byte public key, 3,309-byte signature | Day-to-day privileged mirror writes; also accepted alongside Ed25519 during migration |
| Root-of-trust checkpoints | SLH-DSA-SHA2-256s (FIPS 205) | 64-byte public key, **29,792-byte signature** | Irreversible epoch checkpoint over the 32-byte PQ keyset root; verified **off-chain** only |
| On-chain | `pq_keyset_root` / `pq_keyset_epoch` commitments | 32 + 8 bytes | The chain stores commitments only; Solana's 1,232-byte packet limit makes on-chain FIPS 204/205 verification impractical |

The cheap choice is deliberate: ML-DSA-65 protects ordinary operations, while
the large SLH-DSA signature is produced rarely (keyset/epoch checkpoints) and
never travels in a Solana transaction.

## 2. Privacy mirror

Migration `0064_pq_root_and_privacy_enforcement.sql` adds:

- `privacy_states` — append-only, versioned mirror of on-chain `PrivacyState`
  PDAs (`version`, `state`, `expires_at`, `chain_verified`, `restriction_request`,
  `source_pubkey`, `observed_at`).
- `privacy_local_measures` — recorded, expiring local safety measures
  (`state`, `reason_code`, `actor_hash`, `expires_at`, `lifted_at`).
- `privacy_audit_log` — append-only audit records with a hash chain.
- `pq_root_checkpoints` — verified SLH-DSA checkpoint summaries; the full
  signature is stored but is never required by consumers.

`api/src/indexer.rs` mirrors finalized on-chain `PrivacyState` accounts into
`privacy_states`. The API never invents a protocol decision.

### Effective state

`api/src/privacy.rs` canonicalizes subjects before evaluation: a valid 32-byte
base58 account is normalized to lowercase hex (the on-chain/mirror subject form),
opaque subjects are lowercased, and lookups query canonical hex plus legacy
lowercased-base58/base58 variants while folding results back to one canonical
key. It picks the latest version per subject, ignores expired protocol
restrictions, and merges active local measures. Rules:

1. `PUBLIC` and `RESTORED` are public.
2. `REDACTED` allows the record but replaces protected content.
3. `RESTRICTED`, `PRIVATE`, `TEMPORARILY_PROTECTED`, `UNDER_REVIEW`,
   `WITHDRAWN_FROM_PUBLIC_ACCESS` require an owner/authority view.
4. `TOMBSTONED` returns 404 for public reads.
5. A local measure may protect a public subject but **can never weaken** an
   already restrictive protocol decision.
6. Local measures expire within 7 days and are audited when created or lifted.

When one resource links several subjects (parcel id, onchain id, holder, asset,
authority, submitter/verifier/attestor, identity hash, admin/recovery/wallet
binding, or similar), the most restrictive verdict wins. `CallerAuth` /
`caller_auth` verify the signed authority, `x-wallet` Ed25519 wallet, or PQ
headers once per request (replay reuse fails closed); owner comparisons use the
same canonicalization, so base58 and hex wallet forms match.

### Route enforcement

Enforcement verdicts are applied in route handlers that resolve linked
subjects. Covered route families:

- **Identity & content:** `components`, `evidence`, `parcels`, `stories`,
  `manifests` (including signed/PQ lists and gets), and privacy
  controls/notifications.
- **Spatial/parcel-derived reads:** `spatial` (`near`, parcel stats, zone stats,
  zone parcels), `rights` (list/get/parcel), `escrows` (list/get), `disputes`
  (list/get), and `spatial_accounts` (assets, versions, 3D models, snapshots,
  point-in-time history). `zone_stats` recomputes counts and total area per
  caller so restricted geometry/area cannot leak through aggregates (redacted
  parcels remain countable placeholders; their area is excluded).
- **Identity reads:** `identities/{wallet}` and the typed chain mirrors
  (`identity`, `pq-rotation`, `wallets`, `successions`). Sensitive identity
  fields and wallet fields are disclosed only to the API authority, the identity
  primary admin, or the matching wallet as appropriate; payload PII is cleared
  for non-owners.

Public component artifacts use `public, max-age=0, must-revalidate` with
conditional ETag 304 so a later privacy state invalidates cached copies. Evidence
files add `private, no-store` and redact/404/403 per verdict; other protected
associations are redacted at the response layer without mutating stored rows.

Common semantics for covered reads:

- public read blocked/restricted/private → hidden from lists or 404 on single
  reads, except owner (parcel holder, relevant actor wallet, or identity primary
  admin) / API authority exemptions;
- redacted → protected fields replaced with placeholders (wallet/PII fields
  cleared, geometry/area/hashes/amounts zeroed or marked `redacted`) while the
  row/placeholder remains countable where documented;
- tombstoned → omitted/404 unless authorized;
- restricted responses use `Cache-Control: no-store`.
- The frontend sends `x-wallet` on signed identity-mirror writes (`bindIdentity`
  uses `primary_admin`; `recordPqRotation` uses the route wallet) so the API can
  authenticate the owner wallet on signed reads.

Other route modules still rely on their existing authorization checks. The
covered list is the current claim; uncovered families include `activity`,
`assemblies`, `authority_registry`, `cross_border`, `demo_scenarios`, `derived`,
`fusion`, `geo`, `health`, `institutional_signing`, `mirror`, `offline`,
`pilot_zones`, `pq`, `providers`, `reconstruction`, `recovery`, `runtime`,
`settlement`, `staking`, `subdivision`, `threshold_credentials`, `vaults`,
`workers`, `world_registry`, and `zk_proofs`. Adding privacy subject resolvers to
those is a follow-up, not a hidden guarantee.

### Privacy endpoints

Public read model (no protected content):

```text
GET  /api/v1/privacy/states?limit=100&non_public=true
GET  /api/v1/privacy/states/{subject}
GET  /api/v1/privacy/status
```

Authenticated and audited controls:

```text
GET    /api/v1/privacy/audit?subject=...&limit=100
POST   /api/v1/privacy/local-measures
DELETE /api/v1/privacy/local-measures/{id}
```

The authenticated routes accept an Ed25519 authority/wallet signature or a PQ
signature (`PqSignature <base64>` with `x-timestamp`, `x-body-hash`) from the
configured ML-DSA-65 or SLH-DSA authority key. Replay protection is shared with
the existing signed-request path.

## 3. SLH-DSA root checkpoints

`api/src/pq_root.rs` defines the canonical signed message:

```text
"terra.pq.root.v1\0"
keyset_root        32 bytes
keyset_epoch       u64 little-endian
authorizes_len     u16 little-endian (byte length)
authorizes         UTF-8 bytes
payload            canonical compact JSON
```

The FIPS 205 external-interface context string is `terra-pq-root-v1`.
Verification is fail-closed:

- no configured `API_SLH_DSA_AUTHORITY_PUBKEY` → reject;
- malformed root/signature → reject;
- checkpoint older than 7 days, or issued more than 5 minutes in the future →
  reject;
- invalid signature → reject.

Accepted checkpoints are idempotent by `message_digest` (SHA-256 of the signed
bytes). The API publishes the root, epoch, digest and metadata; consumers do not
need the 29,792-byte signature.

### Root endpoints

```text
POST /api/v1/pq/root/checkpoints         verify + store a checkpoint
GET  /api/v1/pq/root/checkpoints         list (newest epoch first)
GET  /api/v1/pq/root/checkpoints/latest  latest summary
GET  /api/v1/pq/root/checkpoints/{id}    full checkpoint (includes signature)
GET  /api/v1/pq/root/status              configured key + latest summary
POST /api/v1/pq/root/keyset              compute the 32-byte PQ keyset root
```

`POST /pq/root/checkpoints` is authorized by the checkpoint body signature
itself. An Ed25519 or ordinary PQ request header is not a substitute for the
SLH-DSA root signature.

### Keyset root

`POST /pq/root/keyset` accepts a list of active signature leaves:

```json
[
  { "algorithm_id": 2, "public_key_hex": "…" }
]
```

It checks the algorithm registry (active signature schemes only), enforces each
public-key length, and returns a SHA3-256 Merkle root via
`terra_crypto::pq_keyset_root`. It costs no signature and writes nothing.

## 4. Frontend

`terra-web/src/pages/PqPage.tsx` (`/pq`) shows:

- SLH-DSA root status, checkpoint count and latest checkpoint;
- a multi-leaf PQ keyset-root calculator;
- privacy counters, mirrored states, a subject lookup and recorded versions.

The page uses the typed client methods in `src/lib/api.ts`. English locale keys
were added; other locales fall back to English. The browser does not submit root
checkpoints because that is an operator/ceremony action, not a public write.

## 5. Honest residual gaps

- Enforcement verdicts are route-specific (not a universal subject-resolving
  middleware). Covered families are components, evidence, parcels, stories,
  manifests, privacy controls/notifications, spatial, rights, escrows, disputes,
  spatial accounts, and identity reads/chain mirrors. The uncovered public route
  modules listed above still rely on existing authorization checks; future route
  families must add subject resolvers.
- Redaction happens at the API response layer; stored rows/bytes are not deleted,
  and clients that already fetched protected data are not retroactively
  scrubbed. Provider notification is poll/ack only (no outbound webhook or
  automatic hard delete). Cache invalidation uses global `no-store` defaults,
  per-subject cache epochs, and public artifact `max-age=0, must-revalidate` +
  ETag 304.
- Migration `0073_privacy_notifications_cache_epochs.sql` adds per-subject cache
  epochs (`privacy_cache_epochs`) and an append-only provider notification
  queue (`privacy_provider_notifications`). Protocol `PrivacyState` mirror
  changes and local-measure create/lift bump the epoch and enqueue
  `redact`/`tombstone`/`restrict`/`restore` notifications per active storage
  provider (or a broadcast row when none exist); providers/authority list and
  acknowledge via `GET/POST /api/v1/privacy/notifications*` and
  `/api/v1/privacy/providers/{provider_id}/notifications*` (API authority or
  registered provider wallet). Hosted Supabase remains at `0071` (repo has `0001`–`0079`; `0072`–`0079`
  remain operator-gated; current baseline 2026-12-21 @ `ee2c3d0` is API 373/373,
  identity BPF 41/41, frontend 319/319; Q-006 soak open).
- SLH-DSA signing is publisher-side; `terra-crypto` is verify-only. The founder
  ceremony and ADR amendment are still required.
- The keyset root is not yet published on-chain.
- Local measures are a bounded safety valve, not a privacy decision. They expire
  within 7 days and never override a stricter protocol state.
- Live devnet verification of the full checkpoint flow is still pending.

## 5.1 Reconstruction amendment cross-reference (2026-12-26, recorded 2026-12-27)

The reconstruction amendment (RFC-015 §3–§4/§10, RFC-014 §16, Chapter 11
§11.9–§11.11) adds component/package fields and compute/CAD routes but does not
create a separate privacy mechanism:

- New component-package fields (`evidence_support_map`, source/manifest digests,
  `asset_kind`, tolerance profile, accuracy input) remain governed by the same
  subject resolution/redaction path in `routes/components.rs`; protected
  components stay hidden/redacted and tombstones still return not-found.
- Compute offers must declare privacy classes explicitly for non-public work
  (empty list ⇒ public only); privacy eligibility is fail-closed and cannot be
  bypassed by cost or sponsorship.
- New amendment routes (`/api/v1/reconstruction/*`) use existing signed-request
  verification and do not weaken route-family privacy enforcement.
- Hosted Supabase remains at **0082**; migration `0083_reconstruction_amendment.sql`
  is local/test-only and must not be described as hosted-applied.

## 6. Verification

Executed 2026-12-18 (local):

- `cargo test -p terra-api -- --test-threads=1` against throwaway Postgres 16
  with migrations `0001`–`0073`: **366/366** passed (11 new privacy/route
  regression tests plus updated signed identity-mirror tests; the real SLH-DSA
  roundtrip remains intentionally slow).
- `cargo fmt --all -- --check` and
  `cargo clippy -p terra-api --all-targets -- -D warnings`: clean.
- Frontend: `eslint .` clean; `vitest run` **234/234** (31 files; includes 2 new
  `api.test.ts` tests for `x-wallet` on signed identity/PQ requests); production
  build + `check-bundle.mjs` PASS (entry **339.1 KB gz**, initial **346.5 KB gz**,
  lazy Cesium **1002.0 KB gz**, total **1990.7 KB gz**, within 340/360/1200/2000
  budgets).
- Sprint 097 commits `a2a0a15` + `94ddfee` CI run `50390286200` completed
  success across all jobs (earlier `a2a0a15` run `50372696291` failed only API
  Tests from parallel zone interference, fixed in `94ddfee`); Pages run
  `50372696315` succeeded for `a2a0a15` and serves `assets/index-DC7xSsYt.js`
  (no Pages run for docs/API-only `94ddfee`); prior `ec1c022` CI run
  `50354747115` was also green.
