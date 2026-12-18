import { describe, expect, it } from 'vitest'
import { Keypair } from '@solana/web3.js'
import {
  createRecoveryOnlyWallet,
  parsePrfWalletBundleJson,
  parseRecoveryEnvelopeJson,
  recoverWalletPublicKeyFromJson,
  randomHex,
} from './custodyWorkspace'
import { bytesToHex } from './tdun'
import { generateWalletSeed, walletPublicKeyHex } from './walletKey'

describe('wallet custody workspace helpers', () => {
  it('creates a recovery-only wallet envelope and recovers the same public key', async () => {
    const wallet = await createRecoveryOnlyWallet('correct horse battery staple', { iterations: 1000 })
    expect(wallet.publicKeyHex).toHaveLength(64)
    expect(parseRecoveryEnvelopeJson(wallet.envelopeJson).ok).toBe(true)
    await expect(
      recoverWalletPublicKeyFromJson(wallet.envelopeJson, 'correct horse battery staple'),
    ).resolves.toBe(wallet.publicKeyHex)
    await expect(recoverWalletPublicKeyFromJson(wallet.envelopeJson, 'wrong secret')).rejects.toThrow(
      /recovery failed/i,
    )
  })

  it('validates PRF wallet bundles and rejects malformed envelopes', () => {
    const bundle = {
      credentialIdHex: randomHex(16),
      publicKeyHex: randomHex(32),
      envelope: {
        scheme: 'webauthn-prf-aes-256-gcm',
        saltHex: randomHex(16),
        ivHex: randomHex(12),
        ciphertextHex: randomHex(48),
      },
    }
    expect(parsePrfWalletBundleJson(JSON.stringify(bundle)).ok).toBe(true)
    expect(parsePrfWalletBundleJson('{}').ok).toBe(false)
    expect(parsePrfWalletBundleJson('not-json').ok).toBe(false)
    expect(
      parsePrfWalletBundleJson(JSON.stringify({ ...bundle, publicKeyHex: 'aa' })).ok,
    ).toBe(false)
    expect(
      parsePrfWalletBundleJson(
        JSON.stringify({ ...bundle, envelope: { ...bundle.envelope, scheme: 'bad' } }),
      ).ok,
    ).toBe(false)
  })

  it('maps wallet seeds to the same Solana Keypair public key used by the local signer', () => {
    const seed = generateWalletSeed()
    const keypair = Keypair.fromSeed(seed)
    expect(bytesToHex(keypair.publicKey.toBytes())).toBe(walletPublicKeyHex(seed))
    expect(keypair.secretKey.slice(0, 32)).toEqual(seed)
  })

  it('rejects malformed recovery envelopes', () => {
    expect(parseRecoveryEnvelopeJson('').ok).toBe(false)
    expect(parseRecoveryEnvelopeJson('{bad').ok).toBe(false)
    expect(
      parseRecoveryEnvelopeJson(
        JSON.stringify({ scheme: 'recovery-pbkdf2-sha256-aes-256-gcm', iterations: 0 }),
      ).ok,
    ).toBe(false)
  })
})
