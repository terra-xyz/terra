import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'
import {
  DEMO_SCENARIOS,
  runDemoScenario,
  type DemoScenarioEvent,
} from '../../../server/demoScenarios'
import { buildLocalDemoScenario } from './localDemo'

const FIELD_OBSERVATION_BADGE =
  'Imported · external AR field client (simulation)'

describe('demo scenario #9 — server, local preview and Rust parity', () => {
  it('catalogues field-observation in the server scenario engine', () => {
    expect(DEMO_SCENARIOS).toHaveLength(9)
    const entry = DEMO_SCENARIOS.find((scenario) => scenario.name === 'field-observation')
    expect(entry).toMatchObject({
      name: 'field-observation',
      method: 'POST',
      path: '/demo/scenarios/field-observation',
    })
    expect(entry?.description).toMatch(/observation → evidence → hash → manifest → quorum/i)
  })

  it('returns a deterministic demo-only observation → evidence hash → manifest → quorum flow', () => {
    const first = runDemoScenario('field-observation', 'seed-9')
    const repeat = runDemoScenario('field-observation', 'seed-9')
    const otherSeed = runDemoScenario('field-observation', 'seed-10')
    expect(first).not.toBeNull()
    expect(repeat).toEqual(first)
    expect(otherSeed).not.toEqual(first)
    expect(runDemoScenario('does-not-exist')).toBeNull()

    const payload = first as Record<string, unknown>
    expect(payload.demo).toBe(true)
    expect(payload.deterministic).toBe(true)
    expect(payload.scenario).toBe('field-observation')
    expect(payload.seed).toBe('seed-9')
    expect(payload.result).toBe('CLAIM_VERIFIED')
    expect(payload.badge).toBe(FIELD_OBSERVATION_BADGE)
    expect(payload.quorum).toEqual({ required: 3, received: 3 })
    expect(payload.parcel).toMatchObject({ status: 'ACTIVE' })
    expect(payload.observation).toMatchObject({ client: 'external_ar_field_client' })
    expect(payload.evidence).toMatchObject({ hash_algo: 'sha256' })
    expect(payload.manifest).toMatchObject({ items: 1 })
    expect(payload.spatial_asset).toMatchObject({ geometry_version: 1 })

    const validators = payload.validators as string[]
    expect(validators).toHaveLength(3)
    expect(new Set(validators).size).toBe(3)
    expect(validators.every((validator) => validator.startsWith('demo'))).toBe(true)
    const attestations = payload.attestations as Array<{ validator: string }>
    expect(attestations.map((a) => a.validator)).toEqual(validators)
  })

  it('emits the full ordered event trail with contiguous timestamps', () => {
    const payload = runDemoScenario('field-observation', 'default') as Record<string, unknown>
    const events = payload.events as DemoScenarioEvent[]
    expect(events.map((event) => event.kind)).toEqual([
      'EXTERNAL_OBSERVATION_SUBMITTED',
      'EVIDENCE_SUBMITTED',
      'EVIDENCE_COMMITTED',
      'EVIDENCE_MANIFEST_SUBMITTED',
      'ATTESTATION_SUBMITTED',
      'ATTESTATION_SUBMITTED',
      'ATTESTATION_SUBMITTED',
      'QUORUM_REACHED',
      'CLAIM_VERIFIED',
      'GEOMETRY_VERSION_APPENDED',
    ])
    events.forEach((event, index) => {
      expect(event.seq).toBe(index)
      expect(event.detail.length).toBeGreaterThan(0)
      expect(event.ref.length).toBeGreaterThan(0)
      if (index > 0) {
        expect(event.t_offset_ms).toBeGreaterThan(events[index - 1].t_offset_ms)
      }
    })
  })

  it('matches the offline local preview badge, result and flow labels', () => {
    const server = runDemoScenario('field-observation', 'default') as Record<string, unknown>
    const local = buildLocalDemoScenario('field-observation', 'default')
    expect(local.badge).toBe(server.badge)
    expect(local.result).toBe(server.result)
    expect(local.demo).toBe(true)
    expect(local.events).toHaveLength(7)
    const serverKinds = (server.events as DemoScenarioEvent[]).map((event) => event.kind)
    for (const event of local.events) {
      expect(serverKinds).toContain(event.kind)
    }
    const localValidators = local.validators as string[]
    expect(localValidators).toHaveLength(3)
    expect(new Set(localValidators).size).toBe(3)
  })

  it('keeps the Rust API builder aligned with the JS scenario', () => {
    const rustPath = fileURLToPath(
      new URL('../../../terra-core/api/src/routes/demo_scenarios.rs', import.meta.url),
    )
    const rust = readFileSync(rustPath, 'utf-8')
    expect(rust).toContain('"field-observation" => Some(build_field_observation(seed))')
    expect(rust).toContain('fn build_field_observation(seed: &str) -> Value')
    expect(rust).toContain(FIELD_OBSERVATION_BADGE)
    expect(rust).toContain('"hash_algo": "sha256"')
    expect(rust).toContain('"quorum": { "required": 3, "received": 3 }')
    expect(rust).toContain('"geometry_version": 1')
  })
})
