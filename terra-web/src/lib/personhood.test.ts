/// <reference types="node" />
import { describe, expect, it } from 'vitest'
import { PublicKey } from '@solana/web3.js'
import { readFileSync } from 'node:fs'
import identityIdl from '../idl/terra_identity.json'
import type { Connection, Transaction } from '@solana/web3.js'
import {
  IDENTITY_PROGRAM_ID,
  bindIdentityOnChain,
  identityPdaFromHash,
  identityWalletBindingPda,
  legacyPersonhoodAttestationPda,
  legacyPersonhoodNullifierPda,
  personhoodAttestationPda,
  personhoodIssuerPda,
  scopedNullifierPda,
} from './personhood'

describe('personhood helpers', () => {
  it('derives deterministic identity and personhood PDAs', () => {
    const hashA = new Uint8Array(32).fill(3)
    const hashB = new Uint8Array(32).fill(4)
    const idA = identityPdaFromHash(hashA)
    const idB = identityPdaFromHash(hashB)
    expect(idA.toBase58()).toBe(identityPdaFromHash(hashA).toBase58())
    expect(idA.toBase58()).not.toBe(idB.toBase58())

    const domain = new Uint8Array(32).fill(1)
    const scope = new Uint8Array(32).fill(2)
    const scope2 = new Uint8Array(32).fill(3)
    const attestation = personhoodAttestationPda(idA, domain, scope)
    expect(attestation.toBase58()).toBe(personhoodAttestationPda(idA, domain, scope).toBase58())
    expect(attestation.toBase58()).not.toBe(personhoodAttestationPda(idB, domain, scope).toBase58())
    expect(attestation.toBase58()).not.toBe(personhoodAttestationPda(idA, domain, scope2).toBase58())
    expect(legacyPersonhoodAttestationPda(idA).toBase58()).not.toBe(attestation.toBase58())

    const issuer = new PublicKey(new Uint8Array(32).fill(9))
    const other = new PublicKey(new Uint8Array(32).fill(10))
    expect(personhoodIssuerPda(issuer).toBase58()).toBe(personhoodIssuerPda(issuer).toBase58())
    expect(personhoodIssuerPda(issuer).toBase58()).not.toBe(personhoodIssuerPda(other).toBase58())

    const nullifier = new Uint8Array(32).fill(5)
    expect(scopedNullifierPda(domain, scope, nullifier).toBase58()).toBe(
      scopedNullifierPda(domain, scope, nullifier).toBase58(),
    )
    expect(scopedNullifierPda(domain, scope, nullifier).toBase58()).not.toBe(
      scopedNullifierPda(domain, scope2, nullifier).toBase58(),
    )
    expect(scopedNullifierPda(domain, scope, nullifier).toBase58()).not.toBe(
      legacyPersonhoodNullifierPda(nullifier).toBase58(),
    )
  })
})

describe('personhood on-chain identity binding', () => {
  it('builds and sends bind_identity only when the identity PDA is missing', async () => {
    const owner = new PublicKey(new Uint8Array(32).fill(11))
    const recovery = new PublicKey(new Uint8Array(32).fill(12))
    const hashHex = '03'.repeat(32)
    const sent: Transaction[] = []
    const missingConn = {
      getAccountInfo: async () => null,
    } as unknown as Connection
    const sig = await bindIdentityOnChain(
      missingConn,
      { publicKey: owner, send: async (tx: Transaction) => { sent.push(tx); return 'sig-bind' } },
      hashHex,
      recovery,
    )
    expect(sig).toBe('sig-bind')
    expect(sent).toHaveLength(1)
    const ix = sent[0].instructions[0]
    expect(ix.programId.toBase58()).toBe(IDENTITY_PROGRAM_ID.toBase58())
    expect(ix.keys[0].pubkey.toBase58()).toBe(
      identityPdaFromHash(Uint8Array.from({ length: 32 }, () => 3)).toBase58(),
    )
    expect(ix.keys[1].pubkey.toBase58()).toBe(
      identityWalletBindingPda(
        identityPdaFromHash(Uint8Array.from({ length: 32 }, () => 3)),
        owner,
      ).toBase58(),
    )
    expect(ix.keys[1].isSigner).toBe(false)
    expect(ix.keys[2].pubkey.toBase58()).toBe(owner.toBase58())
    expect(ix.keys[2].isSigner).toBe(true)

    let called = false
    const existingConn = {
      getAccountInfo: async () => ({ owner: IDENTITY_PROGRAM_ID }),
    } as unknown as Connection
    const existing = await bindIdentityOnChain(
      existingConn,
      { publicKey: owner, send: async () => { called = true; return 'unexpected' } },
      hashHex,
      recovery,
    )
    expect(existing).toBeNull()
    expect(called).toBe(false)
  })
})

describe('personhood event and UI privacy', () => {
  it('redacts nullifiers from public personhood events', () => {
    const idl = identityIdl as unknown as {
      events: Array<{ name: string }>
      types: Array<{
        name: string
        type: { kind: string; fields?: Array<{ name: string }> }
      }>
    }
    for (const eventName of ['PersonhoodAttested', 'PersonhoodAttestationRenewed']) {
      expect(idl.events.some((e) => e.name === eventName)).toBe(true)
      const eventType = idl.types.find((t) => t.name === eventName)
      expect(eventType).toBeTruthy()
      const fields = (eventType?.type.fields ?? []).map((f) => f.name)
      expect(fields).not.toContain('nullifier')
      expect(fields).not.toContain('nullifier_account')
      expect(fields).toContain('domain')
      expect(fields).toContain('scope')
    }
  })

  it('never renders a nullifier in the Portfolio personhood UI', () => {
    const portfolio = readFileSync(
      new URL('../pages/PortfolioPage.tsx', import.meta.url),
      'utf-8',
    )
    expect(portfolio).not.toContain('nullifierHex')
    expect(portfolio).not.toContain('personhood.nullifier')
    expect(portfolio).toContain('Scoped pseudonymous credential')
  })
})
