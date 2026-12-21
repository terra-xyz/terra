// Q-037: client-held post-quantum decapsulation-key custody.
//
// The 96-byte X25519MLKEM768 secret (ML-KEM-768 seed 64 B || X25519 secret
// 32 B) is generated and held client-side. It is wrapped in the same envelope
// pattern already proven for wallet seeds:
//
//   WebAuthn PRF -> HKDF-SHA-256 -> AES-256-GCM (domain separated)
//   + independent PBKDF2-SHA-256 recovery envelope
//   + RFC-003 Shamir 3-of-5 guardian shards, each encrypted to a guardian's
//     X25519 public key.
//
// No plaintext secret or shard is ever included in an API payload: the API
// receives only the public recipient key (create/rotate are public-key-only).
import { x25519 } from '@noble/curves/ed25519'
import { bytesToHex, hexToBytes } from './codec'

export const PQ_HYBRID_SECRET_BYTES = 96
export const PQ_MLKEM768_SEED_BYTES = 64
export const PQ_X25519_SECRET_BYTES = 32
export const PQ_HYBRID_PUBLIC_KEY_BYTES = 1216 // ML-KEM-768 ek (1184) || X25519 pub (32)
export const PQ_HYBRID_ALGORITHM_ID = 8
export const PQ_SECRET_INFO = 'terra.pq.x25519mlkem768.secret-encryption'
export const PQ_SHARD_INFO = 'terra.pq.guardian-shard-encryption'
export const PQ_SHARD_THRESHOLD = 3
export const PQ_SHARD_TOTAL = 5
export const DEFAULT_PQ_RECOVERY_ITERATIONS = 600_000
const PRF_OUTPUT_BYTES = 32
const AES_GCM_IV_BYTES = 12
const KDF_SALT_BYTES = 16

const enc = new TextEncoder()

function randomBytes(length: number): Uint8Array<ArrayBuffer> {
  const out = new Uint8Array(length)
  crypto.getRandomValues(out)
  return out
}

function copyBytes(value: ArrayBuffer | ArrayBufferView): Uint8Array<ArrayBuffer> {
  const source =
    value instanceof ArrayBuffer
      ? new Uint8Array(value)
      : new Uint8Array(value.buffer, value.byteOffset, value.byteLength)
  const out = new Uint8Array(source.length)
  out.set(source)
  return out
}

function fromHex(hex: string): Uint8Array<ArrayBuffer> {
  return new Uint8Array(hexToBytes(hex))
}

function requireSecretLength(secret: Uint8Array, expected: number = PQ_HYBRID_SECRET_BYTES): void {
  if (secret.length !== expected) {
    throw new Error(`PQ secret must be ${expected} bytes, got ${secret.length}.`)
  }
}

function isHex(value: unknown): value is string {
  return typeof value === 'string' && value.length > 0 && value.length % 2 === 0 && /^[0-9a-fA-F]+$/.test(value)
}

async function sha256Hex(data: Uint8Array): Promise<string> {
  const digest = await crypto.subtle.digest('SHA-256', new Uint8Array(data))
  return bytesToHex(new Uint8Array(digest))
}

/** Best-effort in-memory zeroization of a mutable byte array. */
export function zeroizeBytes(bytes: Uint8Array): void {
  if (bytes instanceof Uint8Array) bytes.fill(0)
}

export function zeroizePqSecret(secret: Uint8Array): void {
  zeroizeBytes(secret)
}

// ---------------------------------------------------------------------------
// 96-byte X25519MLKEM768 secret
// ---------------------------------------------------------------------------

export function generatePqHybridSecret(): Uint8Array<ArrayBuffer> {
  return randomBytes(PQ_HYBRID_SECRET_BYTES)
}

export interface PqHybridSecretParts {
  mlKemSeed: Uint8Array
  x25519Secret: Uint8Array
}

/** Split the 96-byte hybrid secret into its ML-KEM seed and X25519 secret. */
export function splitPqHybridSecret(secret: Uint8Array): PqHybridSecretParts {
  requireSecretLength(secret)
  return {
    mlKemSeed: secret.slice(0, PQ_MLKEM768_SEED_BYTES),
    x25519Secret: secret.slice(PQ_MLKEM768_SEED_BYTES),
  }
}

