import { describe, expect, it } from 'vitest'
import { ed25519 } from '@noble/curves/ed25519'
import {
  createOfflinePresentation,
  issueOfflineCredential,
  mergeOfflineSyncQueues,
  offlinePresentationHash,
  verifyOfflineCredential,
  verifyOfflinePresentation,
  type OfflineIssuerKey,
  type OfflinePresentation,
  type OfflineStatusList,
  type OfflineSyncItem,
} from './offlineBundle'
import { bytesToHex } from './tdun'

const issuerSecret = ed25519.utils.randomSecretKey()
const issuerPub = bytesToHex(ed25519.getPublicKey(issuerSecret))
const holderSecret = ed25519.utils.randomSecretKey()
const now = 1_700_000_000

async function makeFixture() {
  const credential = await issueOfflineCredential(
    {
      holderIdentityHash: '11'.repeat(32),
      credentialHash: '22'.repeat(32),
      issuer: 'Pilot University',
      issuedAt: now - 1000,
      expiresAt: now + 86400,
      scopeHex: '33'.repeat(32),
      domain: 'pilot-campus',
      jurisdiction: 'CM',
      assurance: 'A2',
    },
    issuerSecret,
  )
  const issuerKey: OfflineIssuerKey = {
    issuer: 'Pilot University',
    publicKeyHex: issuerPub,
    fetchedAt: now - 100,
    status: 'active',
  }
  const statusList: OfflineStatusList = {
    issuer: 'Pilot University',
    sequence: 4,
    fetchedAt: now - 100,
    revokedCredentialHashes: [],
  }
  const presentation = createOfflinePresentation({
    credential,
    issuerKey,
    statusList,
    holderSecretKey: holderSecret,
    nonceHex: '44'.repeat(16),
    deviceCounter: 7,
    timestamp: now,
    gnss: { lon: 11.5, lat: 3.86, accuracyM: 8 },
    deviceAttestationHash: '55'.repeat(32),
  })
  return { credential, issuerKey, statusList, presentation }
}

describe('offline-first presentations', () => {
  it('verifies locally with cached issuer key and fresh status snapshot', async () => {
    const { credential, presentation } = await makeFixture()
    expect(verifyOfflineCredential(credential, issuerPub)).toBe(true)
    const result = verifyOfflinePresentation(presentation, {
      nowSeconds: now + 10,
      sensitivity: 'high',
    })
    expect(result.valid).toBe(true)
    expect(result.reasons).toEqual([])
    expect(result.statusFresh).toBe(true)
    expect(await offlinePresentationHash(presentation)).toHaveLength(64)
  })

  it('rejects tampering, revocation, stale status, expiry, future timestamps and replay', async () => {
    const { presentation } = await makeFixture()
    const tampered: OfflinePresentation = {
      ...presentation,
      credential: {
        ...presentation.credential,
        claims: { ...presentation.credential.claims, assurance: 'A3' },
      },
    }
    expect(verifyOfflinePresentation(tampered, { nowSeconds: now, sensitivity: 'high' }).valid).toBe(false)

    const revoked: OfflinePresentation = {
      ...presentation,
      statusList: {
        ...presentation.statusList,
        revokedCredentialHashes: ['22'.repeat(32)],
        fetchedAt: now,
      },
    }
    // re-sign holder presentation over modified status list
    const revokedReSigned = createOfflinePresentation({
      credential: revoked.credential,
      issuerKey: revoked.issuerKey,
      statusList: revoked.statusList,
      holderSecretKey: holderSecret,
      nonceHex: revoked.nonceHex,
      deviceCounter: revoked.deviceCounter,
      timestamp: revoked.timestamp,
    })
    expect(verifyOfflinePresentation(revokedReSigned, { nowSeconds: now, sensitivity: 'high' }).reasons).toContain('credential revoked')

    // High sensitivity requires fresh status; stale snapshot fails for high but passes low.
    const staleCheck = verifyOfflinePresentation(presentation, {
      nowSeconds: now + 7200,
      sensitivity: 'high',
    })
    expect(staleCheck.valid).toBe(false)
    expect(staleCheck.reasons.some((r) => r.includes('stale status'))).toBe(true)
    const lowFresh = verifyOfflinePresentation(presentation, {
      nowSeconds: now + 7200,
      sensitivity: 'low',
    })
    expect(lowFresh.valid).toBe(true)
    expect(verifyOfflinePresentation(presentation, { nowSeconds: now + 86400 + 2, sensitivity: 'low' }).reasons).toContain('credential expired')
    expect(verifyOfflinePresentation(presentation, { nowSeconds: now + 86400 + 2, sensitivity: 'low' }).valid).toBe(false)
    expect(verifyOfflinePresentation(presentation, { nowSeconds: now - 3600, sensitivity: 'high' }).reasons).toContain('presentation timestamp in future')
    expect(
      verifyOfflinePresentation(presentation, {
        nowSeconds: now,
        sensitivity: 'high',
        seenNonces: new Set([presentation.nonceHex]),
      }).reasons,
    ).toContain('replayed nonce')
  })

  it('keeps historical credential verifiable with issuer flag and allows strict policy', async () => {
    const { presentation } = await makeFixture()
    const suspended = createOfflinePresentation({
      credential: presentation.credential,
      issuerKey: { ...presentation.issuerKey, status: 'suspended' },
      statusList: presentation.statusList,
      holderSecretKey: holderSecret,
      nonceHex: '66'.repeat(16),
      deviceCounter: 8,
      timestamp: now,
    })
    const defaultResult = verifyOfflinePresentation(suspended, { nowSeconds: now, sensitivity: 'high' })
    expect(defaultResult.valid).toBe(true)
    expect(defaultResult.issuerStatus).toBe('suspended')
    const strict = verifyOfflinePresentation(suspended, {
      nowSeconds: now,
      sensitivity: 'high',
      requireActiveIssuer: true,
    })
    expect(strict.valid).toBe(false)
    expect(strict.reasons).toContain('issuer suspended')
  })
})

