import { describe, expect, it } from 'vitest'
import { ed25519 } from '@noble/curves/ed25519'
import {
  createIcaoIssuerCapability,
  createPinnedCscaList,
  evaluateIcaoIssuance,
  type IcaoDocumentRead,
} from './icao'
import {
  applyIssuerStatusSnapshot,
  composeIssuerUniqueness,
  createIssuerRegistry,
  exportIssuerStatusSnapshot,
  findIssuer,
  isIssuerActive,
  isIssuerAttestationRevoked,
  issueFromCapability,
  issuerAttestationDigestHex,
  issuerAttestationMessage,
  listIssuersFor,
  processIssuerAttestation,
  registerIssuer,
  revokeIssuerAttestation,
  setIssuerStatus,
  signIssuerAttestation,
  verifyIssuerAttestation,
  type IssuerAttestationDraft,
  type IssuerCapability,
  type IssuerEvidenceRequest,
  type IssuerRegistration,
} from './issuer'
import type { IssuerEvidenceType } from './issuer'
import { bytesToHex } from './tdun'

const NOW = 1_800_000_000

function keypair() {
  const secretKey = ed25519.utils.randomSecretKey()
  return { secretKey, publicKey: ed25519.getPublicKey(secretKey) }
}

function draft(overrides: Partial<IssuerAttestationDraft> = {}): IssuerAttestationDraft {
  return {
    issuerId: 'issuer-doc-1',
    issuerDomain: 'document:cmr-civil-registry',
    jurisdiction: 'CMR',
    evidenceType: 'national-id',
    subjectCommitment: new Uint8Array(32).fill(7),
    documentDedupKey: new Uint8Array(32).fill(9),
    assurance: 'A2',
    attributes: {
      fullName: 'Alice Example',
      dateOfBirth: '1990-01-01',
      nationality: 'CMR',
      documentNumber: 'X123456',
    },
    flags: [],
    issuedAt: NOW - 60,
    expiresAt: NOW + 86_400,
    scope: 'personhood',
    ...overrides,
  }
}

function capability(
  issuerId: string,
  issuerDomain: string,
  evidenceTypes: IssuerEvidenceType[],
  jurisdiction = 'CMR',
): IssuerCapability {
  return {
    issuerId,
    issuerDomain,
    jurisdiction,
    evidenceTypes,
    async verify(request: IssuerEvidenceRequest) {
      return draft({
        issuerId,
        issuerDomain,
        jurisdiction,
        evidenceType: request.evidenceType,
        issuedAt: request.now ?? NOW,
        expiresAt: (request.now ?? NOW) + 86_400,
        scope: request.scope,
      })
    },
  }
}

