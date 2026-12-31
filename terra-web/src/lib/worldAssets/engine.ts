// World Assets Engine: federates free worldwide 3D building databases for the
// active viewport, preserves provenance/height/evidence, and feeds the shared
// mode-scoped asset registry used by every route.

import type { OpenDataStoryEvent } from '../openData/types'
import { fetchOpenData } from '../openData/engine'
import { pushOpenDataEvent } from '../openData/sessionAssets'
import { fetchWorldCatalog, fetchWorldBuildingsFromBackend } from './backend'
import { toWorldBuildingAsset } from './normalize'
import {
  BUILTIN_SOURCES,
  bboxCovers,
  bboxKey,
  isSourceUsable,
  resolveTilesets,
} from './sources'
import type {
  WorldAssetsFetchResult,
  WorldBbox,
  WorldCatalogEntry,
  WorldSourceStatus,
} from './types'

export interface WorldFetchOptions {
  /** Skip the direct Overpass query and go straight through the backend proxy. */
  preferBackend?: boolean
  onEvent?: (ev: OpenDataStoryEvent) => void
}

function makeRunId(): string {
  return `wa-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 7)}`
}

function isAbort(err: unknown): boolean {
  return (
    err instanceof Error &&
    (err.name === 'AbortError' || /aborted|cancelled/i.test(err.message))
  )
}

/** Run one federated viewport query and return normalized, provenance-rich assets. */
export async function fetchWorldAssets(
  bbox: WorldBbox,
  signal: AbortSignal,
  options: WorldFetchOptions = {},
): Promise<WorldAssetsFetchResult> {
  const startedAt = performance.now()
  const runId = makeRunId()
  let seq = 0
  const ref = bboxKey(bbox)
  const emit = (
    kind: string,
    detail: string,
    extra: { count?: number; duration_ms?: number; source?: 'open-data' | 'simulated' } = {},
  ) => {
    const ev: OpenDataStoryEvent = {
      seq: ++seq,
      t_offset_ms: Math.max(0, Math.round(performance.now() - startedAt)),
      kind,
      detail,
      ref,
      source: extra.source ?? 'open-data',
      ...(extra.count !== undefined ? { count: extra.count } : {}),
      ...(extra.duration_ms !== undefined ? { duration_ms: extra.duration_ms } : {}),
      runId,
    }
    options.onEvent?.(ev)
  }

  if (signal.aborted) throw new DOMException('Aborted', 'AbortError')

  // Backend catalog can register additional free providers without a frontend
  // redeploy. Built-in sources are the immediate fallback if it is unreachable.
  const catalogResult = await Promise.allSettled([fetchWorldCatalog(signal)])
  const catalog: WorldCatalogEntry[] =
    catalogResult[0].status === 'fulfilled' ? catalogResult[0].value : BUILTIN_SOURCES
  const active = catalog.filter((e) => e.enabledByDefault && isSourceUsable(e) && bboxCovers(e.coverage, bbox))
  const tilesets = resolveTilesets(catalog, bbox)
  const cacheStatusBySource: Record<string, string> = {}
  const statuses = new Map<string, WorldSourceStatus>()
  for (const e of catalog) {
    statuses.set(e.id, {
      id: e.id,
      displayName: e.displayName,
      status: !isSourceUsable(e) ? 'unavailable' : !bboxCovers(e.coverage, bbox) ? 'idle' : 'loading',
      count: 0,
      latencyMs: 0,
      attribution: e.attribution,
      license: e.license,
    })
  }

  emit(
    'WORLD_ASSETS_VIEWPORT',
    `World Assets querying ${active.length} source(s) covering viewport ${ref}.`,
  )

  let rawBuildings: Awaited<ReturnType<typeof fetchOpenData>>['buildings'] = []
  let openState: Awaited<ReturnType<typeof fetchOpenData>> | null = null
  let viaBackend = false
  let error: string | null = null

  const directRun = async () => {
    const t = performance.now()
    const state = await fetchOpenData(bbox, signal, options.onEvent)
    for (const [id, ev] of Object.entries(state.evidence)) {
      cacheStatusBySource[id] = ev.cacheStatus
    }
    emit(
      'WORLD_ASSETS_BUILDINGS_OBSERVED',
      `Observed ${state.buildings.length} building asset(s) from direct free sources in ${Math.round(performance.now() - t)} ms.`,
      { count: state.buildings.length, duration_ms: Math.round(performance.now() - t) },
    )
    return { state, ms: Math.round(performance.now() - t) }
  }

  const backendRun = async () => {
    const t = performance.now()
    const res = await fetchWorldBuildingsFromBackend(bbox, signal)
    cacheStatusBySource[res.sourceId] = res.cacheStatus
    emit(
      'WORLD_ASSETS_BACKEND_PROXY',
      `Backend served ${res.features.length} building asset(s) (${res.cacheStatus}) in ${Math.round(performance.now() - t)} ms.`,
      { count: res.features.length, duration_ms: Math.round(performance.now() - t) },
    )
    return { res, ms: Math.round(performance.now() - t) }
  }

  if (options.preferBackend) {
    try {
      const { res } = await backendRun()
      rawBuildings = res.features as typeof rawBuildings
      viaBackend = true
    } catch (err) {
      if (isAbort(err) || signal.aborted) throw err
      error = err instanceof Error ? err.message : 'backend proxy failed'
      const direct = await directRun()
      rawBuildings = direct.state.buildings
      openState = direct.state
      viaBackend = false
    }
  } else {
    try {
      const direct = await directRun()
      rawBuildings = direct.state.buildings
      openState = direct.state
      const st = statuses.get('overpass-buildings')
      if (st) st.count = rawBuildings.length
    } catch (err) {
      if (isAbort(err) || signal.aborted) throw err
      error = err instanceof Error ? err.message : 'direct free source failed'
      emit('WORLD_ASSETS_DIRECT_ERROR', `Direct sources failed: ${error}`)
      try {
        const { res } = await backendRun()
        rawBuildings = res.features as typeof rawBuildings
        viaBackend = true
        error = null
        const st = statuses.get(res.sourceId)
        if (st) st.count = rawBuildings.length
      } catch (backendErr) {
        if (isAbort(backendErr) || signal.aborted) throw backendErr
        error = backendErr instanceof Error ? backendErr.message : error
      }
    }
    // Direct Overpass returned nothing: let the cached backend proxy try other
    // free upstreams before giving up on this viewport.
    if (rawBuildings.length === 0 && !signal.aborted) {
      try {
        const { res } = await backendRun()
        if (res.features.length > 0) {
          rawBuildings = res.features as typeof rawBuildings
          viaBackend = true
          error = null
          const st = statuses.get(res.sourceId)
          if (st) st.count = rawBuildings.length
        }
      } catch (err) {
        if (isAbort(err) || signal.aborted) throw err
      }
    }
  }

  const buildings = rawBuildings.map(toWorldBuildingAsset)
  const attribution = [...new Set(active.map((e) => `${e.attribution} (${e.license})`))]
  for (const layer of tilesets) {
    const line = `${layer.attribution} (${layer.license})`
    if (!attribution.includes(line)) attribution.push(line)
  }
  for (const [id, st] of statuses) {
    const entry = catalog.find((e) => e.id === id)
    if (!entry || !isSourceUsable(entry) || !bboxCovers(entry.coverage, bbox)) {
      st.status = 'unavailable'
      continue
    }
    if (!entry.proxyKind && entry.kind === 'tileset') {
      st.status = 'ok'
      continue
    }
    const cacheStatus = cacheStatusBySource[id]
    st.status =
      cacheStatus === 'live' || cacheStatus === 'cached' || buildings.length > 0 ? 'ok' : 'error'
    if (id === 'overpass-buildings') st.count = buildings.length
    if (st.status === 'error' && error) st.error = error
  }

  emit(
    'WORLD_ASSETS_READY',
    `World Assets ready: ${buildings.length} building asset(s), ${tilesets.length} 3D tileset layer(s), ${attribution.length} attribution line(s).`,
    { count: buildings.length },
  )

  return {
    buildings,
    parcels: openState?.parcels ?? [],
    links: openState?.links ?? [],
    rights: openState?.rights ?? [],
    parties: openState?.parties ?? [],
    evidence: openState?.evidence ?? {},
    tilesets,
    sourceStatuses: [...statuses.values()],
    attribution,
    cacheStatusBySource,
    error,
    bbox,
    fetchedAt: new Date().toISOString(),
    viaBackend,
  }
}

