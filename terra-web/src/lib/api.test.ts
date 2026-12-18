import { afterEach, describe, expect, it, vi } from 'vitest'
import { api, parseGeoJSON } from './api'

afterEach(() => {
  vi.unstubAllGlobals()
})

describe('api — owner-signed identity writes', () => {
  it('sends x-wallet with the primary admin when binding an identity', async () => {
    const calls: Array<{ url: string; init?: RequestInit }> = []
    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
        calls.push({ url: String(input), init })
        return new Response(JSON.stringify({ id: 'identity-1' }), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        })
      }) as unknown as typeof fetch,
    )
    const payloads: string[] = []
    const signMessage = vi.fn(async (message: Uint8Array) => {
      payloads.push(new TextDecoder().decode(message))
      return new Uint8Array(64).fill(9)
    })
    const wallet = 'PrimaryAdminWallet111111111111111111111111111'

    await api.bindIdentity(
      {
        identity_hash: 'ab'.repeat(32),
        primary_admin: wallet,
        recovery: 'RecoveryWallet1111111111111111111111111111111',
      },
      signMessage,
    )

    expect(calls[0].url).toMatch(/\/api\/v1\/identities$/)
    expect(calls[0].init?.method).toBe('POST')
    const headers = new Headers(calls[0].init?.headers)
    expect(headers.get('x-wallet')).toBe(wallet)
    expect(headers.get('authorization')).toMatch(/^Signature /)
    expect(payloads[0]).toMatch(/^POST\n\/api\/v1\/identities\n[0-9a-f]{64}\n\d+$/)
  })

  it('sends x-wallet with the owner wallet when recording a PQ rotation', async () => {
    const calls: Array<{ url: string; init?: RequestInit }> = []
    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
        calls.push({ url: String(input), init })
        return new Response(JSON.stringify({ id: 'identity-1' }), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        })
      }) as unknown as typeof fetch,
    )
    const payloads: string[] = []
    const signMessage = vi.fn(async (message: Uint8Array) => {
      payloads.push(new TextDecoder().decode(message))
      return new Uint8Array(64).fill(9)
    })
    const wallet = 'OwnerWallet1111111111111111111111111111111111'

    await api.recordPqRotation(
      wallet,
      { new_root: 'cd'.repeat(32), new_epoch: 3 },
      signMessage,
    )

    expect(calls[0].url).toMatch(
      new RegExp(`/api/v1/identities/${wallet}/pq-rotation$`),
    )
    const headers = new Headers(calls[0].init?.headers)
    expect(headers.get('x-wallet')).toBe(wallet)
    expect(headers.get('x-body-hash')).toMatch(/^[0-9a-f]{64}$/)
    expect(payloads[0]).toMatch(
      new RegExp(`^POST\\n/api/v1/identities/${wallet}/pq-rotation\\n[0-9a-f]{64}\\n\\d+$`),
    )
  })

  it('sends x-wallet and signed headers when submitting offline sync batches', async () => {
    const calls: Array<{ url: string; init?: RequestInit }> = []
    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
        calls.push({ url: String(input), init })
        return new Response(JSON.stringify({ accepted: [], conflicts: [] }), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        })
      }) as unknown as typeof fetch,
    )
    const payloads: string[] = []
    const signMessage = vi.fn(async (message: Uint8Array) => {
      payloads.push(new TextDecoder().decode(message))
      return new Uint8Array(64).fill(7)
    })
    const wallet = 'OfflineWallet1111111111111111111111111111111'

    await api.offlineSync(
      {
        wallet,
        items: [
          {
            kind: 'evidence',
            nonceHex: 'abcdef0123456789',
            deviceCounter: 1,
            timestamp: 1_800_000_000,
            payload: { note: 'ok' },
          },
        ],
      },
      signMessage,
    )

    expect(calls[0].url).toMatch(/\/api\/v1\/offline\/sync$/)
    const headers = new Headers(calls[0].init?.headers)
    expect(headers.get('x-wallet')).toBe(wallet)
    expect(headers.get('authorization')).toMatch(/^Signature /)
    expect(payloads[0]).toMatch(/^POST\n\/api\/v1\/offline\/sync\n[0-9a-f]{64}\n\d+$/)
  })

  it('attaches signed headers on parcel creation when a wallet signer is provided', async () => {
    const calls: Array<{ url: string; init?: RequestInit }> = []
    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
        calls.push({ url: String(input), init })
        return new Response(JSON.stringify({ id: 'p-1' }), {
          status: 201,
          headers: { 'Content-Type': 'application/json' },
        })
      }) as unknown as typeof fetch,
    )
    const signMessage = vi.fn(async () => new Uint8Array(64).fill(5))
    const wallet = 'HolderWallet11111111111111111111111111111111'

    await api.createParcel(
      { name: 'Lot A', holder: wallet, status: 'registered', geometry: null },
      { wallet, signMessage },
    )

    const headers = new Headers(calls[0].init?.headers)
    expect(headers.get('x-wallet')).toBe(wallet)
    expect(headers.get('authorization')).toMatch(/^Signature /)
    expect(headers.get('x-body-hash')).toMatch(/^[0-9a-f]{64}$/)
    expect(signMessage).toHaveBeenCalledTimes(1)
  })
})

describe('api — parseGeoJSON helper', () => {
  it('returns null for null/undefined input', () => {
    expect(parseGeoJSON(null)).toBeNull()
    expect(parseGeoJSON(undefined)).toBeNull()
  })

  it('parses valid GeoJSON JSON into the payload', () => {
    const fc = { type: 'FeatureCollection', features: [{ type: 'Feature' }] }
    expect(parseGeoJSON<unknown>(JSON.stringify(fc))).toEqual(fc)
  })

  it('returns null for malformed JSON', () => {
    expect(parseGeoJSON('{not-json')).toBeNull()
  })
})
