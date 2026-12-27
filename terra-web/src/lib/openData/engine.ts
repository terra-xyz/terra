// Open Data engine: source router + fetch orchestration for demo-open mode.
// Read-only; no backend writes, no chain transactions.

import type { BboxQuery, OffChainParcel, OsmBuildingFootprint } from '../api'
import type {
  IllustrativeParty,
  IllustrativeRight,
  ObservedBuilding,
  ObservedParcel,
  OpenDataEngineState,
  OpenDataSource,
  OpenDataSourceEvidence,
  CacheStatus,
} from './types'
import { ignCadastre } from './sources/ignCadastre'
import { overpassBuildings } from './sources/overpassBuildings'
import { attributionLine, evidenceForSource } from './provenance'
import { linkBuildingsToParcels } from './spatialJoin'

const SOURCES: OpenDataSource[] = [ignCadastre, overpassBuildings]

/** Select sources that cover the bbox, prioritising the most specific. */
function selectSources(bbox: BboxQuery): OpenDataSource[] {
  const specific = SOURCES.filter((s) => s.covers(bbox))
  return specific.length ? specific : SOURCES.filter(() => !ignCadastre.covers(bbox))
}

function toObservedParcel(
  p: OffChainParcel,
  source: string,
  evidence: OpenDataSourceEvidence,
): ObservedParcel {
  return {
    ...p,
    __evidence: evidence,
    __source: source,
    __geometryOrigin: 'external-observation',
    __verificationState: evidence.verificationState,
    __illustrative: false,
  } as ObservedParcel
}

function toObservedBuilding(
  b: OsmBuildingFootprint,
  source: string,
  evidence: OpenDataSourceEvidence,
): ObservedBuilding {
  return {
    ...b,
    __evidence: evidence,
    __source: source,
    __geometryOrigin: 'external-observation',
    __verificationState: evidence.verificationState,
    __illustrative: false,
  } as ObservedBuilding
}

/** Deterministic illustrative synthetic party/right for a demo parcel (never real). */
function illustrativeForParcel(parcelId: string): {
  party: IllustrativeParty
  right: IllustrativeRight
} {
  const seed = parcelId.slice(-8)
  const party: IllustrativeParty = {
    id: `demo-party:${seed}`,
    name: `Illustrative Party ${seed}`,
    role: 'owner',
    illustrative: true,
    simulationLabel: 'SIMULATION — illustrative only, not real ownership',
  }
  const right: IllustrativeRight = {
    id: `demo-right:${seed}`,
    parcelId,
    type: 'ownership',
    partyId: party.id,
    shareBps: 10000,
    illustrative: true,
    simulationLabel: 'SIMULATION — illustrative only, not a real legal right',
  }
  return { party, right }
}

/** Engine entry point: fetch parcels + buildings for a viewport, join, build state. */
export async function fetchOpenData(
  bbox: BboxQuery,
  signal: AbortSignal,
): Promise<OpenDataEngineState> {
  const sources = selectSources(bbox)
  const parcels: ObservedParcel[] = []
  const buildings: ObservedBuilding[] = []
  const evidence: Record<string, OpenDataSourceEvidence> = {}
  const attributionLines: string[] = []
  const cacheStatusBySource: Record<string, string> = {}
  let error: string | null = null

  // Parcels: only from sources that declare fetchParcels and cover the bbox.
  const parcelSources = sources.filter((s) => s.fetchParcels && s.covers(bbox))
  if (parcelSources.length) {
    try {
      const res = await parcelSources[0].fetchParcels!(bbox, signal)
      evidence[res.sourceId] = evidenceForSource({
        sourceId: res.sourceId,
        sourceRecordId: 'collection',
        sourceUrl: res.sourceId,
        license: res.license,
        cacheStatus: res.cacheStatus,
        rawPayloadSha256: res.rawPayloadSha256,
      })
      attributionLines.push(attributionLine(evidence[res.sourceId]))
      cacheStatusBySource[res.sourceId] = res.cacheStatus
      for (const p of res.features) {
        parcels.push(toObservedParcel(p, res.sourceId, evidence[res.sourceId]))
      }
    } catch (err) {
      error = err instanceof Error ? err.message : 'parcel source failed'
    }
  }

  // Buildings: from sources that declare fetchBuildings.
  const buildingSources = sources.filter((s) => s.fetchBuildings && s.covers(bbox))
  if (buildingSources.length) {
    try {
      const res = await buildingSources[0].fetchBuildings!(bbox, signal)
      evidence[res.sourceId] = evidenceForSource({
        sourceId: res.sourceId,
        sourceRecordId: 'collection',
        sourceUrl: res.sourceId,
        license: res.license,
        cacheStatus: res.cacheStatus,
        rawPayloadSha256: res.rawPayloadSha256,
      })
      attributionLines.push(attributionLine(evidence[res.sourceId]))
      cacheStatusBySource[res.sourceId] = res.cacheStatus
      for (const b of res.features) {
        buildings.push(toObservedBuilding(b, res.sourceId, evidence[res.sourceId]))
      }
    } catch (err) {
      if (!error) error = err instanceof Error ? err.message : 'building source failed'
    }
  }

  const links = linkBuildingsToParcels(buildings, parcels)

  // Deterministic illustrative rights/parties for demo parcels only (clearly labelled).
  const rights: IllustrativeRight[] = []
  const parties: IllustrativeParty[] = []
  const seenParty = new Set<string>()
  for (const p of parcels) {
    const { party, right } = illustrativeForParcel(p.id)
    rights.push(right)
    if (!seenParty.has(party.id)) {
      seenParty.add(party.id)
      parties.push(party)
    }
  }

  return {
    parcels,
    buildings,
    links,
    rights,
    parties,
    evidence,
    attributionLines: [...new Set(attributionLines)],
    loading: false,
    error,
    cacheStatusBySource: cacheStatusBySource as Record<string, CacheStatus>,
  }
}

/** Debounced fetch wrapper for viewport-driven queries. */
export class OpenDataFetcher {
  private timer: ReturnType<typeof setTimeout> | null = null
  private controller: AbortController | null = null

  constructor(
    onResult: (state: OpenDataEngineState) => void,
    debounceMs = 550,
  ) {
    this.onResult = onResult
    this.debounceMs = debounceMs
  }
  private onResult!: (state: OpenDataEngineState) => void
  private debounceMs!: number

  request(bbox: BboxQuery): void {
    if (this.timer) clearTimeout(this.timer)
    if (this.controller) this.controller.abort()
    this.controller = new AbortController()
      this.timer = setTimeout(() => {
        this.timer = null
        fetchOpenData(bbox, this.controller!.signal).then(
          (s) => {
            this.onResult(s)
          },
          (err) => {
            const state: OpenDataEngineState = {
              parcels: [],
              buildings: [],
              links: [],
              rights: [],
              parties: [],
              evidence: {},
              attributionLines: [],
              loading: false,
              error: err instanceof Error ? err.message : 'open data fetch failed',
              cacheStatusBySource: {},
            }
            this.onResult(state)
            return state
          },
        )
      }, this.debounceMs)
  }

  cancel(): void {
    if (this.timer) clearTimeout(this.timer)
    if (this.controller) this.controller.abort()
  }
}

export { SOURCES }
