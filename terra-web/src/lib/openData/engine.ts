// Open Data engine: source router + fetch orchestration for demo-open mode.
// Read-only; no backend writes, no chain transactions.

import type { BboxQuery, OffChainParcel, OsmBuildingFootprint } from '../api'
import type {
  HeightProvenance,
  IllustrativeParty,
  IllustrativeRight,
  ObservedBuilding,
  ObservedParcel,
  OpenDataEngineState,
  OpenDataFeatureMeta,
  OpenDataSource,
  OpenDataSourceEvidence,
  OpenDataSourceResult,
  OpenDataStoryEvent,
  CacheStatus,
} from './types'
import { ignCadastre } from './sources/ignCadastre'
import { overpassBuildings } from './sources/overpassBuildings'
import {
  attributionLine,
  buildFeatureMeta,
  collectionEvidence,
  evidenceForSource,
} from './provenance'
import { linkBuildingsToParcels } from './spatialJoin'
import { loadBundledSnapshot } from './snapshot'
import { YAOUNDE_BUILDINGS, YAOUNDE_BUILDINGS_ATTRIBUTION } from '../yaoundeBuildings'

const SOURCES: OpenDataSource[] = [ignCadastre, overpassBuildings]

type OpenDataEventHandler = (ev: OpenDataStoryEvent) => void

/** Bounding box of the bundled Yaoundé (Soa) illustrative fallback sample. */
const YAOUNDE_PILOT_BBOX: BboxQuery = {
  minx: 11.48,
  miny: 3.83,
  maxx: 11.52,
  maxy: 3.86,
}

function bboxIntersects(a: BboxQuery, b: BboxQuery): boolean {
  return a.maxx >= b.minx && a.minx <= b.maxx && a.maxy >= b.miny && a.miny <= b.maxy
}

function isAbortError(err: unknown): boolean {
  return (
    err instanceof Error &&
    (err.name === 'AbortError' || /aborted|cancelled/i.test(err.message))
  )
}

/** Select sources that cover the bbox, prioritising the most specific. */
function selectSources(bbox: BboxQuery): OpenDataSource[] {
  const specific = SOURCES.filter((s) => s.covers(bbox))
  return specific.length ? specific : SOURCES.filter(() => !ignCadastre.covers(bbox))
}

function recordKey(id: string | number): string {
  return String(id)
}

function evidenceForFeature(
  res: OpenDataSourceResult<unknown>,
  meta: OpenDataFeatureMeta | undefined,
  fallbackRecordId: string,
): OpenDataSourceEvidence {
  return evidenceForSource({
    sourceId: res.sourceId,
    sourceRecordId: meta?.recordId ?? fallbackRecordId,
    sourceUrl: res.sourceUrl ?? res.sourceId,
    license: res.license,
    attribution: res.attribution,
    cacheStatus: res.cacheStatus,
    rawPayloadSha256: res.rawPayloadSha256,
    featurePayloadSha256: meta?.featurePayloadSha256,
    attributes: meta?.attributes,
    retrievedAt: res.retrievedAt,
    adapterVersion: res.adapterVersion,
    illustrative: meta?.illustrative ?? false,
  })
}

function toObservedParcel(
  p: OffChainParcel,
  res: OpenDataSourceResult<unknown>,
): ObservedParcel {
  const meta = res.featureMeta?.[recordKey(p.id)]
  const evidence = evidenceForFeature(res, meta, p.id)
  return {
    ...p,
    __evidence: evidence,
    __source: res.sourceId,
    __geometryOrigin: 'external-observation',
    __verificationState: evidence.verificationState,
    __illustrative: evidence.illustrative,
    __attributes: evidence.attributes,
  } as ObservedParcel
}

function derivedHeightProvenance(
  heightM: number | null | undefined,
  levels: number | null | undefined,
): HeightProvenance {
  if (typeof heightM === 'number' && heightM > 0) return 'mapped'
  if (typeof levels === 'number' && levels > 0) return 'levels'
  return 'estimated'
}

