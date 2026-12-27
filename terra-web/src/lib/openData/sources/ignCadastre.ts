// IGN Apicarto cadastral parcels adapter (France).
// Real parcel geometry and cadastral references. Degrades gracefully when
// the service is unreachable; never fabricates official parcel IDs.

import type { BboxQuery, OffChainParcel } from '../../api'
import type { OpenDataSource, OpenDataSourceResult } from '../types'
import { digestPayload } from '../provenance'
import { cacheKey, fetchJson, getCached, setCached } from '../cache'

const BASE = 'https://apicarto.ign.fr/api/cadastre/parcelle'
const ADAPTER_VERSION = 'ign-cadastre-v1'

function bboxToPolygonWkt(bbox: BboxQuery): string {
  return `POLYGON((${bbox.minx} ${bbox.miny},${bbox.maxx} ${bbox.miny},${bbox.maxx} ${bbox.maxy},${bbox.minx} ${bbox.maxy},${bbox.minx} ${bbox.miny}))`
}

async function fetchIgParcels(
  bbox: BboxQuery,
  signal: AbortSignal,
): Promise<OpenDataSourceResult<OffChainParcel>> {
  const key = cacheKey('ign-cadastre', 'parcels', bbox, ADAPTER_VERSION)
  const cached = getCached<OpenDataSourceResult<OffChainParcel>>(key)
  if (cached) return cached

  const url = `${BASE}?geom=${encodeURIComponent(bboxToPolygonWkt(bbox))}&limit=200`
  const { data, text } = await fetchJson<unknown>(url, { signal, timeoutMs: 20000 })
  const sha = await digestPayload(text)

  const features: unknown[] = (Array.isArray(data)
    ? data
    : ((data as { features?: unknown } | null)?.features ?? [])) as unknown[]
  const parcels: OffChainParcel[] = []
  for (const f of features) {
    const obj = f as Record<string, unknown>
    const props = (obj.properties ?? obj) as Record<string, unknown>
    const idu = String(props.idu ?? props.parcelle_id ?? obj.id ?? '')
    if (!idu) continue
    const geom = obj.geometry ?? props.geometry ?? null
    const geometry = geom ? JSON.stringify(geom) : null
    parcels.push({
      id: `ign:${idu}`,
      name: `${props.section ?? ''} ${props.numero ?? idu}`.trim() || `Parcel ${idu}`,
      holder: '',
      status: 'registered',
      geometry,
      area_m2: typeof props.contenance === 'number' ? props.contenance : null,
      created_at: new Date().toISOString(),
      updated_at: new Date().toISOString(),
    })
  }

  const result: OpenDataSourceResult<OffChainParcel> = {
    features: parcels,
    retrievedAt: new Date().toISOString(),
    sourceId: 'ign-cadastre',
    license: 'IGN Apicarto (open data, Etat français)',
    attribution: 'IGN Apicarto — BD Parcellaire',
    rawPayloadSha256: sha,
    cacheStatus: 'live',
  }
  setCached(key, result, 'live')
  return result
}

export const ignCadastre: OpenDataSource = {
  id: 'ign-cadastre',
  displayName: 'IGN Apicarto — Cadastre (France)',
  license: 'IGN Apicarto open data',
  attribution: 'IGN Apicarto — BD Parcellaire',
  covers({ minx, miny }: BboxQuery) {
    // France mainland bounding box (approx). Only claim coverage there.
    return minx >= -5 && minx <= 10 && miny >= 41 && miny <= 51.5
  },
  fetchParcels: fetchIgParcels,
}
