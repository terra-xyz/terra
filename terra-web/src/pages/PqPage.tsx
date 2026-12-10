import { useCallback, useEffect, useMemo, useState } from 'react'
import {
  CheckCircle2,
  Copy,
  KeyRound,
  Plus,
  RefreshCw,
  ShieldAlert,
  ShieldCheck,
  Trash2,
  XCircle,
} from 'lucide-react'
import {
  api,
  type PqCheckpointSummary,
  type PqKeysetEntry,
  type PqKeysetRoot,
  type PqStatus,
  type PrivacyStateView,
  type PrivacyStatus,
  type PrivacySubjectState,
} from '../lib/api'
import { useLocale } from '../lib/locale'

// Post-quantum root of trust (RFC-016 Phase 3).
// Honest surface: the SLH-DSA signature stays off-chain, the API only mirrors
// on-chain privacy decisions, and a missing root key is shown as fail-closed.

interface AlgorithmOption {
  id: number
  name: string
  publicKeyBytes: number
}

const ALGORITHMS: AlgorithmOption[] = [
  { id: 1, name: 'ML-DSA-44', publicKeyBytes: 1312 },
  { id: 2, name: 'ML-DSA-65', publicKeyBytes: 1952 },
  { id: 3, name: 'ML-DSA-87', publicKeyBytes: 2592 },
  { id: 4, name: 'SLH-DSA-SHA2-128s', publicKeyBytes: 32 },
  { id: 5, name: 'SLH-DSA-SHA2-192s', publicKeyBytes: 48 },
  { id: 6, name: 'SLH-DSA-SHA2-256s', publicKeyBytes: 64 },
]

const DEFAULT_ALGORITHM = ALGORITHMS[1]

interface KeyLeaf {
  key: number
  algorithmId: number
  publicKeyHex: string
}

function short(value: string, head = 10, tail = 6): string {
  if (value.length <= head + tail + 1) return value
  return `${value.slice(0, head)}…${value.slice(-tail)}`
}

function Stat({ n, label, cls }: { n: number | string; label: string; cls: string }) {
  return (
    <div className="st-stat">
      <span className={`st-stat-n ${cls}`}>{n}</span>
      <span className="st-stat-l">{label}</span>
    </div>
  )
}

function CopyButton({ value, label, copyLabel, copiedLabel }: {
  value: string
  label: string
  copyLabel: string
  copiedLabel: string
}) {
  const [copied, setCopied] = useState(false)
  return (
    <button
      type="button"
      className="btn btn-ghost pq-copy"
      title={copied ? copiedLabel : label}
      aria-label={label}
      onClick={() => {
        void navigator.clipboard?.writeText(value).then(() => {
          setCopied(true)
          window.setTimeout(() => setCopied(false), 1200)
        })
      }}
    >
      {copied ? <CheckCircle2 size={12} /> : <Copy size={12} />}
      {copied ? copiedLabel : copyLabel}
    </button>
  )
}

function stateTone(code: number): string {
  if (code === 0 || code === 8) return 'ok'
  if (code === 3) return 'info'
  if (code === 7) return 'err'
  return 'warn'
}

