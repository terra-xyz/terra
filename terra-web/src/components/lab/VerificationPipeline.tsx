import { useEffect, useRef, useState, type ReactNode } from 'react'
import { PublicKey } from '@solana/web3.js'
import {
  AlertTriangle,
  CheckCircle2,
  ClipboardCheck,
  Gavel,
  RotateCcw,
  Search,
  ShieldQuestion,
} from 'lucide-react'
import { sha256Bytes, sha256Hex } from '../../lib/geo'
import { reportTx } from '../../lib/txStore'
import {
  Field,
  Pill,
  ScoreCard,
  ScoreStrip,
  Segmented,
  SelectControl,
} from '../ui/DesignKit'

// Program constants mirrored from verification/*.rs.
const CLAIM_TYPES = [
  'PARCEL_EXISTS', 'BOUNDARY', 'OWNERSHIP', 'USAGE', 'LEASE', 'EASEMENT', 'LIEN',
  'MORTGAGE', 'OCCUPANCY', 'TRANSACTION', 'SUBDIVISION', 'AMALGAMATION',
  'PROPERTY_ATTRIBUTE', 'INFRASTRUCTURE',
] as const

const EVIDENCE_TYPES = [
  'PERSON_SUBMISSION', 'PHOTO', 'VIDEO', 'DOCUMENT', 'SURVEY', 'GPS_OBSERVATION',
  'PHYSICAL_OBSERVATION', 'WITNESS_STATEMENT', 'TRANSACTION_RECORD',
  'PROPERTY_RECORD', 'MAP', 'SATELLITE_OBSERVATION', 'SIGNATURE',
] as const

const RESULTS = ['CONFIRMED', 'DISPUTED', 'UNABLE_TO_VERIFY'] as const
const CLAIM_STATUS = ['SUBMITTED', 'UNDER_VERIFICATION', 'VERIFIED', 'REJECTED', 'CHALLENGED'] as const
const CHALLENGE_STATUS = ['FILED', 'UNDER_REVIEW', 'UPHELD', 'OVERTURNED'] as const

const EVENT_IX: Record<string, string> = {
  ClaimCreated: 'create_claim',
  EvidenceAdded: 'add_evidence_artifact',
  ClaimObservationSubmitted: 'submit_claim_observation',
  VerificationAttestationSubmitted: 'submit_attestation',
  ClaimVerified: 'verify_claim',
  ChallengeFiled: 'file_challenge',
  ChallengeVoteRecorded: 'record_challenge_vote',
}

interface Attestation {
  validator: number
  result: number
  confidence: number
}

interface Claim {
  claimId: string
  statementHash: string
  type: number
  status: number
  required: number
  evidence: number[]
  observationCount: number
  attestations: Attestation[]
}

interface Challenge {
  requiredVotes: number
  status: number
  voters: number[]
  uphold: number
  overturn: number
  deadline: string
}

interface LogEntry {
  id: number
  event: string
  detail: string
  tone: 'info' | 'ok' | 'warn' | 'err'
}

function StepCard({
  step,
  title,
  icon: Icon,
  done,
  children,
}: {
  step: number
  title: string
  icon: typeof ClipboardCheck
  done?: boolean
  children: ReactNode
}) {
  return (
    <section className={`nx-panel labx-step${done ? ' is-done' : ''}`}>
      <div className="nx-panel-head">
        <span className="nx-panel-title">
          <span className="labx-step-num">{done ? '✓' : step}</span>
          <Icon size={14} /> {title}
        </span>
        {done && <Pill tone="ok">complete</Pill>}
      </div>
      <div className="nx-panel-body labx-form">{children}</div>
    </section>
  )
}