/** X25519 public key derived from the secret's trailing 32 bytes. */
export function pqX25519PublicKey(secret: Uint8Array): Uint8Array<ArrayBuffer> {
  const { x25519Secret } = splitPqHybridSecret(secret)
  return copyBytes(x25519.getPublicKey(x25519Secret))
}

// ---------------------------------------------------------------------------
// PRF -> HKDF-SHA-256 -> AES-256-GCM + PBKDF2 recovery envelopes
// ---------------------------------------------------------------------------

export interface PqPrfEnvelope {
  scheme: 'webauthn-prf-aes-256-gcm'
  saltHex: string
  ivHex: string
  ciphertextHex: string
}

export interface PqRecoveryEnvelope {
  scheme: 'recovery-pbkdf2-sha256-aes-256-gcm'
  iterations: number
  saltHex: string
  ivHex: string
  ciphertextHex: string
}

export async function derivePqPrfWrappingKey(
  prfOutput: Uint8Array,
  salt: Uint8Array,
): Promise<CryptoKey> {
  if (prfOutput.length !== PRF_OUTPUT_BYTES) {
    throw new Error(`WebAuthn PRF output must be ${PRF_OUTPUT_BYTES} bytes.`)
  }
  const baseKey = await crypto.subtle.importKey(
    'raw',
    new Uint8Array(prfOutput),
    'HKDF',
    false,
    ['deriveKey'],
  )
  return crypto.subtle.deriveKey(
    {
      name: 'HKDF',
      hash: 'SHA-256',
      salt: new Uint8Array(salt),
      info: enc.encode(PQ_SECRET_INFO),
    },
    baseKey,
    { name: 'AES-GCM', length: 256 },
    false,
    ['encrypt', 'decrypt'],
  )
}

export async function encryptPqSecretWithPrf(
  secret: Uint8Array,
  prfOutput: Uint8Array,
): Promise<PqPrfEnvelope> {
  requireSecretLength(secret)
  const salt = randomBytes(KDF_SALT_BYTES)
  const iv = randomBytes(AES_GCM_IV_BYTES)
  const key = await derivePqPrfWrappingKey(prfOutput, salt)
  const ciphertext = await crypto.subtle.encrypt(
    { name: 'AES-GCM', iv },
    key,
    new Uint8Array(secret),
  )
  return {
    scheme: 'webauthn-prf-aes-256-gcm',
    saltHex: bytesToHex(salt),
    ivHex: bytesToHex(iv),
    ciphertextHex: bytesToHex(new Uint8Array(ciphertext)),
  }
}

export async function decryptPqSecretWithPrf(
  envelope: PqPrfEnvelope,
  prfOutput: Uint8Array,
): Promise<Uint8Array> {
  try {
    const salt = fromHex(envelope.saltHex)
    const iv = fromHex(envelope.ivHex)
    if (salt.length !== KDF_SALT_BYTES || iv.length !== AES_GCM_IV_BYTES) {
      throw new Error('Invalid envelope parameters.')
    }
    const key = await derivePqPrfWrappingKey(prfOutput, salt)
    const plaintext = await crypto.subtle.decrypt(
      { name: 'AES-GCM', iv },
      key,
      fromHex(envelope.ciphertextHex),
    )
    const secret = new Uint8Array(plaintext)
    requireSecretLength(secret)
    return secret
  } catch {
    throw new Error('PQ secret decryption failed: wrong PRF output or tampered envelope.')
  }
}

async function derivePqRecoveryKey(
  recoverySecret: string | Uint8Array,
  salt: Uint8Array,
  iterations: number,
): Promise<CryptoKey> {
  if (!Number.isInteger(iterations) || iterations < 1) {
    throw new Error('Invalid PBKDF2 iteration count.')
  }
  const raw = typeof recoverySecret === 'string' ? enc.encode(recoverySecret) : recoverySecret
  if (raw.length === 0) throw new Error('Recovery secret must not be empty.')
  const baseKey = await crypto.subtle.importKey(
    'raw',
    new Uint8Array(raw),
    'PBKDF2',
    false,
    ['deriveKey'],
  )
  return crypto.subtle.deriveKey(
    { name: 'PBKDF2', hash: 'SHA-256', salt: new Uint8Array(salt), iterations },
    baseKey,
    { name: 'AES-GCM', length: 256 },
    false,
    ['encrypt', 'decrypt'],
  )
}

