import { describe, expect, it, vi } from 'vitest'
import {
  DEFAULT_RECOVERY_ITERATIONS,
  WALLET_SEED_INFO,
  decryptSeedFromRecovery,
  createPrfProtectedWalletWithRecovery,
  decryptSeedWithPrf,
  derivePrfWrappingKey,
  detectWebAuthnPrf,
  encryptSeedForRecovery,
  encryptSeedWithPrf,
  extractPrfOutput,
  generateWalletSeed,
  unlockPrfProtectedWallet,
  walletPublicKeyHex,
} from './walletKey'

const prf = (fill: number) => new Uint8Array(32).fill(fill)

describe('wallet seed custody', () => {
  it('generates a random 32-byte seed and deterministic Ed25519 public key', () => {
    const a = generateWalletSeed()
    const b = generateWalletSeed()
    expect(a).toHaveLength(32)
    expect(b).toHaveLength(32)
    expect(Array.from(a)).not.toEqual(Array.from(b))
    expect(walletPublicKeyHex(a)).toBe(walletPublicKeyHex(a))
    expect(walletPublicKeyHex(a)).not.toBe(walletPublicKeyHex(b))
  })

  it('encrypts a random seed with a PRF-derived key and decrypts only with the same PRF', async () => {
    const seed = generateWalletSeed()
    const envelope = await encryptSeedWithPrf(seed, prf(7))
    expect(envelope.scheme).toBe('webauthn-prf-aes-256-gcm')
    expect(envelope.saltHex).toHaveLength(32)
    expect(envelope.ivHex).toHaveLength(24)
    expect(envelope.ciphertextHex).not.toContain(Array.from(seed, (b) => b.toString(16).padStart(2, '0')).join(''))

    const decrypted = await decryptSeedWithPrf(envelope, prf(7))
    expect(Array.from(decrypted)).toEqual(Array.from(seed))

    await expect(decryptSeedWithPrf(envelope, prf(8))).rejects.toThrow(/decryption failed/i)
    const tampered = {
      ...envelope,
      ciphertextHex: envelope.ciphertextHex.slice(0, -2) + (envelope.ciphertextHex.endsWith('00') ? '01' : '00'),
    }
    await expect(decryptSeedWithPrf(tampered, prf(7))).rejects.toThrow(/decryption failed/i)
  })

  it('uses HKDF domain separation and requires 32-byte PRF output', async () => {
    const salt = new Uint8Array(16).fill(3)
    const keyA = await derivePrfWrappingKey(prf(9), salt, WALLET_SEED_INFO)
    const keyB = await derivePrfWrappingKey(prf(9), salt, `${WALLET_SEED_INFO}-other`)
    expect(keyA.type).toBe('secret')
    const iv = new Uint8Array(12).fill(1)
    const plaintext = new TextEncoder().encode('seed')
    const ct = await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, keyA, plaintext)
    await expect(crypto.subtle.decrypt({ name: 'AES-GCM', iv }, keyB, ct)).rejects.toThrow()
    const ok = new Uint8Array(await crypto.subtle.decrypt({ name: 'AES-GCM', iv }, keyA, ct))
    expect(Array.from(ok)).toEqual(Array.from(plaintext))
    await expect(derivePrfWrappingKey(new Uint8Array(16), salt)).rejects.toThrow(/32 bytes/i)
  })

  it('supports an independent recovery envelope', async () => {
    const seed = generateWalletSeed()
    const recovery = await encryptSeedForRecovery(seed, 'correct horse battery staple', { iterations: 1000 })
    expect(recovery.scheme).toBe('recovery-pbkdf2-sha256-aes-256-gcm')
    expect(recovery.iterations).toBe(1000)
    expect(DEFAULT_RECOVERY_ITERATIONS).toBeGreaterThanOrEqual(600_000)
    const restored = await decryptSeedFromRecovery(recovery, 'correct horse battery staple')
    expect(Array.from(restored)).toEqual(Array.from(seed))
    await expect(decryptSeedFromRecovery(recovery, 'wrong recovery secret')).rejects.toThrow(/recovery failed/i)
  })

  it('extracts 32-byte WebAuthn PRF output and rejects missing output', () => {
    const out = new Uint8Array(32).fill(42)
    const credential = {
      getClientExtensionResults: () => ({ prf: { enabled: true, results: { first: out.buffer } } }),
    }
    expect(Array.from(extractPrfOutput(credential))).toEqual(Array.from(out))
    expect(() => extractPrfOutput({ getClientExtensionResults: () => ({}) })).toThrow(/PRF/i)
    expect(() =>
      extractPrfOutput({
        getClientExtensionResults: () => ({ prf: { results: { first: new Uint8Array(16).buffer } } }),
      }),
    ).toThrow(/32 bytes/i)
  })

  it('creates and unlocks a combined PRF + recovery wallet through the WebAuthn flow', async () => {
    const prfBytes = new Uint8Array(32).fill(33)
    const credential = {
      rawId: new Uint8Array(16).fill(7).buffer,
      getClientExtensionResults: () => ({
        prf: { enabled: true, results: { first: prfBytes.buffer } },
      }),
    }
    vi.stubGlobal('navigator', {
      credentials: {
        create: async () => credential,
        get: async () => credential,
      },
    })
    try {
      const wallet = await createPrfProtectedWalletWithRecovery({
        rp: { name: 'Terra' },
        user: { name: 'terra-passkey', displayName: 'Terra Holder' },
        recoverySecret: 'correct horse battery staple',
        recoveryIterations: 1000,
      })
      expect(wallet.credentialIdHex).toHaveLength(32)
      expect(wallet.publicKeyHex).toHaveLength(64)
      const fromPrf = await decryptSeedWithPrf(wallet.envelope, prfBytes)
      expect(Array.from(fromPrf)).toEqual(Array.from(wallet.seed))
      expect(walletPublicKeyHex(fromPrf)).toBe(wallet.publicKeyHex)
      const fromRecovery = await decryptSeedFromRecovery(
        wallet.recoveryEnvelope,
        'correct horse battery staple',
      )
      expect(walletPublicKeyHex(fromRecovery)).toBe(wallet.publicKeyHex)
      const unlocked = await unlockPrfProtectedWallet({
        credentialIdHex: wallet.credentialIdHex,
        envelope: wallet.envelope,
      })
      expect(walletPublicKeyHex(unlocked)).toBe(wallet.publicKeyHex)
    } finally {
      vi.unstubAllGlobals()
    }
  })

  it('reports WebAuthn/PRF capability honestly when WebAuthn is absent', async () => {
    const caps = await detectWebAuthnPrf()
    // In Node/vitest there is no navigator.credentials: must fail closed.
    expect(caps.webAuthn).toBe(false)
    expect(caps.prf).toBe(false)
  })
})
