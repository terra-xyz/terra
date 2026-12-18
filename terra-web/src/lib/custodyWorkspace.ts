// Browser helpers for the PWA-first wallet custody workspace.
// Seeds random Ed25519 material locally; only encrypted envelopes are shown or
// exported. The seed is never derived from PRF output or biometrics.
import { bytesToHex } from './tdun'
import {
  decryptSeedFromRecovery,
  encryptSeedForRecovery,
  generateWalletSeed,
  walletPublicKeyHex,
  type PrfEncryptedSeedEnvelope,
  type RecoveryEncryptedSeedEnvelope,
} from './walletKey'

export type CustodyParseResult<T> = { ok: true; value: T } | { ok: false; error: string }

export interface PrfWalletBundle {
  credentialIdHex: string
  publicKeyHex: string
  envelope: PrfEncryptedSeedEnvelope
  recoveryEnvelope?: RecoveryEncryptedSeedEnvelope
}

export interface RecoveryOnlyWallet {
  publicKeyHex: string
  envelope: RecoveryEncryptedSeedEnvelope
  envelopeJson: string
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function isHex(value: unknown): value is string {
  return typeof value === 'string' && value.length > 0 && /^[0-9a-fA-F]+$/.test(value) && value.length % 2 === 0
}

function validatePrfEnvelope(value: unknown): value is PrfEncryptedSeedEnvelope {
  if (!isRecord(value) || value.scheme !== 'webauthn-prf-aes-256-gcm') return false
  return isHex(value.saltHex) && isHex(value.ivHex) && isHex(value.ciphertextHex)
}

function validateRecoveryEnvelope(value: unknown): value is RecoveryEncryptedSeedEnvelope {
  if (!isRecord(value) || value.scheme !== 'recovery-pbkdf2-sha256-aes-256-gcm') return false
  return (
    typeof value.iterations === 'number' &&
    Number.isInteger(value.iterations) &&
    value.iterations > 0 &&
    isHex(value.saltHex) &&
    isHex(value.ivHex) &&
    isHex(value.ciphertextHex)
  )
}

export function parsePrfWalletBundleJson(text: string): CustodyParseResult<PrfWalletBundle> {
  if (!text.trim()) return { ok: false, error: 'Wallet bundle JSON is empty.' }
  try {
    const parsed: unknown = JSON.parse(text)
    if (!isRecord(parsed)) return { ok: false, error: 'Wallet bundle must be a JSON object.' }
    if (!isHex(parsed.credentialIdHex) || !isHex(parsed.publicKeyHex) || parsed.publicKeyHex.length !== 64) {
      return { ok: false, error: 'Wallet bundle is missing credentialIdHex or a 32-byte publicKeyHex.' }
    }
    if (!validatePrfEnvelope(parsed.envelope)) {
      return { ok: false, error: 'Wallet bundle has an invalid PRF seed envelope.' }
    }
    if (parsed.recoveryEnvelope !== undefined && !validateRecoveryEnvelope(parsed.recoveryEnvelope)) {
      return { ok: false, error: 'Wallet bundle has an invalid recovery envelope.' }
    }
    return {
      ok: true,
      value: {
        credentialIdHex: parsed.credentialIdHex,
        publicKeyHex: parsed.publicKeyHex,
        envelope: parsed.envelope,
        ...(parsed.recoveryEnvelope ? { recoveryEnvelope: parsed.recoveryEnvelope } : {}),
      },
    }
  } catch {
    return { ok: false, error: 'Wallet bundle JSON could not be parsed.' }
  }
}

export function parseRecoveryEnvelopeJson(text: string): CustodyParseResult<RecoveryEncryptedSeedEnvelope> {
  if (!text.trim()) return { ok: false, error: 'Recovery envelope JSON is empty.' }
  try {
    const parsed: unknown = JSON.parse(text)
    if (!validateRecoveryEnvelope(parsed)) {
      return { ok: false, error: 'Recovery envelope JSON is invalid.' }
    }
    return { ok: true, value: parsed }
  } catch {
    return { ok: false, error: 'Recovery envelope JSON could not be parsed.' }
  }
}

export async function createRecoveryOnlyWallet(
  recoverySecret: string | Uint8Array,
  options: { iterations?: number } = {},
): Promise<RecoveryOnlyWallet> {
  const seed = generateWalletSeed()
  const envelope = await encryptSeedForRecovery(seed, recoverySecret, options)
  return {
    publicKeyHex: walletPublicKeyHex(seed),
    envelope,
    envelopeJson: JSON.stringify(envelope, null, 2),
  }
}

export async function recoverWalletSeedFromJson(
  envelopeJson: string,
  recoverySecret: string | Uint8Array,
): Promise<Uint8Array> {
  const parsed = parseRecoveryEnvelopeJson(envelopeJson)
  if (!parsed.ok) throw new Error(parsed.error)
  return decryptSeedFromRecovery(parsed.value, recoverySecret)
}

export async function recoverWalletPublicKeyFromJson(
  envelopeJson: string,
  recoverySecret: string | Uint8Array,
): Promise<string> {
  const seed = await recoverWalletSeedFromJson(envelopeJson, recoverySecret)
  return walletPublicKeyHex(seed)
}

export function randomHex(byteLength: number): string {
  const out = new Uint8Array(byteLength)
  crypto.getRandomValues(out)
  return bytesToHex(out)
}
