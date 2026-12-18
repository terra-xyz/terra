import { describe, expect, it } from 'vitest'
import {
  composeFederatedUniqueness,
  hexToBytes,
  pairwiseCommitment,
  scalarFromSeed,
  splitSecret,
  splitSigningKey,
  thresholdOprf,
  thresholdSign,
  verifyOprfOutput,
  verifyThresholdSignature,
  verifyDleqProof,
  ED25519_ORDER,
  mod,
  bytesToHex,
} from './tdun'

const hex32 = (n: number) => n.toString(16).padStart(2, '0').repeat(32)

describe('TDUN federated mode', () => {
  it('composes independent domains and jurisdiction spread into levels', () => {
    expect(
      composeFederatedUniqueness([
        { domain: 'd1', jurisdiction: 'CM', active: true },
        { domain: 'd2', jurisdiction: 'CM', active: true },
      ]),
    ).toMatchObject({ sufficient: true, independentDomains: 2, jurisdictions: 1, level: 'A2' })
    expect(
      composeFederatedUniqueness([
        { domain: 'd1', jurisdiction: 'CM', active: true },
        { domain: 'd2', jurisdiction: 'FR', active: true },
        { domain: 'd2', jurisdiction: 'FR', active: true },
      ]),
    ).toMatchObject({ sufficient: true, independentDomains: 2, jurisdictions: 2, level: 'A3' })
    expect(
      composeFederatedUniqueness([{ domain: 'd1', jurisdiction: 'CM', active: false }]),
    ).toMatchObject({ sufficient: false, level: 'none' })
    expect(
      composeFederatedUniqueness([{ domain: 'd1', jurisdiction: 'CM', active: true }]),
    ).toMatchObject({ sufficient: false, level: 'A1' })
  })

  it('produces pairwise commitments isolated per issuer', async () => {
    const secret = new TextEncoder().encode('holder-secret-K')
    const a = await pairwiseCommitment(secret, 'issuer-a')
    const b = await pairwiseCommitment(secret, 'issuer-b')
    expect(a).toHaveLength(32)
    expect(bytesToHex(a)).not.toBe(bytesToHex(b))
    expect(bytesToHex(await pairwiseCommitment(secret, 'issuer-a'))).toBe(bytesToHex(a))
  })
})

describe('TDUN threshold mode — OPRF', () => {
  it('evaluates the same pseudorandom output with any threshold subset and verifies DLEQ proofs', async () => {
    const secret = scalarFromSeed(hex32(7))
    const setup = splitSecret(secret, 2, 3)
    const input = new TextEncoder().encode('holder-secret-input')
    const one = await thresholdOprf({ setup, selectedIds: [1, 2], input, blinding: 5n })
    const two = await thresholdOprf({ setup, selectedIds: [2, 3], input, blinding: 9n })
    const three = await thresholdOprf({ setup, selectedIds: [1, 3], input, blinding: 11n })
    expect(bytesToHex(one.output)).toBe(bytesToHex(two.output))
    expect(bytesToHex(one.output)).toBe(bytesToHex(three.output))
    expect(bytesToHex(one.output)).not.toBe(bytesToHex((await thresholdOprf({ setup, selectedIds: [1, 2], input: new TextEncoder().encode('other'), blinding: 5n })).output))
    expect(verifyOprfOutput(one, two.output)).toBe(true)
    // Below threshold fails.
    await expect(thresholdOprf({ setup, selectedIds: [1], input, blinding: 5n })).rejects.toThrow(/threshold/i)
    // Tampered DLEQ proof is rejected.
    const badProof = { ...one.responses[0].proof, s: mod(one.responses[0].proof.s + 1n, ED25519_ORDER) }
    expect(await verifyDleqProof(one.blinded, badProof)).toBe(false)
    expect(await verifyDleqProof(one.blinded, one.responses[0].proof)).toBe(true)
  })
})

describe('TDUN threshold mode — Ed25519', () => {
  it('produces a valid standard Ed25519 signature with any threshold subset', async () => {
    const secret = scalarFromSeed(hex32(11))
    const setup = splitSigningKey(secret, 2, 3)
    const message = new TextEncoder().encode('federation statement (y, commitment, scope)')
    const sig12 = await thresholdSign(setup, [1, 2], message, [101n, 102n])
    const sig23 = await thresholdSign(setup, [2, 3], message, [103n, 104n])
    expect(verifyThresholdSignature(setup.publicKey, message, sig12.signature)).toBe(true)
    expect(verifyThresholdSignature(setup.publicKey, message, sig23.signature)).toBe(true)
    expect(verifyThresholdSignature(setup.publicKey, new TextEncoder().encode('tampered'), sig12.signature)).toBe(false)
    expect(sig12.signature).toHaveLength(64)
    await expect(thresholdSign(setup, [1], message)).rejects.toThrow(/threshold/i)
    // A single-share forged signature must not verify.
    const forged = new Uint8Array(sig12.signature)
    forged[63] ^= 1
    expect(verifyThresholdSignature(setup.publicKey, message, forged)).toBe(false)
    expect(hexToBytes(bytesToHex(sig12.signature)).length).toBe(64)
  })
})
