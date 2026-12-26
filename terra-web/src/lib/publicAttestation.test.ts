import { describe, expect, it } from 'vitest'
import { ed25519 } from '@noble/curves/ed25519'
import {
  createIssuerRegistry,
  registerIssuer,
  setIssuerStatus,
  signIssuerAttestation,
  type IssuerAttestationDraft,
} from './issuer'
import {
  PUBLIC_ATTESTATION_STORAGE_KEY,
  getPublicAttestation,
  listPublicAttestations,
  publishPublicAttestation,
  verifyPublicAttestationRecord,
} from './publicAttestation'

const NOW = 1_800_000_000

function memoryStorage(): Storage {
  const values = new Map<string, string>()
  return {
    get length() {
      return values.size
    },
    clear: () => values.clear(),
    getItem: (key) => values.get(key) ?? null,
    key: (index) => [...values.keys()][index] ?? null,
    removeItem: (key) => {
      values.delete(key)
    },
    setItem: (key, value) => {
      values.set(key, value)
    },
  }
}

function fixture() {
  const secretKey = new Uint8Array(32).fill(9)
  const publicKey = ed25519.getPublicKey(secretKey)
  const registry = createIssuerRegistry()
  registerIssuer(registry, {
    issuerId: 'issuer-doc-1',
    issuerDomain: 'document:cmr-civil-registry',
    jurisdiction: 'CMR',
    evidenceTypes: ['national-id'],
    publicKey,
  })
  const draft: IssuerAttestationDraft = {
    issuerId: 'issuer-doc-1',
    issuerDomain: 'document:cmr-civil-registry',
    jurisdiction: 'CMR',
    evidenceType: 'national-id',
    subjectCommitment: new Uint8Array(32).fill(1),
    documentDedupKey: new Uint8Array(32).fill(2),
    assurance: 'A2',
    attributes: { nationality: 'CMR', documentNumber: 'X123' },
    issuedAt: NOW - 10,
    expiresAt: NOW + 3600,
    scope: 'personhood',
  }
  return { registry, signed: signIssuerAttestation(draft, secretKey) }
}

describe('public attestation local store', () => {
  it('serializes, publishes, lists and verifies a real signed attestation', async () => {
    const storage = memoryStorage()
    const { registry, signed } = fixture()

    const record = await publishPublicAttestation(signed, registry, storage, NOW)
    expect(record.id).toMatch(/^[0-9a-f]{64}$/)
    expect(storage.getItem(PUBLIC_ATTESTATION_STORAGE_KEY)).toContain(record.id)
    expect(listPublicAttestations(storage)).toHaveLength(1)
    expect(getPublicAttestation(record.id, storage)?.id).toBe(record.id)

    const verified = await verifyPublicAttestationRecord(record, { now: NOW })
    expect(verified.accepted).toBe(true)
    expect(verified.signatureValid).toBe(true)
    expect(verified.digestMatches).toBe(true)
    expect(verified.issuerStatus).toBe('active')
    expect(verified.assurance).toBe('A2')
    expect(verified.evidenceType).toBe('national-id')
    expect(verified.attributeNames).toEqual(['documentNumber', 'nationality'])
    expect(JSON.stringify(verified)).not.toContain('X123')
  })

  it('rejects tampering, digest mismatch and a compromised issuer snapshot', async () => {
    const storage = memoryStorage()
    const { registry, signed } = fixture()
    const record = await publishPublicAttestation(signed, registry, storage, NOW)

    const tampered = structuredClone(record)
    tampered.signed.payload.attributes.nationality = 'FRA'
    const rejectedTamper = await verifyPublicAttestationRecord(tampered, { now: NOW })
    expect(rejectedTamper.accepted).toBe(false)
    expect(rejectedTamper.signatureValid).toBe(false)

    const wrongDigest = structuredClone(record)
    wrongDigest.id = '0'.repeat(64)
    const rejectedDigest = await verifyPublicAttestationRecord(wrongDigest, { now: NOW })
    expect(rejectedDigest.accepted).toBe(false)
    expect(rejectedDigest.digestMatches).toBe(false)

    setIssuerStatus(registry, 'document:cmr-civil-registry', 'compromised', NOW)
    const compromised = await publishPublicAttestation(signed, registry, storage, NOW)
    const rejectedStatus = await verifyPublicAttestationRecord(compromised, { now: NOW })
    expect(rejectedStatus.accepted).toBe(false)
    expect(rejectedStatus.issuerStatus).toBe('compromised')
    expect(rejectedStatus.reasons.join(' ')).toMatch(/compromised/i)
  })

  it('rejects expired records and ignores corrupt storage safely', async () => {
    const storage = memoryStorage()
    storage.setItem(PUBLIC_ATTESTATION_STORAGE_KEY, '{not json')
    expect(listPublicAttestations(storage)).toEqual([])

    const { registry, signed } = fixture()
    const record = await publishPublicAttestation(signed, registry, storage, NOW)
    const expired = await verifyPublicAttestationRecord(record, { now: NOW + 7200 })
    expect(expired.accepted).toBe(false)
    expect(expired.reasons.join(' ')).toMatch(/expired/i)
  })
})
