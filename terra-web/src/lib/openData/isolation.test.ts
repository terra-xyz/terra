import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { activityPollingEnabled, useActivityStore } from '../activityStore'
import { buildIllustrativeParcel } from './localIllustrative'

// Minimal localStorage so zustand persist works in the Node test environment.
function installLocalStorage(): void {
  const data = new Map<string, string>()
  const storage = {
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
  vi.stubGlobal('localStorage', storage)
}

describe('demo-open read-only isolation', () => {
  beforeEach(() => {
    installLocalStorage()
  })

  afterEach(() => {
    vi.unstubAllGlobals()
    vi.restoreAllMocks()
  })

  it('only polls the activity API in live mode', () => {
    expect(activityPollingEnabled('live')).toBe(true)
    expect(activityPollingEnabled('demo')).toBe(false)
    expect(activityPollingEnabled('demo-open')).toBe(false)
    expect(activityPollingEnabled('unknown')).toBe(false)
  })

  it('never calls the backend when switching to demo-open or refreshing its data/stats', async () => {
    const { useAppStore } = await import('../../store/appStore')
    useAppStore.setState({
      dataMode: 'live',
      offChainParcels: [],
      localParcels: [],
      openDataParcels: [],
      openDataBuildings: [],
      openDataEvents: [],
      geoStats: null,
      fusionStats: null,
      selectedOffChain: null,
    })
    const fetchMock = vi.fn()
    vi.stubGlobal('fetch', fetchMock)

    useAppStore.getState().setDataMode('demo-open')
    await useAppStore.getState().refreshOffChain()
    await useAppStore.getState().loadStats()
    await Promise.resolve()

    expect(fetchMock).not.toHaveBeenCalled()
    const state = useAppStore.getState()
    expect(state.dataMode).toBe('demo-open')
    expect(state.offChainParcels).toEqual([])
    expect(state.geoStats).toBeNull()
    expect(state.fusionStats).toBeNull()
  })

  it('merges locally drawn illustrative parcels into openDataParcels in demo-open', async () => {
    const { useAppStore } = await import('../../store/appStore')
    useAppStore.setState({
      dataMode: 'demo-open',
      localParcels: [],
      openDataParcels: [],
      offChainParcels: [],
    })
    const illustrative = await buildIllustrativeParcel(
      [
        { lon: 2.35, lat: 48.85 },
        { lon: 2.351, lat: 48.85 },
        { lon: 2.351, lat: 48.851 },
      ],
      'Local drawing',
    )
    useAppStore.getState().addLocalParcel(illustrative)
    const state = useAppStore.getState()
    expect(state.localParcels).toHaveLength(1)
    expect(state.openDataParcels.map((p) => p.id)).toContain(illustrative.id)
    expect(state.offChainParcels).toEqual([])
    expect(state.openDataParcels[0].holder).toBe('illustrative:local')
  })

  it('keeps open-data activity items source-labelled and separate from live API rows', () => {
    useActivityStore.setState({ items: [] })
    const store = useActivityStore.getState()
    store.push({
      id: 'od-1:1',
      at: 2,
      kind: 'OPEN_DATA_PARCELS_OBSERVED',
      summary: 'Observed parcels',
      source: 'open-data',
    })
    store.push({
      id: 'od-1:2',
      at: 1,
      kind: 'OPEN_DATA_ILLUSTRATIVE_RIGHTS',
      summary: 'Illustrative rights',
      source: 'open-data-sim',
    })
    const items = useActivityStore.getState().items
    expect(items).toHaveLength(2)
    expect(items.map((i) => i.source)).toEqual(['open-data-sim', 'open-data'])
  })
})
