// PWA-first wallet key custody for the "one person = many wallets" model.
//
// The Solana wallet key is NEVER derived from WebAuthn PRF output and biometrics
// are NEVER used as a uniqueness preimage. Instead:
//   1. Generate a random 32-byte Ed25519 wallet seed.
//   2. Wrap it with an AES-256-GCM key derived (HKDF-SHA-256) from a WebAuthn
//      PRF output. Unwrapping requires a fresh user-verified assertion
//      (`userVerification: 'required'`), so possession of the encrypted blob
//      alone is not enough.
//   3. Keep an independent recovery envelope (PBKDF2-SHA-256 from a recovery
//      secret / paper code) so losing the authenticator does not lose identity
//      funds or credentials.
//
// PRF output is high-entropy platform secret material; it never leaves the
// device and is not a stable public identifier. An authenticator without PRF
// support falls back to the recovery envelope and/or an imported wallet key.
import { ed25519 } from '@noble/curves/ed25519'
import { bytesToHex, hexToBytes } from './codec'

export const WALLET_SEED_BYTES = 32
export const PRF_OUTPUT_BYTES = 32
export const AES_GCM_IV_BYTES = 12
export const KDF_SALT_BYTES = 16
export const DEFAULT_RECOVERY_ITERATIONS = 600_000
/** Domain separation for the HKDF info string (no version suffix). */
export const WALLET_SEED_INFO = 'terra.wallet.seed-encryption'

const enc = new TextEncoder()

function toHex(bytes: Uint8Array): string {
  return bytesToHex(bytes)
}

function fromHex(hex: string): Uint8Array<ArrayBuffer> {
  return new Uint8Array(hexToBytes(hex))
}

function randomBytes(length: number): Uint8Array<ArrayBuffer> {
  const out = new Uint8Array(length)
  crypto.getRandomValues(out)
  return out
}

function asBytes(value: ArrayBuffer | ArrayBufferView): Uint8Array {
  if (value instanceof ArrayBuffer) return new Uint8Array(value)
  return new Uint8Array(value.buffer, value.byteOffset, value.byteLength)
}

function requireSeed(seed: Uint8Array): void {
  if (seed.length !== WALLET_SEED_BYTES) {
    throw new Error(`Wallet seed must be ${WALLET_SEED_BYTES} bytes.`)
  }
}

// ---------------------------------------------------------------------------
// Random wallet seed (never derived from PRF/biometrics)
// ---------------------------------------------------------------------------

export function generateWalletSeed(): Uint8Array {
  return randomBytes(WALLET_SEED_BYTES)
}

/** Ed25519 public key for a 32-byte wallet seed. */
export function walletPublicKey(seed: Uint8Array): Uint8Array {
  requireSeed(seed)
  return ed25519.getPublicKey(seed)
}

export function walletPublicKeyHex(seed: Uint8Array): string {
  return toHex(walletPublicKey(seed))
}

// ---------------------------------------------------------------------------
// WebAuthn PRF -> HKDF-SHA-256 -> AES-256-GCM seed envelope
// ---------------------------------------------------------------------------

export interface PrfEncryptedSeedEnvelope {
  scheme: 'webauthn-prf-aes-256-gcm'
  saltHex: string
  ivHex: string
  ciphertextHex: string
}

export async function derivePrfWrappingKey(
  prfOutput: Uint8Array,
  salt: Uint8Array,
  info: string = WALLET_SEED_INFO,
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
    { name: 'HKDF', hash: 'SHA-256', salt: new Uint8Array(salt), info: enc.encode(info) },
    baseKey,
    { name: 'AES-GCM', length: 256 },
    false,
    ['encrypt', 'decrypt'],
  )
}

/** Encrypt a random wallet seed under a WebAuthn PRF output. */
export async function encryptSeedWithPrf(
  seed: Uint8Array,
  prfOutput: Uint8Array,
): Promise<PrfEncryptedSeedEnvelope> {
  requireSeed(seed)
  const salt = randomBytes(KDF_SALT_BYTES)
  const iv = randomBytes(AES_GCM_IV_BYTES)
  const key = await derivePrfWrappingKey(prfOutput, salt)
  const ciphertext = await crypto.subtle.encrypt(
    { name: 'AES-GCM', iv },
    key,
    new Uint8Array(seed),
  )
  return {
    scheme: 'webauthn-prf-aes-256-gcm',
    saltHex: toHex(salt),
    ivHex: toHex(iv),
    ciphertextHex: toHex(new Uint8Array(ciphertext)),
  }
}

