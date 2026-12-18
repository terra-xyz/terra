import { createHash, createPublicKey, timingSafeEqual, verify as cryptoVerify } from 'node:crypto'
import type { Request, Response } from 'express'

/**
 * Terra Ed25519 request-signature verification engine.
 *
 * Parity with `terra-core/api/src/auth.rs`:
 * - `Authorization: Signature <base64_64_byte_ed25519_sig>`
 * - `x-timestamp`: integer epoch seconds within ±60 s of server clock
 * - `x-body-hash`: lowercase hex SHA-256 of the raw request body bytes
 * - Signed payload: `${METHOD}\n${PATH}\n${BODY_SHA256_HEX}\n${TIMESTAMP_EPOCH_SECS}`
 * - Replay cache: keyed by `(signature, timestamp)`, retained for 70 s,
 *   capped at 65,536 entries, inserted ONLY after cryptographic verification.
 * - `x-wallet`: base58-encoded 32-byte Ed25519 public key.
 * - `API_AUTHORITY_PUBKEY`: optional base58-encoded 32-byte Ed25519 public key;
 *   when unset or invalid, authority-only checks fail closed.
 */

export const REPLAY_WINDOW_SECS = 60
export const REPLAY_RETENTION_SECS = 70
export const REPLAY_CACHE_CAP = 65_536

const BASE58_ALPHABET = '123456789ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz'
const BASE58_MAP = new Map<string, number>()
for (let i = 0; i < BASE58_ALPHABET.length; i++) {
  BASE58_MAP.set(BASE58_ALPHABET[i], i)
}

// ASN.1 SPKI DER prefix for a raw 32-byte Ed25519 public key (RFC 8410).
const ED25519_SPKI_PREFIX = Buffer.from('302a300506032b6570032100', 'hex')

const HEX32_RE = /^[0-9a-f]{64}$/i
const HEX_RE = /^[0-9a-f]+$/i
const INT_RE = /^-?\d+$/
const CANONICAL_B64_RE = /^[A-Za-z0-9+/]+={0,2}$/

export class AuthError extends Error {
  readonly status: number

  constructor(status: number, message: string) {
    super(message)
    this.name = 'AuthError'
    this.status = status
  }
}

export interface SignedRequest {
  signature: Buffer
  signatureB64: string
  timestamp: number
  bodyHashHex: string
}

export interface CallerAuth {
  authority: boolean
  wallet: string | null
  authenticated: boolean
}

export interface RawBodyRequest extends Request {
  rawBody?: Buffer
}

const replayCache = new Map<string, number>()
let lastReplayPruneSecs = 0
const REPLAY_PRUNE_INTERVAL_SECS = 5

const storyRateLimits = new Map<string, number[]>()
let lastRatePruneSecs = 0
const STORY_RATE_LIMIT_MAX = 30
const STORY_RATE_LIMIT_WINDOW_SECS = 60
const STORY_RATE_LIMIT_MAX_WALLETS = 10_000

export function resetReplayCache(): void {
  replayCache.clear()
  lastReplayPruneSecs = 0
}

export function resetRateLimits(): void {
  storyRateLimits.clear()
  lastRatePruneSecs = 0
}

export function getReplayCacheSize(): number {
  return replayCache.size
}

export function getStoryRateLimitWalletCount(): number {
  return storyRateLimits.size
}

export function sha256HexBuffer(bytes: Buffer): string {
  return createHash('sha256').update(bytes).digest('hex')
}

/**
 * Decode a strict base58 string (Bitcoin / Solana alphabet).
 * Rejects invalid characters, whitespace, and non-string values.
 */
export function decodeBase58(input: string): Buffer {
  if (typeof input !== 'string' || input.length === 0) {
    throw new AuthError(400, 'invalid base58 wallet address')
  }
  const bytes: number[] = [0]
  for (let i = 0; i < input.length; i++) {
    const ch = input[i]
    const val = BASE58_MAP.get(ch)
    if (val === undefined) {
      throw new AuthError(400, 'invalid base58 wallet address')
    }
    let carry = val
    for (let j = 0; j < bytes.length; j++) {
      carry += bytes[j] * 58
      bytes[j] = carry & 0xff
      carry >>= 8
    }
    while (carry > 0) {
      bytes.push(carry & 0xff)
      carry >>= 8
    }
  }
  let leadingZeros = 0
  while (leadingZeros < input.length && input[leadingZeros] === '1') {
    leadingZeros++
  }
  const out = Buffer.alloc(leadingZeros + (bytes.length === 1 && bytes[0] === 0 ? 0 : bytes.length))
  for (let i = 0; i < out.length - leadingZeros; i++) {
    out[leadingZeros + i] = bytes[bytes.length - 1 - i]
  }
  return out
}

