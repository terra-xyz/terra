import { describe, expect, it } from 'vitest'
import {
  STAGE_DEFS,
  buildStageTrack,
  classifyEvent,
  type StageId,
} from './protocolStages'
import type { DemoScenarioEvent } from './api'

const STAGE_IDS: StageId[] = [
  'observation',
  'evidence',
  'hash',
  'routing',
  'review',
  'attestation',
  'quorum',
  'transition',
  'geometry',
]

describe('open-data events map onto the existing nine protocol stages', () => {
  const openDataKinds = [
    'OPEN_DATA_QUERY_REQUESTED',
    'OPEN_DATA_NO_PARCEL_SOURCE',
    'OPEN_DATA_SOURCE_ERROR',
    'OPEN_DATA_YAOUNDE_FALLBACK',
    'OPEN_DATA_ILLUSTRATIVE_RIGHTS',
    'OPEN_DATA_ILLUSTRATIVE_PARTIES',
    'OPEN_DATA_PARCELS_OBSERVED',
    'OPEN_DATA_BUILDINGS_OBSERVED',
    'OPEN_DATA_CACHE_SERVED',
    'OPEN_DATA_NEGATIVE_CACHE',
    'OPEN_DATA_SNAPSHOT_FALLBACK',
    'OPEN_DATA_SPATIAL_JOIN',
  ]

  it('keeps exactly nine stages and introduces no tenth stage', () => {
    expect(Object.keys(STAGE_DEFS)).toHaveLength(9)
    expect(Object.keys(STAGE_DEFS).sort()).toEqual([...STAGE_IDS].sort())
  })

  it('maps every OPEN_DATA_* kind onto one of the nine existing stages', () => {
    for (const kind of openDataKinds) {
      const stage = classifyEvent(kind)
      expect(STAGE_IDS).toContain(stage)
    }
    expect(classifyEvent('OPEN_DATA_PARCELS_OBSERVED')).toBe('evidence')
    expect(classifyEvent('OPEN_DATA_SNAPSHOT_FALLBACK')).toBe('evidence')
    expect(classifyEvent('OPEN_DATA_SPATIAL_JOIN')).toBe('geometry')
    expect(classifyEvent('OPEN_DATA_NO_PARCEL_SOURCE')).toBe('observation')
  })

  it('builds a track over open-data events without a tenth node', () => {
    const events: DemoScenarioEvent[] = openDataKinds.map((kind, index) => ({
      seq: index + 1,
      t_offset_ms: index * 2,
      kind,
      detail: `${kind} detail`,
      ref: '2.34,48.85,2.36,48.86',
    }))
    const track = buildStageTrack(events, events.length - 1)
    expect(track.nodes.length).toBeLessThanOrEqual(9)
    for (const node of track.nodes) expect(STAGE_IDS).toContain(node.id)
    expect(track.stages.every((stage) => STAGE_IDS.includes(stage))).toBe(true)
  })
})
