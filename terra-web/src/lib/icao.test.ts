import { describe, expect, it } from 'vitest'
import {
  createPinnedCscaList,
  evaluateIcaoIssuance,
  evaluateTotalLossReenrollment,
  isCscaTrusted,
  readIcaoDocument,
  ICAO_NFC_ISSUER_DOMAIN,
  type IcaoBridgePlatform,
  type IcaoDocumentRead,
  type IcaoNfcBridge,
} from './icao'
import {
  bytesToHex,
  deriveHolderSecret,
  documentDedupKey,
  recoverSecret,
  residualSybilMultiplier,
  scalarFromSeed,
  scopedNullifier,
  sha256,
  splitSecret,
  tdunUniquenessInput,
  thresholdOprf,
} from './tdun'

const NOW = 1_800_000_000
const CSCA_FP = 'ab'.repeat(32)

function bytes(text: string, length = 32): Uint8Array {
  const out = new Uint8Array(length)
  for (let i = 0; i < length; i++) out[i] = text.charCodeAt(i % text.length)
  return out
}

function cscaList() {
  return createPinnedCscaList('2026.1', NOW - 10_000, [
    {
      country: 'CMR',
      name: 'Cameroon CSCA',
      fingerprintSha256: CSCA_FP,
      notBefore: NOW - 10_000,
      notAfter: NOW + 10_000_000,
    },
  ])
}

function doc(overrides: Partial<IcaoDocumentRead> = {}): IcaoDocumentRead {
  return {
    protocol: 'icao-9303',
    issuerId: 'issuer-a',
    country: 'CMR',
    cscaFingerprintSha256: CSCA_FP,
    sodSignature: bytes('sod-signature-bytes-0123456789'),
    sodValid: true,
    expiresAt: NOW + 86_400 * 365,
    passiveAuthentication: { performed: true, verified: true },
    activeAuthentication: { supported: true, performed: true, verified: true },
    faceMatch: { performed: true, passed: true, reference: 'dg2', matchedAt: NOW - 60 },
    holderChipSecret: bytes('chip-secret-0123456789'),
    holderRandomness: bytes('holder-randomness-987654'),
    ...overrides,
  }
}

describe('pinned CSCA master list', () => {
  it('trusts only pinned, current, non-revoked CSCA certificates', () => {
    const list = cscaList()
    expect(isCscaTrusted(list, 'CMR', CSCA_FP.toUpperCase(), NOW)).toBe(true)
    expect(isCscaTrusted(list, 'KEN', CSCA_FP, NOW)).toBe(false)
    expect(isCscaTrusted(list, 'CMR', 'cd'.repeat(32), NOW)).toBe(false)
    expect(isCscaTrusted(list, 'CMR', CSCA_FP, NOW + 10_000_000)).toBe(false)
    expect(isCscaTrusted(list, 'CMR', 'not-a-hash', NOW)).toBe(false)

    const revoked = createPinnedCscaList('2026.2', NOW, [
      {
        country: 'CMR',
        name: 'Cameroon CSCA',
        fingerprintSha256: CSCA_FP,
        notBefore: NOW - 100,
        notAfter: NOW + 100,
        revoked: true,
      },
    ])
    expect(isCscaTrusted(revoked, 'CMR', CSCA_FP, NOW)).toBe(false)
  })

  it('rejects malformed, duplicate, or empty pinned lists', () => {
    expect(() => createPinnedCscaList('', NOW, [])).toThrow(/version/i)
    expect(() => createPinnedCscaList('v1', NOW, [])).toThrow(/at least one/i)
    expect(() =>
      createPinnedCscaList('v1', NOW, [
        { country: 'CMR', name: 'X', fingerprintSha256: 'abcd', notBefore: 1, notAfter: 2 },
      ]),
    ).toThrow(/SHA-256/)
    const entry = {
      country: 'CMR',
      name: 'X',
      fingerprintSha256: CSCA_FP,
      notBefore: NOW,
      notAfter: NOW + 10,
    }
    expect(() => createPinnedCscaList('v1', NOW, [entry, { ...entry, name: 'Y' }])).toThrow(
      /Duplicate/i,
    )
    expect(() =>
      createPinnedCscaList('v1', NOW, [{ ...entry, notAfter: NOW }]),
    ).toThrow(/validity/i)
  })
})

