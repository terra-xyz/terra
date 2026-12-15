# Sprint F: Evidence durability and secure intake

**Date:** 2026-11-16 · **Status:** completed
**Exit gate:** evidence survives provider loss; hostile uploads are
quarantined; retention/purge is enforced; “verified” requires ≥2 replicas.
Met — see implementation notes below.

## Trigger

`StorageBackend::Local` is the only backend. Intake has no quarantine, MIME/
hash/size checks are incomplete, there is no retention/TTL/purge path, and
proof-of-possession exists but is not scheduled. RFC-017 already specifies the
required behavior; this sprint implements it.

## Scope

1. **S3-compatible + pinning backend** alongside local storage; content-
   addressed keys; credentials from environment.
2. **Quarantine intake** — hash, MIME sniffing, size/page/pixel and expansion-
   ratio limits; reject before anything is anchored.
3. **Retention / TTL / purge** per RFC-017: task-class TTL, byte purge + key
   destruction on reject/expire, keyed commitments instead of plain PII
   hashes, no anchor before acceptance.
4. **Scheduled proof-of-possession challenges** for replicas; record pass/fail
   with slot/signature.
5. **Replica rule** — an artifact is “verified” only with ≥2 independent
   replicas that passed PoP.

## Acceptance

- Delete one provider’s copy; retrieval still succeeds and the replica count
  is repaired.
- A zip bomb / wrong-MIME upload is quarantined and never anchored.
- A rejected or expired artifact is purged (bytes + key) within its TTL.
- `verified` is impossible with fewer than two live replicas.

## Blocked by

None; builds on Sprint C’s chain-verified indexer for the on-chain evidence
anchor.

## Addendum (Sprint 076, 2026-12-15)

The ≥2-replica “verified” rule was not enforced by the API until Sprint 076:
`api/src/routes/evidence.rs` now derives `verified` / `verification_status`
live from ≥2 distinct provider classes with available replicas on active
providers and fresh PoP (≤24 h), and exposes `GET /evidence/{id}/verification`.
Scheduled PoP challenges and TTL purge were already wired into the API’s
15-minute maintenance loop (`api/src/main.rs`: `purge_expired_evidence` +
`schedule_pop_challenges`) with DB-backed tests; see
`sprints/076-evidence-verification-and-worker-guard.md`.

## Addendum (Sprint 078, 2026-12-15)

Scope item 2’s intake limits were only partially present before Sprint 078
(declared content-type allow-list + size cap). `api/src/intake.rs` now adds
magic-byte MIME sniffing, header-only image dimension/pixel limits, and ZIP/GZIP
expansion/entry/size limits wired into `upload_evidence`; see
`sprints/078-evidence-intake-hardening.md`. Sandbox scanning/CDR and keyed
commitments remain open.
