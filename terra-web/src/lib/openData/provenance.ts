// Provenance helpers for open-data demo.
// Raw-payload and per-feature digests prove payload integrity only — never
// provider authenticity or physical-world truth. Reuses the existing sha256Hex.

import { sha256Hex } from '../claims'
import type {
  CacheStatus,
  HeightProvenance,
  OpenDataFeatureMeta,
  OpenDataSourceEvidence,
  OpenDataSourceResult,
} from './types'

export const ADAPTER_VERSION = 'open-data-v1'
export const SNAPSHOT_SCHEMA_VERSION = 1

export function evidenceForSource({
  sourceId,
  sourceRecordId,
  sourceUrl,
  license,
  attribution,
  cacheStatus,
  rawPayloadSha256,
  featurePayloadSha256,
  attributes,
  retrievedAt,
  adapterVersion,
  illustrative = false,
}: {
  sourceId: string
  sourceRecordId: string
  sourceUrl: string
  license: string
  attribution?: string
  cacheStatus: CacheStatus
  rawPayloadSha256?: string
  featurePayloadSha256?: string
  attributes?: Record<string, string>
  retrievedAt?: string
  adapterVersion?: string
  illustrative?: boolean
}): OpenDataSourceEvidence {
  return {
    sourceId,
    sourceRecordId,
    sourceUrl,
    license,
    attribution,
    retrievedAt: retrievedAt ?? new Date().toISOString(),
    adapterVersion: adapterVersion ?? ADAPTER_VERSION,
    rawPayloadSha256,
    featurePayloadSha256,
    attributes,
    cacheStatus,
    verificationState: illustrative ? 'estimated' : 'observed',
    illustrative,
  }
}

/** Digest of the exact response text received (when practical). */
export async function digestPayload(text: string | null): Promise<string | undefined> {
  if (!text) return undefined
  try {
    return await sha256Hex(text)
  } catch {
    return undefined
  }
}

/** Stable-enough JSON serialisation for per-feature digests (sorted keys). */
export function canonicalJson(value: unknown): string {
  if (value === null || typeof value !== 'object') return JSON.stringify(value)
  if (Array.isArray(value)) return `[${value.map(canonicalJson).join(',')}]`
  const obj = value as Record<string, unknown>
  return `{${Object.keys(obj)
    .sort()
    .map((key) => `${JSON.stringify(key)}:${canonicalJson(obj[key])}`)
    .join(',')}}`
}

/** SHA-256 digest of one normalised provider feature (payload integrity only). */
export async function digestFeature(value: unknown): Promise<string | undefined> {
  try {
    return await sha256Hex(canonicalJson(value))
  } catch {
    return undefined
  }
}

/** Build feature metadata sidecars (record id, attributes, per-feature digest). */
export async function buildFeatureMeta(
  entries: {
    key: string
    recordId: string
    payload: unknown
    attributes?: Record<string, string>
    heightProvenance?: HeightProvenance
    illustrative?: boolean
  }[],
): Promise<Record<string, OpenDataFeatureMeta>> {
  const out: Record<string, OpenDataFeatureMeta> = {}
  for (const entry of entries) {
    out[entry.key] = {
      recordId: entry.recordId,
      featurePayloadSha256: await digestFeature(entry.payload),
      attributes: entry.attributes,
      heightProvenance: entry.heightProvenance,
      illustrative: entry.illustrative,
    }
  }
  return out
}

/** Attribution line for a source, safe to render in the map/UI. */
export function attributionLine(evidence: OpenDataSourceEvidence): string {
  return `${evidence.sourceId} — ${evidence.license} (${evidence.cacheStatus})`
}

/** Collection-level evidence for `state.evidence[sourceId]`. */
export function collectionEvidence(res: OpenDataSourceResult<unknown>): OpenDataSourceEvidence {
  return evidenceForSource({
    sourceId: res.sourceId,
    sourceRecordId: 'collection',
    sourceUrl: res.sourceUrl ?? res.sourceId,
    license: res.license,
    attribution: res.attribution,
    cacheStatus: res.cacheStatus,
    rawPayloadSha256: res.rawPayloadSha256,
    retrievedAt: res.retrievedAt,
    adapterVersion: res.adapterVersion,
  })
}
