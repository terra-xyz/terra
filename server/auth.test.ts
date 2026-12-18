import assert from 'node:assert/strict'
import { generateKeyPairSync, sign as cryptoSign } from 'node:crypto'
import { beforeEach, describe, it } from 'node:test'
import {
  AuthError,
  checkStoryRateLimit,
  decodeBase58,
  decodeWalletPubkey,
  getReplayCacheSize,
  getStoryRateLimitWalletCount,
  isValidHexString,
  optionalCallerAuth,
  parseSignedRequest,
  redactUrlForLog,
  resetRateLimits,
  resetReplayCache,
  sha256HexBuffer,
  verifyAuthority,
  verifyAuthorityOrWallet,
  verifyWallet,
  type RawBodyRequest,
} from './auth.ts'

const BASE58_ALPHABET = '123456789ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz'

function encodeBase58(bytes: Buffer): string {
  if (bytes.length === 0) return ''
  const digits = [0]
  for (const byte of bytes) {
    let carry = byte
    for (let j = 0; j < digits.length; j++) {
      carry += digits[j] << 8
      digits[j] = carry % 58
      carry = Math.floor(carry / 58)
    }
    while (carry > 0) {
      digits.push(carry % 58)
      carry = Math.floor(carry / 58)
    }
  }
  let out = ''
  for (let i = 0; i < bytes.length && bytes[i] === 0; i++) out += '1'
  for (let i = digits.length - 1; i >= 0; i--) out += BASE58_ALPHABET[digits[i]]
  return out
}

function makeWallet() {
  const { publicKey, privateKey } = generateKeyPairSync('ed25519')
  const spki = publicKey.export({ format: 'der', type: 'spki' }) as Buffer
  const rawPub = spki.subarray(spki.length - 32)
  const b58 = encodeBase58(rawPub)
  return { publicKey, privateKey, rawPub, b58 }
}

function mockReq(opts: {
  method: string
  path: string
  body?: string
  headers?: Record<string, string>
}): RawBodyRequest {
  const lowerHeaders = new Map<string, string>()
  for (const [k, v] of Object.entries(opts.headers ?? {})) {
    lowerHeaders.set(k.toLowerCase(), v)
  }
  const rawBody = Buffer.from(opts.body ?? '', 'utf8')
  return {
    method: opts.method,
    path: opts.path,
    originalUrl: opts.path,
    rawBody,
    get: (name: string) => lowerHeaders.get(name.toLowerCase()),
  } as unknown as RawBodyRequest
}

function signReq(opts: {
  wallet: ReturnType<typeof makeWallet>
  method: string
  path: string
  body?: string
  timestamp?: number
  overrideBody?: string
  includeWalletHeader?: boolean
}): RawBodyRequest {
  const body = opts.body ?? ''
  const bodyHash = sha256HexBuffer(Buffer.from(body, 'utf8'))
  const ts = opts.timestamp ?? Math.floor(Date.now() / 1000)
  const payload = Buffer.from(`${opts.method.toUpperCase()}\n${opts.path}\n${bodyHash}\n${ts}`, 'utf8')
  const sig = cryptoSign(null, payload, opts.wallet.privateKey)
  const headers: Record<string, string> = {
    Authorization: `Signature ${sig.toString('base64')}`,
    'x-timestamp': String(ts),
    'x-body-hash': bodyHash,
  }
  if (opts.includeWalletHeader !== false) {
    headers['x-wallet'] = opts.wallet.b58
  }
  return mockReq({
    method: opts.method,
    path: opts.path,
    body: opts.overrideBody ?? body,
    headers,
  })
}

beforeEach(() => {
  resetReplayCache()
  resetRateLimits()
  delete process.env.API_AUTHORITY_PUBKEY
})