export function decodeWalletPubkey(walletB58: string): Buffer {
  const bytes = decodeBase58(walletB58)
  if (bytes.length !== 32) {
    throw new AuthError(400, 'wallet address must decode to 32 bytes')
  }
  return bytes
}

export function isValidHex32(value: string): boolean {
  return HEX32_RE.test(value)
}

export function isValidHexString(value: string, minLen: number, maxLen: number): boolean {
  return value.length >= minLen && value.length <= maxLen && HEX_RE.test(value)
}

export function redactUrlForLog(rawUrl: string): string {
  try {
    const parsed = new URL(rawUrl)
    parsed.username = ''
    parsed.password = ''
    parsed.search = parsed.search ? '?[redacted]' : ''
    parsed.hash = ''
    return parsed.toString()
  } catch {
    return '[invalid-url]'
  }
}

function loadApiAuthorityFromEnv(): { b58: string; bytes: Buffer } | null {
  const raw = process.env.API_AUTHORITY_PUBKEY?.trim()
  if (!raw) return null
  try {
    const bytes = decodeWalletPubkey(raw)
    // Validate that Node crypto accepts it as an Ed25519 SPKI public key.
    createPublicKey({
      key: Buffer.concat([ED25519_SPKI_PREFIX, bytes]),
      format: 'der',
      type: 'spki',
    })
    return { b58: raw, bytes }
  } catch {
    return null
  }
}

export function getApiAuthority(): { b58: string; bytes: Buffer } | null {
  return loadApiAuthorityFromEnv()
}

export function getAuthStatus(): {
  protocol: string
  authority_configured: boolean
  pq_configured: boolean
  replay_window_secs: number
  replay_cache_size: number
  replay_cache_cap: number
  signed_payload_format: string
  required_headers: string[]
  wallet_header: string
} {
  return {
    protocol: 'ed25519-signed-request-v1',
    authority_configured: getApiAuthority() !== null,
    pq_configured: false,
    replay_window_secs: REPLAY_WINDOW_SECS,
    replay_cache_size: replayCache.size,
    replay_cache_cap: REPLAY_CACHE_CAP,
    signed_payload_format: '{METHOD}\\n{PATH}\\n{SHA256_BODY_HEX}\\n{EPOCH_SECS}',
    required_headers: ['Authorization', 'x-timestamp', 'x-body-hash'],
    wallet_header: 'x-wallet',
  }
}

export function verifyEd25519Raw(pubkeyBytes: Buffer, message: Buffer, sigBytes: Buffer): boolean {
  if (pubkeyBytes.length !== 32 || sigBytes.length !== 64) return false
  try {
    const spki = Buffer.concat([ED25519_SPKI_PREFIX, pubkeyBytes])
    const keyObj = createPublicKey({ key: spki, format: 'der', type: 'spki' })
    return cryptoVerify(null, message, keyObj, sigBytes)
  } catch {
    return false
  }
}

function constantTimeHexEqual(a: string, b: string): boolean {
  if (a.length !== b.length) return false
  const bufA = Buffer.from(a.toLowerCase(), 'utf8')
  const bufB = Buffer.from(b.toLowerCase(), 'utf8')
  if (bufA.length !== bufB.length) return false
  return timingSafeEqual(bufA, bufB)
}

function decodeStrictBase64(value: string): Buffer {
  if (!value || value.length % 4 !== 0 || !CANONICAL_B64_RE.test(value)) {
    throw new AuthError(401, 'invalid base64 signature')
  }
  const buf = Buffer.from(value, 'base64')
  if (buf.toString('base64') !== value) {
    throw new AuthError(401, 'non-canonical base64 signature')
  }
  return buf
}

