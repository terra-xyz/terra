import { useEffect, useMemo, useState } from 'react'
import { Link } from 'react-router-dom'
import { ed25519 } from '@noble/curves/ed25519'
import { AlertTriangle, Link2, RefreshCw, ShieldCheck } from 'lucide-react'
import type { AssuranceLevel } from '../../lib/assurance'
import {
  applyIssuerStatusSnapshot,
  composeIssuerUniqueness,
  createIssuerRegistry,
  exportIssuerStatusSnapshot,
  findIssuer,
  issueFromCapability,
  processIssuerAttestation,
  revokeIssuerAttestation,
  setIssuerStatus,
  signIssuerAttestation,
  type AttributeValue,
  type IssuerAttestationDraft,
  type IssuerCapability,
  type IssuerEvidenceType,
  type IssuerRegistration,
  type IssuerRegistry,
  type IssuerStatus,
  type IssuerStatusSnapshot,
  type ProcessIssuerResult,
  type SignedIssuerAttestation,
} from '../../lib/issuer'
import { publishPublicAttestation } from '../../lib/publicAttestation'
import { hexToBytes } from '../../lib/tdun'

interface DemoIssuerConfig {
  issuerId: string
  issuerDomain: string
  jurisdiction: string
  evidenceType: IssuerEvidenceType
  secretHex: string
  assurance: AssuranceLevel
  attributes: Record<string, AttributeValue>
  requestedAttributes: string[]
  authorizedAttributes: string[]
  flags?: string[]
}

const DEMO_ISSUERS: DemoIssuerConfig[] = [
  {
    issuerId: 'issuer-doc-cmr-demo',
    issuerDomain: 'document:cmr-civil-registry',
    jurisdiction: 'CMR',
    evidenceType: 'national-id',
    secretHex: '11'.repeat(32),
    assurance: 'A2',
    attributes: {
      fullName: 'Ada Demo',
      dateOfBirth: '1990-01-01',
      nationality: 'CMR',
      documentNumber: 'X123456',
    },
    requestedAttributes: ['nationality', 'fullName'],
    authorizedAttributes: ['nationality'],
  },
  {
    issuerId: 'issuer-univ-paris-demo',
    issuerDomain: 'institution:univ-paris',
    jurisdiction: 'FRA',
    evidenceType: 'institutional-credential',
    secretHex: '22'.repeat(32),
    assurance: 'A2',
    attributes: {
      fullName: 'Ada Demo',
      affiliation: 'University of Paris',
      role: 'Researcher',
    },
    requestedAttributes: ['affiliation', 'role'],
    authorizedAttributes: ['affiliation'],
  },
  {
    issuerId: 'issuer-community-yaounde-demo',
    issuerDomain: 'community:yaounde-1',
    jurisdiction: 'CMR',
    evidenceType: 'community-attestation',
    secretHex: '33'.repeat(32),
    assurance: 'A1',
    attributes: {
      community: 'Yaoundé 1',
      memberSince: '2024-01-15',
    },
    requestedAttributes: ['community'],
    authorizedAttributes: ['community'],
  },
]

const STATUSES: IssuerStatus[] = ['active', 'suspended', 'compromised', 'revoked']

interface FederationRow {
  config: DemoIssuerConfig
  signed: SignedIssuerAttestation
  result: ProcessIssuerResult
}

interface FederationEvaluation {
  now: number
  rows: FederationRow[]
  registry: IssuerRegistry
  snapshot: IssuerStatusSnapshot
  composed: ReturnType<typeof composeIssuerUniqueness>
  offlineComposed: ReturnType<typeof composeIssuerUniqueness>
}

function registrationFor(config: DemoIssuerConfig): IssuerRegistration {
  return {
    issuerId: config.issuerId,
    issuerDomain: config.issuerDomain,
    jurisdiction: config.jurisdiction,
    evidenceTypes: [config.evidenceType],
    publicKey: ed25519.getPublicKey(hexToBytes(config.secretHex)),
  }
}

function capabilityFor(config: DemoIssuerConfig): IssuerCapability {
  return {
    issuerId: config.issuerId,
    issuerDomain: config.issuerDomain,
    jurisdiction: config.jurisdiction,
    evidenceTypes: [config.evidenceType],
    async verify(request) {
      if (request.evidenceType !== config.evidenceType) return null
      const now = request.now ?? Math.floor(Date.now() / 1000)
      const draft: IssuerAttestationDraft = {
        issuerId: config.issuerId,
        issuerDomain: config.issuerDomain,
        jurisdiction: config.jurisdiction,
        evidenceType: config.evidenceType,
        subjectCommitment: new Uint8Array(32).fill(0x11),
        documentDedupKey: new Uint8Array(32).fill(0x22),
        assurance: config.assurance,
        attributes: { ...config.attributes },
        flags: config.flags ?? [],
        issuedAt: now - 60,
        expiresAt: now + 86_400,
        scope: request.scope,
      }
      return draft
    },
  }
}