export async function encryptPqSecretForRecovery(
  secret: Uint8Array,
  recoverySecret: string | Uint8Array,
  options: { iterations?: number } = {},
): Promise<PqRecoveryEnvelope> {
  requireSecretLength(secret)
  const iterations = options.iterations ?? DEFAULT_PQ_RECOVERY_ITERATIONS
  const salt = randomBytes(KDF_SALT_BYTES)
  const iv = randomBytes(AES_GCM_IV_BYTES)
  const key = await derivePqRecoveryKey(recoverySecret, salt, iterations)
  const ciphertext = await crypto.subtle.encrypt(
    { name: 'AES-GCM', iv },
    key,
    new Uint8Array(secret),
  )
  return {
    scheme: 'recovery-pbkdf2-sha256-aes-256-gcm',
    iterations,
    saltHex: bytesToHex(salt),
    ivHex: bytesToHex(iv),
    ciphertextHex: bytesToHex(new Uint8Array(ciphertext)),
  }
}

export async function decryptPqSecretFromRecovery(
  envelope: PqRecoveryEnvelope,
  recoverySecret: string | Uint8Array,
): Promise<Uint8Array> {
  try {
    const salt = fromHex(envelope.saltHex)
    const iv = fromHex(envelope.ivHex)
    if (salt.length !== KDF_SALT_BYTES || iv.length !== AES_GCM_IV_BYTES) {
      throw new Error('Invalid envelope parameters.')
    }
    const key = await derivePqRecoveryKey(recoverySecret, salt, envelope.iterations)
    const plaintext = await crypto.subtle.decrypt(
      { name: 'AES-GCM', iv },
      key,
      fromHex(envelope.ciphertextHex),
    )
    const secret = new Uint8Array(plaintext)
    requireSecretLength(secret)
    return secret
  } catch {
    throw new Error('PQ secret recovery failed: wrong recovery secret or tampered envelope.')
  }
}

// ---------------------------------------------------------------------------
// RFC-003 Shamir secret sharing over GF(2^8), 3-of-5 for a 96-byte secret
// ---------------------------------------------------------------------------

export interface PqShard {
  /** Evaluation point x in 1..n. */
  index: number
  data: Uint8Array
}

function gfMul(a: number, b: number): number {
  let result = 0
  let x = a & 0xff
  let y = b & 0xff
  for (let i = 0; i < 8; i += 1) {
    if (y & 1) result ^= x
    const high = x & 0x80
    x = (x << 1) & 0xff
    if (high) x ^= 0x1b
    y >>= 1
  }
  return result
}

function gfPow(base: number, exponent: number): number {
  let result = 1
  let b = base & 0xff
  let e = exponent
  while (e > 0) {
    if (e & 1) result = gfMul(result, b)
    b = gfMul(b, b)
    e >>= 1
  }
  return result
}

function gfInv(value: number): number {
  if ((value & 0xff) === 0) throw new Error('Cannot invert zero in GF(256).')
  return gfPow(value, 254)
}

function gfDiv(a: number, b: number): number {
  return gfMul(a, gfInv(b))
}

/**
 * Split a 96-byte secret into `total` Shamir shards with threshold
 * `threshold` over GF(2^8) (RFC-003 §4.3), default 3-of-5. Each shard is one
 * evaluation byte per secret byte (96 bytes for the hybrid secret).
 */
