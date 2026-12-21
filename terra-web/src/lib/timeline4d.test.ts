import { describe, expect, it } from 'vitest'
import type { LonLat } from './geo'
import {
  anchoredAtLabel,
  anchoredVersionFromMirror,
  geometryAtStop,
  snapTimelineIndex,
  sortAnchoredVersions,
  stepTimelineIndex,
  timelineStops,
  type AnchoredVersion,
} from './timeline4d'

const ringA: LonLat[] = [
  [11.5, 3.8],
  [11.6, 3.8],
  [11.6, 3.9],
]
const ringB: LonLat[] = [
  [11.5, 3.8],
  [11.7, 3.8],
  [11.7, 3.9],
]

function version(
  n: number,
  opts: Partial<AnchoredVersion> = {},
): AnchoredVersion {
  return {
    version: n,
    anchoredAt: `2026-09-0${n + 1}T08:00:00Z`,
    geometryHash: `hash-v${n}`,
    source: 'survey',
    storageReference: null,
    verified: true,
    ring: n === 0 ? ringA : ringB,
    provenance: `anchor v${n}`,
    ...opts,
  }
}

describe('anchored GeometryVersion ordering and stops', () => {
  it('sorts by append index, drops invalid versions and dedupes', () => {
    const sorted = sortAnchoredVersions([
      version(2),
      version(-1),
      version(0),
      version(0, { provenance: 'duplicate' }),
      version(1),
      version(Number.NaN),
    ])
    expect(sorted.map((v) => v.version)).toEqual([0, 1, 2])
    expect(sorted[0].provenance).toBe('anchor v0')
  })

  it('marks older stops superseded and the newest stop current', () => {
    const stops = timelineStops([version(1), version(0)])
    expect(stops.map((s) => s.index)).toEqual([0, 1])
    expect(stops[0]).toMatchObject({
      version: 0,
      state: 'superseded',
      isCurrent: false,
    })
    expect(stops[1]).toMatchObject({
      version: 1,
      state: 'validator-verified',
      isCurrent: true,
    })
    expect(stops[0].record.ring).toBe(ringA)
  })

  it('uses the supplied current state or observed for an unverified newest anchor', () => {
    const unverified = timelineStops([version(0, { verified: false })])
    expect(unverified[0].state).toBe('observed')
    const reclaimed = timelineStops([version(0, { verified: false })], {
      currentState: 'evidence-backed',
    })
    expect(reclaimed[0].state).toBe('evidence-backed')
  })

  it('normalises anchors with no valid ring to null geometry', () => {
    const stops = timelineStops([version(0, { ring: null }), version(1, { ring: [[0, 0]] })])
    expect(geometryAtStop(stops, 0)).toBeNull()
    expect(geometryAtStop(stops, 1)).toBeNull()
    expect(geometryAtStop([], 0)).toBeNull()
  })
})

describe('4D threshold snapping (no interpolation)', () => {
  const stops = timelineStops([version(0), version(1), version(2)])

  it('rounds fractional slider values to the nearest anchored stop', () => {
    expect(snapTimelineIndex(3, 0.4)).toBe(0)
    expect(snapTimelineIndex(3, 0.6)).toBe(1)
    expect(snapTimelineIndex(3, 1.5)).toBe(2)
    expect(snapTimelineIndex(3, -2)).toBe(0)
    expect(snapTimelineIndex(3, 99)).toBe(2)
    expect(snapTimelineIndex(3, Number.NaN)).toBe(0)
    expect(snapTimelineIndex(3, Number.POSITIVE_INFINITY)).toBe(0)
    expect(snapTimelineIndex(0, 1)).toBe(-1)
    expect(snapTimelineIndex(-1, 1)).toBe(-1)
  })

  it('steps within bounds and never skips or invents stops', () => {
    expect(stepTimelineIndex(3, 0, 1)).toBe(1)
    expect(stepTimelineIndex(3, 2, 1)).toBe(2)
    expect(stepTimelineIndex(3, 0, -1)).toBe(0)
    expect(stepTimelineIndex(3, 1, 1.4)).toBe(2)
  })

  it('returns the exact anchored ring for a stop, never a blended ring', () => {
    const atHalf = geometryAtStop(stops, 1.5)
    expect(atHalf).not.toBeNull()
    expect(atHalf!.version).toBe(2)
    expect(atHalf!.ring).toEqual(ringB)
    expect(atHalf!.state).toBe('validator-verified')
    expect(atHalf!.ring).not.toEqual([
      [(ringA[0][0] + ringB[0][0]) / 2, (ringA[0][1] + ringB[0][1]) / 2],
    ])
    expect(atHalf!.stop.record.version).toBe(2)

    const atZero = geometryAtStop(stops, 0)
    expect(atZero!.version).toBe(0)
    expect(atZero!.ring).toEqual(ringA)
  })

  it('copies the anchored ring so callers cannot mutate the fixture', () => {
    const atOne = geometryAtStop(stops, 1)!
    atOne.ring[0][0] = 0
    expect(ringB[0][0]).toBe(11.5)
    expect(stops[1].record.ring![0][0]).toBe(11.5)
  })
})

describe('anchor labels and spatial-mirror mapping', () => {
  it('formats ISO and epoch anchor timestamps', () => {
    expect(anchoredAtLabel('2026-09-14T10:30:00Z')).toBe('2026-09-14')
    expect(anchoredAtLabel(1_700_000_000)).toBe(
      new Date(1_700_000_000_000).toISOString().slice(0, 10),
    )
    expect(anchoredAtLabel(1_700_000_000_000)).toBe(
      new Date(1_700_000_000_000).toISOString().slice(0, 10),
    )
    expect(anchoredAtLabel(null)).toBe('anchor time unknown')
    expect(anchoredAtLabel('')).toBe('anchor time unknown')
    expect(anchoredAtLabel('not-a-date')).toBe('not-a-date')
  })

  it('maps mirror rows to anchored versions with quorum provenance', () => {
    const verified = anchoredVersionFromMirror({
      version: 2,
      chain_submitted_at: '2026-09-14T10:30:00Z',
      geometry_hash: 'abc123',
      source: 3,
      storage_reference: 'sha256:xyz',
      verified: true,
      required: 3,
      attest_count: 3,
    })
    expect(verified).toEqual({
      version: 2,
      anchoredAt: '2026-09-14T10:30:00Z',
      geometryHash: 'abc123',
      source: '3',
      storageReference: 'sha256:xyz',
      verified: true,
      provenance: 'quorum 3/3',
    })

    const pending = anchoredVersionFromMirror({ version: 1, verified: false })
    expect(pending).toMatchObject({
      version: 1,
      anchoredAt: null,
      geometryHash: null,
      source: null,
      storageReference: null,
      verified: false,
      provenance: 'attested 0/0',
    })
  })
})