/** Decrypt a seed envelope; requires the same PRF output from a fresh assertion. */
export async function decryptSeedWithPrf(
  envelope: PrfEncryptedSeedEnvelope,
  prfOutput: Uint8Array,
): Promise<Uint8Array> {
  try {
    const salt = fromHex(envelope.saltHex)
    const iv = fromHex(envelope.ivHex)
    if (salt.length !== KDF_SALT_BYTES || iv.length !== AES_GCM_IV_BYTES) {
      throw new Error('Invalid envelope parameters.')
    }
    const key = await derivePrfWrappingKey(prfOutput, salt)
    const plaintext = await crypto.subtle.decrypt(
      { name: 'AES-GCM', iv },
      key,
      new Uint8Array(fromHex(envelope.ciphertextHex)),
    )
    const seed = new Uint8Array(plaintext)
    requireSeed(seed)
    return seed
  } catch {
    throw new Error('Wallet seed decryption failed: wrong PRF output or tampered envelope.')
  }
}

// ---------------------------------------------------------------------------
// Separate recovery envelope (PBKDF2-SHA-256 -> AES-256-GCM)
// ---------------------------------------------------------------------------

export interface RecoveryEncryptedSeedEnvelope {
  scheme: 'recovery-pbkdf2-sha256-aes-256-gcm'
  iterations: number
  saltHex: string
  ivHex: string
  ciphertextHex: string
}