/** Debounced, abortable viewport driver shared by all routes. */
export class WorldAssetsEngine {
  private timer: ReturnType<typeof setTimeout> | null = null
  private controller: AbortController | null = null
  private generation = 0
  private onResult: (result: WorldAssetsFetchResult) => void
  private debounceMs: number

  constructor(onResult: (result: WorldAssetsFetchResult) => void, debounceMs = 450) {
    this.onResult = onResult
    this.debounceMs = debounceMs
  }

  request(bbox: WorldBbox, options?: WorldFetchOptions): void {
    if (this.timer) clearTimeout(this.timer)
    if (this.controller) this.controller.abort()
    this.controller = new AbortController()
    const generation = ++this.generation
    const controller = this.controller
    this.timer = setTimeout(() => {
      this.timer = null
      if (generation !== this.generation || controller.signal.aborted) return
      fetchWorldAssets(
        bbox,
        controller.signal,
        options ?? { onEvent: pushOpenDataEvent },
      ).then(
        (result) => {
          if (generation === this.generation) this.onResult(result)
        },
        (err) => {
          if (generation !== this.generation || isAbort(err)) return
          this.onResult({
            buildings: [],
            parcels: [],
            links: [],
            rights: [],
            parties: [],
            evidence: {},
            tilesets: [],
            sourceStatuses: [],
            attribution: [],
            cacheStatusBySource: {},
            error: err instanceof Error ? err.message : 'world assets fetch failed',
            bbox,
            fetchedAt: new Date().toISOString(),
            viaBackend: false,
          })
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
