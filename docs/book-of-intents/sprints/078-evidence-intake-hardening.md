# Sprint 078 — Evidence intake hardening: magic-byte sniffing, image and archive limits

Date: 2026-12-15.

Sprint F's scope called for quarantine intake with "hash, MIME sniffing,
size/page/pixel and expansion-ratio limits; reject before anything is
anchored". The implementation only had a declared content-type allow-list and
a size cap. This sprint adds pure, dependency-free intake checks in a new
`api/src/intake.rs` module and wires them into the signed upload route; flagged
uploads remain quarantined (stored but blocked from serving) until reviewed,
matching the existing policy.

## Code — `terra-core/api/src/intake.rs`, `api/src/routes/evidence.rs`

- **Magic-byte MIME sniffing** from leading bytes only (no parsing of
  untrusted formats in the API process): JPEG, PNG, GIF87a/89a, WebP, PDF,
  ZIP, GZIP, SVG (XML/`<svg` prefix), HTML (`<html`/doctype), JSON (`{`/`[`),
  and valid UTF-8 text. A declared content type that does not match the
  detected kind is quarantined with a `content type mismatch` reason;
  `text/plain`/`text/csv` accepted as text for any valid UTF-8 text kind.
- **Image limits**: header-only dimension parsing for PNG (IHDR), GIF (logical
  screen descriptor), JPEG (SOF markers), and WebP (`VP8 `, `VP8L`, `VP8X`).
  Enforces `EVIDENCE_MAX_IMAGE_PIXELS` (default 50,000,000),
  `EVIDENCE_MAX_IMAGE_DIMENSION` (default 32,768, hard cap 100,000), and
  rejects malformed/truncated images. No full pixel decoding occurs.
- **Archive expansion limits**: ZIP central-directory parsing (no extraction,
  ZIP64 rejected) counts entries and sums declared uncompressed sizes;
  GZIP uses trailing ISIZE. Enforces `EVIDENCE_MAX_ARCHIVE_ENTRIES` (default
  1,000), `EVIDENCE_MAX_ARCHIVE_UNCOMPRESSED_BYTES` (default 256 MiB), and
  `EVIDENCE_MAX_ARCHIVE_EXPANSION` (default 100×), with hard caps on tunables.
  Malformed archives are quarantined.
- **Wiring**: `upload_evidence` builds `IntakePolicy::from_env()` and passes
  the raw bytes to the policy; the reason is stored in `quarantine_reason` and
  quarantined files remain blocked from `GET /evidence/{id}/file`.

## Verification (executed locally 2026-12-15)

| Gate | Result |
| --- | --- |
| `cargo test -p terra-api intake::tests -- --test-threads=1` | **6/6 passed** (bad type/size/mismatch, valid text/JSON/PDF, image pixel/dimension caps, JPEG/GIF/WebP header parsing, ZIP/GZIP expansion limits, SVG sniff) |
| `cargo test -p terra-api routes::evidence -- --test-threads=1` with `DATABASE_URL` | **18/18 passed** (new DB-backed upload-route test: mislabeled PNG quarantined with mismatch reason and download blocked with 403) |
| `cargo test -p terra-api -- --test-threads=1` with throwaway Postgres 16 + PostGIS, migrations `0001`–`0070` | **344/344 passed** |
| `cargo fmt --all -- --check` | clean |
| `CARGO_INCREMENTAL=0 cargo clippy --workspace --all-targets -- -D warnings` | clean |

## Gaps / next

- Expansion checks use archive-declared sizes only; no sandboxed decompression
  or malware scanning exists in the API process (RFC-017 invariant: untrusted
  content must be parsed only in an isolated sandbox worker). A forged ZIP
  central directory is not detected without that worker.
- PDF page limits, encrypted-original threshold-key handling, active-content
  disarming/CDR, keyed commitments, and filename/metadata sanitization remain
  unimplemented (REQ-047–REQ-049 remain partial/spec-only accordingly).
- Hosted object-store provisioning and always-on intake remain founder-gated
  (Q-032/R-035); no deployment; migrations `0066`–`0070` still unapplied on
  Supabase.
