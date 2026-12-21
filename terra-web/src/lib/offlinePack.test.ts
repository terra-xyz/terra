import { describe, expect, it } from 'vitest'
import {
  CACHED_VISUALIZATION_BADGE,
  DEFAULT_STATUS_MAX_AGE_SECS,
  canonicalJson,
  createOfflineVerificationPack,
  offlinePackFreshness,
  verifyOfflineVerificationPack,
  type OfflineVerificationPack,
} from './offlineBundle'
import { bytesToHex, sha256 } from './tdun'

async function validPack(
  overrides: Partial<OfflineVerificationPack> = {},
): Promise<OfflineVerificationPack> {
  return {
    ...(await createOfflineVerificationPack({
      parcelId: 'parcel-1',
      parcelName: 'Soa Sample Lot 01',
      geometryVersionHash: '348d7b9a',
      manifest: { b: 2, a: [1, 3] },
      capturedAt: 1000,
      sensitivity: 'medium',
      state: 'validator-verified',
      provenance: 'live-cache',
    })),
    ...overrides,
  }
}

describe('offline verification packs', () => {
  it('marks every pack as a cached visualization, not verified geometry', () => {
    expect(CACHED_VISUALIZATION_BADGE).toBe(
      'Cached visualization — not verified geometry',
    )
  })

  it('hashes the canonical manifest and binds the geometry version hash', async () => {
    const manifestA = { z: 1, a: { y: 2, x: 3 } }
    const manifestB = { a: { x: 3, y: 2 }, z: 1 }
    const packA = await createOfflineVerificationPack({
      parcelId: 'parcel-1',
      parcelName: 'Parcel One',
      geometryVersionHash: '348d7b9a',
      manifest: manifestA,
      capturedAt: 1234,
      sensitivity: 'low',
    })
    const packB = await createOfflineVerificationPack({
      parcelId: 'parcel-1',
      parcelName: 'Parcel One',
      geometryVersionHash: '348d7b9a',
      manifest: manifestB,
      capturedAt: 1234,
      sensitivity: 'low',
    })
    const canonical = canonicalJson(manifestA)
    const expectedHash = bytesToHex(await sha256(new TextEncoder().encode(canonical)))
    expect(packA.manifestHash).toBe(expectedHash)
    expect(packA.manifestHash).toMatch(/^[0-9a-f]{64}$/)
    expect(packB.manifestHash).toBe(packA.manifestHash)
    expect(packA).toEqual(packB)
    expect(packA).toMatchObject({
      version: 1,
      parcelId: 'parcel-1',
      parcelName: 'Parcel One',
      geometryVersionHash: '348d7b9a',
      capturedAt: 1234,
      sensitivity: 'low',
      ttlSeconds: DEFAULT_STATUS_MAX_AGE_SECS.low,
      state: 'estimated',
      provenance: 'live-cache',
      presentationHash: null,
    })
    expect(packA.note).toMatch(/cached visualization only/i)
  })

  it('uses sensitivity-scaled TTLs and honours explicit TTL overrides', async () => {
    const input = {
      parcelId: 'p',
      parcelName: 'P',
      geometryVersionHash: '348d7b9a',
      manifest: { ok: true },
      capturedAt: 10,
    }
    const low = await createOfflineVerificationPack({ ...input, sensitivity: 'low' })
    const medium = await createOfflineVerificationPack({ ...input, sensitivity: 'medium' })
    const high = await createOfflineVerificationPack({ ...input, sensitivity: 'high' })
    expect(low.ttlSeconds).toBe(DEFAULT_STATUS_MAX_AGE_SECS.low)
    expect(medium.ttlSeconds).toBe(DEFAULT_STATUS_MAX_AGE_SECS.medium)
    expect(high.ttlSeconds).toBe(DEFAULT_STATUS_MAX_AGE_SECS.high)
    expect(low.ttlSeconds).toBeGreaterThan(medium.ttlSeconds)
    expect(medium.ttlSeconds).toBeGreaterThan(high.ttlSeconds)

    const custom = await createOfflineVerificationPack({
      ...input,
      sensitivity: 'high',
      ttlSeconds: 42.9,
      provenance: 'demo',
    })
    expect(custom.ttlSeconds).toBe(42)
    expect(custom.provenance).toBe('demo')

    const invalidCustom = await createOfflineVerificationPack({
      ...input,
      sensitivity: 'medium',
      ttlSeconds: 0,
    })
    expect(invalidCustom.ttlSeconds).toBe(DEFAULT_STATUS_MAX_AGE_SECS.medium)
  })

  it('clamps freshness at the TTL boundary and reports the cached badge', () => {
    const fresh = offlinePackFreshness({ capturedAt: 1000, ttlSeconds: 600 }, 1599)
    expect(fresh).toMatchObject({
      fresh: true,
      expired: false,
      ageSeconds: 599,
      ttlSeconds: 600,
      expiresAt: 1600,
      badge: CACHED_VISUALIZATION_BADGE,
      reason: null,
    })
    const atBoundary = offlinePackFreshness({ capturedAt: 1000, ttlSeconds: 600 }, 1600)
    expect(atBoundary.fresh).toBe(true)
    expect(atBoundary.expired).toBe(false)

    const expired = offlinePackFreshness({ capturedAt: 1000, ttlSeconds: 600 }, 1601)
    expect(expired.fresh).toBe(false)
    expect(expired.expired).toBe(true)
    expect(expired.reason).toMatch(/TTL expired/i)

    const zeroTtl = offlinePackFreshness({ capturedAt: 1000, ttlSeconds: 0 }, 1000)
    expect(zeroTtl.expired).toBe(true)
    expect(zeroTtl.fresh).toBe(false)

    const future = offlinePackFreshness({ capturedAt: 2000, ttlSeconds: 600 }, 1500)
    expect(future.fresh).toBe(false)
    expect(future.expired).toBe(false)
    expect(future.ageSeconds).toBe(0)
  })

  it('verifies valid, expired and malformed packs', async () => {
    const pack = await validPack()
    const valid = verifyOfflineVerificationPack(pack, 1500)
    expect(valid).toEqual({
      valid: true,
      fresh: true,
      reasons: [],
      badge: CACHED_VISUALIZATION_BADGE,
      manifestHash: pack.manifestHash,
    })

    const expired = verifyOfflineVerificationPack(pack, 1000 + pack.ttlSeconds + 1)
    expect(expired.valid).toBe(false)
    expect(expired.fresh).toBe(false)
    expect(expired.reasons).toContain('offline pack TTL expired')

    const malformed = verifyOfflineVerificationPack(
      {
        ...pack,
        version: 2 as 1,
        parcelId: '',
        manifestHash: 'not-a-hash',
        geometryVersionHash: 'zz',
        capturedAt: 0,
        ttlSeconds: 0,
      },
      1500,
    )
    expect(malformed.valid).toBe(false)
    expect(malformed.reasons).toEqual(
      expect.arrayContaining([
        'unsupported offline pack version',
        'missing parcel id',
        'invalid manifest hash',
        'invalid geometry version hash',
        'invalid capture timestamp',
        'invalid staleness TTL',
      ]),
    )
    expect(malformed.badge).toBe(CACHED_VISUALIZATION_BADGE)
  })
})