export function parseSignedRequest(req: RawBodyRequest, nowSecs = Math.floor(Date.now() / 1000)): SignedRequest {
  const authHeader = req.get('authorization')?.trim()
  if (!authHeader) {
    throw new AuthError(401, 'missing Authorization header')
  }
  if (authHeader.startsWith('PqSignature ')) {
    throw new AuthError(401, 'PQ authority verifier is not configured in this environment')
  }
  if (!authHeader.startsWith('Signature ')) {
    throw new AuthError(401, 'Authorization header must use scheme: Signature <base64>')
  }
  const sigB64 = authHeader.slice('Signature '.length).trim()
  const sigBytes = decodeStrictBase64(sigB64)
  if (sigBytes.length !== 64) {
    throw new AuthError(401, 'Ed25519 signature must be 64 bytes')
  }

  const tsRaw = req.get('x-timestamp')?.trim()
  if (!tsRaw || !INT_RE.test(tsRaw)) {
    throw new AuthError(401, 'missing or invalid x-timestamp header')
  }
  const timestamp = Number.parseInt(tsRaw, 10)
  if (!Number.isSafeInteger(timestamp)) {
    throw new AuthError(401, 'invalid x-timestamp header')
  }
  if (Math.abs(nowSecs - timestamp) > REPLAY_WINDOW_SECS) {
    throw new AuthError(401, 'request timestamp outside ±60s replay window')
  }

  const bodyHashHex = req.get('x-body-hash')?.trim().toLowerCase()
  if (!bodyHashHex || !HEX32_RE.test(bodyHashHex)) {
    throw new AuthError(401, 'missing or invalid x-body-hash header')
  }

  const rawBody = req.rawBody ?? Buffer.alloc(0)
  const expectedBodyHash = sha256HexBuffer(rawBody)
  if (!constantTimeHexEqual(bodyHashHex, expectedBodyHash)) {
    throw new AuthError(401, 'body hash mismatch')
  }

  return {
    signature: sigBytes,
    signatureB64: sigBytes.toString('base64'),
    timestamp,
    bodyHashHex,
  }
}

export function signedPathFor(req: Request): string {
  // Always sign against the full pathname (no query string), matching
  // `canonicalSignedPath()` in terra-web and `uri.path()` in Axum.
  const full = req.originalUrl || req.path || '/'
  const qIdx = full.indexOf('?')
  return qIdx >= 0 ? full.slice(0, qIdx) : full
}

function pruneReplayCache(nowSecs: number): void {
  for (const [k, ts] of replayCache) {
    if (nowSecs - ts >= REPLAY_RETENTION_SECS) {
      replayCache.delete(k)
    }
  }
  lastReplayPruneSecs = nowSecs
}

function registerReplay(signed: SignedRequest, nowSecs = Math.floor(Date.now() / 1000)): void {
  if (
    replayCache.size >= REPLAY_CACHE_CAP ||
    nowSecs < lastReplayPruneSecs ||
    nowSecs - lastReplayPruneSecs >= REPLAY_PRUNE_INTERVAL_SECS
  ) {
    pruneReplayCache(nowSecs)
  }
  const key = `${signed.signatureB64}:${signed.timestamp}`
  if (replayCache.has(key)) {
    throw new AuthError(401, 'replay: signature already used')
  }
  if (replayCache.size >= REPLAY_CACHE_CAP) {
    throw new AuthError(429, 'replay cache full')
  }
  replayCache.set(key, signed.timestamp)
}

function checkSignatureAgainstKey(
  signed: SignedRequest,
  pubkeyBytes: Buffer,
  method: string,
  path: string,
): boolean {
  const payload = Buffer.from(`${method.toUpperCase()}\n${path}\n${signed.bodyHashHex}\n${signed.timestamp}`, 'utf8')
  return verifyEd25519Raw(pubkeyBytes, payload, signed.signature)
}

export function verifyKey(
  signed: SignedRequest,
  pubkeyBytes: Buffer,
  method: string,
  path: string,
  nowSecs?: number,
): void {
  if (!checkSignatureAgainstKey(signed, pubkeyBytes, method, path)) {
    throw new AuthError(401, 'invalid signature')
  }
  registerReplay(signed, nowSecs)
}

export function verifyAuthority(
  signed: SignedRequest,
  method: string,
  path: string,
  nowSecs?: number,
): void {
  const authority = getApiAuthority()
  if (!authority) {
    throw new AuthError(401, 'API authority public key is not configured (fail-closed)')
  }
  verifyKey(signed, authority.bytes, method, path, nowSecs)
}

export function verifyWallet(
  signed: SignedRequest,
  walletB58: string,
  method: string,
  path: string,
  nowSecs?: number,
): void {
  const pubkeyBytes = decodeWalletPubkey(walletB58)
  verifyKey(signed, pubkeyBytes, method, path, nowSecs)
}