describe('ICAO NFC issuer domain', () => {
  it('accepts a fully verified passport and emits a redacted attestation', async () => {
    const read = doc()
    const result = await evaluateIcaoIssuance(read, cscaList(), { now: NOW, scope: 'personhood' })
    expect(result.accepted).toBe(true)
    expect(result.reasons).toEqual([])
    expect(result.warnings).toEqual([])
    expect(result.aaStatus).toBe('verified')
    expect(result.subjectCommitment).toHaveLength(32)
    expect(result.documentDedupKey).toHaveLength(32)
    expect(result.publicAttestation).toMatchObject({
      issuerDomain: ICAO_NFC_ISSUER_DOMAIN,
      protocol: 'icao-9303',
      country: 'CMR',
      aaStatus: 'verified',
      aaVerified: true,
      scope: 'personhood',
      issuedAt: NOW,
    })
    const serialized = JSON.stringify(result.publicAttestation)
    expect(serialized).not.toContain(bytesToHex(read.holderChipSecret))
    expect(serialized).not.toContain(bytesToHex(read.holderRandomness))
    expect(serialized).not.toContain(bytesToHex(read.sodSignature))
    expect(Object.keys(result.publicAttestation ?? {})).not.toContain('holderChipSecret')
  })

  it('documents the Passive Authentication fallback with an explicit not_aa_verified flag', async () => {
    const read = doc({ activeAuthentication: { supported: false, performed: false, verified: false } })
    const result = await evaluateIcaoIssuance(read, cscaList(), { now: NOW })
    expect(result.accepted).toBe(true)
    expect(result.aaStatus).toBe('not_aa_verified')
    expect(result.warnings.join(' ')).toMatch(/not AA-verified/i)
    expect(result.publicAttestation).toMatchObject({ aaStatus: 'not_aa_verified', aaVerified: false })

    const strict = await evaluateIcaoIssuance(read, cscaList(), {
      now: NOW,
      requireActiveAuthentication: true,
    })
    expect(strict.accepted).toBe(false)
    expect(strict.reasons.join(' ')).toMatch(/Active Authentication is required/i)
  })

  it('rejects failed Active Authentication', async () => {
    const result = await evaluateIcaoIssuance(
      doc({ activeAuthentication: { supported: true, performed: true, verified: false } }),
      cscaList(),
      { now: NOW },
    )
    expect(result.accepted).toBe(false)
    expect(result.reasons.join(' ')).toMatch(/Active Authentication proof failed/i)
  })

  it('requires a strict, fresh DG2 face-match at the issuer', async () => {
    const cases: Array<[Partial<IcaoDocumentRead['faceMatch']>, RegExp]> = [
      [{ performed: false }, /not performed/i],
      [{ passed: false }, /failed/i],
      [{ reference: 'other' }, /DG2/i],
      [{ matchedAt: NOW - 90_000 }, /stale/i],
      [{ matchedAt: NOW + 10 }, /stale|invalid/i],
    ]
    for (const [override, pattern] of cases) {
      const result = await evaluateIcaoIssuance(
        doc({ faceMatch: { ...doc().faceMatch, ...override } }),
        cscaList(),
        { now: NOW },
      )
      expect(result.accepted).toBe(false)
      expect(result.reasons.join(' ')).toMatch(pattern)
    }
  })

  it('fails closed on SOD/Passive Authentication, CSCA, expiry and weak holder secrets', async () => {
    const badSod = await evaluateIcaoIssuance(doc({ sodValid: false }), cscaList(), { now: NOW })
    expect(badSod.accepted).toBe(false)
    expect(badSod.reasons.join(' ')).toMatch(/SOD/)

    const noPassive = await evaluateIcaoIssuance(
      doc({ passiveAuthentication: { performed: true, verified: false } }),
      cscaList(),
      { now: NOW },
    )
    expect(noPassive.accepted).toBe(false)
    expect(noPassive.reasons.join(' ')).toMatch(/Passive Authentication/)

    const unknownCsca = await evaluateIcaoIssuance(
      doc({ cscaFingerprintSha256: 'ef'.repeat(32) }),
      cscaList(),
      { now: NOW },
    )
    expect(unknownCsca.accepted).toBe(false)
    expect(unknownCsca.reasons.join(' ')).toMatch(/CSCA/)

    const expired = await evaluateIcaoIssuance(doc({ expiresAt: NOW - 1 }), cscaList(), { now: NOW })
    expect(expired.accepted).toBe(false)
    expect(expired.reasons.join(' ')).toMatch(/expired/i)
    const allowExpired = await evaluateIcaoIssuance(doc({ expiresAt: NOW - 1 }), cscaList(), {
      now: NOW,
      requireDocumentUnexpired: false,
    })
    expect(allowExpired.accepted).toBe(true)

    const weakSecret = await evaluateIcaoIssuance(
      doc({ holderChipSecret: bytes('mrz-like', 8) }),
      cscaList(),
      { now: NOW },
    )
    expect(weakSecret.accepted).toBe(false)
    expect(weakSecret.reasons.join(' ')).toMatch(/high-entropy/i)
  })

  it('derives the same document dedup key for the same physical document across issuers', async () => {
    const read = doc()
    const a = await evaluateIcaoIssuance(read, cscaList(), { now: NOW })
    const b = await evaluateIcaoIssuance(
      { ...read, issuerId: 'issuer-b', country: 'CMR' },
      cscaList(),
      { now: NOW },
    )
    expect(a.publicAttestation?.documentDedupKeyHex).toBe(b.publicAttestation?.documentDedupKeyHex)
    expect(bytesToHex(a.documentDedupKey ?? new Uint8Array())).toBe(
      bytesToHex(b.documentDedupKey ?? new Uint8Array()),
    )
    const other = await evaluateIcaoIssuance(
      doc({ sodSignature: bytes('another-sod-signature-000000') }),
      cscaList(),
      { now: NOW },
    )
    expect(other.publicAttestation?.documentDedupKeyHex).not.toBe(
      a.publicAttestation?.documentDedupKeyHex,
    )
    const dedupKey = await documentDedupKey(read.sodSignature)
    const plainSodHash = await sha256(read.sodSignature)
    expect(bytesToHex(dedupKey)).not.toBe(bytesToHex(plainSodHash))
  })
})