function toObservedBuilding(
  b: OsmBuildingFootprint,
  res: OpenDataSourceResult<unknown>,
): ObservedBuilding {
  const meta = res.featureMeta?.[recordKey(b.osm_id)]
  const evidence = evidenceForFeature(res, meta, `osm:way/${b.osm_id}`)
  return {
    ...b,
    __evidence: evidence,
    __source: res.sourceId,
    __geometryOrigin: 'external-observation',
    __verificationState: evidence.verificationState,
    __illustrative: evidence.illustrative,
    __heightProvenance:
      meta?.heightProvenance ?? derivedHeightProvenance(b.height_m, b.levels),
    __attributes: evidence.attributes,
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

async function yaoundeFallbackResult(): Promise<OpenDataSourceResult<OsmBuildingFootprint>> {
  const now = new Date().toISOString()
  const metaEntries = YAOUNDE_BUILDINGS.map((b) => ({
    key: recordKey(b.osm_id),
    recordId: `yaounde-sample:${b.osm_id}`,
    payload: b,
    attributes: {
      building: b.building ?? 'yes',
      ...(b.name ? { name: b.name } : {}),
      ...(b.height_m != null ? { height_m: String(b.height_m) } : {}),
      ...(b.levels != null ? { levels: String(b.levels) } : {}),
      ...(b.roof_shape ? { roof_shape: b.roof_shape } : {}),
      ...(b.material ? { material: b.material } : {}),
    },
    heightProvenance: 'estimated' as HeightProvenance,
    illustrative: true,
  }))
  return {
    features: YAOUNDE_BUILDINGS,
    retrievedAt: now,
    sourceId: 'yaounde-sample',
    sourceUrl: 'https://www.openstreetmap.org/copyright',
    license: 'OpenStreetMap (ODbL) © OpenStreetMap contributors — illustrative sample',
    attribution: YAOUNDE_BUILDINGS_ATTRIBUTION,
    cacheStatus: 'bundled-fallback',
    adapterVersion: 'yaounde-sample-v1',
    featureMeta: await buildFeatureMeta(metaEntries),
  }
}

function makeRunId(): string {
  return `od-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 7)}`
}

/** Engine entry point: fetch parcels + buildings for a viewport, join, build state. */
export async function fetchOpenData(
  bbox: BboxQuery,
  signal: AbortSignal,
  onEvent?: OpenDataEventHandler,
): Promise<OpenDataEngineState> {
  const runId = makeRunId()
  const startedAt = performance.now()
  const events: OpenDataStoryEvent[] = []
  let seq = 0
  const ref = `${bbox.minx.toFixed(4)},${bbox.miny.toFixed(4)},${bbox.maxx.toFixed(4)},${bbox.maxy.toFixed(4)}`

  const emit = (
    kind: string,
    detail: string,
    opts: {
      source?: 'open-data' | 'simulated'
      duration_ms?: number
      count?: number
      eventRef?: string
    } = {},
  ) => {
    const ev: OpenDataStoryEvent = {
      seq: ++seq,
      t_offset_ms: Math.max(0, Math.round(performance.now() - startedAt)),
      kind,
      detail,
      ref: opts.eventRef ?? ref,
      source: opts.source ?? 'open-data',
      ...(opts.duration_ms !== undefined ? { duration_ms: opts.duration_ms } : {}),
      ...(opts.count !== undefined ? { count: opts.count } : {}),
      runId,
    }
    events.push(ev)
    onEvent?.(ev)
  }

  if (signal.aborted) throw new DOMException('Aborted', 'AbortError')

  const sources = selectSources(bbox)
  const parcels: ObservedParcel[] = []
  const buildings: ObservedBuilding[] = []
  const evidence: Record<string, OpenDataSourceEvidence> = {}
  const attributionLines: string[] = []
  const cacheStatusBySource: Record<string, CacheStatus> = {}
  let error: string | null = null

  const parcelSources = sources.filter((s) => s.fetchParcels && s.covers(bbox))
  const parcelSourceCovered = parcelSources.length > 0

  if (parcelSources.length) {
    emit(
      'OPEN_DATA_QUERY_REQUESTED',
      `Requested parcel observation from ${parcelSources
        .map((s) => s.displayName)
        .join(', ')}.`,
    )
  } else {
    emit(
      'OPEN_DATA_NO_PARCEL_SOURCE',
      'No official parcel source covers the current viewport. Buildings may still be observed; drawn parcels are illustrative only.',
    )
  }

  if (parcelSources.length) {
    const source = parcelSources[0]
    const start = performance.now()
    let liveError: unknown = null
    let res: OpenDataSourceResult<OffChainParcel> | null = null
    try {
      res = await source.fetchParcels!(bbox, signal)
    } catch (err) {
      if (isAbortError(err) || signal.aborted) throw err
      liveError = err
    }

    if (!res || res.features.length === 0) {
      if (!signal.aborted) {
        try {
          const snap = await loadBundledSnapshot<OffChainParcel>(
            source.id,
            'parcels',
            bbox,
            signal,
          )
          if (snap) {
            res = snap.result
            const ms = Math.round(performance.now() - start)
            emit(
              'OPEN_DATA_SNAPSHOT_FALLBACK',
              `Bundled snapshot fallback (${snap.meta.manifestArtifactId}, SHA-256 verified) supplied ${snap.result.features.length} parcel features after live source failure/empty result.`,
              { duration_ms: ms, count: snap.result.features.length },
            )
          }
        } catch (snapErr) {
          if (isAbortError(snapErr) || signal.aborted) throw snapErr
          const msg = snapErr instanceof Error ? snapErr.message : 'snapshot verification failed'
          emit(
            'OPEN_DATA_SOURCE_ERROR',
            `Bundled parcel snapshot failed verification: ${msg}`,
            { duration_ms: Math.round(performance.now() - start) },
          )
          if (!liveError) error = msg
          else if (error === null) error = msg
        }
      }
    }

    if (res) {
      const ms = Math.round(performance.now() - start)
      const collection = collectionEvidence(res)
      evidence[res.sourceId] = collection
      attributionLines.push(attributionLine(collection))
      cacheStatusBySource[res.sourceId] = res.cacheStatus
      if (!res.snapshot) {
        if (res.negativeCacheHit) {
          emit(
            'OPEN_DATA_NEGATIVE_CACHE',
            `Cached empty parcel result for ${res.sourceId} (negative cache).`,
            { duration_ms: ms, count: 0 },
          )
        } else if (res.cacheStatus === 'cached') {
          emit(
            'OPEN_DATA_CACHE_SERVED',
            `Served ${res.features.length} cached parcel features from ${res.sourceId}${res.staleWhileRevalidate ? ' (stale-while-revalidate refresh in background)' : ''} in ${ms} ms.`,
            { duration_ms: ms, count: res.features.length },
          )
        } else {
          emit(
            'OPEN_DATA_PARCELS_OBSERVED',
            `Observed ${res.features.length} parcel features from ${res.sourceId} in ${ms} ms.`,
            { duration_ms: ms, count: res.features.length },
          )
        }
      }
      for (const p of res.features) parcels.push(toObservedParcel(p, res))
      if (res.features.length === 0 && !res.snapshot && res.negativeCacheHit) {
        // Empty cached result is an honest observation of no features.
      }
    } else if (liveError) {
      const ms = Math.round(performance.now() - start)
      const msg = liveError instanceof Error ? liveError.message : 'parcel source failed'
      error = msg
      emit(
        'OPEN_DATA_SOURCE_ERROR',
        `${source.id} parcel query failed after ${ms} ms: ${msg}`,
        { duration_ms: ms },
      )
    }
  }

  const buildingSources = sources.filter((s) => s.fetchBuildings && s.covers(bbox))
  if (buildingSources.length) {
    emit(
      'OPEN_DATA_QUERY_REQUESTED',
      `Requested building observation from ${buildingSources
        .map((s) => s.displayName)
        .join(', ')}.`,
    )
    const source = buildingSources[0]
    const start = performance.now()
    let liveError: unknown = null
    let res: OpenDataSourceResult<OsmBuildingFootprint> | null = null
    try {
      res = await source.fetchBuildings!(bbox, signal)
    } catch (err) {
      if (isAbortError(err) || signal.aborted) throw err
      liveError = err
    }

    if (!res || res.features.length === 0) {
      if (!signal.aborted) {
        try {
          const snap = await loadBundledSnapshot<OsmBuildingFootprint>(
            source.id,
            'buildings',
            bbox,
            signal,
          )
          if (snap) {
            res = snap.result
            const ms = Math.round(performance.now() - start)
            emit(
              'OPEN_DATA_SNAPSHOT_FALLBACK',
              `Bundled snapshot fallback (${snap.meta.manifestArtifactId}, SHA-256 verified) supplied ${snap.result.features.length} building features.`,
              { duration_ms: ms, count: snap.result.features.length },
            )
          }
        } catch (snapErr) {
          if (isAbortError(snapErr) || signal.aborted) throw snapErr
          const msg = snapErr instanceof Error ? snapErr.message : 'snapshot verification failed'
          emit(
            'OPEN_DATA_SOURCE_ERROR',
            `Bundled building snapshot failed verification: ${msg}`,
            { duration_ms: Math.round(performance.now() - start) },
          )
          if (!error) error = msg
        }
      }
    }

    if ((!res || res.features.length === 0) && bboxIntersects(bbox, YAOUNDE_PILOT_BBOX)) {
      const fallback = await yaoundeFallbackResult()
      res = fallback
      const ms = Math.round(performance.now() - start)
      emit(
        'OPEN_DATA_YAOUNDE_FALLBACK',
        `Static Yaoundé building sample used as an honestly labelled fallback (${fallback.features.length} footprints, illustrative sample — not cadastral).`,
        { duration_ms: ms, count: fallback.features.length },
      )
    }

    if (res) {
      const ms = Math.round(performance.now() - start)
      if (res.sourceId === 'yaounde-sample') {
        const collection = collectionEvidence(res)
        evidence[res.sourceId] = collection
        attributionLines.push(attributionLine(collection))
        cacheStatusBySource[res.sourceId] = res.cacheStatus
        for (const b of res.features) buildings.push(toObservedBuilding(b, res))
      } else {
        const collection = collectionEvidence(res)
        evidence[res.sourceId] = collection
        attributionLines.push(attributionLine(collection))
        cacheStatusBySource[res.sourceId] = res.cacheStatus
        if (!res.snapshot) {
          if (res.negativeCacheHit) {
            emit(
              'OPEN_DATA_NEGATIVE_CACHE',
              `Cached empty building result for ${res.sourceId} (negative cache).`,
              { duration_ms: ms, count: 0 },
            )
          } else if (res.cacheStatus === 'cached') {
            emit(
              'OPEN_DATA_CACHE_SERVED',
              `Served ${res.features.length} cached building footprints from ${res.sourceId}${res.staleWhileRevalidate ? ' (stale-while-revalidate refresh in background)' : ''} in ${ms} ms.`,
              { duration_ms: ms, count: res.features.length },
            )
          } else {
            emit(
              'OPEN_DATA_BUILDINGS_OBSERVED',
              `Observed ${res.features.length} building footprints from ${res.sourceId} in ${ms} ms.`,
              { duration_ms: ms, count: res.features.length },
            )
          }
        }
        for (const b of res.features) buildings.push(toObservedBuilding(b, res))
      }
    } else if (liveError) {
      const ms = Math.round(performance.now() - start)
      const msg = liveError instanceof Error ? liveError.message : 'building source failed'
      if (!error) error = msg
      emit(
        'OPEN_DATA_SOURCE_ERROR',
        `${source.id} building query failed after ${ms} ms: ${msg}`,
        { duration_ms: ms },
      )
    }
  } else {
    emit('OPEN_DATA_NO_PARCEL_SOURCE', 'No building source covers the current viewport.')
  }

  const joinStart = performance.now()
  const links = linkBuildingsToParcels(buildings, parcels)
  const joinMs = Math.round(performance.now() - joinStart)
  const ambiguous = links.filter((l) => l.confidence === 'ambiguous').length
  const unassigned = links.filter((l) => l.confidence === 'unassigned').length
  const linked = links.filter((l) => l.confidence === 'high').length
  const parcelsWithBuildings = new Set(
    links.filter((l) => l.confidence === 'high').map((l) => l.parcelId),
  ).size
  emit(
    'OPEN_DATA_SPATIAL_JOIN',
    `Associated ${linked} building(s) with ${parcelsWithBuildings} parcel(s) using client-side spatial join; ${ambiguous} ambiguous, ${unassigned} unassigned.`,
    { duration_ms: joinMs, count: links.length },
  )

  // Deterministic illustrative rights/parties for observed parcels only (clearly labelled).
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
  if (rights.length) {
    emit(
      'OPEN_DATA_ILLUSTRATIVE_RIGHTS',
      `SIMULATION: ${rights.length} illustrative right(s) added for demonstration only — not real ownership or legal rights.`,
      { source: 'simulated', count: rights.length },
    )
  }
  if (parties.length) {
    emit(
      'OPEN_DATA_ILLUSTRATIVE_PARTIES',
      `SIMULATION: ${parties.length} illustrative party/parties added for demonstration only.`,
      { source: 'simulated', count: parties.length },
    )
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
    cacheStatusBySource,
    parcelSourceCovered,
    events,
  }
}

function emptyState(error: string): OpenDataEngineState {
  return {
    parcels: [],
    buildings: [],
    links: [],
    rights: [],
    parties: [],
    evidence: {},
    attributionLines: [],
    loading: false,
    error,
    cacheStatusBySource: {},
    parcelSourceCovered: false,
    events: [],
  }
}

/** Debounced fetch wrapper for viewport-driven queries. */
export class OpenDataFetcher {
  private timer: ReturnType<typeof setTimeout> | null = null
  private controller: AbortController | null = null
  private generation = 0

  constructor(
    onResult: (state: OpenDataEngineState) => void,
    onEvent: OpenDataEventHandler,
    debounceMs = 550,
  ) {
    this.onResult = onResult
    this.onEvent = onEvent
    this.debounceMs = debounceMs
  }
  private onResult!: (state: OpenDataEngineState) => void
  private onEvent!: OpenDataEventHandler
  private debounceMs!: number

  request(bbox: BboxQuery): void {
    if (this.timer) clearTimeout(this.timer)
    if (this.controller) this.controller.abort()
    this.controller = new AbortController()
    const generation = ++this.generation
    const controller = this.controller
    this.timer = setTimeout(() => {
      this.timer = null
      if (generation !== this.generation || controller.signal.aborted) return
      const emitEvent = (ev: OpenDataStoryEvent) => {
        if (generation === this.generation) this.onEvent(ev)
      }
      fetchOpenData(bbox, controller.signal, emitEvent).then(
        (s) => {
          if (generation === this.generation) this.onResult(s)
        },
        (err) => {
          if (generation !== this.generation) return
          if (isAbortError(err)) return
          this.onResult(emptyState(err instanceof Error ? err.message : 'open data fetch failed'))
        },
      )
    }, this.debounceMs)
  }

  cancel(): void {
    this.generation += 1
    if (this.timer) {
      clearTimeout(this.timer)
      this.timer = null
    }
    if (this.controller) {
      this.controller.abort()
      this.controller = null
    }
  }
}

export { SOURCES }