export default function PqPage() {
  const { t } = useLocale()
  const [pq, setPq] = useState<PqStatus | null>(null)
  const [checkpoints, setCheckpoints] = useState<PqCheckpointSummary[]>([])
  const [privacy, setPrivacy] = useState<PrivacyStatus | null>(null)
  const [states, setStates] = useState<PrivacyStateView[]>([])
  const [nonPublic, setNonPublic] = useState(false)
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)

  const [leaves, setLeaves] = useState<KeyLeaf[]>([
    { key: 1, algorithmId: DEFAULT_ALGORITHM.id, publicKeyHex: '' },
  ])
  const [nextKey, setNextKey] = useState(2)
  const [rootResult, setRootResult] = useState<PqKeysetRoot | null>(null)
  const [rootError, setRootError] = useState<string | null>(null)
  const [rootBusy, setRootBusy] = useState(false)

  const [subject, setSubject] = useState('')
  const [lookup, setLookup] = useState<PrivacySubjectState | null>(null)
  const [lookupError, setLookupError] = useState<string | null>(null)
  const [lookupBusy, setLookupBusy] = useState(false)

  const refresh = useCallback(async () => {
    setLoading(true)
    setError(null)
    const results = await Promise.allSettled([
      api.pqStatus(),
      api.pqCheckpoints(50),
      api.privacyStatus(),
      api.privacyStates(100, nonPublic),
    ])
    const errors: string[] = []
    const [pqRes, checkpointRes, privacyRes, statesRes] = results
    if (pqRes.status === 'fulfilled') setPq(pqRes.value)
    else errors.push('root status')
    if (checkpointRes.status === 'fulfilled') setCheckpoints(checkpointRes.value)
    else errors.push('checkpoints')
    if (privacyRes.status === 'fulfilled') setPrivacy(privacyRes.value)
    else errors.push('privacy status')
    if (statesRes.status === 'fulfilled') setStates(statesRes.value)
    else errors.push('privacy states')
    if (errors.length > 0) {
      setError(`${t('pqError')} (${errors.join(', ')})`)
    }
    setLoading(false)
  }, [nonPublic, t])

  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect -- initial read from the API is an external system
    void refresh()
  }, [refresh])

  const computedLeaves = useMemo(
    () => leaves.filter((leaf) => leaf.publicKeyHex.trim().length > 0),
    [leaves],
  )

  async function computeRoot() {
    setRootError(null)
    setRootResult(null)
    const entries: PqKeysetEntry[] = []
    for (const leaf of leaves) {
      const hex = leaf.publicKeyHex.trim().replace(/^0x/i, '')
      const option = ALGORITHMS.find((a) => a.id === leaf.algorithmId)
      if (!hex) continue
      const expected = option ? option.publicKeyBytes * 2 : 0
      if (expected > 0 && hex.length !== expected) {
        setRootError(
          `${option?.name ?? 'key'}: expected ${expected} hex chars (${option?.publicKeyBytes} bytes), got ${hex.length}`,
        )
        return
      }
      entries.push({ algorithm_id: leaf.algorithmId, public_key_hex: hex })
    }
    if (entries.length === 0) {
      setRootError('Add at least one non-empty public key.')
      return
    }
    setRootBusy(true)
    try {
      setRootResult(await api.pqKeysetRoot(entries))
    } catch (err) {
      setRootError(err instanceof Error ? err.message : String(err))
    } finally {
      setRootBusy(false)
    }
  }

  async function runLookup(event: React.FormEvent) {
    event.preventDefault()
    const target = subject.trim()
    if (!target) return
    setLookupBusy(true)
    setLookupError(null)
    setLookup(null)
    try {
      setLookup(await api.privacySubject(target))
    } catch (err) {
      setLookupError(err instanceof Error ? err.message : String(err))
    } finally {
      setLookupBusy(false)
    }
  }

  const latest = pq?.latest ?? checkpoints[0] ?? null
  const maxDays = privacy ? Math.round(privacy.max_local_measure_secs / 86_400) : 7

  return (
    <div className="st-page pq-page">
      <header className="land-head">
        <div className="min-w-0">
          <h1 className="land-title">
            <KeyRound size={18} /> {t('pqTitle')}
          </h1>
          <p className="pq-intro">{t('pqIntro')}</p>
        </div>
        <div className="land-badges">
          <button className="btn btn-ghost px-2 py-1 gap-1" onClick={() => void refresh()} disabled={loading}>
            <RefreshCw size={13} className={loading ? 'pq-spin' : ''} /> {t('pqRefresh')}
          </button>
        </div>
      </header>

      {error && (
        <div className="pq-alert err" role="alert">
          <ShieldAlert size={14} /> {error}
        </div>
      )}

      <div className="st-stats">
        <Stat n={privacy?.mirrored_subjects ?? 0} label={t('pqMirroredSubjects')} cls="st-n-ink" />
        <Stat n={privacy?.restricted_subjects ?? 0} label={t('pqRestrictedSubjects')} cls="st-n-warn" />
        <Stat n={privacy?.active_local_measures ?? 0} label={t('pqActiveMeasures')} cls="st-n-info" />
        <Stat n={privacy?.audit_events ?? 0} label={t('pqAuditEvents')} cls="st-n-ink" />
        <span className="st-sep" />
        <Stat n={pq?.checkpoint_count ?? 0} label={t('pqCheckpointCount')} cls="st-n-ok" />
        <Stat n={maxDays} label={t('pqMaxMeasure')} cls="st-n-mut" />
      </div>

      {loading && !pq && <p className="pq-muted">{t('pqLoading')}</p>}

      <div className="pq-grid">
        <section className="st-card pq-card">
          <div className="st-card-head">
            <span className="st-card-name">{t('pqRootStatus')}</span>
            <span className={`lab-badge ${pq?.configured ? 'lab-badge-ok' : 'lab-badge-warn'}`}>
              {pq?.configured ? <ShieldCheck size={11} /> : <ShieldAlert size={11} />}
              {pq?.configured ? t('pqConfigured') : t('pqNotConfigured')}
            </span>
          </div>
          <dl className="pq-facts">
            <div><dt>{t('pqAlgorithm')}</dt><dd>{pq?.algorithm ?? '—'}</dd></div>
            <div><dt>{t('pqNistLevel')}</dt><dd>{pq?.nist_level ?? '—'}</dd></div>
            <div><dt>{t('pqPublicKeyBytes')}</dt><dd>{pq?.public_key_bytes ?? '—'}</dd></div>
            <div><dt>{t('pqSignatureBytes')}</dt><dd>{pq?.signature_bytes ?? '—'}</dd></div>
          </dl>
          {pq?.note && <p className="pq-note">{pq.note}</p>}

          <div className="pq-subhead">{t('pqCheckpoints')}</div>
          {latest ? (
            <div className="pq-latest">
              <div className="pq-latest-row">
                <span className="pq-label">{t('pqEpoch')}</span>
                <span className="pq-mono">{latest.keyset_epoch}</span>
              </div>
              <div className="pq-latest-row">
                <span className="pq-label">{t('pqKeysetRoot')}</span>
                <span className="pq-mono" title={latest.keyset_root}>{short(latest.keyset_root, 16, 10)}</span>
                <CopyButton
                  value={latest.keyset_root}
                  label={t('pqCopy')}
                  copyLabel={t('pqCopy')}
                  copiedLabel={t('pqCopied')}
                />
              </div>
              <div className="pq-latest-row">
                <span className="pq-label">{t('pqDigest')}</span>
                <span className="pq-mono" title={latest.message_digest}>{short(latest.message_digest, 16, 10)}</span>
              </div>
            </div>
          ) : (
            <p className="pq-muted">{t('pqNoCheckpoints')}</p>
          )}
        </section>

        <section className="st-card pq-card">
          <div className="st-card-head">
            <span className="st-card-name">{t('pqKeysetTitle')}</span>
          </div>
          <p className="pq-note">{t('pqKeysetIntro')}</p>

          <div className="pq-leaves">
            {leaves.map((leaf, index) => {
              const option = ALGORITHMS.find((a) => a.id === leaf.algorithmId) ?? DEFAULT_ALGORITHM
              return (
                <div className="pq-leaf" key={leaf.key}>
                  <div className="pq-leaf-top">
                    <span className="pq-label">{t('pqAlgorithmLabel')}</span>
                    <select
                      className="select-input pq-alg"
                      value={leaf.algorithmId}
                      onChange={(event) => {
                        const algorithmId = Number(event.currentTarget.value)
                        setLeaves((current) =>
                          current.map((item) =>
                            item.key === leaf.key ? { ...item, algorithmId } : item,
                          ),
                        )
                      }}
                    >
                      {ALGORITHMS.map((alg) => (
                        <option key={alg.id} value={alg.id}>{alg.name}</option>
                      ))}
                    </select>
                    {leaves.length > 1 && (
                      <button
                        type="button"
                        className="btn btn-ghost pq-remove"
                        onClick={() => setLeaves((current) => current.filter((item) => item.key !== leaf.key))}
                        aria-label={t('pqRemove')}
                        title={t('pqRemove')}
                      >
                        <Trash2 size={13} />
                      </button>
                    )}
                  </div>
                  <label className="pq-field">
                    <span className="pq-label">
                      {t('pqPublicKeyHex')} · {option.name} · {option.publicKeyBytes} bytes
                    </span>
                    <textarea
                      className="backend-json-input pq-key-input"
                      value={leaf.publicKeyHex}
                      spellCheck={false}
                      onChange={(event) => {
                        const publicKeyHex = event.currentTarget.value
                        setLeaves((current) =>
                          current.map((item) =>
                            item.key === leaf.key ? { ...item, publicKeyHex } : item,
                          ),
                        )
                      }}
                      placeholder={`${option.publicKeyBytes * 2} hex chars`}
                      aria-label={`${t('pqPublicKeyHex')} ${index + 1}`}
                    />
                  </label>
                </div>
              )
            })}
          </div>

          <div className="pq-actions">
            <button
              type="button"
              className="btn btn-secondary"
              onClick={() => {
                setLeaves((current) => [
                  ...current,
                  { key: nextKey, algorithmId: DEFAULT_ALGORITHM.id, publicKeyHex: '' },
                ])
                setNextKey((value) => value + 1)
              }}
            >
              <Plus size={13} /> {t('pqAddLeaf')}
            </button>
            <button
              type="button"
              className="btn btn-primary"
              onClick={() => void computeRoot()}
              disabled={rootBusy || computedLeaves.length === 0}
            >
              <KeyRound size={13} /> {t('pqComputeRoot')}
            </button>
          </div>

          {rootError && (
            <div className="pq-alert err" role="alert">
              <XCircle size={14} /> {rootError}
            </div>
          )}

          {rootResult && (
            <div className="pq-result">
              <div className="pq-latest-row">
                <span className="pq-label">{t('pqKeysetRoot')}</span>
                <span className="pq-mono pq-root-value">{rootResult.keyset_root}</span>
                <CopyButton
                  value={rootResult.keyset_root}
                  label={t('pqCopy')}
                  copyLabel={t('pqCopy')}
                  copiedLabel={t('pqCopied')}
                />
              </div>
              <div className="pq-latest-row">
                <span className="pq-label">{t('pqLeafCount')}</span>
                <span className="pq-mono">{rootResult.leaf_count}</span>
              </div>
              <div className="pq-latest-row">
                <span className="pq-label">{t('pqAlgorithmsLabel')}</span>
                <span className="pq-mono">{rootResult.algorithms.join(', ')}</span>
              </div>
            </div>
          )}
        </section>
      </div>

      <section className="pq-section">
        <div className="st-card-head">
          <span className="st-card-name">{t('pqPrivacyTitle')}</span>
          <label className="pq-check">
            <input
              type="checkbox"
              checked={nonPublic}
              onChange={(event) => setNonPublic(event.currentTarget.checked)}
            />
            {t('pqNonPublicOnly')}
          </label>
        </div>
        <p className="pq-note">{t('pqPrivacyIntro')}</p>

        <form className="pq-lookup" onSubmit={(event) => void runLookup(event)}>
          <label className="pq-field">
            <span className="pq-label">{t('pqSubjectLookup')}</span>
            <input
              className="text-input"
              value={subject}
              onChange={(event) => setSubject(event.currentTarget.value)}
              placeholder={t('pqSubjectPlaceholder')}
            />
          </label>
          <button className="btn btn-secondary" type="submit" disabled={lookupBusy || !subject.trim()}>
            <ShieldCheck size={13} /> {t('pqLookup')}
          </button>
        </form>

        {lookupError && (
          <div className="pq-alert err" role="alert">
            <XCircle size={14} /> {lookupError}
          </div>
        )}

        {lookup && (
          <div className="pq-lookup-result">
            <div className="st-card-head">
              <span className="st-card-name pq-mono">{lookup.effective.subject || '—'}</span>
              <span className={`lab-badge lab-badge-${stateTone(lookup.effective.state_code)}`}>
                {lookup.effective.state}
              </span>
            </div>
            <div className="pq-flags">
              <span className={lookup.effective.allowed ? 'pq-flag ok' : 'pq-flag err'}>
                {lookup.effective.allowed ? <CheckCircle2 size={12} /> : <XCircle size={12} />}
                {lookup.effective.allowed ? t('pqAllowed') : t('pqBlocked')}
              </span>
              {lookup.effective.redacted && <span className="pq-flag info">{t('pqRedacted')}</span>}
              <span className={lookup.protocol_backed ? 'pq-flag ok' : 'pq-flag mut'}>
                {t('pqProtocolBacked')}: {lookup.protocol_backed ? 'yes' : 'no'}
              </span>
              <span className={lookup.effective.chain_verified ? 'pq-flag ok' : 'pq-flag mut'}>
                {t('pqChainVerified')}: {lookup.effective.chain_verified ? 'yes' : 'no'}
              </span>
            </div>
            <p className="pq-note">{t('pqReason')}: {lookup.effective.reason}</p>

            <div className="pq-subhead">{t('pqVersions')}</div>
            {lookup.versions.length === 0 ? (
              <p className="pq-muted">{t('pqNoVersions')}</p>
            ) : (
              <div className="net-tablewrap">
                <table className="net-table">
                  <thead>
                    <tr>
                      <th>{t('pqVersion')}</th>
                      <th>{t('pqState')}</th>
                      <th>{t('pqObserved')}</th>
                    </tr>
                  </thead>
                  <tbody>
                    {lookup.versions.map((row) => (
                      <tr key={`${row.subject}-${row.version}`}>
                        <td className="pq-mono">{row.version}</td>
                        <td>
                          <span className={`lab-badge lab-badge-${stateTone(row.state_code)}`}>{row.state}</span>
                        </td>
                        <td className="pq-mono">{row.observed_at}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </div>
        )}

        <div className="pq-subhead">{t('pqListedStates')}</div>
        {states.length === 0 ? (
          <p className="pq-muted">{nonPublic ? t('pqNoRestricted') : t('pqNoStates')}</p>
        ) : (
          <div className="net-tablewrap">
            <table className="net-table">
              <thead>
                <tr>
                  <th>{t('pqSubject')}</th>
                  <th>{t('pqState')}</th>
                  <th>{t('pqVersion')}</th>
                  <th>{t('pqIssued')}</th>
                </tr>
              </thead>
              <tbody>
                {states.map((row) => (
                  <tr key={`${row.subject}-${row.version}`}>
                    <td className="pq-mono" title={row.subject}>{short(row.subject, 12, 8)}</td>
                    <td>
                      <span className={`lab-badge lab-badge-${stateTone(row.state_code)}`}>{row.state}</span>
                    </td>
                    <td className="pq-mono">{row.version}</td>
                    <td className="pq-mono">{row.observed_at}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>

      <section className="pq-section">
        <div className="st-card-head">
          <span className="st-card-name">{t('pqCheckpoints')}</span>
          <span className="pq-muted">{t('pqSignatureNote')}</span>
        </div>
        {checkpoints.length === 0 ? (
          <p className="pq-muted">{t('pqNoCheckpoints')}</p>
        ) : (
          <div className="net-tablewrap">
            <table className="net-table">
              <thead>
                <tr>
                  <th>{t('pqEpoch')}</th>
                  <th>{t('pqKeysetRoot')}</th>
                  <th>{t('pqAuthorizes')}</th>
                  <th>{t('pqDigest')}</th>
                  <th>{t('pqIssued')}</th>
                </tr>
              </thead>
              <tbody>
                {checkpoints.map((row) => (
                  <tr key={row.id}>
                    <td className="pq-mono">{row.keyset_epoch}</td>
                    <td className="pq-mono" title={row.keyset_root}>{short(row.keyset_root, 10, 6)}</td>
                    <td className="pq-mono">{row.authorizes}</td>
                    <td className="pq-mono" title={row.message_digest}>{short(row.message_digest, 10, 6)}</td>
                    <td className="pq-mono">{row.issued_at}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>

      <footer className="st-foot">
        <p className="pq-muted">
          SLH-DSA-SHA2-256s is a NIST category 5 hash-based signature. Terra verifies it
          off-chain at the root of trust; ordinary records use ML-DSA-65. No checkpoint is
          accepted without the configured root key.
        </p>
      </footer>
    </div>
  )
}
