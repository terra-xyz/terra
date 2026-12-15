# Sprint 079 — Evidence verification read-model surface in the frontend

Date: 2026-12-15.

Sprint 076 added derived evidence verification fields and
`GET /evidence/{id}/verification`, and Sprint 078 added quarantine reasons,
but the frontend `EvidenceUpload` type and media gallery ignored them: every
upload looked the same, quarantined files rendered broken previews against a
403 endpoint, and the verification detail route had no client. This sprint
surfaces the honest verification state in the media gallery and cleans up the
stale console note that claimed wallet-key verification was unimplemented.

## Frontend — `terra-web`

- `src/lib/evidence.ts`: `EvidenceUpload` now carries `quarantined`,
  `quarantine_reason`, `verified`, `verification_status`, and
  `verified_replica_count`; added `EvidenceVerification`/`EvidenceReplicaProof`
  types and `getEvidenceVerification(id)` (`GET /evidence/{id}/verification`);
  `uploadEvidence` returns the actual `EvidenceUploadResult` shape (upload
  response has no derived status until the list read).
- `src/components/panels/MediaPanel.tsx`: thumbnails show a verified /
  unverified / quarantined badge; quarantined uploads render a placeholder
  instead of loading the blocked file URL, and their lightbox shows the
  quarantine reason; opening a non-quarantined upload fetches the verification
  report and shows verified replica count + provider classes when present.
- `src/index.css`: status badge/chip and quarantine-note styles.
- `src/lib/locale.tsx`: status/replica strings in en/fr/ru/zh.
- `src/lib/backendConsole.ts`: added `GET /evidence/:id/verification`; updated
  the evidence-upload workbench note to point at the atlas media upload /
  wallet-signed clients instead of claiming wallet-key verification is absent.
- `src/lib/evidence.test.ts`: 3 tests for filtered list + status fields,
  verification report client, and canonical signed multipart upload payload.

## Verification (executed locally 2026-12-15)

| Gate | Result |
| --- | --- |
| `tsc -b --noEmit` | clean |
| `eslint .` | 0 problems |
| `vitest run` | **150/150 passed** (14 files; +3 evidence client tests) |
| `vite build` + `check-bundle` | PASS (entry 330.9 KB gz / initial total 338.0 KB gz ≤ 360; Cesium lazy 1072.0 KB gz ≤ 1200; total 1916.3 KB gz ≤ 1950) |

## Gaps / next

- Gallery displays verification state from the last API read; it does not poll
  or request a re-challenge.
- Upload response still omits derived status; the client refreshes the list
  after upload.
- No backend changes; API baseline remains **344/344** with a local DB.
- No deployment; migrations `0066`–`0070` still unapplied on Supabase.