export default function VerificationPipeline() {
  const [wallets, setWallets] = useState<string[]>([])
  useEffect(() => {
    let cancelled = false
    void (async () => {
      const ws = await Promise.all(
        [1, 2, 3].map(async (i) => new PublicKey(await sha256Bytes(`terra-lab-validator-${i}`)).toBase58()),
      )
      if (!cancelled) setWallets(ws)
    })()
    return () => {
      cancelled = true
    }
  }, [])

  const [claim, setClaim] = useState<Claim | null>(null)
  const [challenge, setChallenge] = useState<Challenge | null>(null)
  const [log, setLog] = useState<LogEntry[]>([])
  const [err, setErr] = useState<string | null>(null)
  const [notice, setNotice] = useState<string | null>(null)
  const seq = useRef(0)
  const actionIx = useRef('unknown_instruction')

  const [claimType, setClaimType] = useState('1')
  const [required, setRequired] = useState('2')
  const [results, setResults] = useState([0, 0, 0])
  const [confs, setConfs] = useState([90, 85, 80])
  const [challengeVotes, setChallengeVotes] = useState('2')

  const push = (event: string, detail: string, tone: LogEntry['tone'] = 'info') => {
    setLog((l) => [{ id: ++seq.current, event, detail, tone }, ...l])
    const ix = EVENT_IX[event]
    if (ix) reportTx(ix, true, `${event} — ${detail}`)
  }

  const reset = () => {
    setClaim(null)
    setChallenge(null)
    setLog([])
    setErr(null)
    setNotice(null)
    seq.current = 0
  }

  const statusOk = (allowed: number[]): string | null => {
    if (!claim) return 'InvalidClaimStatus (6131): no claim'
    if (!allowed.includes(claim.status)) {
      return `InvalidClaimStatus (6131): claim.status = ${CLAIM_STATUS[claim.status]} (needs ${allowed
        .map((s) => CLAIM_STATUS[s])
        .join(' / ')})`
    }
    return null
  }

  const fail = (m: string) => {
    setErr(m)
    setNotice(null)
    reportTx(actionIx.current, false, m)
  }
  const ok = (m: string) => {
    setNotice(m)
    setErr(null)
  }

  const createClaim = async () => {
    actionIx.current = 'create_claim'
    const type = Number(claimType)
    const need = Number(required)
    const statementHash = await sha256Hex(`statement:${type}:demo-parcel`)
    const claimId = await sha256Hex(`claim:${type}:demo-parcel`)
    if (claimId === '0'.repeat(64)) return fail('EmptyClaimId (6128)')
    if (type < 0 || type > 13) return fail('InvalidClaimType (6129)')
    if (statementHash === '0'.repeat(64)) return fail('EmptyStatementHash (6130)')
    if (need < 1) return fail('InvalidRequiredAttestations (6139)')
    setClaim({
      claimId,
      statementHash,
      type,
      status: 0,
      required: need,
      evidence: [],
      observationCount: 0,
      attestations: [],
    })
    push(
      'ClaimCreated',
      `claim_id=${claimId.slice(0, 16)}… type=${CLAIM_TYPES[type]} required_attestations=${need}`,
      'ok',
    )
    ok('Claim submitted (status = SUBMITTED)')
    return null
  }

  const addEvidence = (type: number) => {
    actionIx.current = 'add_evidence_artifact'
    const e = statusOk([0, 1])
    if (e) return fail(e)
    if (type < 0 || type > 12) return fail('InvalidEvidenceType (6133)')
    setClaim((c) => (c ? { ...c, evidence: [...c.evidence, type] } : c))
    push('EvidenceAdded', `evidence_type=${type} (${EVIDENCE_TYPES[type]})`, 'ok')
    setErr(null)
  }

  const submitObservation = () => {
    actionIx.current = 'submit_claim_observation'
    const e = statusOk([0, 1])
    if (e) return fail(e)
    const first = claim!.observationCount === 0
    const nextCount = claim!.observationCount + 1
    setClaim((c) =>
      c ? { ...c, observationCount: c.observationCount + 1, status: first ? 1 : c.status } : c,
    )
    push(
      'ClaimObservationSubmitted',
      first
        ? `observation_count = ${nextCount} → claim.status = UNDER_VERIFICATION`
        : `observation_count = ${nextCount}`,
      'ok',
    )
    setErr(null)
  }

  const submitAttestation = (validatorIndex: number) => {
    actionIx.current = 'submit_attestation'
    const e = statusOk([0, 1])
    if (e) return fail(e)
    const result = results[validatorIndex]
    const confidence = confs[validatorIndex]
    if (result > 2) return fail('InvalidAttestationResult (6136)')
    if (confidence < 0 || confidence > 100) return fail('InvalidConfidence (6135): 0..=100 required')
    if (claim!.attestations.some((a) => a.validator === validatorIndex)) {
      return fail('AlreadyEndorsedRotation (6049): this validator already attested')
    }
    const attestations = [...claim!.attestations, { validator: validatorIndex, result, confidence }]
    const nextCount = attestations.filter((a) => a.result === 0).length
    setClaim((c) => (c ? { ...c, attestations } : c))
    push(
      'VerificationAttestationSubmitted',
      `validator=${validatorIndex + 1} result=${RESULTS[result]} confidence=${confidence} → attestation_count=${nextCount}/${claim!.required}` +
        (result === 0 ? '' : ' (only CONFIRMED counts toward quorum)'),
      'info',
    )
    setErr(null)
  }

  const verifyClaim = () => {
    actionIx.current = 'verify_claim'
    if (!claim) return fail('InvalidClaimStatus (6131): no claim')
    if (claim.status !== 0 && claim.status !== 1) {
      return fail(`InvalidClaimStatus (6131): claim.status = ${CLAIM_STATUS[claim.status]}`)
    }
    const count = claim.attestations.filter((a) => a.result === 0).length
    if (count < claim.required) {
      return fail(
        `QuorumNotReached (6137): attestation_count = ${count} < required_attestations = ${claim.required}`,
      )
    }
    setClaim((c) => (c ? { ...c, status: 2 } : c))
    push('ClaimVerified', `attestation_count=${count}/${claim.required} → claim.status = VERIFIED`, 'ok')
    ok('Claim verified — a challenger can now file a challenge within 14 days.')
  }

  const fileChallenge = async () => {
    actionIx.current = 'file_challenge'
    if (!claim) return fail('InvalidClaimStatus (6131): no claim')
    if (claim.status !== 2) {
      return fail(`InvalidClaimStatus (6131): file_challenge requires VERIFIED, got ${CLAIM_STATUS[claim.status]}`)
    }
    const votes = Number(challengeVotes)
    if (votes < 1) return fail('InvalidThreshold (6016): required_votes must be >= 1')
    const hash = await sha256Hex(`challenge:${claim.claimId}`)
    if (hash === '0'.repeat(64)) return fail('EmptyStatementHash (6130)')
    const deadline = new Date(new Date().getTime() + 14 * 24 * 3600 * 1000).toISOString()
    setChallenge({ requiredVotes: votes, status: 0, voters: [], uphold: 0, overturn: 0, deadline })
    setClaim((c) => (c ? { ...c, status: 4 } : c))
    push(
      'ChallengeFiled',
      `required_votes=${votes} review_deadline=${deadline.slice(0, 19).replace('T', ' ')} UTC → claim.status = CHALLENGED`,
      'warn',
    )
    ok('Challenge filed — validators vote: uphold rejects the claim, overturn keeps it verified.')
  }

  const vote = (validatorIndex: number, uphold: boolean) => {
    actionIx.current = 'record_challenge_vote'
    if (!challenge) return fail('InvalidClaimStatus (6131): no challenge')
    if (challenge.status > 1) {
      return fail(`InvalidClaimStatus (6131): challenge is ${CHALLENGE_STATUS[challenge.status]}`)
    }
    if (challenge.voters.includes(validatorIndex)) {
      return fail('AlreadyEndorsedRotation (6049): validator already voted on this challenge')
    }
    const ch = challenge
    const voters = [...ch.voters, validatorIndex]
    const upholdCount = ch.uphold + (uphold ? 1 : 0)
    const overturnCount = ch.overturn + (uphold ? 0 : 1)
    let status = ch.status === 0 ? 1 : ch.status
    if (upholdCount >= ch.requiredVotes) status = 2
    else if (overturnCount >= ch.requiredVotes) status = 3
    setChallenge({ ...ch, voters, uphold: upholdCount, overturn: overturnCount, status })
    push(
      'ChallengeVoteRecorded',
      `validator=${validatorIndex + 1} vote=${uphold ? 'UPHOLD' : 'OVERTURN'} → uphold=${upholdCount} overturn=${overturnCount}`,
      'info',
    )
    if (status === 2 || status === 3) {
      const upheld = status === 2
      push(
        'ChallengeResolved',
        `outcome=${CHALLENGE_STATUS[status]} → claim.status = ${upheld ? 'REJECTED' : 'VERIFIED'}`,
        upheld ? 'err' : 'ok',
      )
      setClaim((c) => (c ? { ...c, status: upheld ? 3 : 2 } : c))
      setNotice(upheld ? 'Challenge UPHELD — claim rejected by governance.' : 'Challenge OVERTURNED — claim stands, verified again.')
      setErr(null)
    }
  }

  const confirmed = claim ? claim.attestations.filter((a) => a.result === 0).length : 0
  const evidenceReady = claim ? claim.evidence.length > 0 : false
  const observed = Boolean(claim && claim.observationCount > 0)
  const verified = claim?.status === 2

  return (
    <div className="labx-pipe">
      <ScoreStrip label="Verification pipeline score">
        <ScoreCard
          label="Claim status"
          value={claim ? CLAIM_STATUS[claim.status] : 'Not started'}
          sub={claim ? CLAIM_TYPES[claim.type] : 'Step 1 creates the claim'}
          icon={ClipboardCheck}
          tone={claim ? (verified ? 'ok' : 'info') : 'neutral'}
          progress={claim ? (claim.status === 2 ? 100 : 35 + (claim.status === 1 ? 20 : 0)) : 0}
          delay={0}
        />
        <ScoreCard
          label="Quorum"
          value={`${confirmed} / ${claim?.required ?? required}`}
          sub={`${claim?.attestations.length ?? 0} validator attestation(s)`}
          icon={CheckCircle2}
          tone={claim && confirmed >= claim.required ? 'ok' : 'warn'}
          progress={claim ? (confirmed / claim.required) * 100 : 0}
          delay={1}
        />
        <ScoreCard
          label="Evidence & observations"
          value={`${claim?.evidence.length ?? 0} / ${claim?.observationCount ?? 0}`}
          sub="anchored evidence items · field observations"
          icon={Search}
          tone={evidenceReady && observed ? 'ok' : 'neutral'}
          progress={evidenceReady ? (observed ? 100 : 55) : claim ? 25 : 0}
          delay={2}
        />
        <ScoreCard
          label="Challenge window"
          value={challenge ? CHALLENGE_STATUS[challenge.status] : verified ? 'Open' : '—'}
          sub={verified ? '14-day challenge period starts at verification' : 'Available after VERIFIED'}
          icon={Gavel}
          tone={challenge ? (challenge.status === 2 ? 'err' : 'warn') : verified ? 'info' : 'neutral'}
          delay={3}
        />
      </ScoreStrip>

      <div className="labx-pipe-grid">
        <div className="labx-column">
          <StepCard step={1} title="Create claim" icon={ClipboardCheck} done={Boolean(claim)}>
            <div className="labx-field-grid">
              <Field label="Claim type">
                <SelectControl
                  ariaLabel="Claim type"
                  value={claimType}
                  onChange={setClaimType}
                  options={CLAIM_TYPES.map((name, index) => ({
                    value: String(index),
                    label: `${index} · ${name}`,
                  }))}
                />
              </Field>
              <Field label="Required attestations">
                <Segmented
                  ariaLabel="Required attestations"
                  value={required}
                  onChange={setRequired}
                  options={['1', '2', '3'].map((n) => ({ value: n, label: n }))}
                />
              </Field>
            </div>
            {!claim ? (
              <button type="button" className="nx-btn nx-btn-primary" onClick={() => void createClaim()}>
                <ClipboardCheck size={14} /> Create claim
              </button>
            ) : (
              <p className="labx-hash-line">
                <span>claim_id</span>
                <code>{claim.claimId.slice(0, 30)}…</code>
              </p>
            )}
          </StepCard>

          <StepCard step={2} title="Evidence & claim observation" icon={Search} done={evidenceReady && observed}>
            <p className="nx-panel-note">
              Attach evidence while the claim is open; the first observation flips it to UNDER_VERIFICATION.
            </p>
            <div className="labx-chip-cloud">
              {EVIDENCE_TYPES.map((type, index) => (
                <button
                  key={type}
                  type="button"
                  className="labx-chip"
                  disabled={!claim || claim.status > 1}
                  onClick={() => addEvidence(index)}
                >
                  {type.replaceAll('_', ' ').toLowerCase()}
                </button>
              ))}
            </div>
            <button
              type="button"
              className="nx-btn nx-btn-secondary"
              disabled={!claim || claim.status > 1}
              onClick={submitObservation}
            >
              <Search size={14} /> Submit observation ({claim?.observationCount ?? 0})
            </button>
          </StepCard>

          <StepCard step={3} title="Validator attestations" icon={CheckCircle2} done={Boolean(claim && confirmed >= claim.required)}>
            {[0, 1, 2].map((validatorIndex) => {
              const done = claim?.attestations.some((a) => a.validator === validatorIndex) ?? false
              return (
                <div key={validatorIndex} className="labx-attester">
                  <div className="labx-attester-head">
                    <strong>Validator {validatorIndex + 1}</strong>
                    <code title={wallets[validatorIndex]}>{wallets[validatorIndex] ?? 'deriving wallet…'}</code>
                  </div>
                  <div className="labx-attester-controls">
                    <SelectControl
                      ariaLabel={`Validator ${validatorIndex + 1} result`}
                      value={String(results[validatorIndex])}
                      disabled={done || !claim}
                      onChange={(value) =>
                        setResults((r) => r.map((x, i) => (i === validatorIndex ? Number(value) : x)))
                      }
                      options={RESULTS.map((name, index) => ({
                        value: String(index),
                        label: `${index} · ${name}`,
                      }))}
                    />
                    <input
                      className="nx-input labx-confidence"
                      type="number"
                      min={0}
                      max={100}
                      value={confs[validatorIndex]}
                      disabled={done || !claim}
                      aria-label={`Validator ${validatorIndex + 1} confidence`}
                      onChange={(event) =>
                        setConfs((c) =>
                          c.map((x, i) =>
                            i === validatorIndex ? Number(event.target.value) || 0 : x,
                          ),
                        )
                      }
                    />
                    <button
                      type="button"
                      className={`nx-btn nx-btn-sm ${done ? 'nx-btn-ghost' : 'nx-btn-secondary'}`}
                      disabled={done || !claim}
                      onClick={() => submitAttestation(validatorIndex)}
                    >
                      {done ? '✓ attested' : 'Attest'}
                    </button>
                  </div>
                </div>
              )
            })}
            <p className="nx-panel-note">
              Only CONFIRMED attestations increment the quorum counter. Confidence must be 0–100.
            </p>
          </StepCard>

          <StepCard step={4} title="Verify claim" icon={CheckCircle2} done={verified}>
            <div className="labx-quorum-meter">
              <div className="labx-quorum-dots">
                {Array.from({ length: Math.max(claim?.required ?? Number(required), 1) }).map((_, index) => (
                  <i key={index} className={index < confirmed ? 'on' : ''} />
                ))}
              </div>
              <span>
                <strong>{confirmed}</strong> / {claim?.required ?? required} confirmed attestations
              </span>
            </div>
            <button
              type="button"
              className="nx-btn nx-btn-primary"
              disabled={!claim || verified || claim.status === 3 || claim.status === 4}
              onClick={verifyClaim}
            >
              <CheckCircle2 size={14} /> Verify claim
            </button>
          </StepCard>

          <StepCard step={5} title="Challenge & governance vote" icon={Gavel} done={Boolean(challenge && challenge.status > 1)}>
            {!challenge ? (
              <>
                <Field label="Required votes">
                  <Segmented
                    ariaLabel="Challenge required votes"
                    value={challengeVotes}
                    onChange={setChallengeVotes}
                    options={['1', '2', '3'].map((n) => ({ value: n, label: n }))}
                  />
                </Field>
                <button
                  type="button"
                  className="nx-btn nx-btn-secondary"
                  disabled={!claim || claim.status !== 2}
                  onClick={() => void fileChallenge()}
                >
                  <Gavel size={14} /> File challenge (requires VERIFIED claim)
                </button>
              </>
            ) : (
              <>
                <div className="labx-challenge-meta">
                  <Pill tone={challenge.status === 2 ? 'err' : challenge.status === 3 ? 'ok' : 'warn'}>
                    {CHALLENGE_STATUS[challenge.status]}
                  </Pill>
                  <span>uphold {challenge.uphold} · overturn {challenge.overturn} · needs {challenge.requiredVotes}</span>
                  <span className="nx-muted">deadline {challenge.deadline.slice(0, 10)}</span>
                </div>
                {[0, 1, 2].map((validatorIndex) => {
                  const voted = challenge.voters.includes(validatorIndex)
                  const ended = challenge.status > 1
                  return (
                    <div key={validatorIndex} className="labx-vote-row">
                      <span>Validator {validatorIndex + 1}</span>
                      <button
                        type="button"
                        className="nx-btn nx-btn-secondary nx-btn-sm"
                        disabled={voted || ended}
                        onClick={() => vote(validatorIndex, false)}
                      >
                        Overturn
                      </button>
                      <button
                        type="button"
                        className="nx-btn nx-btn-secondary nx-btn-sm"
                        disabled={voted || ended}
                        onClick={() => vote(validatorIndex, true)}
                      >
                        Uphold
                      </button>
                    </div>
                  )
                })}
                <p className="nx-panel-note">
                  Uphold quorum → claim REJECTED. Overturn quorum → claim VERIFIED. One vote per registered validator.
                </p>
              </>
            )}
          </StepCard>
        </div>

        <aside className="labx-column labx-pipe-side">
          <section className="nx-panel labx-card labx-sticky">
            <div className="nx-panel-head">
              <span className="nx-panel-title">Live claim state</span>
              {claim ? (
                <Pill tone={verified ? 'ok' : claim.status === 3 ? 'err' : claim.status === 4 ? 'warn' : 'info'}>
                  {CLAIM_STATUS[claim.status]}
                </Pill>
              ) : (
                <Pill tone="neutral">empty</Pill>
              )}
            </div>
            <div className="nx-panel-body">
              {!claim ? (
                <p className="nx-panel-note">No claim yet — start at step 1. Each action emits a demo transaction.</p>
              ) : (
                <dl className="nx-kv">
                  <dt>claim_type</dt>
                  <dd><code>{claim.type} · {CLAIM_TYPES[claim.type]}</code></dd>
                  <dt>evidence_count</dt>
                  <dd><code>{claim.evidence.length}</code></dd>
                  <dt>observation_count</dt>
                  <dd><code>{claim.observationCount}</code></dd>
                  <dt>attestation_count</dt>
                  <dd><code>{confirmed} / {claim.required}</code></dd>
                  <dt>version</dt>
                  <dd><code>{claim.status >= 2 ? '2' : '1'}</code></dd>
                </dl>
              )}
              <button
                type="button"
                className="nx-btn nx-btn-ghost nx-btn-sm"
                onClick={reset}
                disabled={!claim && log.length === 0}
              >
                <RotateCcw size={13} /> Reset experiment
              </button>
            </div>
          </section>

          <section className="nx-panel labx-card labx-log-card">
            <div className="nx-panel-head">
              <span className="nx-panel-title"><ShieldQuestion size={14} /> Event log</span>
              <span className="nx-muted nx-mono labx-small">emitted as on-chain</span>
            </div>
            {log.length === 0 ? (
              <div className="nx-empty">Events will appear here as you step through the pipeline.</div>
            ) : (
              <ol className="labx-log">
                {log.map((entry) => (
                  <li key={entry.id} className={`tone-${entry.tone}`}>
                    <strong>{entry.event}</strong>
                    <span>{entry.detail}</span>
                  </li>
                ))}
              </ol>
            )}
          </section>
        </aside>
      </div>

      {err && (
        <div className="nx-alert nx-alert-err" role="alert">
          <AlertTriangle size={15} /> {err}
        </div>
      )}
      {notice && (
        <div className="nx-alert nx-alert-ok" role="status">
          <CheckCircle2 size={15} /> {notice}
        </div>
      )}
    </div>
  )
}
