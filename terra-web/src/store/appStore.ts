import { create } from 'zustand'
import { persist } from 'zustand/middleware'
import { api, type OffChainParcel, type GeoStats, type FusionStats, type OsmBuildingFootprint } from '../lib/api'
import { DEMO_PARCELS, DEMO_GEO_STATS, DEMO_FUSION_STATS } from '../lib/demoData'
import { DEFAULT_DATA_MODE, mergeParcels, parcelsForMode, type DataMode } from '../lib/dataMode'
import { bytesToHex } from '../lib/codec'
import type { ParcelAccount, RightsAccount } from '../lib/program'
import type { OpenDataSourceEvidence, IllustrativeRight, IllustrativeParty, BuildingParcelLink, OpenDataStoryEvent } from '../lib/openData/types'

export interface OnChainParcelItem {
  address: string
  id: string // hex of the 32-byte parcel id
  account: ParcelAccount
  holder: string // base58 wallet (or identity) from the canonical ownership Rights PDA
}

interface AppState {
  // On-chain parcels (decoded from program accounts via the Anchor client).
  parcels: OnChainParcelItem[]
  loadingParcels: boolean
  parcelsError: string | null
  refreshParcels: () => Promise<void>

  // Off-chain parcels from PostGIS (carry real geometry).
  offChainParcels: OffChainParcel[]
  loadingOffChain: boolean
  offChainError: string | null
  refreshOffChain: () => Promise<void>

  // Explicit data source mode: live API records or bundled demo records.
  // There is no silent fallback — the user chooses in the header.
  dataMode: DataMode
  setDataMode: (mode: DataMode) => void

  // localParcels are demo registrations made without a wallet/API (persisted
  // in localStorage so they survive a refresh; shown in demo mode only).
  localParcels: OffChainParcel[]
  addLocalParcel: (p: OffChainParcel) => void

  geoStats: GeoStats | null
  fusionStats: FusionStats | null
  loadStats: () => Promise<void>

  selectedParcel: OnChainParcelItem | null
  selectParcel: (p: OnChainParcelItem | null) => void

  // Off-chain-only selection (demo/local/DB parcels with no on-chain match).
  selectedOffChain: OffChainParcel | null
  selectOffChain: (p: OffChainParcel | null) => void

      lastSignature: string | null
      setLastSignature: (sig: string | null) => void

      // Open Data Demo (demo-open): read-only external geospatial data.
      // Never written to the API, mirror, database or chain.
      openDataParcels: OffChainParcel[]
      openDataBuildings: OsmBuildingFootprint[]
      openDataLinks: BuildingParcelLink[]
      openDataRights: IllustrativeRight[]
      openDataParties: IllustrativeParty[]
      openDataEvidence: Record<string, OpenDataSourceEvidence>
      openDataAttribution: string[]
      openDataLoading: boolean
      openDataError: string | null
      openDataParcelSourceCovered: boolean
      openDataEvents: OpenDataStoryEvent[]
      addOpenDataEvent: (ev: OpenDataStoryEvent) => void
      setOpenData: (state: Partial<AppState>) => void
}

