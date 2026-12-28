import { afterEach, describe, expect, it, vi } from 'vitest'
import {
  ILLUSTRATIVE_HOLDER,
  ILLUSTRATIVE_PARCEL_LABEL,
  buildIllustrativeParcel,
  illustrativeParcelEvidence,
  isIllustrativeParcel,
} from './localIllustrative'
import type { OffChainParcel } from '../api'

const ring = [
  { lon: 2.35, lat: 48.85 },
  { lon: 2.351, lat: 48.85 },
  { lon: 2.351, lat: 48.851 },
  { lon: 2.35, lat: 48.851 },
]

describe('local illustrative parcels', () => {
  afterEach(() => {
    vi.unstubAllGlobals()
    vi.restoreAllMocks()
  })

  it('uses the exact non-official label', () => {
    expect(ILLUSTRATIVE_PARCEL_LABEL).toBe('ILLUSTRATIVE PARCEL — NOT OFFICIAL CADASTRE')
    expect(ILLUSTRATIVE_HOLDER).toBe('illustrative:local')
  })

  it('builds a closed Polygon parcel with honest illustrative provenance', async () => {
    const parcel = await buildIllustrativeParcel(ring, 'Drawn parcel')
    expect(parcel.name).toBe('Drawn parcel')
    expect(parcel.holder).toBe(ILLUSTRATIVE_HOLDER)
    expect(parcel.status).toBe('illustrative')
    expect(parcel.area_m2).toBeGreaterThan(0)
    expect(parcel.id).toMatch(/^[0-9a-f]{64}$/)

    const geometry = JSON.parse(parcel.geometry ?? '')
    expect(geometry.type).toBe('Polygon')
    expect(geometry.coordinates[0]).toHaveLength(5)
    expect(geometry.coordinates[0][4]).toEqual(geometry.coordinates[0][0])

    expect(parcel.__illustrative).toBe(true)
    expect(parcel.__geometryOrigin).toBe('external-observation')
    expect(parcel.__verificationState).toBe('estimated')
    expect(parcel.__source).toBe('local-illustrative')
    expect(parcel.__evidence).toMatchObject({
      sourceId: 'local-illustrative',
      sourceUrl: 'local://device-drawing',
      cacheStatus: 'local',
      verificationState: 'estimated',
      illustrative: true,
      attribution: ILLUSTRATIVE_PARCEL_LABEL,
    })
    expect(parcel.__evidence.license).toMatch(/not official cadastre/i)
    expect(parcel.__evidence.featurePayloadSha256).toMatch(/^[0-9a-f]{64}$/)
    expect(parcel.__evidence.attributes).toMatchObject({
      status: 'local-only',
      cadastral: 'not-official',
      accuracy: 'uncontrolled-drawing',
    })
  })

  it('falls back to a descriptive name and uses deterministic ids for the same ring', async () => {
    const a = await buildIllustrativeParcel(ring, '   ')
    const b = await buildIllustrativeParcel(ring, 'Other name')
    expect(a.name).toBe('Illustrative parcel')
    expect(a.id).toBe(b.id)
  })

  it('rejects rings with fewer than three vertices', async () => {
    await expect(buildIllustrativeParcel(ring.slice(0, 2), 'bad')).rejects.toThrow(
      /At least 3 vertices/,
    )
  })

  it('detects illustrative parcels and exposes their evidence', async () => {
    const parcel = await buildIllustrativeParcel(ring, 'Drawn')
    expect(isIllustrativeParcel(parcel)).toBe(true)
    expect(illustrativeParcelEvidence(parcel)).toBe(parcel.__evidence)

    const holderOnly = {
      id: 'x',
      name: 'x',
      holder: 'illustrative:someone',
      status: 'illustrative',
      geometry: null,
      area_m2: null,
      created_at: '',
      updated_at: '',
    } as OffChainParcel
    expect(isIllustrativeParcel(holderOnly)).toBe(true)

    const normal: OffChainParcel = {
      id: 'ign:1',
      name: 'AB 1',
      holder: '',
      status: 'observed',
      geometry: null,
      area_m2: 100,
      created_at: '',
      updated_at: '',
    }
    expect(isIllustrativeParcel(normal)).toBe(false)
    expect(illustrativeParcelEvidence(normal)).toBeUndefined()
  })

  it('never performs network or chain writes while building a local parcel', async () => {
    const fetchMock = vi.fn()
    vi.stubGlobal('fetch', fetchMock)
    await buildIllustrativeParcel(ring, 'Offline')
    expect(fetchMock).not.toHaveBeenCalled()
  })
})
