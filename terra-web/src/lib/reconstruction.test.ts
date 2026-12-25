import { afterEach, describe, expect, it, vi } from 'vitest'
import {
  accuracyAssessmentFromApi,
  completeReconstructionJob,
  draftAccuracy,
  toReconstructionAccuracyInputApi,
  toReconstructionCompleteInput,
  type AccuracyAssessmentApi,
  type GeometryDraft,
  type ReconstructionCompleteResponse,
} from './reconstruction'

const assessmentApi: AccuracyAssessmentApi = {
  resolution: {
    value_m: 0.01,
    note: 'Nominal spatial resolution / GSD; not an absolute accuracy claim.',
  },
  relative: { value_m: 0.015, note: 'Internal model consistency only.' },
  absolute: {
    value_m: 0.03,
    grade: 'centimeter',
    independently_validated: true,
    control_distribution: 'well-distributed',
  },
  uncertainty: { value_m: 0.03 },
  warnings: [],
  labels: ['resolution: 0.01 m (GSD, not accuracy)', 'absolute accuracy: centimeter (RMS 0.03 m)'],
}

function draft(overrides: Partial<GeometryDraft> = {}): GeometryDraft {
  return {
    id: 'draft-1',
    reconstruction_job_id: 'job-1',
    parcel_id: 'parcel-1',
    method: 'convex-hull',
    geometry_geojson: '{"type":"Polygon","coordinates":[]}',
    geometry_hash: 'ab'.repeat(32),
    storage_reference: 'recon://job-1/draft.geojson',
    source: 5,
    dimension: 1,
    elevation_min_mm: 0,
    elevation_max_mm: 1000,
    elevation_source: 0,
    anchor_status: 'pending_anchor',
    anchor_signature: null,
    provenance_kind: 'deterministic',
    model_provider: null,
    model_name: null,
    model_version: null,
    model_confidence: null,
    accuracy_assessment: assessmentApi,
    created_at: '2026-12-25T00:00:00Z',
    ...overrides,
  }
}

afterEach(() => {
  vi.unstubAllGlobals()
})

describe('reconstruction accuracy wire conversion', () => {
  it('maps camelCase policy input to snake_case API fields without inventing defaults', () => {
    const api = toReconstructionAccuracyInputApi({
      resolutionM: 0.02,
      captureMethod: 'phone',
      cameraCalibrated: false,
      crs: 'EPSG:32632',
      elevationReference: 'EGM2008',
      processingQuality: 'medium',
      controlPoints: [{ id: 'gcp-1', type: 'survey', x: 0.2, y: 0.3, residualM: 0.04 }],
      independentCheckpoints: [{ id: 'cp-1', residualM: 0.05 }],
      claimedAbsoluteAccuracyM: 0.01,
    })

    expect(api).toEqual({
      resolution_m: 0.02,
      capture_method: 'phone',
      camera_calibrated: false,
      crs: 'EPSG:32632',
      elevation_reference: 'EGM2008',
      processing_quality: 'medium',
      control_points: [{ id: 'gcp-1', type: 'survey', x: 0.2, y: 0.3, residual_m: 0.04 }],
      independent_checkpoints: [{ id: 'cp-1', residual_m: 0.05 }],
      claimed_absolute_accuracy_m: 0.01,
    })
    expect(api.relative_accuracy_m).toBeUndefined()
    expect(api.uncertainty_m).toBeUndefined()
  })

  it('maps snake_case API assessments to the shared camelCase shape', () => {
    const assessment = accuracyAssessmentFromApi(assessmentApi)
    expect(assessment.resolution.valueM).toBe(0.01)
    expect(assessment.relative.valueM).toBe(0.015)
    expect(assessment.absolute).toEqual({
      valueM: 0.03,
      grade: 'centimeter',
      independentlyValidated: true,
      controlDistribution: 'well-distributed',
    })
    expect(assessment.uncertainty?.valueM).toBe(0.03)
    expect(assessment.labels[0]).toMatch(/GSD, not accuracy/i)
  })

  it('keeps an unverified assessment unverified after conversion', () => {
    const unverified = accuracyAssessmentFromApi({
      ...assessmentApi,
      absolute: {
        grade: 'unverified',
        independently_validated: false,
        control_distribution: 'clustered',
      },
      uncertainty: undefined,
      warnings: ['Uncertainty was not reported.'],
    })
    expect(unverified.absolute.valueM).toBeUndefined()
    expect(unverified.absolute.grade).toBe('unverified')
    expect(unverified.absolute.controlDistribution).toBe('clustered')
    expect(unverified.uncertainty).toBeUndefined()
  })

  it('extracts draft accuracy only when present', () => {
    expect(draftAccuracy(draft())?.absolute.grade).toBe('centimeter')
    expect(draftAccuracy(draft({ accuracy_assessment: null }))).toBeNull()
  })

  it('converts camelCase completion input into snake_case and nests converted accuracy', () => {
    const input = toReconstructionCompleteInput({
      artifactUri: 'ipfs://model',
      contentHash: 'cd'.repeat(32),
      format: 'glb',
      capturePoints: [
        [9.1, 45.1],
        [9.2, 45.1],
        [9.15, 45.2],
      ],
      elevationMinMm: 100,
      elevationMaxMm: 2500,
      provenanceKind: 'ai-assisted',
      modelProvider: 'acme',
      modelName: 'vision',
      modelVersion: '1.2',
      modelConfidence: 0.8,
      accuracy: {
        resolutionM: 0.05,
        captureMethod: 'drone',
        independentCheckpoints: [{ id: 'cp-1', residualM: 0.04 }],
      },
    })
    expect(input.artifact_uri).toBe('ipfs://model')
    expect(input.provenance_kind).toBe('ai-assisted')
    expect(input.model_confidence).toBe(0.8)
    expect(input.accuracy?.resolution_m).toBe(0.05)
    expect(input.accuracy?.independent_checkpoints).toEqual([{ id: 'cp-1', residual_m: 0.04 }])
    expect(input.accuracy?.capture_method).toBe('drone')
    expect('resolutionM' in (input as object)).toBe(false)
  })
})