describe('offline sync queue conflict detection', () => {
  const item = (partial: Partial<OfflineSyncItem>): OfflineSyncItem => ({
    id: 'i1',
    wallet: 'w1',
    kind: 'personhood',
    nonceHex: 'aa',
    deviceCounter: 1,
    timestamp: now,
    payload: { identity: 'idA', domainHex: '01', scopeHex: '02', nullifierHex: '03' },
    status: 'pending',
    ...partial,
  })

  it('dedupes identical items, detects nonce mismatches and double-enrollment without overwrite', () => {
    const same = item({})
    expect(mergeOfflineSyncQueues([same], [{ ...same }]).conflicts).toHaveLength(0)

    const mismatch = mergeOfflineSyncQueues(
      [item({ id: 'a', payload: { identity: 'idA', v: 1 } })],
      [item({ id: 'b', payload: { identity: 'idA', v: 2 } })],
    )
    expect(mismatch.conflictsDetected).toBe(1)
    expect(mismatch.conflicts).toHaveLength(1)
    expect(mismatch.conflicts[0].status).toBe('conflict')

    const doubleEnrollment = mergeOfflineSyncQueues(
      [item({ id: 'a', nonceHex: 'n1', payload: { identity: 'idA', domainHex: '01', scopeHex: '02', nullifierHex: '03' } })],
      [item({ id: 'b', nonceHex: 'n2', payload: { identity: 'idB', domainHex: '01', scopeHex: '02', nullifierHex: '03' } })],
    )
    expect(doubleEnrollment.conflictsDetected).toBe(1)
    expect(doubleEnrollment.conflicts).toHaveLength(2)
    expect(doubleEnrollment.conflicts.every((i) => i.status === 'conflict')).toBe(true)
    expect(doubleEnrollment.merged).toHaveLength(2)

    // Different scope or same identity is not a conflict.
    const differentScope = mergeOfflineSyncQueues(
      [item({ id: 'a', nonceHex: 'n1' })],
      [item({ id: 'b', nonceHex: 'n2', payload: { identity: 'idB', domainHex: '01', scopeHex: '09', nullifierHex: '03' } })],
    )
    expect(differentScope.conflictsDetected).toBe(0)
  })
})