export function splitPqSecretShamir(
  secret: Uint8Array,
  threshold: number = PQ_SHARD_THRESHOLD,
  total: number = PQ_SHARD_TOTAL,
): PqShard[] {
  requireSecretLength(secret)
  if (!Number.isInteger(threshold) || !Number.isInteger(total)) {
    throw new Error('Shard threshold and total must be integers.')
  }
  if (threshold < 2 || total < threshold || total > 255) {
    throw new Error('Shamir parameters must satisfy 2 <= threshold <= total <= 255.')
  }
  // Per-byte polynomial coefficients: c[0] = secret byte, c[1..] random.
  const coeffs = new Uint8Array((threshold - 1) * secret.length)
  crypto.getRandomValues(coeffs)
  const shards: PqShard[] = []
  for (let x = 1; x <= total; x += 1) {
    const data = new Uint8Array(secret.length)
    for (let byteIndex = 0; byteIndex < secret.length; byteIndex += 1) {
      // Horner evaluation of sum c_j * x^j with c_0 = secret byte.
      let acc = 0
      for (let degree = threshold - 1; degree >= 0; degree -= 1) {
        const coefficient =
          degree === 0
            ? secret[byteIndex]
            : coeffs[(degree - 1) * secret.length + byteIndex]
        acc = gfMul(acc, x) ^ coefficient
      }
      data[byteIndex] = acc
    }
    shards.push({ index: x, data })
  }
  zeroizeBytes(coeffs)
  return shards
}

/**
 * Reconstruct the 96-byte secret from at least `threshold` distinct shards via
 * Lagrange interpolation at x = 0 over GF(2^8).
 */
export function reconstructPqSecretShamir(
  shards: PqShard[],
  threshold: number = PQ_SHARD_THRESHOLD,
): Uint8Array {
  if (!Number.isInteger(threshold) || threshold < 2) {
    throw new Error('Shard threshold must be an integer >= 2.')
  }
  if (shards.length < threshold) {
    throw new Error(`Insufficient shards: need ${threshold}, got ${shards.length}.`)
  }
  const selected = shards.slice(0, threshold)
  for (const shard of selected) {
    if (!Number.isInteger(shard.index) || shard.index < 1 || shard.index > 255) {
      throw new Error('Shard index must be in 1..255.')
    }
    requireSecretLength(shard.data)
  }
  const indices = new Set(selected.map((s) => s.index))
  if (indices.size !== selected.length) {
    throw new Error('Shard indices must be distinct.')
  }
  const secret = new Uint8Array(selected[0].data.length)
  for (let byteIndex = 0; byteIndex < secret.length; byteIndex += 1) {
    let acc = 0
    for (let i = 0; i < selected.length; i += 1) {
      let numerator = 1
      let denominator = 1
      for (let j = 0; j < selected.length; j += 1) {
        if (i === j) continue
        numerator = gfMul(numerator, selected[j].index)
        denominator = gfMul(denominator, selected[j].index ^ selected[i].index)
      }
      acc ^= gfMul(selected[i].data[byteIndex], gfDiv(numerator, denominator))
    }
    secret[byteIndex] = acc
  }
  return secret
}

// ---------------------------------------------------------------------------
// Guardian shard encryption (X25519 ECDH -> HKDF-SHA-256 -> AES-256-GCM)
// ---------------------------------------------------------------------------

export interface PqEncryptedShard {
  scheme: 'x25519-hkdf-sha256-aes-256-gcm'
  guardianId: string
  shardIndex: number
  ephemeralPublicKeyHex: string
  saltHex: string
  ivHex: string
  ciphertextHex: string
}

export interface PqGuardianPublicKey {
  id: string
  publicKey: Uint8Array
}

export interface PqGuardianSecretKey {
  id: string
  secretKey: Uint8Array
}

async function deriveShardKey(
  sharedSecret: Uint8Array,
  salt: Uint8Array,
): Promise<CryptoKey> {
  const baseKey = await crypto.subtle.importKey(
    'raw',
    new Uint8Array(sharedSecret),
    'HKDF',
    false,
    ['deriveKey'],
  )
  return crypto.subtle.deriveKey(
    {
      name: 'HKDF',
      hash: 'SHA-256',
      salt: new Uint8Array(salt),
      info: enc.encode(PQ_SHARD_INFO),
    },
    baseKey,
    { name: 'AES-GCM', length: 256 },
    false,
    ['encrypt', 'decrypt'],
  )
}