describe('server/auth — base58 & Ed25519 request authentication', () => {
  it('round-trips base58 Ed25519 public keys and rejects invalid inputs', () => {
    const w = makeWallet()
    assert.deepEqual(decodeWalletPubkey(w.b58), w.rawPub)
    assert.throws(() => decodeBase58('0OIl'), AuthError)
    assert.throws(() => decodeWalletPubkey(encodeBase58(Buffer.alloc(16, 1))), AuthError)
  })

  it('accepts a valid Ed25519 signed request and rejects replays within window', () => {
    const w = makeWallet()
    const now = 1_800_000_000
    const req = signReq({
      wallet: w,
      method: 'POST',
      path: '/api/v1/identities',
      body: '{"ok":true}',
      timestamp: now,
    })

    const parsed = parseSignedRequest(req, now)
    assert.doesNotThrow(() => verifyWallet(parsed, w.b58, 'POST', '/api/v1/identities', now))

    assert.throws(
      () => verifyWallet(parsed, w.b58, 'POST', '/api/v1/identities', now + 1),
      (err: unknown) => err instanceof AuthError && err.status === 401 && /replay/i.test(err.message),
    )
  })

  it('rejects missing headers, invalid schemes, and PQ headers honestly', () => {
    assert.throws(
      () => parseSignedRequest(mockReq({ method: 'POST', path: '/api/v1/parcels' })),
      (err: unknown) => err instanceof AuthError && err.status === 401,
    )
    assert.throws(
      () =>
        parseSignedRequest(
          mockReq({
            method: 'POST',
            path: '/api/v1/manifests/signed/pq',
            headers: { Authorization: 'PqSignature AAAA' },
          }),
        ),
      (err: unknown) => err instanceof AuthError && err.status === 401 && /PQ/i.test(err.message),
    )
    assert.throws(
      () =>
        parseSignedRequest(
          mockReq({
            method: 'POST',
            path: '/api/v1/parcels',
            headers: { Authorization: 'Bearer token' },
          }),
        ),
      (err: unknown) => err instanceof AuthError && err.status === 401,
    )
  })

  it('rejects expired timestamps (>60s skew) and tampered bodies', () => {
    const w = makeWallet()
    const now = 1_800_000_000
    const staleReq = signReq({
      wallet: w,
      method: 'POST',
      path: '/api/v1/offline/sync',
      body: '{"wallet":"x","items":[]}',
      timestamp: now - 61,
    })
    assert.throws(
      () => parseSignedRequest(staleReq, now),
      (err: unknown) => err instanceof AuthError && err.status === 401 && /window/i.test(err.message),
    )

    const tamperedReq = signReq({
      wallet: w,
      method: 'POST',
      path: '/api/v1/offline/sync',
      body: '{"wallet":"alice","items":[]}',
      overrideBody: '{"wallet":"mallory","items":[]}',
      timestamp: now,
    })
    assert.throws(
      () => parseSignedRequest(tamperedReq, now),
      (err: unknown) => err instanceof AuthError && err.status === 401 && /body hash/i.test(err.message),
    )
  })

  it('rejects wrong wallet, wrong method, and wrong path', () => {
    const alice = makeWallet()
    const mallory = makeWallet()
    const now = 1_800_000_000
    const req = signReq({
      wallet: alice,
      method: 'POST',
      path: '/api/v1/stories',
      body: '{"id":"s1"}',
      timestamp: now,
    })
    const parsed = parseSignedRequest(req, now)

    assert.throws(() => verifyWallet(parsed, mallory.b58, 'POST', '/api/v1/stories', now), AuthError)
    assert.throws(() => verifyWallet(parsed, alice.b58, 'PUT', '/api/v1/stories', now), AuthError)
    assert.throws(() => verifyWallet(parsed, alice.b58, 'POST', '/api/v1/other', now), AuthError)
  })

  it('fails closed when API_AUTHORITY_PUBKEY is unset and accepts configured authority', () => {
    const authKey = makeWallet()
    const userKey = makeWallet()
    const now = 1_800_000_000
    const req = signReq({
      wallet: authKey,
      method: 'POST',
      path: '/api/v1/disputes/d1/adjudicate',
      body: '{"outcome":"owner_wins"}',
      timestamp: now,
    })
    const parsed = parseSignedRequest(req, now)

    assert.throws(() => verifyAuthority(parsed, 'POST', '/api/v1/disputes/d1/adjudicate', now), AuthError)

    process.env.API_AUTHORITY_PUBKEY = authKey.b58
    assert.doesNotThrow(() => verifyAuthority(parsed, 'POST', '/api/v1/disputes/d1/adjudicate', now))

    const req2 = signReq({
      wallet: userKey,
      method: 'POST',
      path: '/api/v1/parcels',
      body: '{}',
      timestamp: now + 2,
    })
    const parsed2 = parseSignedRequest(req2, now + 2)
    const res = verifyAuthorityOrWallet(parsed2, userKey.b58, 'POST', '/api/v1/parcels', now + 2)
    assert.equal(res.authority, false)
    assert.equal(res.wallet, userKey.b58)
  })

  it('supports optionalCallerAuth without leaking identity on invalid signatures', () => {
    const alice = makeWallet()
    const mallory = makeWallet()
    const now = 1_800_000_000

    const anon = optionalCallerAuth(mockReq({ method: 'GET', path: `/api/v1/identities/${alice.b58}` }), now)
    assert.equal(anon.authenticated, false)
    assert.equal(anon.wallet, null)

    const valid = signReq({
      wallet: alice,
      method: 'GET',
      path: `/api/v1/identities/${alice.b58}`,
      timestamp: now,
    })
    const authed = optionalCallerAuth(valid, now)
    assert.equal(authed.authenticated, true)
    assert.equal(authed.wallet, alice.b58)

    const spoofed = signReq({
      wallet: mallory,
      method: 'GET',
      path: `/api/v1/identities/${alice.b58}`,
      timestamp: now,
    })
    // Claim alice in header while signed by mallory
    const spoofedWithHeader = mockReq({
      method: 'GET',
      path: `/api/v1/identities/${alice.b58}`,
      headers: {
        Authorization: spoofed.get('authorization')!,
        'x-timestamp': spoofed.get('x-timestamp')!,
        'x-body-hash': spoofed.get('x-body-hash')!,
        'x-wallet': alice.b58,
      },
    })
    const denied = optionalCallerAuth(spoofedWithHeader, now)
    assert.equal(denied.authenticated, false)
    assert.equal(denied.wallet, null)
  })

  it('prunes expired replay cache entries while keeping active signatures blocked', () => {
    const alice = makeWallet()
    const now = 1_800_000_000
    const req1 = signReq({
      wallet: alice,
      method: 'POST',
      path: '/api/v1/stories',
      body: '{"id":"r1"}',
      timestamp: now,
    })
    const parsed1 = parseSignedRequest(req1, now)
    verifyWallet(parsed1, alice.b58, 'POST', '/api/v1/stories', now)
    assert.equal(getReplayCacheSize(), 1)

    // Within 60s window: replay still rejected
    assert.throws(
      () => verifyWallet(parsed1, alice.b58, 'POST', '/api/v1/stories', now + 30),
      (err: unknown) => err instanceof AuthError && err.status === 401 && /replay/i.test(err.message),
    )

    // After 70s retention: next valid write prunes expired entry
    const req2 = signReq({
      wallet: alice,
      method: 'POST',
      path: '/api/v1/stories',
      body: '{"id":"r2"}',
      timestamp: now + 75,
    })
    const parsed2 = parseSignedRequest(req2, now + 75)
    verifyWallet(parsed2, alice.b58, 'POST', '/api/v1/stories', now + 75)
    assert.equal(getReplayCacheSize(), 1)
  })

  it('evicts expired story rate-limit buckets and validates hex and URL redaction', () => {
    const base = 1_800_000_000
    checkStoryRateLimit('walletA', base)
    assert.equal(getStoryRateLimitWalletCount(), 1)
    checkStoryRateLimit('walletB', base + 65)
    // walletA expired (>60s) and was evicted during prune
    assert.equal(getStoryRateLimitWalletCount(), 1)

    assert.equal(isValidHexString('deadbeef', 8, 128), true)
    assert.equal(isValidHexString('deadbeef;drop', 8, 128), false)
    assert.equal(isValidHexString('abcd', 8, 128), false)

    assert.equal(
      redactUrlForLog('https://user:secret@rpc.example.com/path?api-key=supersecret#frag'),
      'https://rpc.example.com/path?[redacted]',
    )
    assert.equal(redactUrlForLog('not a url'), '[invalid-url]')
  })
})