export function verifyAuthorityOrAnyWallet(
  signed: SignedRequest,
  wallets: Array<string | null | undefined>,
  method: string,
  path: string,
  nowSecs?: number,
): { authority: boolean; wallet: string | null } {
  const authority = getApiAuthority()
  if (authority && checkSignatureAgainstKey(signed, authority.bytes, method, path)) {
    registerReplay(signed, nowSecs)
    return { authority: true, wallet: authority.b58 }
  }
  for (const w of wallets) {
    if (!w) continue
    try {
      const pubkeyBytes = decodeWalletPubkey(w)
      if (checkSignatureAgainstKey(signed, pubkeyBytes, method, path)) {
        registerReplay(signed, nowSecs)
        return { authority: false, wallet: w }
      }
    } catch {
      // Skip malformed stored wallet string while checking other candidates.
    }
  }
  throw new AuthError(401, 'invalid signature for authority or authorized wallet')
}

export function verifyAuthorityOrWallet(
  signed: SignedRequest,
  walletB58: string | null | undefined,
  method: string,
  path: string,
  nowSecs?: number,
): { authority: boolean; wallet: string | null } {
  return verifyAuthorityOrAnyWallet(signed, walletB58 ? [walletB58] : [], method, path, nowSecs)
}

export function getHeaderWallet(req: Request): string | null {
  const raw = req.get('x-wallet')?.trim()
  return raw && raw.length > 0 ? raw : null
}

/**
 * Optional caller authentication for read endpoints performing field-level
 * disclosure/redaction. Never throws; returns anonymous when unsigned or invalid.
 * Does NOT consume the replay cache on anonymous/failed reads.
 */
export function optionalCallerAuth(req: RawBodyRequest, nowSecs = Math.floor(Date.now() / 1000)): CallerAuth {
  if (!req.get('authorization')) {
    return { authority: false, wallet: null, authenticated: false }
  }
  try {
    const signed = parseSignedRequest(req, nowSecs)
    const method = req.method.toUpperCase()
    const path = signedPathFor(req)
    const authority = getApiAuthority()
    if (authority && checkSignatureAgainstKey(signed, authority.bytes, method, path)) {
      return { authority: true, wallet: authority.b58, authenticated: true }
    }
    const headerWallet = getHeaderWallet(req)
    if (headerWallet) {
      const pubkeyBytes = decodeWalletPubkey(headerWallet)
      if (checkSignatureAgainstKey(signed, pubkeyBytes, method, path)) {
        return { authority: false, wallet: headerWallet, authenticated: true }
      }
    }
  } catch {
    // Unverified read caller is treated as anonymous (no PII disclosed).
  }
  return { authority: false, wallet: null, authenticated: false }
}

export function callerOwns(caller: CallerAuth, wallet: string | null | undefined): boolean {
  if (caller.authority) return true
  if (!caller.wallet || !wallet) return false
  return caller.wallet === wallet
}

function pruneStoryRateLimits(nowSecs: number): void {
  for (const [key, timestamps] of storyRateLimits) {
    const active = timestamps.filter((t) => nowSecs - t < STORY_RATE_LIMIT_WINDOW_SECS)
    if (active.length === 0) {
      storyRateLimits.delete(key)
    } else if (active.length !== timestamps.length) {
      storyRateLimits.set(key, active)
    }
  }
  lastRatePruneSecs = nowSecs
}

export function checkStoryRateLimit(wallet: string, nowSecs = Math.floor(Date.now() / 1000)): void {
  if (
    storyRateLimits.size >= STORY_RATE_LIMIT_MAX_WALLETS ||
    nowSecs < lastRatePruneSecs ||
    nowSecs - lastRatePruneSecs >= STORY_RATE_LIMIT_WINDOW_SECS
  ) {
    pruneStoryRateLimits(nowSecs)
  }
  if (!storyRateLimits.has(wallet) && storyRateLimits.size >= STORY_RATE_LIMIT_MAX_WALLETS) {
    throw new AuthError(429, 'rate limiter capacity reached')
  }
  const list = storyRateLimits.get(wallet) ?? []
  const recent = list.filter((t) => nowSecs - t < STORY_RATE_LIMIT_WINDOW_SECS)
  if (recent.length >= STORY_RATE_LIMIT_MAX) {
    storyRateLimits.set(wallet, recent)
    throw new AuthError(429, 'story rate limit exceeded')
  }
  recent.push(nowSecs)
  storyRateLimits.set(wallet, recent)
}

export function sendAuthError(res: Response, err: unknown): boolean {
  if (err instanceof AuthError) {
    res.status(err.status).json({ error: err.message })
    return true
  }
  return false
}