export async function encryptShardForGuardian(
  shard: PqShard,
  guardian: PqGuardianPublicKey,
): Promise<PqEncryptedShard> {
  requireSecretLength(shard.data)
  if (guardian.publicKey.length !== 32) {
    throw new Error('Guardian X25519 public key must be 32 bytes.')
  }
  const ephemeralSecret = copyBytes(x25519.utils.randomPrivateKey())
  const ephemeralPublic = copyBytes(x25519.getPublicKey(ephemeralSecret))
  const shared = copyBytes(
    x25519.getSharedSecret(ephemeralSecret, copyBytes(guardian.publicKey)),
  )
  const salt = randomBytes(KDF_SALT_BYTES)
  const iv = randomBytes(AES_GCM_IV_BYTES)
  const key = await deriveShardKey(shared, salt)
  const ciphertext = await crypto.subtle.encrypt(
    { name: 'AES-GCM', iv },
    key,
    new Uint8Array(shard.data),
  )
  zeroizeBytes(ephemeralSecret)
  zeroizeBytes(shared)
  return {
    scheme: 'x25519-hkdf-sha256-aes-256-gcm',
    guardianId: guardian.id,
    shardIndex: shard.index,
    ephemeralPublicKeyHex: bytesToHex(ephemeralPublic),
    saltHex: bytesToHex(salt),
    ivHex: bytesToHex(iv),
    ciphertextHex: bytesToHex(new Uint8Array(ciphertext)),
  }
}

export async function encryptShardsForGuardians(
  shards: PqShard[],
  guardians: PqGuardianPublicKey[],
): Promise<PqEncryptedShard[]> {
  if (shards.length !== guardians.length) {
    throw new Error('One guardian public key per shard is required.')
  }
  const encrypted: PqEncryptedShard[] = []
  for (let i = 0; i < shards.length; i += 1) {
    encrypted.push(await encryptShardForGuardian(shards[i], guardians[i]))
  }
  return encrypted
}

export async function decryptShardFromGuardian(
  envelope: PqEncryptedShard,
  guardian: PqGuardianSecretKey,
): Promise<PqShard> {
  try {
    if (guardian.secretKey.length !== 32) {
      throw new Error('Guardian X25519 secret key must be 32 bytes.')
    }
    const ephemeralPublic = fromHex(envelope.ephemeralPublicKeyHex)
    if (ephemeralPublic.length !== 32) throw new Error('Invalid ephemeral public key.')
    const salt = fromHex(envelope.saltHex)
    const iv = fromHex(envelope.ivHex)
    if (salt.length !== KDF_SALT_BYTES || iv.length !== AES_GCM_IV_BYTES) {
      throw new Error('Invalid shard envelope parameters.')
    }
    const shared = copyBytes(
      x25519.getSharedSecret(copyBytes(guardian.secretKey), ephemeralPublic),
    )
    const key = await deriveShardKey(shared, salt)
    zeroizeBytes(shared)
    const plaintext = await crypto.subtle.decrypt(
      { name: 'AES-GCM', iv },
      key,
      fromHex(envelope.ciphertextHex),
    )
    const data = new Uint8Array(plaintext)
    requireSecretLength(data)
    return { index: envelope.shardIndex, data }
  } catch {
    throw new Error('Guardian shard decryption failed: wrong guardian key or tampered shard.')
  }
}

// ---------------------------------------------------------------------------
// Per-vault custody record: active envelope, guardian shards, destruction
// ---------------------------------------------------------------------------

export interface PqCustodyRecord {
  version: 1
  vaultId: string
  recipientPublicKeyHex: string
  secretScheme: 'x25519mlkem768-secret-v1'
  secretCommitmentHex: string
  prfEnvelope: PqPrfEnvelope
  recoveryEnvelope: PqRecoveryEnvelope
  shardThreshold: number
  shardTotal: number
  guardianShards: PqEncryptedShard[]
  status: 'active' | 'destroyed'
  createdAt: string
  destroyedAt?: string
  tombstoneHash?: string
}

export interface WrapPqSecretOptions {
  vaultId: string
  recipientPublicKeyHex: string
  prfOutput: Uint8Array
  recoverySecret: string | Uint8Array
  guardianShards: PqEncryptedShard[]
  recoveryIterations?: number
  shardThreshold?: number
  shardTotal?: number
  createdAt?: string
}

