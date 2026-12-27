// Provenance helpers for open-data demo.
// Raw-payload digests prove payload integrity only — never provider
// authenticity or physical-world truth. Reuses the existing sha256Hex util.

import { sha256Hex } from '../claims'
import type { CacheStatus, OpenDataSourceEvidence } from './types'

export const ADAPTER_VERSION = 'open-data-v1'

export function evidenceForSource({
  sourceId,
  sourceRecordId,
  sourceUrl,
  license,
  cacheStatus,
  rawPayloadSha256,
}: {
  sourceId: string
  sourceRecordId: string
  sourceUrl: string
  license: string
  cacheStatus: CacheStatus
  rawPayloadSha256?: string
}): OpenDataSourceEvidence {
  return {
    sourceId,
    sourceRecordId,
    sourceUrl,
    license,
    retrievedAt: new Date().toISOString(),
    adapterVersion: ADAPTER_VERSION,
    rawPayloadSha256,
    cacheStatus,
    verificationState: 'observed',
    illustrative: false,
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

/** Attribution line for a source, safe to render in the map/UI. */
export function attributionLine(evidence: OpenDataSourceEvidence): string {
  return `${evidence.sourceId} — ${evidence.license} (${evidence.cacheStatus})`
}
