import { describe, expect, it } from 'vitest'
import { buildLocalDemoScenario } from './localDemo'

describe('local demo scenario #9 — external field observation', () => {
  it('exposes the labelled external AR field client simulation badge', () => {
    const scenario = buildLocalDemoScenario('field-observation', 'seed-9')
    expect(scenario.demo).toBe(true)
    expect(scenario.deterministic).toBe(true)
    expect(scenario.scenario).toBe('field-observation')
    expect(scenario.seed).toBe('seed-9')
    expect(scenario.result).toBe('CLAIM_VERIFIED')
    expect(scenario.badge).toBe('Imported · external AR field client (simulation)')
    expect(scenario.source).toBe('local')
    expect(scenario.note).toMatch(/no API or chain state/i)
  })

  it('records the observation → evidence hash → manifest → quorum → immutable history flow', () => {
    const scenario = buildLocalDemoScenario('field-observation', 'seed-9')
    expect(scenario.events.map((event) => event.kind)).toEqual([
      'EXTERNAL_OBSERVATION_SUBMITTED',
      'EVIDENCE_SUBMITTED',
      'EVIDENCE_COMMITTED',
      'EVIDENCE_MANIFEST_SUBMITTED',
      'QUORUM_REACHED',
      'CLAIM_VERIFIED',
      'GEOMETRY_VERSION_APPENDED',
    ])
    expect(scenario.events).toHaveLength(7)
    scenario.events.forEach((event, index) => {
      expect(event.seq).toBe(index)
      expect(event.detail.length).toBeGreaterThan(0)
      expect(event.ref.startsWith('demo:')).toBe(true)
      if (index > 0) {
        expect(event.t_offset_ms).toBeGreaterThan(scenario.events[index - 1].t_offset_ms)
      }
    })

    const validators = scenario.validators as string[]
    expect(validators).toHaveLength(3)
    expect(new Set(validators).size).toBe(3)
    for (const key of ['parcel', 'observation', 'evidence', 'manifest']) {
      expect(String(scenario[key])).toMatch(/^demo:[0-9a-f]{16}$/)
    }
  })

  it('is deterministic per seed and seed-sensitive across scenarios', () => {
    const first = buildLocalDemoScenario('field-observation', 'seed-9')
    const repeat = buildLocalDemoScenario('field-observation', 'seed-9')
    const otherSeed = buildLocalDemoScenario('field-observation', 'seed-10')
    expect(repeat).toEqual(first)
    expect(otherSeed).not.toEqual(first)
    expect(() => buildLocalDemoScenario('does-not-exist')).toThrow(/No offline preview/i)
  })
})
