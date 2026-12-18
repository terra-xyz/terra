import { describe, expect, it } from 'vitest'
import { Keypair, PublicKey, SystemProgram, Transaction } from '@solana/web3.js'
import { ed25519 } from '@noble/curves/ed25519'
import { bytesToHex } from './tdun'
import {
  activatePasskeySigner,
  clearPasskeySigner,
  getPasskeyKeypair,
  signPasskeyAllTransactions,
  signPasskeyMessage,
  signPasskeyTransaction,
  subscribePasskeySigner,
} from './passkeySigner'
import {
  decryptSeedWithPrf,
  encryptSeedWithPrf,
  generateWalletSeed,
  walletPublicKeyHex,
} from './walletKey'

describe('passkey signer end-to-end', () => {
  it('unlocks a PRF envelope into an active in-memory signer and signs messages + transactions', async () => {
    const prf = new Uint8Array(32).fill(21)
    const seed = generateWalletSeed()
    const envelope = await encryptSeedWithPrf(seed, prf)
    const unlockedSeed = await decryptSeedWithPrf(envelope, prf)

    let notified = 0
    const unsubscribe = subscribePasskeySigner(() => {
      notified += 1
    })
    const address = activatePasskeySigner(unlockedSeed)
    const keypair = getPasskeyKeypair()
    expect(keypair).not.toBeNull()
    expect(keypair!.publicKey.toBase58()).toBe(address)
    expect(bytesToHex(keypair!.publicKey.toBytes())).toBe(walletPublicKeyHex(seed))
    expect(notified).toBeGreaterThanOrEqual(1)

    const message = new TextEncoder().encode('terra:signer:test-message')
    const signature = await signPasskeyMessage(keypair!, message)
    expect(ed25519.verify(signature, message, keypair!.publicKey.toBytes())).toBe(true)

    const tx = new Transaction({
      feePayer: keypair!.publicKey,
      recentBlockhash: PublicKey.default.toBase58(),
    }).add(
      SystemProgram.transfer({
        fromPubkey: keypair!.publicKey,
        toPubkey: Keypair.generate().publicKey,
        lamports: 1_000,
      }),
    )
    const signed = await signPasskeyTransaction(keypair!, tx)
    const sigEntry = signed.signatures.find((entry) => entry.publicKey.equals(keypair!.publicKey))
    expect(sigEntry?.signature).toBeTruthy()
    expect(
      ed25519.verify(
        sigEntry!.signature!,
        signed.serializeMessage(),
        keypair!.publicKey.toBytes(),
      ),
    ).toBe(true)

    const tx2 = new Transaction({
      feePayer: keypair!.publicKey,
      recentBlockhash: PublicKey.default.toBase58(),
    }).add(
      SystemProgram.transfer({
        fromPubkey: keypair!.publicKey,
        toPubkey: Keypair.generate().publicKey,
        lamports: 2_000,
      }),
    )
    const allSigned = await signPasskeyAllTransactions(keypair!, [tx2])
    const sig2 = allSigned[0].signatures.find((entry) => entry.publicKey.equals(keypair!.publicKey))
    expect(sig2?.signature).toBeTruthy()
    expect(
      ed25519.verify(
        sig2!.signature!,
        allSigned[0].serializeMessage(),
        keypair!.publicKey.toBytes(),
      ),
    ).toBe(true)

    clearPasskeySigner()
    expect(getPasskeyKeypair()).toBeNull()
    unsubscribe()
  })
})