async function deriveRecoveryKey(
  recoverySecret: string | Uint8Array,
  salt: Uint8Array,
  iterations: number,
): Promise<CryptoKey> {
  if (!Number.isInteger(iterations) || iterations < 1) {
    throw new Error('Invalid PBKDF2 iteration count.')
  }
  const secret = typeof recoverySecret === 'string' ? enc.encode(recoverySecret) : recoverySecret
  if (secret.length === 0) throw new Error('Recovery secret must not be empty.')
  const baseKey = await crypto.subtle.importKey(
    'raw',
    new Uint8Array(secret),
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

/** Wrap a wallet seed with an independent recovery secret (paper code / passphrase). */
export async function encryptSeedForRecovery(
  seed: Uint8Array,
  recoverySecret: string | Uint8Array,
  options: { iterations?: number } = {},
): Promise<RecoveryEncryptedSeedEnvelope> {
  requireSeed(seed)
  const iterations = options.iterations ?? DEFAULT_RECOVERY_ITERATIONS
  const salt = randomBytes(KDF_SALT_BYTES)
  const iv = randomBytes(AES_GCM_IV_BYTES)
  const key = await deriveRecoveryKey(recoverySecret, salt, iterations)
  const ciphertext = await crypto.subtle.encrypt(
    { name: 'AES-GCM', iv },
    key,
    new Uint8Array(seed),
  )
  return {
    scheme: 'recovery-pbkdf2-sha256-aes-256-gcm',
    iterations,
    saltHex: toHex(salt),
    ivHex: toHex(iv),
    ciphertextHex: toHex(new Uint8Array(ciphertext)),
  }
}

export async function decryptSeedFromRecovery(
  envelope: RecoveryEncryptedSeedEnvelope,
  recoverySecret: string | Uint8Array,
): Promise<Uint8Array> {
  try {
    const salt = fromHex(envelope.saltHex)
    const iv = fromHex(envelope.ivHex)
    if (salt.length !== KDF_SALT_BYTES || iv.length !== AES_GCM_IV_BYTES) {
      throw new Error('Invalid envelope parameters.')
    }
    const key = await deriveRecoveryKey(recoverySecret, salt, envelope.iterations)
    const plaintext = await crypto.subtle.decrypt(
      { name: 'AES-GCM', iv },
      key,
      new Uint8Array(fromHex(envelope.ciphertextHex)),
    )
    const seed = new Uint8Array(plaintext)
    requireSeed(seed)
    return seed
  } catch {
    throw new Error('Wallet seed recovery failed: wrong recovery secret or tampered envelope.')
  }
}

// ---------------------------------------------------------------------------
// WebAuthn PRF capability detection and assertion flow
// ---------------------------------------------------------------------------

interface PrfExtensionResults {
  prf?: {
    enabled?: boolean
    results?: { first?: ArrayBuffer | ArrayBufferView; second?: ArrayBuffer | ArrayBufferView }
  }
}

export interface WebAuthnPrfCapabilities {
  webAuthn: boolean
  platformAuthenticator: boolean
  /** null = the browser exposes no client-capability probe. */
  prf: boolean | null
}

interface PublicKeyCredentialStaticLike {
  isUserVerifyingPlatformAuthenticatorAvailable?: () => Promise<boolean>
  getClientCapabilities?: () => Promise<Record<string, unknown>>
}

export async function detectWebAuthnPrf(): Promise<WebAuthnPrfCapabilities> {
  const scope = globalThis as unknown as {
    navigator?: { credentials?: unknown }
    PublicKeyCredential?: PublicKeyCredentialStaticLike
  }
  const PC = scope.PublicKeyCredential
  if (!scope.navigator?.credentials || !PC) {
    return { webAuthn: false, platformAuthenticator: false, prf: false }
  }
  let platformAuthenticator = false
  try {
    if (typeof PC.isUserVerifyingPlatformAuthenticatorAvailable === 'function') {
      platformAuthenticator = await PC.isUserVerifyingPlatformAuthenticatorAvailable()
    }
  } catch {
    platformAuthenticator = false
  }
  let prf: boolean | null = null
  try {
    if (typeof PC.getClientCapabilities === 'function') {
      const caps = await PC.getClientCapabilities()
      if (caps && typeof caps === 'object' && 'extension:prf' in caps) {
        prf = Boolean(caps['extension:prf'])
      }
    }
  } catch {
    prf = null
  }
  return { webAuthn: true, platformAuthenticator, prf }
}

/** Pull the 32-byte PRF output from a WebAuthn credential result. */
export function extractPrfOutput(credential: {
  getClientExtensionResults?: () => unknown
}): Uint8Array {
  const results = credential.getClientExtensionResults?.() as PrfExtensionResults | undefined
  const first = results?.prf?.results?.first
  if (!first) {
    throw new Error(
      'Authenticator returned no WebAuthn PRF output; use a PRF-capable passkey or the recovery path.',
    )
  }
  const bytes = asBytes(first)
  if (bytes.length !== PRF_OUTPUT_BYTES) {
    throw new Error(`WebAuthn PRF output must be ${PRF_OUTPUT_BYTES} bytes.`)
  }
  return bytes
}

export interface PrfProtectedWallet {
  credentialIdHex: string
  publicKeyHex: string
  envelope: PrfEncryptedSeedEnvelope
}

export interface CreatePrfWalletOptions {
  rp: { id?: string; name: string }
  user: { id?: Uint8Array; name: string; displayName: string }
  /** Optional PRF evaluation input (32 bytes); random by default. */
  prfEvalBytes?: Uint8Array
  challenge?: Uint8Array
}

async function createPasskeyPrfOutput(options: CreatePrfWalletOptions): Promise<{
  credentialIdHex: string
  prfOutput: Uint8Array
}> {
  if (typeof navigator === 'undefined' || !navigator.credentials) {
    throw new Error('WebAuthn is not available in this environment.')
  }
  const evalBytes = options.prfEvalBytes ?? randomBytes(PRF_OUTPUT_BYTES)
  const creationOptions = {
    publicKey: {
      challenge: options.challenge ?? randomBytes(32),
      rp: options.rp,
      user: {
        id: options.user.id ?? randomBytes(16),
        name: options.user.name,
        displayName: options.user.displayName,
      },
      pubKeyCredParams: [{ type: 'public-key', alg: -7 }],
      authenticatorSelection: {
        authenticatorAttachment: 'platform',
        residentKey: 'preferred',
        userVerification: 'required',
      },
      extensions: {
        prf: { eval: { first: evalBytes } },
      },
    } as unknown as PublicKeyCredentialCreationOptions,
  }
  const credential = (await navigator.credentials.create(
    creationOptions,
  )) as PublicKeyCredential | null
  if (!credential) throw new Error('Passkey creation was cancelled.')
  const credentialIdHex = toHex(new Uint8Array(credential.rawId))
  let prfOutput: Uint8Array
  try {
    prfOutput = extractPrfOutput(credential)
  } catch {
    // Some authenticators only return the PRF result on assertion, not on
    // creation. Run one user-verified assertion to obtain it.
    prfOutput = await acquirePrfOutput({
      credentialIdHex,
      rpId: options.rp.id,
      prfEvalBytes: evalBytes,
      challenge: options.challenge,
    })
  }
  return { credentialIdHex, prfOutput }
}

/**
 * Create a platform passkey with the PRF extension and wrap a fresh random
 * wallet seed with the resulting PRF output. Authentication is required.
 */
export async function createPrfProtectedWallet(
  options: CreatePrfWalletOptions,
): Promise<PrfProtectedWallet> {
  const { credentialIdHex, prfOutput } = await createPasskeyPrfOutput(options)
  const seed = generateWalletSeed()
  const envelope = await encryptSeedWithPrf(seed, prfOutput)
  return {
    credentialIdHex,
    publicKeyHex: walletPublicKeyHex(seed),
    envelope,
  }
}

export interface CreatePrfWalletWithRecoveryOptions extends CreatePrfWalletOptions {
  recoverySecret: string | Uint8Array
  recoveryIterations?: number
}

export interface PrfProtectedWalletWithRecovery extends PrfProtectedWallet {
  recoveryEnvelope: RecoveryEncryptedSeedEnvelope
  /** Session-only seed for the live signer; never display or serialize. */
  seed: Uint8Array
}

/**
 * PWA-first create flow that also emits an independent PBKDF2 recovery
 * envelope over the same random seed (never derived from PRF or biometrics).
 */
export async function createPrfProtectedWalletWithRecovery(
  options: CreatePrfWalletWithRecoveryOptions,
): Promise<PrfProtectedWalletWithRecovery> {
  const { credentialIdHex, prfOutput } = await createPasskeyPrfOutput(options)
  const seed = generateWalletSeed()
  const envelope = await encryptSeedWithPrf(seed, prfOutput)
  const recoveryEnvelope = await encryptSeedForRecovery(seed, options.recoverySecret, {
    iterations: options.recoveryIterations,
  })
  return {
    credentialIdHex,
    publicKeyHex: walletPublicKeyHex(seed),
    envelope,
    recoveryEnvelope,
    seed,
  }
}

export interface UnlockPrfWalletOptions {
  credentialIdHex: string
  envelope: PrfEncryptedSeedEnvelope
  rpId?: string
  /** Optional PRF evaluation input (32 bytes); random by default. */
  prfEvalBytes?: Uint8Array
  challenge?: Uint8Array
}

async function acquirePrfOutput(options: {
  credentialIdHex: string
  rpId?: string
  prfEvalBytes?: Uint8Array
  challenge?: Uint8Array
}): Promise<Uint8Array> {
  if (typeof navigator === 'undefined' || !navigator.credentials) {
    throw new Error('WebAuthn is not available in this environment.')
  }
  const evalBytes = options.prfEvalBytes ?? randomBytes(PRF_OUTPUT_BYTES)
  const publicKey = {
    challenge: options.challenge ?? randomBytes(32),
    allowCredentials: [
      { type: 'public-key', id: fromHex(options.credentialIdHex) },
    ],
    userVerification: 'required',
    extensions: {
      prf: { eval: { first: evalBytes } },
    },
    ...(options.rpId ? { rpId: options.rpId } : {}),
  } as unknown as PublicKeyCredentialRequestOptions
  const assertion = (await navigator.credentials.get({
    publicKey,
  } as CredentialRequestOptions)) as PublicKeyCredential | null
  if (!assertion) throw new Error('Passkey assertion was cancelled.')
  return extractPrfOutput(assertion)
}

/**
 * Require a fresh user-verified passkey assertion, then decrypt the wallet seed.
 * The PRF output is used only as HKDF input; it is never the wallet key itself.
 */
export async function unlockPrfProtectedWallet(
  options: UnlockPrfWalletOptions,
): Promise<Uint8Array> {
  const prfOutput = await acquirePrfOutput({
    credentialIdHex: options.credentialIdHex,
    rpId: options.rpId,
    prfEvalBytes: options.prfEvalBytes,
    challenge: options.challenge,
  })
  return decryptSeedWithPrf(options.envelope, prfOutput)
}
