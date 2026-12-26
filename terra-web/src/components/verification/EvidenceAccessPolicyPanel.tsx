import { useMemo, useState } from 'react'
import { Eye, ShieldCheck } from 'lucide-react'
import {
  evaluateEvidenceAccess,
  type EvidencePurpose,
  type EvidenceRequesterKind,
  type EvidenceSensitivity,
} from '../../lib/evidenceAccess'

const SENSITIVITIES: EvidenceSensitivity[] = ['public', 'personal', 'sensitive', 'restricted']
const PURPOSES: EvidencePurpose[] = [
  'public-participation',
  'validation',
  'dispute',
  'research',
  'owner-management',
  'unrelated',
]
const REQUESTERS: EvidenceRequesterKind[] = [
  'anonymous',
  'contributor',
  'validator',
  'authority',
  'owner',
]

export default function EvidenceAccessPolicyPanel() {
  const [sensitivity, setSensitivity] = useState<EvidenceSensitivity>('personal')
  const [purpose, setPurpose] = useState<EvidencePurpose>('public-participation')
  const [requesterKind, setRequesterKind] = useState<EvidenceRequesterKind>('anonymous')
  const [consent, setConsent] = useState(false)
  const [original, setOriginal] = useState(true)

  const decision = useMemo(
    () => evaluateEvidenceAccess({ sensitivity, purpose, requesterKind, consent, original }),
    [sensitivity, purpose, requesterKind, consent, original],
  )

  return (
    <section className="dm-panel space-y-3" aria-label="Evidence access policy">
      <div className="flex items-start gap-2">
        <Eye size={16} className="mt-0.5 shrink-0" />
        <div>
          <h2 className="text-sm font-semibold">Evidence access policy</h2>
          <p className="text-xs text-muted">
            Public participation defaults to Tier 0 attribute proofs — never
            anonymous access to original uploads. Originals require explicit
            consent and a legitimate purpose; restricted originals stay limited
            to authority requests.
          </p>
        </div>
      </div>

      <div className="grid gap-2 sm:grid-cols-2 lg:grid-cols-3 text-xs">
        <label className="text-muted block">
          Sensitivity
          <select
            className="dm-input mt-1"
            value={sensitivity}
            onChange={(e) => setSensitivity(e.target.value as EvidenceSensitivity)}
          >
            {SENSITIVITIES.map((value) => (
              <option key={value} value={value}>
                {value}
              </option>
            ))}
          </select>
        </label>
        <label className="text-muted block">
          Purpose
          <select
            className="dm-input mt-1"
            value={purpose}
            onChange={(e) => setPurpose(e.target.value as EvidencePurpose)}
          >
            {PURPOSES.map((value) => (
              <option key={value} value={value}>
                {value}
              </option>
            ))}
          </select>
        </label>
        <label className="text-muted block">
          Requester
          <select
            className="dm-input mt-1"
            value={requesterKind}
            onChange={(e) => setRequesterKind(e.target.value as EvidenceRequesterKind)}
          >
            {REQUESTERS.map((value) => (
              <option key={value} value={value}>
                {value}
              </option>
            ))}
          </select>
        </label>
        <label className="flex items-center gap-2 text-muted">
          <input
            type="checkbox"
            checked={consent}
            onChange={(e) => setConsent(e.target.checked)}
          />
          Explicit uploader/subject consent
        </label>
        <label className="flex items-center gap-2 text-muted">
          <input
            type="checkbox"
            checked={original}
            onChange={(e) => setOriginal(e.target.checked)}
          />
          Request original upload (unchecked = derived/Tier 0)
        </label>
      </div>

      <div className="rounded border p-2 text-xs space-y-1">
        <div className="flex items-center gap-2">
          <ShieldCheck size={14} />
          <span className="font-semibold">
            {decision.allowed ? 'Allowed' : 'Denied'}
          </span>
          <span className="text-[10px] px-1.5 py-0.5 rounded border">
            disclosure: {decision.disclosure}
          </span>
        </div>
        {decision.reasons.map((reason) => (
          <p key={reason} className="text-muted">
            {reason}
          </p>
        ))}
      </div>

      <p className="text-[10px] text-muted">
        Verifier-side reference policy. The document-intake API enforces Tier 0
        commitments after distinct-validator confirmation and exposes no
        raw-bytes route; generic evidence gallery/file redaction remains a
        separate privacy control.
      </p>
    </section>
  )
}