export async function wrapPqHybridSecret(
  secret: Uint8Array,
  options: WrapPqSecretOptions,
): Promise<PqCustodyRecord> {
  requireSecretLength(secret)
  if (!isHex(options.recipientPublicKeyHex) || options.recipientPublicKeyHex.length !== PQ_HYBRID_PUBLIC_KEY_BYTES * 2) {
    throw new Error(
      `Recipient X25519MLKEM768 public key must be ${PQ_HYBRID_PUBLIC_KEY_BYTES} bytes hex.`,
    )
  }
  const shardThreshold = options.shardThreshold ?? PQ_SHARD_THRESHOLD
  const shardTotal = options.shardTotal ?? PQ_SHARD_TOTAL
  if (shardThreshold !== PQ_SHARD_THRESHOLD || shardTotal !== PQ_SHARD_TOTAL) {
    throw new Error('Q-037 default custody requires RFC-003 3-of-5 guardian shards.')
  }
  if (options.guardianShards.length !== shardTotal) {
    throw new Error(`Expected ${shardTotal} encrypted guardian shards.`)
  }
  const prfEnvelope = await encryptPqSecretWithPrf(secret, options.prfOutput)
  const recoveryEnvelope = await encryptPqSecretForRecovery(
    secret,
    options.recoverySecret,
    options.recoveryIterations ? { iterations: options.recoveryIterations } : {},
  )
  return {
    version: 1,
    vaultId: options.vaultId,
    recipientPublicKeyHex: options.recipientPublicKeyHex.toLowerCase(),
    secretScheme: 'x25519mlkem768-secret-v1',
    secretCommitmentHex: await sha256Hex(secret),
    prfEnvelope,
    recoveryEnvelope,
    shardThreshold,
    shardTotal,
    guardianShards: options.guardianShards,
    status: 'active',
    createdAt: options.createdAt ?? new Date().toISOString(),
  }
}

function requireActiveRecord(record: PqCustodyRecord): void {
  if (record.status !== 'active') {
    throw new Error('PQ custody record is destroyed; the secret cannot be unwrapped.')
  }
  if (record.secretScheme !== 'x25519mlkem768-secret-v1') {
    throw new Error('Unsupported PQ custody secret scheme.')
  }
}

async function verifyCommitment(record: PqCustodyRecord, secret: Uint8Array): Promise<Uint8Array> {
  const digest = await sha256Hex(secret)
  if (digest !== record.secretCommitmentHex) {
    zeroizeBytes(secret)
    throw new Error('Recovered PQ secret does not match the custody commitment.')
  }
  return secret
}

export async function unwrapPqHybridSecretFromPrf(
  record: PqCustodyRecord,
  prfOutput: Uint8Array,
): Promise<Uint8Array> {
  requireActiveRecord(record)
  const secret = await decryptPqSecretWithPrf(record.prfEnvelope, prfOutput)
  return verifyCommitment(record, secret)
}

export async function recoverPqHybridSecretFromRecovery(
  record: PqCustodyRecord,
  recoverySecret: string | Uint8Array,
): Promise<Uint8Array> {
  requireActiveRecord(record)
  const secret = await decryptPqSecretFromRecovery(record.recoveryEnvelope, recoverySecret)
  return verifyCommitment(record, secret)
}

export async function recoverPqHybridSecretFromGuardians(
  record: PqCustodyRecord,
  guardianKeys: PqGuardianSecretKey[],
): Promise<Uint8Array> {
  requireActiveRecord(record)
  const byId = new Map(guardianKeys.map((key) => [key.id, key]))
  const usable = record.guardianShards.filter((shard) => byId.has(shard.guardianId))
  if (usable.length < record.shardThreshold) {
    throw new Error(
      `Insufficient guardian shards: need ${record.shardThreshold}, have ${usable.length}.`,
    )
  }
  const shards: PqShard[] = []
  for (const envelope of usable.slice(0, record.shardThreshold)) {
    shards.push(await decryptShardFromGuardian(envelope, byId.get(envelope.guardianId)!))
  }
  const secret = reconstructPqSecretShamir(shards, record.shardThreshold)
  for (const shard of shards) zeroizeBytes(shard.data)
  return verifyCommitment(record, secret)
}

