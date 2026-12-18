// Read helpers for terra_identity scoped personhood credentials (RFC-006).
//
// On-chain accounts are read directly over RPC; no API or wallet is required
// for a public personhood-status check. Raw PII and biometrics are never
// stored on-chain — only credential/scope hashes. Public events and UI show
// status and issuer, never nullifiers; legacy Sprint 088 accounts remain
// readable as legacy domain d0.
import { BorshCoder } from '@coral-xyz/anchor'
import { PublicKey, SystemProgram, Transaction, type Connection } from '@solana/web3.js'
import identityIdl from '../idl/terra_identity.json'
import { TERRA_IDENTITY_PROGRAM_ID } from './constants'
import { bytesToHex, hexToBytes } from './codec'

export const IDENTITY_PROGRAM_ID = new PublicKey(TERRA_IDENTITY_PROGRAM_ID)
const coder = new BorshCoder(identityIdl as never)

export type PersonhoodState =
  | 'none'
  | 'verified'
  | 'revoked'
  | 'expired'
  | 'issuer_suspended'
  | 'issuer_revoked'
  | 'error'

export interface PersonhoodStatus {
  state: PersonhoodState
  attestationAddress?: string
  issuerName?: string
  issuerAddress?: string
  jurisdiction?: string
  issuedAt?: number
  expiresAt?: number
  revokedAt?: number
  credentialHashHex?: string
  legacy?: boolean
  message?: string
}

function pda(seeds: (Uint8Array | string)[]): PublicKey {
  return PublicKey.findProgramAddressSync(
    seeds.map((seed) => (typeof seed === 'string' ? new TextEncoder().encode(seed) : seed)),
    IDENTITY_PROGRAM_ID,
  )[0]
}

export function identityPdaFromHash(identityHash: Uint8Array): PublicKey {
  return pda(['identity', identityHash])
}

/** Wallet→identity authorization binding (one person, many wallets). */
export function identityWalletBindingPda(identity: PublicKey, wallet: PublicKey): PublicKey {
  return pda(['identity_wallet_binding', identity.toBytes(), wallet.toBytes()])
}

export function legacyPersonhoodAttestationPda(identity: PublicKey): PublicKey {
  return pda(['personhood_attestation', identity.toBytes()])
}

export function personhoodAttestationPda(
  identity: PublicKey,
  domain: Uint8Array,
  scope: Uint8Array,
): PublicKey {
  return pda(['personhood_attestation', identity.toBytes(), domain, scope])
}

export function scopedNullifierPda(
  domain: Uint8Array,
  scope: Uint8Array,
  nullifier: Uint8Array,
): PublicKey {
  return pda(['nullifier', domain, scope, nullifier])
}

export function personhoodIssuerPda(issuer: PublicKey): PublicKey {
  return pda(['personhood_issuer', issuer.toBytes()])
}

export function legacyPersonhoodNullifierPda(nullifier: Uint8Array): PublicKey {
  return pda(['personhood_nullifier', nullifier])
}

function asNumber(value: unknown): number {
  if (typeof value === 'number') return value
  if (typeof value === 'bigint') return Number(value)
  if (value && typeof value === 'object' && 'toNumber' in value) {
    return (value as { toNumber: () => number }).toNumber()
  }
  return Number(value ?? 0)
}

function asBytes(value: unknown): Uint8Array {
  if (value instanceof Uint8Array) return value
  if (Array.isArray(value)) return Uint8Array.from(value as number[])
  return new Uint8Array()
}

export async function bindIdentityOnChain(
  conn: Connection,
  wallet: { publicKey: PublicKey; send: (tx: Transaction) => Promise<string> },
  identityHashHex: string,
  recovery: PublicKey,
): Promise<string | null> {
  const clean = identityHashHex.replace(/^0x/, '')
  if (!/^[0-9a-fA-F]{64}$/.test(clean)) {
    throw new Error('Invalid identity hash.')
  }
  const bytes = Uint8Array.from(hexToBytes(clean))
  const identityPk = identityPdaFromHash(bytes)
  if (await conn.getAccountInfo(identityPk)) return null
  const bindingPk = identityWalletBindingPda(identityPk, wallet.publicKey)
  const data = coder.instruction.encode('bind_identity', {
    identity_hash: Array.from(bytes),
    recovery,
  } as never) as Transaction['instructions'][number]['data']
  const ix = {
    programId: IDENTITY_PROGRAM_ID,
    keys: [
      { pubkey: identityPk, isSigner: false, isWritable: true },
      { pubkey: bindingPk, isSigner: false, isWritable: true },
      { pubkey: wallet.publicKey, isSigner: true, isWritable: true },
      { pubkey: SystemProgram.programId, isSigner: false, isWritable: false },
    ],
    data,
  }
  return wallet.send(new Transaction().add(ix))
}