describe('completeReconstructionJob signed client', () => {
  it('posts signed snake_case completion payload to the job route', async () => {
    let capturedUrl = ''
    let capturedInit: RequestInit | undefined
    const fetchMock = vi.fn(async (input: string, init?: RequestInit) => {
      capturedUrl = input
      capturedInit = init
      const response: ReconstructionCompleteResponse = {
        job: {
          id: 'job-1',
          capture_session_id: 'session-1',
          status: 'done',
          progress: 1,
          error: null,
          artifact_uri: 'ipfs://model',
          created_at: '2026-12-25T00:00:00Z',
          updated_at: '2026-12-25T00:00:01Z',
        },
        model: null,
        draft: draft({ accuracy_assessment: null }),
        accuracy_assessment: assessmentApi,
        anchor_prep: null,
      }
      return new Response(JSON.stringify(response), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      })
    })
    vi.stubGlobal('fetch', fetchMock)

    const signMessage = vi.fn(async (message: Uint8Array) => {
      expect(new TextDecoder().decode(message)).toMatch(
        /^POST\n\/api\/v1\/reconstruction\/jobs\/job-1\/complete\n[0-9a-f]{64}\n\d+$/,
      )
      return new Uint8Array(64).fill(7)
    })

    const result = await completeReconstructionJob(
      'job-1',
      toReconstructionCompleteInput({
        format: 'glb',
        accuracy: {
          resolutionM: 0.02,
          captureMethod: 'drone',
          crs: 'EPSG:32632',
          elevationReference: 'EGM2008',
          uncertaintyM: 0.03,
        },
      }),
      { wallet: 'wallet-1', signMessage },
    )

    expect(signMessage).toHaveBeenCalledTimes(1)
    expect(fetchMock).toHaveBeenCalledTimes(1)
    expect(capturedUrl).toMatch(/\/reconstruction\/jobs\/job-1\/complete$/)
    expect(capturedInit!.method).toBe('POST')
    const headers = capturedInit!.headers as Record<string, string>
    expect(headers.Authorization).toMatch(/^Signature /)
    expect(headers['x-wallet']).toBe('wallet-1')
    expect(headers['x-timestamp']).toMatch(/^\d+$/)
    expect(headers['x-body-hash']).toMatch(/^[0-9a-f]{64}$/)
    const body = JSON.parse(capturedInit!.body as string)
    expect(body.format).toBe('glb')
    expect(body.accuracy.resolution_m).toBe(0.02)
    expect(body.accuracy.uncertainty_m).toBe(0.03)
    expect(body.accuracy.resolutionM).toBeUndefined()
    expect(result.accuracy_assessment?.absolute.grade).toBe('centimeter')
  })

  it('surfaces API error details on rejection', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async () =>
        new Response(
          JSON.stringify({ error: 'Resolution/GSD must be a positive finite number of metres.' }),
          { status: 400, headers: { 'Content-Type': 'application/json' } },
        ),
      ),
    )
    const signMessage = vi.fn(async () => new Uint8Array(64))
    await expect(
      completeReconstructionJob('job-1', {}, { wallet: 'wallet-1', signMessage }),
    ).rejects.toThrow(/complete failed \(400\).*positive finite/i)
  })
})
