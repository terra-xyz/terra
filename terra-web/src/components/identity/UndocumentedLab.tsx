import { useMemo, useState } from 'react'
import { UserCheck } from 'lucide-react'
import { MHE_ACTION, type MheEdge } from '../../lib/assurance'
import {
  evaluateUndocumentedAssurance,
  type PhysicalEvidenceAttestation,
} from '../../lib/undocumented'

const NOW = 1_800_000_000
const MANIFEST_HASH = 'cd'.repeat(32)
const CERT_COMMITMENT = 'ab'.repeat(32)

export default function UndocumentedLab() {
  const [communityRoots, setCommunityRoots] = useState(2)
  const [birthCertConfirmed, setBirthCertConfirmed] = useState(true)
  const [validators, setValidators] = useState(2)

  const result = useMemo(() => {
    const edges: MheEdge[] = Array.from({ length: communityRoots }, (_, index) => ({
      fromIdentity: `introducer-${index + 1}`,
      toIdentity: 'target-person',
      fromRoot: `community-root-${index + 1}`,
      action: MHE_ACTION.INTRODUCTION,
      scope: 'personhood',
      expiresAt: 0,
      revokedAt: 0,
    }))
    const attestations: PhysicalEvidenceAttestation[] = Array.from(
      { length: validators },
      (_, index) => ({
        validatorId: `validator-${index + 1}`,
        independentRoot: `validator-root-${index + 1}`,
        capabilityLevel: 2,
        attested: true,
        evidenceManifest: MANIFEST_HASH,
      }),
    )
    return evaluateUndocumentedAssurance({
      targetIdentity: 'target-person',
      edges,
      now: NOW,
      birthCertificate: birthCertConfirmed
        ? { ocrExtracted: true, commitmentHex: CERT_COMMITMENT, validatorConfirmed: true }
        : undefined,
      physicalEvidence:
        attestations.length > 0
          ? { manifestHash: MANIFEST_HASH, attestations }
          : undefined,
    })
  }, [communityRoots, birthCertConfirmed, validators])

  return (
    <section className="dm-panel space-y-3" aria-label="Undocumented assurance lab">
      <div className="flex items-start gap-2">
        <UserCheck size={16} className="mt-0.5 shrink-0" />
        <div>
          <h2 className="text-sm font-semibold">Undocumented person: A0 → A1 → A2</h2>
          <p className="text-xs text-muted">
            Reference lab (browser-only; no API or chain transaction). A0 existence
            needs no document and is never excluded. A1 needs independent
            community roots; A2 adds a birth-certificate OCR extract confirmed by
            a validator plus a physical-evidence validator quorum.
          </p>
        </div>
      </div>

      <div className="grid gap-2 sm:grid-cols-3 text-xs">
        <label className="text-muted block">
          Independent community roots
          <select
            className="dm-input mt-1"
            value={communityRoots}
            onChange={(event) => setCommunityRoots(Number(event.target.value))}
          >
            <option value={0}>0</option>
            <option value={1}>1 (same root threshold not met)</option>
            <option value={2}>2</option>
            <option value={3}>3</option>
          </select>
        </label>
        <label className="text-muted block">
          Documented birth certificate
          <select
            className="dm-input mt-1"
            value={birthCertConfirmed ? 'yes' : 'no'}
            onChange={(event) => setBirthCertConfirmed(event.target.value === 'yes')}
          >
            <option value="no">None (still A0-eligible)</option>
            <option value="yes">OCR extract + validator confirmed</option>
          </select>
        </label>
        <label className="text-muted block">
          Physical-evidence validators
          <select
            className="dm-input mt-1"
            value={validators}
            onChange={(event) => setValidators(Number(event.target.value))}
          >
            <option value={0}>0</option>
            <option value={1}>1</option>
            <option value={2}>2 distinct roots</option>
          </select>
        </label>
      </div>

      <div className="rounded border p-2 text-xs space-y-1">
        <div className="flex flex-wrap items-center gap-2">
          <span className="font-semibold">Level {result.level}</span>
          <span className="text-[10px] px-1.5 py-0.5 rounded border">
            protocolExcluded: {String(result.protocolExcluded)}
          </span>
          <span className="text-[10px] px-1.5 py-0.5 rounded border">
            community roots {result.communityRoots} · validators {result.validatorRoots}
          </span>
        </div>
        {result.reasons.map((reason) => (
          <p key={reason} className="text-muted">
            {reason}
          </p>
        ))}
        {result.missingForA2.length > 0 && (
          <p className="text-amber-700">
            Missing for A2: {result.missingForA2.join('; ')}
          </p>
        )}
      </div>
    </section>
  )
}