export async function fetchPersonhoodStatus(
  conn: Connection,
  identityHashHex: string,
  nowSeconds = Math.floor(Date.now() / 1000),
): Promise<PersonhoodStatus> {
  const clean = identityHashHex.replace(/^0x/, '')
  if (!/^[0-9a-fA-F]{64}$/.test(clean)) {
    return { state: 'error', message: 'Invalid identity hash.' }
  }
  try {
    const identity = identityPdaFromHash(Uint8Array.from(hexToBytes(clean)))
    const rows = await conn.getProgramAccounts(IDENTITY_PROGRAM_ID, {
      filters: [{ memcmp: { offset: 8, bytes: identity.toBase58() } }],
    })
    const scoped: Array<{ address: string; data: Record<string, unknown> }> = []
    for (const row of rows) {
      try {
        const decoded = coder.accounts.decode(
          'ScopedPersonhoodAttestation',
          row.account.data as never,
        ) as Record<string, unknown>
        if (String((decoded.identity as PublicKey).toBase58?.() ?? decoded.identity) === identity.toBase58()) {
          scoped.push({ address: row.pubkey.toBase58(), data: decoded })
        }
      } catch {
        // skip other identity-program account types that share offset 8
      }
    }
    scoped.sort((a, b) => asNumber(b.data.issued_at) - asNumber(a.data.issued_at))

    // Legacy Sprint 088 readable as domain d0 if no scoped attestation exists.
    let a: Record<string, unknown> | null = null
    let attestationAddress: string | undefined
    let legacy = false
    if (scoped.length > 0) {
      a = scoped[0].data
      attestationAddress = scoped[0].address
    } else {
      const legacyInfo = await conn.getAccountInfo(legacyPersonhoodAttestationPda(identity))
      if (!legacyInfo || !legacyInfo.owner.equals(IDENTITY_PROGRAM_ID)) {
        return { state: 'none' }
      }
      a = coder.accounts.decode('PersonhoodAttestation', legacyInfo.data as never) as Record<string, unknown>
      attestationAddress = legacyPersonhoodAttestationPda(identity).toBase58()
      legacy = true
    }

    const issuerAddress = String((a.issuer as PublicKey).toBase58?.() ?? a.issuer)
    const issuerPk = new PublicKey(issuerAddress)
    const issuerInfo = await conn.getAccountInfo(personhoodIssuerPda(issuerPk))
    let issuerName: string | undefined
    let jurisdiction: string | undefined
    let issuerStatus: number | null = null
    if (issuerInfo && issuerInfo.owner.equals(IDENTITY_PROGRAM_ID)) {
      const i = coder.accounts.decode('PersonhoodIssuer', issuerInfo.data as never) as Record<string, unknown>
      issuerName = String(i.name ?? '')
      const jur = asBytes(i.jurisdiction)
      jurisdiction = Array.from(jur)
        .map((b) => (b >= 65 && b <= 90 ? String.fromCharCode(b) : ''))
        .join('')
      issuerStatus = Number(i.status)
    }
    const revokedAt = asNumber(a.revoked_at)
    const expiresAt = asNumber(a.expires_at)
    const base: PersonhoodStatus = {
      state: 'verified',
      attestationAddress,
      issuerName,
      issuerAddress,
      jurisdiction,
      issuedAt: asNumber(a.issued_at),
      expiresAt,
      revokedAt,
      credentialHashHex: bytesToHex(asBytes(a.credential_hash)),
      legacy,
    }
    if (revokedAt !== 0) return { ...base, state: 'revoked' }
    if (expiresAt !== 0 && expiresAt <= nowSeconds) return { ...base, state: 'expired' }
    if (issuerStatus === 2) return { ...base, state: 'issuer_revoked' }
    if (issuerStatus !== null && issuerStatus !== 0) return { ...base, state: 'issuer_suspended' }
    return base
  } catch (error) {
    return {
      state: 'error',
      message: error instanceof Error ? error.message : String(error),
    }
  }
}
