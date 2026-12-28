// IGN Apicarto cadastral parcels adapter (France).
// Real parcel geometry and cadastral references. Degrades gracefully when
// the service is unreachable; never fabricates official parcel IDs.

import type { BboxQuery, OffChainParcel } from '../../api'
import type { OpenDataSource, OpenDataSourceResult } from '../types'
import {
  buildFeatureMeta,
  digestPayload,
} from '../provenance'
import {
  cacheKey,
  cachedSourceFetch,
  fetchJson,
  withProviderLimit,
} from '../cache'

export const IGN_BASE = 'https://apicarto.ign.fr/api/cadastre/parcelle'
export const IGN_ADAPTER_VERSION = 'ign-cadastre-v3'

function bboxToGeoJsonPolygon(bbox: BboxQuery): string {
  return JSON.stringify({
    type: 'Polygon',
    coordinates: [
      [
        [bbox.minx, bbox.miny],
        [bbox.maxx, bbox.miny],
        [bbox.maxx, bbox.maxy],
        [bbox.minx, bbox.maxy],
        [bbox.minx, bbox.miny],
      ],
    ],
  })
}

function attributesOf(props: Record<string, unknown>): Record<string, string> {
  const out: Record<string, string> = {}
  for (const [key, value] of Object.entries(props)) {
    if (value === null || value === undefined) continue
    if (typeof value === 'string' || typeof value === 'number' || typeof value === 'boolean') {
      out[key] = String(value)
    }
  }
  return out
}

function parseArea(value: unknown): number | null {
  if (typeof value === 'number' && Number.isFinite(value)) return value
  if (typeof value === 'string') {
    const n = Number(value.replace(',', '.').replace(/[^0-9.+-]/g, ''))
    if (Number.isFinite(n)) return n
  }
  return null
}

async function loadIgParcels(
  bbox: BboxQuery,
  signal: AbortSignal,
): Promise<OpenDataSourceResult<OffChainParcel>> {
  const url = `${IGN_BASE}?geom=${encodeURIComponent(bboxToGeoJsonPolygon(bbox))}&_limit=200`
  const { data, text } = await withProviderLimit(
    'ign',
    () =>
      fetchJson<unknown>(url, {
        signal,
        timeoutMs: 20000,
        retries: 2,
        retryBaseMs: 250,
        init: { headers: { Accept: 'application/json' } },
      }),
    signal,
  )
  const sha = await digestPayload(text)

  const features: unknown[] = (Array.isArray(data)
    ? data
    : ((data as { features?: unknown } | null)?.features ?? [])) as unknown[]
  const parcels: OffChainParcel[] = []
  const metaEntries: {
    key: string
    recordId: string
    payload: unknown
    attributes?: Record<string, string>
  }[] = []
  const now = new Date().toISOString()
  for (const f of features) {
    const obj = f as Record<string, unknown>
    const props = (obj.properties ?? obj) as Record<string, unknown>
    const idu = String(props.idu ?? props.parcelle_id ?? obj.id ?? '')
    if (!idu) continue
    const geom = obj.geometry ?? props.geometry ?? null
    if (!geom) continue
    const geometry = JSON.stringify(geom)
    const attributes = attributesOf(props)
    const section = props.section != null ? String(props.section) : ''
    const numero = props.numero != null ? String(props.numero) : ''
    parcels.push({
      id: `ign:${idu}`,
      name: `${section} ${numero}`.trim() || `Parcel ${idu}`,
      holder: '',
      status: 'observed',
      geometry,
      area_m2: parseArea(props.contenance),
      created_at: now,
      updated_at: now,
    })
    metaEntries.push({
      key: `ign:${idu}`,
      recordId: `ign:${idu}`,
      payload: f,
      attributes,
    })
  }

  const result: OpenDataSourceResult<OffChainParcel> = {
    features: parcels,
    retrievedAt: now,
    sourceId: 'ign-cadastre',
    sourceUrl: IGN_BASE,
    license: 'IGN Apicarto open data — BD Parcellaire (Licence Ouverte / Etalab)',
    attribution: 'IGN Apicarto — BD Parcellaire © Etat français',
    rawPayloadSha256: sha,
    adapterVersion: IGN_ADAPTER_VERSION,
    cacheStatus: 'live',
    featureMeta: await buildFeatureMeta(metaEntries),
  }
  return result
}

async function fetchIgParcels(
  bbox: BboxQuery,
  signal: AbortSignal,
): Promise<OpenDataSourceResult<OffChainParcel>> {
  const key = cacheKey('ign-cadastre', 'parcels', bbox, IGN_ADAPTER_VERSION)
  const { result } = await cachedSourceFetch(key, signal, (loadSignal) =>
    loadIgParcels(bbox, loadSignal),
  )
  return result
}

export const ignCadastre: OpenDataSource = {
  id: 'ign-cadastre',
  displayName: 'IGN Apicarto — Cadastre (France)',
  license: 'IGN Apicarto open data — BD Parcellaire (Licence Ouverte / Etalab)',
  attribution: 'IGN Apicarto — BD Parcellaire © Etat français',
  covers({ minx, miny }: BboxQuery) {
    // France mainland bounding box (approx). Only claim coverage there.
    return minx >= -5 && minx <= 10 && miny >= 41 && miny <= 51.5
  },
  fetchParcels: fetchIgParcels,
  // Used by bundled snapshot fallback/tests.
  ...({ adapterVersion: IGN_ADAPTER_VERSION } as object),
}
