// In-memory passkey wallet signer store.
//
// The unlocked Ed25519 seed lives only in this module while the tab is open;
// it is never written to localStorage or displayed. A reload requires a fresh
// user-verified passkey assertion (or recovery secret) to restore it.
import { Keypair, Transaction } from '@solana/web3.js'
import { ed25519 } from '@noble/curves/ed25519'

let passkeyKeypair: Keypair | null = null
const listeners = new Set<() => void>()

function notify() {
  for (const listener of listeners) listener()
}

export function activatePasskeySigner(seed: Uint8Array): string {
  if (seed.length !== 32) throw new Error('Passkey wallet seed must be 32 bytes')
  passkeyKeypair = Keypair.fromSeed(seed)
  notify()
  return passkeyKeypair.publicKey.toBase58()
}

export function clearPasskeySigner(): void {
  if (!passkeyKeypair) return
  passkeyKeypair = null
  notify()
}

export function getPasskeyKeypair(): Keypair | null {
  return passkeyKeypair
}

export function subscribePasskeySigner(listener: () => void): () => void {
  listeners.add(listener)
  return () => {
    listeners.delete(listener)
  }
}

export function getPasskeySignerSnapshot(): Keypair | null {
  return passkeyKeypair
}

export const getPasskeySignerServerSnapshot = (): Keypair | null => null

export async function signPasskeyTransaction(
  keypair: Keypair,
  transaction: Transaction,
): Promise<Transaction> {
  transaction.partialSign(keypair)
  return transaction
}

export async function signPasskeyAllTransactions(
  keypair: Keypair,
  transactions: Transaction[],
): Promise<Transaction[]> {
  for (const transaction of transactions) transaction.partialSign(keypair)
  return transactions
}

export async function signPasskeyMessage(
  keypair: Keypair,
  message: Uint8Array,
): Promise<Uint8Array> {
  return ed25519.sign(message, keypair.secretKey.slice(0, 32))
}