describe('holder secret K and duplicate nullifier flow', () => {
  it('requires chip secret + holder randomness and is never MRZ alone', async () => {
    const chip = bytes('chip-secret-high-entropy')
    const random = bytes('holder-randomness-high')
    const k1 = await deriveHolderSecret(chip, random)
    const k2 = await deriveHolderSecret(chip, random)
    const k3 = await deriveHolderSecret(chip, bytes('another-randomness-high'))
    expect(bytesToHex(k1)).toBe(bytesToHex(k2))
    expect(bytesToHex(k1)).not.toBe(bytesToHex(k3))
    await expect(deriveHolderSecret(bytes('short', 10), random)).rejects.toThrow(/high-entropy/i)
    await expect(deriveHolderSecret(chip, bytes('short', 10))).rejects.toThrow(/high-entropy/i)
    expect(await tdunUniquenessInput(k1)).toHaveLength(32)
    await expect(tdunUniquenessInput(new Uint8Array(16))).rejects.toThrow(/32 bytes/i)
    await expect(scopedNullifier(new Uint8Array(32), '')).rejects.toThrow(/scope/i)
  })

  it('rejects a second enrollment of the same document across issuers on-chain-style first use', async () => {
    const read = doc()
    const first = await evaluateIcaoIssuance(read, cscaList(), { now: NOW })
    const second = await evaluateIcaoIssuance(
      { ...read, issuerId: 'issuer-b' },
      cscaList(),
      { now: NOW },
    )
    expect(first.accepted && second.accepted).toBe(true)
    expect(first.publicAttestation?.documentDedupKeyHex).toBe(
      second.publicAttestation?.documentDedupKeyHex,
    )
    expect(bytesToHex(first.subjectCommitment ?? new Uint8Array())).toBe(
      bytesToHex(second.subjectCommitment ?? new Uint8Array()),
    )

    const setup = splitSecret(scalarFromSeed('11'.repeat(32)), 2, 3)
    const oprfA = await thresholdOprf({
      setup,
      selectedIds: [1, 2],
      input: first.subjectCommitment ?? new Uint8Array(),
      blinding: 7n,
    })
    const oprfB = await thresholdOprf({
      setup,
      selectedIds: [2, 3],
      input: second.subjectCommitment ?? new Uint8Array(),
      blinding: 13n,
    })
    const nullifierA = await scopedNullifier(oprfA.output, 'personhood')
    const nullifierB = await scopedNullifier(oprfB.output, 'personhood')
    expect(bytesToHex(nullifierA)).toBe(bytesToHex(nullifierB))

    const seen = new Set<string>()
    seen.add(bytesToHex(nullifierA))
    expect(seen.has(bytesToHex(nullifierB))).toBe(true)

    const otherScope = await scopedNullifier(oprfA.output, 'rights-transfer')
    expect(bytesToHex(otherScope)).not.toBe(bytesToHex(nullifierA))
  })

  it('treats total-loss re-enrollment as a re-binding under a new holder secret, not same-nullifier recovery', async () => {
    const first = await evaluateIcaoIssuance(doc(), cscaList(), { now: NOW })
    expect(first.accepted).toBe(true)
    const previous = {
      documentDedupKeyHex: first.publicAttestation!.documentDedupKeyHex,
      scope: 'personhood',
    }
    const newSecretRead = doc({ holderRandomness: bytes('brand-new-holder-secret-xyz') })
    const rebind = await evaluateTotalLossReenrollment(
      newSecretRead,
      previous,
      cscaList(),
      { now: NOW },
    )
    expect(rebind.accepted).toBe(true)
    expect(rebind.bindingKind).toBe('re-binding')
    expect(rebind.recoveredSameIdentity).toBe(false)
    expect(rebind.warnings.join(' ')).toMatch(/fresh nullifier/i)
    expect(bytesToHex(rebind.documentDedupKey!)).toBe(previous.documentDedupKeyHex)
    expect(bytesToHex(rebind.subjectCommitment!)).not.toBe(
      bytesToHex(first.subjectCommitment!),
    )

    const setup = splitSecret(scalarFromSeed('22'.repeat(32)), 2, 3)
    const oldNullifier = await scopedNullifier(
      (await thresholdOprf({
        setup,
        selectedIds: [1, 2],
        input: first.subjectCommitment!,
        blinding: 3n,
      })).output,
      'personhood',
    )
    const newNullifier = await scopedNullifier(
      (await thresholdOprf({
        setup,
        selectedIds: [1, 2],
        input: rebind.subjectCommitment!,
        blinding: 3n,
      })).output,
      'personhood',
    )
    expect(bytesToHex(newNullifier)).not.toBe(bytesToHex(oldNullifier))

    const failedFaceMatch = await evaluateTotalLossReenrollment(
      doc({
        faceMatch: { performed: true, passed: false, reference: 'dg2', matchedAt: NOW - 30 },
      }),
      previous,
      cscaList(),
      { now: NOW },
    )
    expect(failedFaceMatch.accepted).toBe(false)

    const differentDocument = await evaluateTotalLossReenrollment(
      doc({ sodSignature: bytes('different-sod-signature-999999') }),
      previous,
      cscaList(),
      { now: NOW },
    )
    expect(differentDocument.accepted).toBe(false)
    expect(differentDocument.reasons.join(' ')).toMatch(/same physical document/i)

    const wrongScope = await evaluateTotalLossReenrollment(
      newSecretRead,
      { ...previous, scope: 'rights-transfer' },
      cscaList(),
      { now: NOW },
    )
    expect(wrongScope.accepted).toBe(false)
    expect(wrongScope.reasons.join(' ')).toMatch(/scope/i)
  })

  it('recovers the same holder secret and nullifier from a 3-of-5 guardian quorum', async () => {
    const secret = scalarFromSeed('42'.repeat(32))
    const setup = splitSecret(secret, 3, 5)
    const recovered = recoverSecret(
      [setup.shares[0], setup.shares[2], setup.shares[4]],
      3,
    )
    expect(recovered).toBe(secret)
    expect(
      bytesToHex(splitSecret(recovered, 2, 3).publicKey),
    ).toBe(bytesToHex(splitSecret(secret, 2, 3).publicKey))
    expect(() => recoverSecret([setup.shares[0], setup.shares[1]], 3)).toThrow(/Below threshold/i)
    expect(() =>
      recoverSecret([setup.shares[0], setup.shares[0], setup.shares[1]], 3),
    ).toThrow(/Duplicate share/i)

    const recoveredSetup = splitSecret(recovered, 3, 5)
    const holderSecret = await deriveHolderSecret(
      doc().holderChipSecret,
      doc().holderRandomness,
    )
    const input = await tdunUniquenessInput(holderSecret)
    const before = await thresholdOprf({
      setup,
      selectedIds: [1, 2, 3],
      input,
      blinding: 9n,
    })
    const after = await thresholdOprf({
      setup: recoveredSetup,
      selectedIds: [1, 2, 3],
      input,
      blinding: 9n,
    })
    expect(bytesToHex(after.output)).toBe(bytesToHex(before.output))
    const beforeNullifier = await scopedNullifier(before.output, 'personhood')
    const afterNullifier = await scopedNullifier(after.output, 'personhood')
    expect(bytesToHex(afterNullifier)).toBe(bytesToHex(beforeNullifier))
  })

  it('publishes an honest residual cross-document sybil multiplier', () => {
    expect(residualSybilMultiplier(2)).toMatchObject({ multiplier: 2 })
    expect(residualSybilMultiplier(2).note).toMatch(/2 independent document/i)
    expect(residualSybilMultiplier(1.9).multiplier).toBe(1)
    expect(() => residualSybilMultiplier(0)).toThrow(/at least 1/i)
    expect(() => residualSybilMultiplier(Number.NaN)).toThrow(/at least 1/i)
  })
})

