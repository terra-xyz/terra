// 4D geometry-version timeline.
//
// The slider snaps ONLY to anchored GeometryVersion entries (append-only
// chain records). It never interpolates, morphs or fabricates an intermediate
// geometry between two anchored versions — a stop is always an exact version.
import type { VerificationState } from './api'
import type { LonLat } from './geo'

export interface AnchoredVersion {
  /** 0-based GeometryVersion append index. */
  version: number
  /** ISO timestamp or epoch seconds when anchored (null when unknown). */
  anchoredAt: string | number | null
  geometryHash?: string | null
  source?: string | null
  storageReference?: string | null
  verified: boolean
  /** Off-chain ring for the anchored geometry, when available. */
  ring?: LonLat[] | null
  /** Optional quorum/source badge text. */
  provenance?: string | null
}

export interface TimelineStop<T extends AnchoredVersion = AnchoredVersion> {
  /** Position in the ordered stops array (slider value). */
  index: number
  version: number
  anchoredAt: string | number | null
  state: VerificationState
  isCurrent: boolean
  /** The exact anchored version record — never a synthesized blend. */
  record: T
}

function normalizeRing(ring: LonLat[] | null | undefined): LonLat[] | null {
  if (!ring || ring.length < 3) return null
  // Return a copy so callers can never mutate the anchored fixture.
  return ring.map(([lon, lat]) => [lon, lat] as LonLat)
}

/** Order anchored versions by append index (ascending), deduped by version. */
export function sortAnchoredVersions<T extends AnchoredVersion>(versions: T[]): T[] {
  const byVersion = new Map<number, T>()
  for (const entry of versions) {
    if (!Number.isFinite(entry.version) || entry.version < 0) continue
    if (!byVersion.has(entry.version)) byVersion.set(entry.version, entry)
  }
  return [...byVersion.values()].sort((a, b) => a.version - b.version)
}

export function timelineStops<T extends AnchoredVersion>(
  versions: T[],
  opts: { currentState?: VerificationState } = {},
): TimelineStop<T>[] {
  const ordered = sortAnchoredVersions(versions)
  const currentVersion = ordered.length > 0 ? ordered[ordered.length - 1].version : null
  return ordered.map((record, index) => {
    const isCurrent = record.version === currentVersion
    const state: VerificationState = !isCurrent
      ? 'superseded'
      : record.verified
        ? 'validator-verified'
        : (opts.currentState ?? 'observed')
    return {
      index,
      version: record.version,
      anchoredAt: record.anchoredAt,
      state,
      isCurrent,
      record,
    }
  })
}

/**
 * Snap an arbitrary slider/time value to an anchored stop index. Fractional
 * inputs round to the nearest stop; nothing between stops exists.
 */
export function snapTimelineIndex(stopCount: number, rawIndex: number): number {
  if (stopCount <= 0) return -1
  if (!Number.isFinite(rawIndex)) return 0
  return Math.max(0, Math.min(stopCount - 1, Math.round(rawIndex)))
}

export function stepTimelineIndex(stopCount: number, current: number, delta: number): number {
  return snapTimelineIndex(stopCount, current + delta)
}

/** Geometry rendered at a stop is the exact anchored ring (or null). */
export function geometryAtStop<T extends AnchoredVersion>(
  stops: TimelineStop<T>[],
  rawIndex: number,
): { version: number; ring: LonLat[]; state: VerificationState; stop: TimelineStop<T> } | null {
  const index = snapTimelineIndex(stops.length, rawIndex)
  if (index < 0) return null
  const stop = stops[index]
  const ring = normalizeRing(stop.record.ring)
  if (!ring) return null
  return { version: stop.version, ring, state: stop.state, stop }
}

export function anchoredAtLabel(value: string | number | null): string {
  if (value === null || value === '') return 'anchor time unknown'
  if (typeof value === 'number') {
    // Epoch seconds (or ms if obviously large).
    const ms = value > 1e12 ? value : value * 1000
    return new Date(ms).toISOString().slice(0, 10)
  }
  const parsed = Date.parse(value)
  if (!Number.isFinite(parsed)) return String(value)
  return new Date(parsed).toISOString().slice(0, 10)
}

/** Map a spatial-mirror GeometryVersion row into an AnchoredVersion. */
export function anchoredVersionFromMirror(row: {
  version: number
  chain_submitted_at?: string | null
  geometry_hash?: string | null
  source?: number | null
  storage_reference?: string | null
  verified: boolean
  required?: number
  attest_count?: number
}): AnchoredVersion {
  return {
    version: row.version,
    anchoredAt: row.chain_submitted_at ?? null,
    geometryHash: row.geometry_hash ?? null,
    source: row.source !== undefined && row.source !== null ? String(row.source) : null,
    storageReference: row.storage_reference ?? null,
    verified: row.verified,
    provenance: row.verified
      ? `quorum ${row.attest_count ?? 0}/${row.required ?? 0}`
      : `attested ${row.attest_count ?? 0}/${row.required ?? 0}`,
  }
}