export const useAppStore = create<AppState>()(
  persist(
    (set, get) => ({
      parcels: [],
      loadingParcels: false,
      parcelsError: null,
      refreshParcels: async () => {
        // Demo-open is strictly read-only: never query chain accounts.
        if (get().dataMode === 'demo-open') {
          set({ parcels: [], loadingParcels: false, parcelsError: null })
          return
        }
        set({ loadingParcels: true, parcelsError: null })
        try {
          // Dynamic import keeps the Anchor client out of the initial bundle and
          // avoids a hard crash when the wallet is not yet connected.
          const { getProgram } = await import('../lib/program')
          const program = getProgram() as unknown as {
            account: {
              parcel: { all(): Promise<{ publicKey: { toBase58(): string }; account: ParcelAccount }[]> }
              rights: { all(): Promise<{ account: RightsAccount }[]> }
            }
          }
          const [accounts, rights] = await Promise.all([
            program.account.parcel.all(),
            program.account.rights.all(),
          ])
          // Ownership is the Rights PDA with rightsKind === 0 (OWNERSHIP); it is
          // the single source of truth for who holds a parcel.
          const holders = new Map<string, string>()
          for (const r of rights) {
            if (r.account.rightsKind === 0) {
              holders.set(r.account.parcel.toBase58(), r.account.holder.toBase58())
            }
          }
          const items: OnChainParcelItem[] = accounts.map((a) => ({
            address: a.publicKey.toBase58(),
            id: bytesToHex(a.account.id),
            account: a.account,
            holder: holders.get(a.publicKey.toBase58()) ?? '',
          }))
          set({ parcels: items, loadingParcels: false })
        } catch (err) {
          set({
            loadingParcels: false,
            parcelsError: err instanceof Error ? err.message : 'Failed to load on-chain parcels',
          })
        }
      },

      dataMode: DEFAULT_DATA_MODE,
      setDataMode: (mode) => {
        if (get().dataMode === mode) return
        set({
          dataMode: mode,
          offChainParcels: mode === 'live' ? [] : get().offChainParcels,
          offChainError: null,
          selectedOffChain: null,
          ...(mode === 'demo-open'
            ? { openDataParcels: mergeParcels(get().localParcels, get().openDataParcels) }
            : {}),
        })
        void get().refreshOffChain()
        void get().loadStats()
      },

      offChainParcels: [],
      loadingOffChain: false,
      offChainError: null,
      refreshOffChain: async () => {
        const mode = get().dataMode
        const locals = get().localParcels
        set({ loadingOffChain: true, offChainError: null })
        if (mode === 'demo-open') {
          // Open data is fetched via refreshOpenData, not the off-chain API.
          set({ offChainParcels: [], loadingOffChain: false })
          return
        }
        if (mode === 'demo') {
          set({
            offChainParcels: parcelsForMode(mode, locals, [], DEMO_PARCELS),
            loadingOffChain: false,
          })
          return
        }
        try {
          const list = await api.listParcels()
          if (get().dataMode !== mode) return
          set({
            offChainParcels: parcelsForMode(mode, locals, list, DEMO_PARCELS),
            loadingOffChain: false,
          })
        } catch (err) {
          if (get().dataMode !== mode) return
          set({
            offChainParcels: [],
            loadingOffChain: false,
            offChainError: err instanceof Error ? err.message : 'Failed to load off-chain parcels',
          })
        }
      },

      localParcels: [],
      addLocalParcel: (p) => {
        const locals = [p, ...get().localParcels.filter((x) => x.id !== p.id)]
        const mode = get().dataMode
        set({
          localParcels: locals,
          ...(mode === 'demo'
            ? { offChainParcels: mergeParcels(locals, get().offChainParcels.filter((x) => x.id !== p.id)) }
            : {}),
          ...(mode === 'demo-open'
            ? { openDataParcels: mergeParcels(locals, get().openDataParcels.filter((x) => x.id !== p.id)) }
            : {}),
        })
      },

      geoStats: null,
      fusionStats: null,
      loadStats: async () => {
        const mode = get().dataMode
        if (mode === 'demo') {
          set({ geoStats: DEMO_GEO_STATS, fusionStats: DEMO_FUSION_STATS })
          return
        }
        if (mode === 'demo-open') {
          // Open-data demo is read-only: never call live stats endpoints.
          set({ geoStats: null, fusionStats: null })
          return
        }
        const [geoStats, fusionStats] = await Promise.allSettled([api.geoStats(), api.fusionStats()])
        if (get().dataMode !== mode) return
        set({
          geoStats: geoStats.status === 'fulfilled' ? geoStats.value : null,
          fusionStats: fusionStats.status === 'fulfilled' ? fusionStats.value : null,
        })
      },

      selectedParcel: null,
      selectParcel: (p) => set({ selectedParcel: p, ...(p ? { selectedOffChain: null } : {}) }),

      selectedOffChain: null,
      selectOffChain: (p) => set({ selectedOffChain: p, ...(p ? { selectedParcel: null } : {}) }),

      lastSignature: null,
      setLastSignature: (sig) => set({ lastSignature: sig }),

      openDataParcels: [],
      openDataBuildings: [],
      openDataLinks: [],
      openDataRights: [],
      openDataParties: [],
      openDataEvidence: {},
      openDataAttribution: [],
      openDataLoading: false,
      openDataError: null,
      openDataParcelSourceCovered: false,
      openDataEvents: [],
      addOpenDataEvent: (ev: OpenDataStoryEvent) =>
        set((s) => ({ openDataEvents: [ev, ...s.openDataEvents].slice(0, 100) })),
      setOpenData: (state) => set(state as Partial<AppState>),
    }),
    {
      name: 'terra.demo',
      // Persist the user's chosen data mode and local demo parcels only.
      partialize: (s) => ({ localParcels: s.localParcels, dataMode: s.dataMode }),
    },
  ),
)
