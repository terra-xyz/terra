import { useEffect, useState } from 'react'
import { RefreshCw, ShieldAlert, Smartphone } from 'lucide-react'
import {
  createPinnedCscaList,
  evaluateTotalLossReenrollment,
  type IcaoDocumentRead,
  type TotalLossReenrollmentResult,
} from '../../lib/icao'
import { bytesToHex, documentDedupKey } from '../../lib/tdun'

const NOW = 1_800_000_000
const CSCA_FP = 'ab'.repeat(32)

function bytes(seed: string, length = 32): Uint8Array {
  const out = new Uint8Array(length)
  for (let i = 0; i < length; i++) out[i] = seed.charCodeAt(i % seed.length)
  return out
}

const CSCA_LIST = createPinnedCscaList('2026.1-demo', NOW - 10_000, [
  {
    country: 'CMR',
    name: 'Cameroon CSCA (demo pinned)',
    fingerprintSha256: CSCA_FP,
    notBefore: NOW - 10_000,
    notAfter: NOW + 10_000_000,
  },
])

function makeRead(presentSameDocument: boolean): IcaoDocumentRead {
  return {
    protocol: 'icao-9303',
    issuerId: 'issuer-demo-nfc',
    country: 'CMR',
    cscaFingerprintSha256: CSCA_FP,
    sodSignature: bytes(presentSameDocument ? 'sod-same-document' : 'sod-other-document'),
    sodValid: true,
    expiresAt: NOW + 86_400 * 365,
    passiveAuthentication: { performed: true, verified: true },
    activeAuthentication: { supported: true, performed: true, verified: true },
    faceMatch: { performed: true, passed: true, reference: 'dg2', matchedAt: NOW - 60 },
    holderChipSecret: bytes('chip-secret-new-enrollment'),
    holderRandomness: bytes('holder-randomness-new-enrollment'),
  }
}

export default function ReenrollmentLab() {
  const [sameDocument, setSameDocument] = useState(true)
  const [result, setResult] = useState<TotalLossReenrollmentResult | null>(null)
  const [error, setError] = useState<string | null>(null)

  useEffect(() => {
    let cancelled = false
    ;(async () => {
      try {
        const previousKey = await documentDedupKey(bytes('sod-same-document'))
        const next = await evaluateTotalLossReenrollment(
          makeRead(sameDocument),
          { documentDedupKeyHex: bytesToHex(previousKey), scope: 'personhood' },
          CSCA_LIST,
          { now: NOW, scope: 'personhood' },
        )
        if (!cancelled) {
          setResult(next)
          setError(null)
        }
      } catch (err) {
        if (!cancelled) setError(err instanceof Error ? err.message : String(err))
      }
    })()
    return () => {
      cancelled = true
    }
  }, [sameDocument])

  return (
    <section className="dm-panel space-y-3" aria-label="Total-loss re-enrollment lab">
      <div className="flex items-start gap-2">
        <Smartphone size={16} className="mt-0.5 shrink-0" />
        <div>
          <h2 className="text-sm font-semibold">Total-loss re-enrollment</h2>
          <p className="text-xs text-muted">
            Reference lab (browser-only; no API or chain transaction). Losing the
            device and holder secret is a re-binding under a new holder secret.
            It mints a fresh nullifier and is never same-nullifier recovery.
          </p>
        </div>
      </div>

      <label className="flex items-center gap-2 text-xs text-muted">
        <input
          type="checkbox"
          checked={sameDocument}
          onChange={(event) => setSameDocument(event.target.checked)}
        />
        Presents the same physical document (matching SOD dedup key)
      </label>

      {error && <p className="text-xs text-red-600">{error}</p>}
      {!error && !result && <p className="text-xs text-muted">Deriving demo document key…</p>}

      {result && (
        <div className="rounded border p-2 text-xs space-y-1">
          <div className="flex items-center gap-2">
            {result.accepted ? (
              <RefreshCw size={14} className="text-emerald-700" />
            ) : (
              <ShieldAlert size={14} className="text-red-600" />
            )}
            <span className="font-semibold">
              {result.accepted ? 'Re-binding accepted' : 'Rejected'}
            </span>
            <span className="text-[10px] px-1.5 py-0.5 rounded border">
              {result.bindingKind}
            </span>
            <span className="text-[10px] px-1.5 py-0.5 rounded border">
              fresh nullifier
            </span>
          </div>
          <p className="text-muted">
            recoveredSameIdentity: <strong>{String(result.recoveredSameIdentity)}</strong> ·
            AA status: {result.aaStatus}
          </p>
          {result.reasons.map((reason) => (
            <p key={reason} className="text-red-600">
              {reason}
            </p>
          ))}
          {result.warnings.map((warning) => (
            <p key={warning} className="text-amber-700">
              {warning}
            </p>
          ))}
        </div>
      )}
    </section>
  )
}
