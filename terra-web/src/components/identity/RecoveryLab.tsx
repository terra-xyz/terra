import { useMemo, useState } from 'react'
import { CheckCircle2, KeyRound, ShieldAlert } from 'lucide-react'
import { recoverSecret, scalarFromSeed, splitSecret } from '../../lib/tdun'

// Deterministic reference shares for the browser-only demo. A real deployment
// splits a random holder secret across independent guardian/device nodes.
const DEMO_SECRET = scalarFromSeed('11'.repeat(32))
const DEMO_SETUP = splitSecret(DEMO_SECRET, 3, 5, [
  scalarFromSeed('22'.repeat(32)),
  scalarFromSeed('33'.repeat(32)),
])
const SHARE_PRESETS: Record<string, number[]> = {
  'shares 1, 3, 5': [1, 2, 3],
  'shares 2, 4, 5': [2, 4, 5],
  'below threshold (2 shares)': [1, 2],
}

export default function RecoveryLab() {
  const [presetKey, setPresetKey] = useState('shares 1, 3, 5')
  const selected = SHARE_PRESETS[presetKey]

  const outcome = useMemo(() => {
    const shares = DEMO_SETUP.shares.filter((share) => selected.includes(share.id))
    try {
      const recovered = recoverSecret(shares, 3)
      return {
        ok: recovered === DEMO_SECRET,
        message:
          recovered === DEMO_SECRET
            ? 'Recovered secret equals the original 3-of-5 secret.'
            : 'Recovered secret does not match.',
      }
    } catch (error) {
      return {
        ok: false,
        message: error instanceof Error ? error.message : String(error),
      }
    }
  }, [selected])

  return (
    <section className="dm-panel space-y-3" aria-label="Threshold recovery lab">
      <div className="flex items-start gap-2">
        <KeyRound size={16} className="mt-0.5 shrink-0" />
        <div>
          <h2 className="text-sm font-semibold">Threshold recovery (3-of-5)</h2>
          <p className="text-xs text-muted">
            Reference lab (browser-only; no API or chain transaction). Shamir
            shares are recombined with Lagrange interpolation; fewer than three
            shares cannot recover the secret.
          </p>
        </div>
      </div>

      <label className="text-xs text-muted block">
        Share subset
        <select
          className="dm-input mt-1"
          value={presetKey}
          onChange={(event) => setPresetKey(event.target.value)}
        >
          {Object.keys(SHARE_PRESETS).map((key) => (
            <option key={key} value={key}>
              {key}
            </option>
          ))}
        </select>
      </label>

      <div className="grid gap-2 sm:grid-cols-5 text-[10px] text-muted">
        {DEMO_SETUP.shares.map((share) => (
          <div key={share.id} className="rounded border p-2">
            <div className="font-medium text-xs">Share {share.id}</div>
            <div className="truncate">{share.share.toString(16).slice(0, 16)}…</div>
          </div>
        ))}
      </div>

      <div className="rounded border p-2 text-xs flex items-start gap-2">
        {outcome.ok ? (
          <CheckCircle2 size={14} className="mt-0.5 shrink-0 text-emerald-700" />
        ) : (
          <ShieldAlert size={14} className="mt-0.5 shrink-0 text-amber-600" />
        )}
        <div>
          <div className="font-medium">
            {outcome.ok ? 'Threshold met' : 'Threshold not met'}
          </div>
          <p className="text-muted">{outcome.message}</p>
        </div>
      </div>

      <p className="text-[10px] text-muted">
        Threshold mode also includes threshold OPRF and threshold Ed25519
        reference primitives in the tested shared module. Recovery helps a
        holder restore access; it does not change the honest claim that Terra
        provides persistent identity and increasing personhood assurance, never
        mathematically perfect uniqueness.
      </p>
    </section>
  )
}