describe('replaceable issuer interface', () => {
  it('registers multiple independent issuer domains and supports different evidence types', async () => {
    const registry = createIssuerRegistry()
    const keys = { doc: keypair(), inst: keypair(), comm: keypair() }
    const registrations: IssuerRegistration[] = [
      {
        issuerId: 'issuer-doc-1',
        issuerDomain: 'document:cmr-civil-registry',
        jurisdiction: 'CMR',
        evidenceTypes: ['national-id', 'birth-certificate-ocr'],
        publicKey: keys.doc.publicKey,
      },
      {
        issuerId: 'issuer-inst-1',
        issuerDomain: 'institution:univ-paris',
        jurisdiction: 'FRA',
        evidenceTypes: ['institutional-credential'],
        publicKey: keys.inst.publicKey,
      },
      {
        issuerId: 'issuer-comm-1',
        issuerDomain: 'community:yaounde-1',
        jurisdiction: 'CMR',
        evidenceTypes: ['community-attestation'],
        publicKey: keys.comm.publicKey,
      },
    ]
    for (const registration of registrations) registerIssuer(registry, registration)
    expect(() => registerIssuer(registry, registrations[0])).toThrow(/Duplicate issuer domain/i)
    expect(() =>
      registerIssuer(registry, {
        ...registrations[0],
        issuerDomain: 'bad:key',
        publicKey: new Uint8Array(8),
      }),
    ).toThrow(/32 bytes/)
    expect(() =>
      registerIssuer(registry, {
        ...registrations[0],
        issuerDomain: 'bad:evidence',
        evidenceTypes: [],
      }),
    ).toThrow(/at least one evidence type/i)

    expect(findIssuer(registry, 'document:cmr-civil-registry')?.issuerId).toBe('issuer-doc-1')
    expect(listIssuersFor(registry, 'institutional-credential')).toHaveLength(1)
    expect(listIssuersFor(registry, 'national-id')).toHaveLength(1)
    expect(listIssuersFor(registry, 'community-attestation')).toHaveLength(1)

    const results = []
    for (const [cap, key, evidenceType] of [
      [capability('issuer-doc-1', 'document:cmr-civil-registry', ['national-id', 'birth-certificate-ocr']), keys.doc, 'national-id'],
      [capability('issuer-inst-1', 'institution:univ-paris', ['institutional-credential'], 'FRA'), keys.inst, 'institutional-credential'],
      [capability('issuer-comm-1', 'community:yaounde-1', ['community-attestation']), keys.comm, 'community-attestation'],
    ] as const) {
      const issued = await issueFromCapability(cap, {
        evidenceType,
        scope: 'personhood',
        evidence: {},
        now: NOW,
      })
      const signed = signIssuerAttestation(issued, key.secretKey)
      expect(verifyIssuerAttestation(signed, findIssuer(registry, cap.issuerDomain)!)).toBe(true)
      const processed = await processIssuerAttestation(signed, registry, {
        now: NOW,
        scope: 'personhood',
        requestedAttributes: ['nationality'],
        authorizedAttributes: ['nationality'],
      })
      expect(processed.accepted).toBe(true)
      expect(processed.issuerDomain).toBe(cap.issuerDomain)
      expect(processed.domainUniquenessSignals).toHaveLength(1)
      expect(processed.disclosedAttributes).toEqual({ nationality: 'CMR' })
      results.push(processed)
    }
    const composed = composeIssuerUniqueness(results)
    expect(composed).toMatchObject({ sufficient: true, independentDomains: 3, level: 'A3' })
  })

  it('rejects tampering, unknown issuers, expired attestations, scope/assurance mismatch', async () => {
    const registry = createIssuerRegistry()
    const keys = keypair()
    registerIssuer(registry, {
      issuerId: 'issuer-doc-1',
      issuerDomain: 'document:cmr-civil-registry',
      jurisdiction: 'CMR',
      evidenceTypes: ['national-id'],
      publicKey: keys.publicKey,
    })
    const signed = signIssuerAttestation(draft(), keys.secretKey)
    expect(
      (await processIssuerAttestation(signed, registry, { now: NOW })).accepted,
    ).toBe(true)

    const tampered = {
      payload: { ...signed.payload, attributes: { ...signed.payload.attributes, nationality: 'FRA' } },
      signatureHex: signed.signatureHex,
    }
    const tamperedResult = await processIssuerAttestation(tampered, registry, { now: NOW })
    expect(tamperedResult.accepted).toBe(false)
    expect(tamperedResult.reasons.join(' ')).toMatch(/signature/i)

    const badSig = await processIssuerAttestation(
      { ...signed, signatureHex: '00'.repeat(64) },
      registry,
      { now: NOW },
    )
    expect(badSig.accepted).toBe(false)

    const unknownRegistry = createIssuerRegistry()
    const unknown = await processIssuerAttestation(signed, unknownRegistry, { now: NOW })
    expect(unknown.accepted).toBe(false)
    expect(unknown.reasons.join(' ')).toMatch(/Unknown issuer domain/i)

    const expired = signIssuerAttestation(
      draft({ issuedAt: NOW - 200, expiresAt: NOW - 1 }),
      keys.secretKey,
    )
    const expiredResult = await processIssuerAttestation(expired, registry, { now: NOW })
    expect(expiredResult.accepted).toBe(false)
    expect(expiredResult.reasons.join(' ')).toMatch(/expired/i)

    const wrongScope = await processIssuerAttestation(signed, registry, {
      now: NOW,
      scope: 'rights-transfer',
    })
    expect(wrongScope.accepted).toBe(false)
    expect(wrongScope.reasons.join(' ')).toMatch(/scope/i)

    const highAssurance = await processIssuerAttestation(signed, registry, {
      now: NOW,
      requiredAssurance: 'A3',
    })
    expect(highAssurance.accepted).toBe(false)
    expect(highAssurance.reasons.join(' ')).toMatch(/Assurance A3 required/i)

    const future = signIssuerAttestation(draft({ issuedAt: NOW + 10 }), keys.secretKey)
    expect((await processIssuerAttestation(future, registry, { now: NOW })).accepted).toBe(false)
  })

  it('discloses only authorized attributes and never identity/wallet authority', async () => {
    const registry = createIssuerRegistry()
    const keys = keypair()
    registerIssuer(registry, {
      issuerId: 'issuer-doc-1',
      issuerDomain: 'document:cmr-civil-registry',
      evidenceTypes: ['national-id'],
      publicKey: keys.publicKey,
    })
    const malicious = {
      ...draft(),
      wallet: 'attacker-wallet',
      primaryAdmin: 'attacker-admin',
      recovery: 'attacker-recovery',
    } as IssuerAttestationDraft
    const signed = signIssuerAttestation(malicious, keys.secretKey)
    const result = await processIssuerAttestation(signed, registry, {
      now: NOW,
      requestedAttributes: ['nationality', 'fullName', 'documentNumber'],
      authorizedAttributes: ['nationality'],
    })
    expect(result.accepted).toBe(true)
    expect(result.disclosedAttributes).toEqual({ nationality: 'CMR' })
    expect(result.deniedAttributes).toEqual(['fullName', 'documentNumber'])
    const serialized = JSON.stringify(result)
    expect(serialized).not.toContain('Alice Example')
    expect(serialized).not.toContain('X123456')
    expect(serialized).not.toContain('attacker')
    expect(serialized).not.toContain('primaryAdmin')
    expect(serialized).not.toContain('wallet')
    expect(result).not.toHaveProperty('wallet')
    expect(result).not.toHaveProperty('primaryAdmin')

    // Requesting nothing discloses nothing even when attributes exist.
    const none = await processIssuerAttestation(signed, registry, {
      now: NOW,
      authorizedAttributes: ['nationality'],
    })
    expect(none.disclosedAttributes).toEqual({})
  })

  it('rejects attestations from a compromised issuer without affecting other domains', async () => {
    const registry = createIssuerRegistry()
    const a = keypair()
    const b = keypair()
    registerIssuer(registry, {
      issuerId: 'issuer-doc-1',
      issuerDomain: 'document:cmr-civil-registry',
      jurisdiction: 'CMR',
      evidenceTypes: ['national-id'],
      publicKey: a.publicKey,
    })
    registerIssuer(registry, {
      issuerId: 'issuer-inst-1',
      issuerDomain: 'institution:univ-paris',
      jurisdiction: 'FRA',
      evidenceTypes: ['institutional-credential'],
      publicKey: b.publicKey,
    })
    const signedA = signIssuerAttestation(draft(), a.secretKey)
    const signedB = signIssuerAttestation(
      draft({
        issuerId: 'issuer-inst-1',
        issuerDomain: 'institution:univ-paris',
        jurisdiction: 'FRA',
        evidenceType: 'institutional-credential',
      }),
      b.secretKey,
    )
    expect((await processIssuerAttestation(signedA, registry, { now: NOW })).accepted).toBe(true)
    expect((await processIssuerAttestation(signedB, registry, { now: NOW })).accepted).toBe(true)

    expect(isIssuerActive(findIssuer(registry, 'document:cmr-civil-registry')!)).toBe(true)
    setIssuerStatus(registry, 'document:cmr-civil-registry', 'compromised', NOW)
    expect(isIssuerActive(findIssuer(registry, 'document:cmr-civil-registry')!)).toBe(false)
    const compromised = await processIssuerAttestation(signedA, registry, { now: NOW })
    expect(compromised.accepted).toBe(false)
    expect(compromised.reasons.join(' ')).toMatch(/Issuer is compromised/i)
    expect(compromised.domainUniquenessSignals).toHaveLength(0)

    // Other independent issuer domains keep working.
    expect((await processIssuerAttestation(signedB, registry, { now: NOW })).accepted).toBe(true)

    setIssuerStatus(registry, 'institution:univ-paris', 'suspended', NOW)
    expect((await processIssuerAttestation(signedB, registry, { now: NOW })).reasons.join(' ')).toMatch(
      /Issuer is suspended/i,
    )
    expect(() => setIssuerStatus(registry, 'missing:domain', 'revoked')).toThrow(/Unknown issuer/i)
  })

  it('revokes an attestation and syncs status + revocations to an offline verifier registry', async () => {
    const source = createIssuerRegistry()
    const keys = keypair()
    const registration: IssuerRegistration = {
      issuerId: 'issuer-doc-1',
      issuerDomain: 'document:cmr-civil-registry',
      jurisdiction: 'CMR',
      evidenceTypes: ['national-id'],
      publicKey: keys.publicKey,
    }
    registerIssuer(source, registration)
    const signed = signIssuerAttestation(draft(), keys.secretKey)
    const processed = await processIssuerAttestation(signed, source, { now: NOW })
    expect(processed.accepted).toBe(true)
    const digest = await issuerAttestationDigestHex(signed)
    expect(processed.attestationDigestHex).toBe(digest)

    revokeIssuerAttestation(source, digest, 'superseded')
    expect(isIssuerAttestationRevoked(source, digest)).toBe(true)
    expect(() => revokeIssuerAttestation(source, 'not-a-digest')).toThrow(/SHA-256 hex/i)
    const revoked = await processIssuerAttestation(signed, source, { now: NOW })
    expect(revoked.accepted).toBe(false)
    expect(revoked.reasons.join(' ')).toMatch(/revoked/i)

    // An offline verifier registry that synced the snapshot rejects the same
    // attestation and compromised-issuer status without any network call.
    const offline = createIssuerRegistry([registration])
    expect((await processIssuerAttestation(signed, offline, { now: NOW })).accepted).toBe(true)
    const snapshot = exportIssuerStatusSnapshot(source)
    expect(snapshot.issuers).toHaveLength(1)
    expect(snapshot.revokedAttestations).toEqual([{ digestHex: digest, reason: 'superseded' }])
    applyIssuerStatusSnapshot(offline, snapshot)
    const offlineResult = await processIssuerAttestation(signed, offline, { now: NOW })
    expect(offlineResult.accepted).toBe(false)
    expect(offlineResult.reasons.join(' ')).toMatch(/revoked/i)

    // Issuer status changes also sync; unknown issuers in the snapshot are ignored.
    setIssuerStatus(source, 'document:cmr-civil-registry', 'compromised', NOW)
    applyIssuerStatusSnapshot(offline, {
      ...exportIssuerStatusSnapshot(source),
      issuers: [
        ...exportIssuerStatusSnapshot(source).issuers,
        { issuerDomain: 'unknown:issuer', status: 'revoked', statusUpdatedAt: NOW },
      ],
    })
    const afterCompromise = await processIssuerAttestation(signed, offline, { now: NOW })
    expect(afterCompromise.reasons.join(' ')).toMatch(/Issuer is compromised/i)
  })

  it('enforces capability evidence support and matching identity/scope', async () => {
    const cap = capability('issuer-doc-1', 'document:cmr-civil-registry', ['national-id'])
    await expect(
      issueFromCapability(cap, { evidenceType: 'institutional-credential', scope: 's', evidence: {} }),
    ).rejects.toThrow(/does not support/i)

    const rejectCap: IssuerCapability = {
      ...cap,
      verify: async () => null,
    }
    await expect(
      issueFromCapability(rejectCap, { evidenceType: 'national-id', scope: 's', evidence: {} }),
    ).rejects.toThrow(/rejected evidence/i)

    const mismatched: IssuerCapability = {
      ...cap,
      verify: async (request) =>
        draft({
          issuerId: 'wrong-issuer',
          issuerDomain: 'wrong:domain',
          evidenceType: request.evidenceType,
          scope: 'wrong-scope',
        }),
    }
    await expect(
      issueFromCapability(mismatched, { evidenceType: 'national-id', scope: 's', evidence: {} }),
    ).rejects.toThrow(/mismatched/i)
  })
})