async function evaluateFederation(
  statusOverrides: Record<string, IssuerStatus>,
  revokedDigests: Record<string, string>,
): Promise<FederationEvaluation> {
  const now = Math.floor(Date.now() / 1000)
  const registry = createIssuerRegistry(DEMO_ISSUERS.map(registrationFor))
  for (const [domain, status] of Object.entries(statusOverrides)) {
    if (registry.registrations.has(domain)) setIssuerStatus(registry, domain, status, now)
  }
  for (const [digest, reason] of Object.entries(revokedDigests)) {
    revokeIssuerAttestation(registry, digest, reason)
  }

  const rows: FederationRow[] = []
  for (const config of DEMO_ISSUERS) {
    const secretKey = hexToBytes(config.secretHex)
    const draft = await issueFromCapability(capabilityFor(config), {
      evidenceType: config.evidenceType,
      scope: 'personhood',
      evidence: {},
      now,
    })
    const signed = signIssuerAttestation(draft, secretKey)
    const result = await processIssuerAttestation(signed, registry, {
      now,
      scope: 'personhood',
      requestedAttributes: config.requestedAttributes,
      authorizedAttributes: config.authorizedAttributes,
    })
    rows.push({ config, signed, result })
  }

  const composed = composeIssuerUniqueness(rows.map((row) => row.result))
  const snapshot = exportIssuerStatusSnapshot(registry)

  // Simulate an offline verifier that only has the synced status/revocation snapshot.
  const offlineRegistry = createIssuerRegistry(DEMO_ISSUERS.map(registrationFor))
  applyIssuerStatusSnapshot(offlineRegistry, snapshot)
  const offlineResults: ProcessIssuerResult[] = []
  for (const row of rows) {
    offlineResults.push(
      await processIssuerAttestation(row.signed, offlineRegistry, {
        now,
        scope: 'personhood',
        requestedAttributes: row.config.requestedAttributes,
        authorizedAttributes: row.config.authorizedAttributes,
      }),
    )
  }
  const offlineComposed = composeIssuerUniqueness(offlineResults)

  return { now, rows, registry, snapshot, composed, offlineComposed }
}