/** Documented custodian sanitization steps for cryptographic erasure. */
export const CUSTODIAN_SANITIZATION_STEPS = [
  'Unwrap and confirm all vault ciphertext is re-wrapped to the new recipient public key (rotation record confirmed).',
  'Destroy the old PRF envelope, PBKDF2 recovery envelope, and every encrypted guardian shard locally and in all backups.',
  'Delete the old envelope/shard records from browser storage (IndexedDB/localStorage) and purge service-worker caches.',
  'Zeroize in-memory secret and decrypted shard buffers; close tabs holding unlocked material.',
  'Ask every RFC-010 guardian custodian to delete their encrypted shard copy and confirm sanitization.',
  'Record the destruction tombstone in mirrors (vault_id, recipient key digest, destroyed_at, tombstone_hash).',
] as const

/**
 * Cryptographic erasure: zeroize the live secret (if supplied), erase the PRF
 * envelope, recovery envelope and all guardian shards, and return a mirror
 * tombstone record. Old ciphertext must already be re-wrapped to a new key.
 */
export async function destroyPqCustodyRecord(
  record: PqCustodyRecord,
  liveSecret?: Uint8Array,
): Promise<PqCustodyRecord> {
  if (liveSecret) zeroizePqSecret(liveSecret)
  const destroyedAt = new Date().toISOString()
  const tombstoneHash = await sha256Hex(
    enc.encode(
      `${record.vaultId}|${record.recipientPublicKeyHex}|${destroyedAt}|${record.secretCommitmentHex}`,
    ),
  )
  return {
    ...record,
    prfEnvelope: {
      scheme: record.prfEnvelope.scheme,
      saltHex: '',
      ivHex: '',
      ciphertextHex: '',
    },
    recoveryEnvelope: {
      scheme: record.recoveryEnvelope.scheme,
      iterations: record.recoveryEnvelope.iterations,
      saltHex: '',
      ivHex: '',
      ciphertextHex: '',
    },
    guardianShards: [],
    status: 'destroyed',
    destroyedAt,
    tombstoneHash,
  }
}

export interface RewrapPqSecretResult {
  next: PqCustodyRecord
  destroyed: PqCustodyRecord
}

/**
 * Client-side rotation: build a new envelope/shard set for the new recipient
 * public key and cryptographically destroy the old envelope + shards. The
 * caller records the rotation through the timelocked PqRotation path
 * (`recordPqRotation`) before/around this call; the API still receives only
 * public keys.
 */
export async function rewrapPqHybridSecret(
  existing: PqCustodyRecord,
  secret: Uint8Array,
  options: Omit<WrapPqSecretOptions, 'vaultId'>,
): Promise<RewrapPqSecretResult> {
  requireActiveRecord(existing)
  if (options.recipientPublicKeyHex.toLowerCase() === existing.recipientPublicKeyHex) {
    throw new Error('New recipient public key must differ from the current key.')
  }
  const next = await wrapPqHybridSecret(secret, {
    ...options,
    vaultId: existing.vaultId,
  })
  const destroyed = await destroyPqCustodyRecord(existing, secret)
  return { next, destroyed }
}

// ---------------------------------------------------------------------------
// API boundary: public-key-only payload for /pq/custody/keys
// ---------------------------------------------------------------------------

export interface PqCustodyRegistrationPayload {
  key_id: string
  algorithm_id: typeof PQ_HYBRID_ALGORITHM_ID
  public_key: string
  owner_wallet: string
}

/**
 * Build the only payload Q-037 allows to transit to the API: the public
 * recipient key and custody metadata addressed by public identifiers. No
 * secret, PRF envelope, recovery envelope, or guardian shard is included.
 */
export function buildPqCustodyRegistrationPayload(input: {
  keyId: string
  ownerWallet: string
  record: PqCustodyRecord
}): PqCustodyRegistrationPayload {
  const { record } = input
  if (record.status !== 'active') {
    throw new Error('Destroyed custody records cannot be registered.')
  }
  if (
    !isHex(record.recipientPublicKeyHex) ||
    record.recipientPublicKeyHex.length !== PQ_HYBRID_PUBLIC_KEY_BYTES * 2
  ) {
    throw new Error('Custody record has an invalid recipient public key.')
  }
  if (!input.keyId.trim() || !input.ownerWallet.trim()) {
    throw new Error('keyId and ownerWallet are required.')
  }
  return {
    key_id: input.keyId,
    algorithm_id: PQ_HYBRID_ALGORITHM_ID,
    public_key: record.recipientPublicKeyHex,
    owner_wallet: input.ownerWallet,
  }
}