describe('ICAO NFC as an optional issuer capability', () => {
  it('issues a signed attestation through the generic interface with not_aa_verified fallback', async () => {
    const cscaFingerprint = 'ab'.repeat(32)
    const cscaList = createPinnedCscaList('2026.1', NOW - 1000, [
      {
        country: 'CMR',
        name: 'Cameroon CSCA',
        fingerprintSha256: cscaFingerprint,
        notBefore: NOW - 1000,
        notAfter: NOW + 10_000_000,
      },
    ])
    const read: IcaoDocumentRead = {
      protocol: 'icao-9303',
      issuerId: 'icao-issuer-1',
      country: 'CMR',
      cscaFingerprintSha256: cscaFingerprint,
      sodSignature: new Uint8Array(64).fill(3),
      sodValid: true,
      expiresAt: NOW + 86_400,
      passiveAuthentication: { performed: true, verified: true },
      activeAuthentication: { supported: false, performed: false, verified: false },
      faceMatch: { performed: true, passed: true, reference: 'dg2', matchedAt: NOW - 30 },
      holderChipSecret: new Uint8Array(32).fill(5),
      holderRandomness: new Uint8Array(32).fill(6),
    }
    const cap = createIcaoIssuerCapability({
      issuerId: 'icao-issuer-1',
      issuerDomain: 'icao.nfc:CMR',
      jurisdiction: 'CMR',
      cscaList,
    })
    expect(cap.evidenceTypes).toEqual(['icao-nfc-passport'])
    const issued = await issueFromCapability(cap, {
      evidenceType: 'icao-nfc-passport',
      scope: 'personhood',
      evidence: read,
      now: NOW,
    })
    expect(issued.flags).toEqual(['not_aa_verified'])
    expect(issued.assurance).toBe('A1')
    expect(issued.attributes.activeAuthentication).toBe('not_aa_verified')

    const keys = keypair()
    const registry = createIssuerRegistry([
      {
        issuerId: 'icao-issuer-1',
        issuerDomain: 'icao.nfc:CMR',
        jurisdiction: 'CMR',
        evidenceTypes: ['icao-nfc-passport'],
        publicKey: keys.publicKey,
      },
    ])
    const signed = signIssuerAttestation(issued, keys.secretKey)
    const processed = await processIssuerAttestation(signed, registry, {
      now: NOW,
      scope: 'personhood',
      requestedAttributes: ['issuingCountry', 'activeAuthentication'],
      authorizedAttributes: ['issuingCountry'],
    })
    expect(processed.accepted).toBe(true)
    expect(processed.flags).toEqual(['not_aa_verified'])
    expect(processed.disclosedAttributes).toEqual({ issuingCountry: 'CMR' })
    expect(processed.deniedAttributes).toEqual(['activeAuthentication'])

    // The same pipeline also works when AA is verified and the flow is direct.
    const aa = await evaluateIcaoIssuance(
      { ...read, activeAuthentication: { supported: true, performed: true, verified: true } },
      cscaList,
      { now: NOW },
    )
    expect(aa.aaStatus).toBe('verified')
    expect(bytesToHex(issuerAttestationMessage(issued))).toBe(
      bytesToHex(issuerAttestationMessage({ ...issued, issuedAt: NOW })),
    )
  })
})