export default function FederationLab() {
  const [statusOverrides, setStatusOverrides] = useState<Record<string, IssuerStatus>>({})
  const [revokedDigests, setRevokedDigests] = useState<Record<string, string>>({})
  const [evaluation, setEvaluation] = useState<FederationEvaluation | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [publishedId, setPublishedId] = useState<string | null>(null)
  const [publishError, setPublishError] = useState<string | null>(null)

  useEffect(() => {
    let cancelled = false
    evaluateFederation(statusOverrides, revokedDigests)
      .then((result) => {
        if (!cancelled) {
          setError(null)
          setEvaluation(result)
        }
      })
      .catch((err: unknown) => {
        if (!cancelled) setError(err instanceof Error ? err.message : String(err))
      })
    return () => {
      cancelled = true
    }
  }, [statusOverrides, revokedDigests])

  const acceptedCount = useMemo(
    () => evaluation?.rows.filter((row) => row.result.accepted).length ?? 0,
    [evaluation],
  )

  async function publish(row: FederationRow) {
    if (!evaluation || !row.result.accepted) return
    try {
      const record = await publishPublicAttestation(row.signed, evaluation.registry)
      setPublishedId(record.id)
      setPublishError(null)
    } catch (err) {
      setPublishError(err instanceof Error ? err.message : String(err))
    }
  }

  return (
    <section className="dm-panel space-y-3" aria-label="Federated uniqueness reference lab">
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div>
          <h2 className="text-sm font-semibold flex items-center gap-1.5">
            <ShieldCheck size={15} /> Federated uniqueness + replaceable issuers
          </h2>
          <p className="text-xs text-muted">
            Reference lab (browser-only; no API or chain transaction). Three independent
            issuer domains sign attestations; verifiers receive only authorized attributes
            and domain-scoped uniqueness signals.
          </p>
        </div>
        <div className="flex items-center gap-2">
          {publishedId && (
            <Link className="btn btn-secondary px-2.5 py-1.5 text-[11px]" to={`/tdun/verify/${publishedId}`}>
              <Link2 size={12} /> Verify stored attestation
            </Link>
          )}
          <button
            type="button"
            className="btn btn-ghost px-2.5 py-1.5 text-[11px]"
            onClick={() => {
              setStatusOverrides({})
              setRevokedDigests({})
              setPublishedId(null)
              setPublishError(null)
            }}
          >
            <RefreshCw size={12} /> Reset
          </button>
        </div>
      </div>

      {error && <p className="text-xs text-red-600">{error}</p>}
      {publishError && <p className="text-xs text-red-600">{publishError}</p>}

      {evaluation && (
        <>
          <div className="flex flex-wrap items-center gap-2 text-xs">
            <span className="px-2 py-0.5 rounded border">
              accepted issuers: {acceptedCount}/{evaluation.rows.length}
            </span>
            <span className="px-2 py-0.5 rounded border">
              federated result: {evaluation.composed.sufficient ? 'sufficient' : 'insufficient'} ·{' '}
              {evaluation.composed.level}
            </span>
            <span className="text-muted">{evaluation.composed.reason}</span>
          </div>

          <div className="overflow-x-auto">
            <table className="w-full text-[11px] border-collapse">
              <thead>
                <tr className="border-b text-left">
                  <th className="pb-1 pr-2">Issuer domain</th>
                  <th className="pb-1 pr-2">Evidence / assurance</th>
                  <th className="pb-1 pr-2">Status</th>
                  <th className="pb-1 pr-2">Result</th>
                  <th className="pb-1 pr-2">Authorized disclosure</th>
                  <th className="pb-1">Actions</th>
                </tr>
              </thead>
              <tbody>
                {evaluation.rows.map((row) => {
                  const status = findIssuer(evaluation.registry, row.config.issuerDomain)?.status ?? 'active'
                  return (
                    <tr key={row.config.issuerDomain} className="border-b align-top">
                      <td className="py-2 pr-2">
                        <div className="font-medium">{row.config.issuerDomain}</div>
                        <div className="text-muted">
                          {row.config.jurisdiction} · {row.config.issuerId}
                        </div>
                      </td>
                      <td className="py-2 pr-2">
                        <div>{row.config.evidenceType}</div>
                        <div className="text-muted">{row.config.assurance}</div>
                      </td>
                      <td className="py-2 pr-2">
                        <select
                          className="dm-input text-[11px]"
                          value={status}
                          aria-label={`Status for ${row.config.issuerDomain}`}
                          onChange={(event) =>
                            setStatusOverrides((previous) => ({
                              ...previous,
                              [row.config.issuerDomain]: event.target.value as IssuerStatus,
                            }))
                          }
                        >
                          {STATUSES.map((value) => (
                            <option key={value} value={value}>
                              {value}
                            </option>
                          ))}
                        </select>
                      </td>
                      <td className="py-2 pr-2">
                        {row.result.accepted ? (
                          <span className="text-emerald-700 font-medium">accepted</span>
                        ) : (
                          <div className="text-red-600">
                            <div className="font-medium">rejected</div>
                            {row.result.reasons.map((reason) => (
                              <div key={reason}>{reason}</div>
                            ))}
                          </div>
                        )}
                      </td>
                      <td className="py-2 pr-2">
                        {Object.keys(row.result.disclosedAttributes).length > 0 ? (
                          Object.entries(row.result.disclosedAttributes).map(([key, value]) => (
                            <div key={key}>
                              {key}: <strong>{String(value)}</strong>
                            </div>
                          ))
                        ) : (
                          <span className="text-muted">none</span>
                        )}
                        {row.result.deniedAttributes.length > 0 && (
                          <div className="text-muted">
                            denied: {row.result.deniedAttributes.join(', ')}
                          </div>
                        )}
                      </td>
                      <td className="py-2 space-y-1">
                        <button
                          type="button"
                          className="btn btn-ghost px-2 py-1 text-[10px] block"
                          disabled={!row.result.accepted}
                          onClick={() => void publish(row)}
                        >
                          Publish public attestation
                        </button>
                        <button
                          type="button"
                          className="btn btn-ghost px-2 py-1 text-[10px] block"
                          onClick={() =>
                            setRevokedDigests((previous) => ({
                              ...previous,
                              [row.result.attestationDigestHex]: 'revoked-in-demo',
                            }))
                          }
                        >
                          Revoke attestation
                        </button>
                      </td>
                    </tr>
                  )
                })}
              </tbody>
            </table>
          </div>

          <div className="grid gap-3 md:grid-cols-2">
            <div className="rounded border p-2 text-[11px]">
              <h3 className="font-semibold mb-1">Offline verifier snapshot sync</h3>
              <p className="text-muted">
                A verifier with only this exported status/revocation snapshot sees{' '}
                {evaluation.offlineComposed.sufficient ? 'sufficient' : 'insufficient'}{' '}
                evidence ({evaluation.offlineComposed.level}): {evaluation.offlineComposed.reason}
              </p>
              <details className="mt-2">
                <summary className="cursor-pointer text-muted">Show snapshot JSON</summary>
                <pre className="text-[10px] overflow-x-auto mt-1">
                  {JSON.stringify(evaluation.snapshot, null, 2)}
                </pre>
              </details>
            </div>
            <div className="rounded border p-2 text-[11px] flex gap-2">
              <AlertTriangle size={14} className="mt-0.5 shrink-0 text-amber-600" />
              <p className="text-muted">
                Honest uniqueness claim: federated composition makes duplicated identities
                costly/detectable and issuer compromise fails closed, but it is not a
                mathematical one-human-one-identity guarantee. Issuers never control the
                holder’s wallet or identity keys.
              </p>
            </div>
          </div>
        </>
      )}
    </section>
  )
}
