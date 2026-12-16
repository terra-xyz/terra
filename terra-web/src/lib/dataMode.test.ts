import { describe, expect, it } from 'vitest'
import { isDemoRoute, mergeParcels, parseDataMode, parcelsForMode } from './dataMode'
import type { OffChainParcel } from './api'

const parcel = (id: string, name = id): OffChainParcel => ({
  id,
  name,
  holder: 'holder',
  status: 'registered',
  geometry: null,
  area_m2: 100,
  created_at: '2026-12-16T00:00:00Z',
  updated_at: '2026-12-16T00:00:00Z',
})

describe('data mode selection', () => {
  it('defaults unknown or missing persisted values to live', () => {
    expect(parseDataMode(undefined)).toBe('live')
    expect(parseDataMode(null)).toBe('live')
    expect(parseDataMode('')).toBe('live')
    expect(parseDataMode('live')).toBe('live')
    expect(parseDataMode('demo')).toBe('demo')
  })

  it('live mode never substitutes demo parcels when live data is empty', () => {
    const local = [parcel('local-1', 'Local')]
    const demo = [parcel('demo-1', 'Demo')]
    expect(parcelsForMode('live', local, [], demo)).toEqual([])
    expect(parcelsForMode('live', local, [parcel('live-1', 'Live')], demo)).toEqual([
      parcel('live-1', 'Live'),
    ])
  })

  it('demo mode merges local parcels ahead of demo parcels without duplicates', () => {
    const local = [parcel('shared', 'Local wins'), parcel('local-1', 'Local only')]
    const demo = [parcel('shared', 'Demo loses'), parcel('demo-1', 'Demo only')]
    const result = parcelsForMode('demo', local, [parcel('live-1')], demo)
    expect(result.map((p) => p.id)).toEqual(['shared', 'local-1', 'demo-1'])
    expect(result[0].name).toBe('Local wins')
  })

  it('forces demo mode on demo routes and demo links only', () => {
    expect(isDemoRoute('/demo')).toBe(true)
    expect(isDemoRoute('/story/demo-journey')).toBe(true)
    expect(isDemoRoute('/atlas', '?demo=1')).toBe(true)
    expect(isDemoRoute('/atlas')).toBe(false)
    expect(isDemoRoute('/claims')).toBe(false)
  })

  it('mergeParcels keeps first occurrence order', () => {
    expect(mergeParcels([parcel('a'), parcel('b')], [parcel('b'), parcel('c')]).map((p) => p.id)).toEqual([
      'a',
      'b',
      'c',
    ])
  })
})
