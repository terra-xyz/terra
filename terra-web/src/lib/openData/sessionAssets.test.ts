import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { OffChainParcel, OsmBuildingFootprint } from '../api'
import {
  classifyOsmBuildingKind,
  ensureOpenDataLoaded,
  openDataToAssetItems,
  restoreOpenDataSessionSnapshot,
  saveOpenDataSessionSnapshot,
} from './sessionAssets'

function installStorage(): void {
  const mk = () => {
    const data = new Map<string, string>()
    return {
      getItem: (key: string) => data.get(key) ?? null,
      setItem: (key: string, value: string) => {
        data.set(key, value)
      },
      removeItem: (key: string) => {
        data.delete(key)
      },
      clear: () => data.clear(),
      key: (index: number) => Array.from(data.keys())[index] ?? null,
      get length() {
        return data.size
      },
    }
  }
  vi.stubGlobal('localStorage', mk())
  vi.stubGlobal('sessionStorage', mk())
}

const SAMPLE_BUILDING: OsmBuildingFootprint = {
  osm_id: 987654321,
  name: 'Tokyo Villa',
  building: 'house',
  building_part: null,
  height_m: 9.5,
  levels: 2,
  roof_shape: 'gabled',
  roof_height_m: 2.2,
  material: 'wood',
  colour: '#f5efe6',
  roof_material: null,
  roof_colour: '#8b3a2b',
  geometry: {
    type: 'Polygon',
    coordinates: [
      [
        [139.6917, 35.6895],
        [139.6919, 35.6895],
        [139.6919, 35.6897],
        [139.6917, 35.6897],
        [139.6917, 35.6895],
      ],
    ],
  },
}

const SAMPLE_PARCEL: OffChainParcel = {
  id: 'od-parcel-1',
  onchain_id: null,
  name: 'Parcel 1',
  holder: 'illustrative:open-data',
  status: 'observed',
  area_m2: 420,
  geometry: JSON.stringify({
    type: 'Polygon',
    coordinates: [
      [
        [139.6916, 35.6894],
        [139.692, 35.6894],
        [139.692, 35.6898],
        [139.6916, 35.6898],
        [139.6916, 35.6894],
      ],
    ],
  }),
  created_at: '2026-01-01T00:00:00Z',
  updated_at: '2026-01-01T00:00:00Z',
}

describe('openData sessionAssets', () => {
  beforeEach(() => {
    installStorage()
  })

  afterEach(() => {
    vi.unstubAllGlobals()
    vi.restoreAllMocks()
  })

  it('classifies OSM building tags into Terra asset kinds', () => {
    expect(classifyOsmBuildingKind('house')).toBe('house')
    expect(classifyOsmBuildingKind('apartments')).toBe('house')
    expect(classifyOsmBuildingKind('bridge')).toBe('infrastructure')
    expect(classifyOsmBuildingKind('garage')).toBe('structure')
    expect(classifyOsmBuildingKind('commercial')).toBe('building')
    expect(classifyOsmBuildingKind(null)).toBe('building')
  })

  it('converts open-data buildings and parcels into unified asset items', () => {
    const items = openDataToAssetItems(
      [SAMPLE_BUILDING],
      [SAMPLE_PARCEL],
      [
        {
          buildingId: SAMPLE_BUILDING.osm_id,
          parcelId: SAMPLE_PARCEL.id,
          method: 'centroid-containment',
          confidence: 'high',
        },
      ],
      [
        {
          id: 'r-1',
          parcelId: SAMPLE_PARCEL.id,
          type: 'ownership',
          partyId: 'demo-party:1',
          shareBps: 10000,
          illustrative: true,
          simulationLabel: 'SIMULATION',
        },
      ],
    )
    expect(items).toHaveLength(2)
    expect(items[0]).toMatchObject({
      key: `osm-${SAMPLE_BUILDING.osm_id}`,
      name: 'Tokyo Villa',
      kind: 'house',
      status: 'observed',
      owner: 'demo-party:1',
      osm_id: SAMPLE_BUILDING.osm_id,
      parcel_id: SAMPLE_PARCEL.id,
      to: `/building/${SAMPLE_BUILDING.osm_id}`,
    })
    expect(items[1]).toMatchObject({
      key: `parcel-${SAMPLE_PARCEL.id}`,
      kind: 'land',
      to: `/parcel/${SAMPLE_PARCEL.id}`,
    })
  })

  it('reuses existing openDataBuildings in the store without extra fetches', async () => {
    const { useAppStore } = await import('../../store/appStore')
    useAppStore.setState({
      dataMode: 'demo-open',
      openDataBuildings: [SAMPLE_BUILDING],
      openDataParcels: [],
    })
    const fetchMock = vi.fn()
    vi.stubGlobal('fetch', fetchMock)

    await ensureOpenDataLoaded()
    expect(fetchMock).not.toHaveBeenCalled()
    expect(useAppStore.getState().openDataBuildings).toHaveLength(1)
  })

  it('saves and restores open-data session snapshots across reloads', async () => {
    const { useAppStore } = await import('../../store/appStore')
    useAppStore.setState({
      dataMode: 'demo-open',
      localParcels: [],
      openDataBuildings: [],
      openDataParcels: [],
    })
    saveOpenDataSessionSnapshot({
      buildings: [SAMPLE_BUILDING],
      parcels: [SAMPLE_PARCEL],
      attribution: ['© OpenStreetMap contributors'],
      parcelSourceCovered: true,
    })
    const restored = restoreOpenDataSessionSnapshot()
    expect(restored).toBe(true)
    const state = useAppStore.getState()
    expect(state.openDataBuildings.map((b) => b.osm_id)).toContain(SAMPLE_BUILDING.osm_id)
    expect(state.openDataParcels.map((p) => p.id)).toContain(SAMPLE_PARCEL.id)
    expect(state.openDataParcelSourceCovered).toBe(true)
  })
})