describe('native/hybrid NFC bridge wrapper', () => {
  const platforms: IcaoBridgePlatform[] = ['ios', 'android', 'harmonyos-next', 'web']

  it('works through one interface on iOS, Android, HarmonyOS Next and web shells', async () => {
    for (const platform of platforms) {
      const bridge: IcaoNfcBridge = {
        id: `mock-${platform}`,
        platform,
        hybrid: platform !== 'web',
        isAvailable: async () => true,
        readDocument: async (request) => doc({ issuerId: request.issuerId }),
      }
      const read = await readIcaoDocument(bridge, { issuerId: 'issuer-a', scope: 'personhood' })
      expect(read.protocol).toBe('icao-9303')
      expect(read.issuerId).toBe('issuer-a')
    }
  })

  it('fails closed when unavailable, wrong protocol, or issuer mismatch', async () => {
    const base: IcaoNfcBridge = {
      id: 'mock',
      platform: 'ios',
      hybrid: true,
      isAvailable: async () => false,
      readDocument: async () => doc(),
    }
    await expect(
      readIcaoDocument(base, { issuerId: 'issuer-a', scope: 'personhood' }),
    ).rejects.toThrow(/unavailable/i)
    await expect(
      readIcaoDocument(
        { ...base, isAvailable: async () => true, readDocument: async () => doc({ protocol: 'other' as never }) },
        { issuerId: 'issuer-a', scope: 'personhood' },
      ),
    ).rejects.toThrow(/protocol/i)
    await expect(
      readIcaoDocument(
        { ...base, isAvailable: async () => true, readDocument: async () => doc({ issuerId: 'issuer-b' }) },
        { issuerId: 'issuer-a', scope: 'personhood' },
      ),
    ).rejects.toThrow(/mismatch/i)
  })
})
