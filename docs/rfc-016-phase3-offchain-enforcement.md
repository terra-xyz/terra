# RFC-016 Phase 3 — Off-chain privacy enforcement and PQ root of trust

Status: **partially implemented** on `dev` (updated 2026-12-18; privacy cache/provider notification hardening).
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

`api/src/privacy.rs` normalizes subjects (trim + lowercase), picks the latest
version per subject, ignores expired protocol restrictions, and merges active
local measures. Rules:

1. `PUBLIC` and `RESTORED` are public.
2. `REDACTED` allows the record but replaces protected content.
3. `RESTRICTED`, `PRIVATE`, `TEMPORARILY_PROTECTED`, `UNDER_REVIEW`,
   `WITHDRAWN_FROM_PUBLIC_ACCESS` require an owner/authority view.
4. `TOMBSTONED` returns 404 for public reads.
5. A local measure may protect a public subject but **can never weaken** an
   already restrictive protocol decision.
6. Local measures expire within 7 days and are audited when created or lifted.

When one resource links several subjects (package id, component id, physical
entity id), the most restrictive verdict wins.

### Route enforcement

Enforcement verdicts are applied in route handlers that resolve linked
subjects (`components`, `evidence`, `parcels`, `stories`, and `manifests`
including signed/PQ lists and gets), while a global middleware applies a
default privacy-safe `Cache-Control: no-store` to `/api/v1` responses unless a
route sets a narrower policy. Public
component artifacts use `public, max-age=0, must-revalidate` with conditional
ETag 304 so a later privacy state invalidates cached copies. Evidence files add `private, no-store` and redact/404/403 per verdict; parcels
and stories apply owner/authority checks via `CallerAuth`; manifests
redact list/get metadata and suppress signed bodies when not public.
Component enforcement:

- public read blocked → owner/authority gate;
- redacted → protected fields replaced with a placeholder;
- tombstoned → 404;
- restricted responses use `Cache-Control: no-store`.

Other route families still rely on their existing authorization checks. Adding
privacy enforcement to them is a follow-up, not a hidden guarantee.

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
  middleware) and cover components, evidence, parcels, stories and manifests;
  future route families must add subject resolvers. The global middleware
  hardens cache headers globally.
- Migration `0073_privacy_notifications_cache_epochs.sql` adds per-subject cache
  epochs (`privacy_cache_epochs`) and an append-only provider notification
  queue (`privacy_provider_notifications`). Protocol `PrivacyState` mirror
  changes and local-measure create/lift bump the epoch and enqueue
  `redact`/`tombstone`/`restrict`/`restore` notifications per active storage
  provider (or a broadcast row when none exist); providers/authority list and
  acknowledge via `GET/POST /api/v1/privacy/notifications*` and
  `/api/v1/privacy/providers/{provider_id}/notifications*` (API authority or
  registered provider wallet).
- Design decision: redaction happens at the API response layer; providers are
  notified through the poll/ack queue (no outbound webhook or automatic hard
  delete). Cache invalidation uses global `no-store` defaults, per-subject
  cache epochs, and public artifact `max-age=0, must-revalidate` + ETag 304.
- SLH-DSA signing is publisher-side; `terra-crypto` is verify-only. The founder
  ceremony and ADR amendment are still required.
- The keyset root is not yet published on-chain.
- Local measures are a bounded safety valve, not a privacy decision. They expire
  within 7 days and never override a stricter protocol state.
- Live devnet verification of the full checkpoint flow is still pending.

## 6. Verification

Executed 2026-12-10:

- `cargo test -p terra-api --bins` → **288/288** passed (includes 6 privacy and
  5 PQ-root tests; the real SLH-DSA roundtrip is intentionally slow).
- `cargo check -p terra-api --tests` → clean.
- `pnpm test` → **143/143** at sprint close (current baseline **154/154**).
- `pnpm build` → PASS, including the lazy `PqPage` chunk.
- Targeted ESLint on the new/changed frontend files → clean.
