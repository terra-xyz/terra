import { afterEach, describe, expect, it, vi } from 'vitest'
import {
  ReconstructionAmendmentApiError,
  blockingAdversarialFindings,
  capturePriorityLabel,
  digestConflationErrors,
  digestIdentities,
  explainOfferEligibility,
  expectedRiskCost,
  findToleranceProfile,
  getComponentByAlias,
  listCaptureTasks,
  listConflicts,
  planCaptureTasks,
  preflightValidationTransition,
  previewTaskSelection,
  selectionOutcomeLabel,
  summarizeAdversarialReport,
  summarizeSupportMap,
  supportMapRegions,
  updateComponentValidationState,
  type ProviderOffer,
  type ReconstructionTask,
  type TaskBudget,
  type TaskRequirements,
} from './reconstructionAmendment'

function signer() {
  return {
    wallet: 'wallet-1',
    signMessage: vi.fn(async () => new Uint8Array(64).fill(7)),
  }
}

function offer(overrides: Partial<ProviderOffer> = {}): ProviderOffer {
  return {
    provider_id: 'prov-1',
    capability_class: 'gpu',
    accepted_task_profile: true,
    privacy_ok: true,
    acceptance_ok: true,
    price: 500,
    expected_hours: 1,
    risk: 0.05,
    sponsored: false,
    capability_classes: ['gpu'],
    output_profiles: ['standard'],
    privacy_classes: ['private'],
    data_residency: null,
    ...overrides,
  }
}

const requirements: TaskRequirements = {
  capability_classes: ['gpu'],
  privacy_requirement: 'private',
  output_profile: 'standard',
}

const budget: TaskBudget = {
  max_cost: 1000,
  deadline_hours: 2,
  min_quality: 'standard',
}

afterEach(() => {
  vi.unstubAllGlobals()
})

describe('support-map summary', () => {
  it('reports unknown provenance and model-reported uncertainty as gaps without averaging', () => {
    const map = {
      regions: [
        {
          region_id: 'roof-1',
          provenance_class: 'reconstructed',
          source_evidence_ids: ['ev-1'],
          uncertainty: { method: 'photogrammetry-rms', status: 'measured', value: 0.4, units: 'm' },
        },
        {
          region_id: 'facade-1',
          provenance_class: 'unknown',
          uncertainty: { method: 'model-confidence', status: 'model_reported', value: 0.01, units: 'm', source: 'model' },
        },
        {
          region_id: 'court-1',
          provenance_class: 'observed',
          uncertainty: { method: 'none', status: 'unavailable' },
        },
      ],
    }
    expect(supportMapRegions(map)).toHaveLength(3)
    const summary = summarizeSupportMap(map)
    expect(summary.regions).toBe(3)
    expect(summary.measured).toBe(1)
    expect(summary.gaps.map((gap) => gap.regionId)).toEqual(['facade-1', 'facade-1', 'court-1'])
    expect(summary.gaps.some((gap) => gap.reason.includes('model-reported'))).toBe(true)
    expect(summary.gaps.some((gap) => gap.reason.includes('unknown provenance'))).toBe(true)
    expect(summary.gaps.some((gap) => gap.reason.includes('unavailable'))).toBe(true)
  })

  it('accepts a bare region array and handles missing maps', () => {
    expect(supportMapRegions([{ region_id: 'r', provenance_class: 'unknown', uncertainty: { method: 'x', status: 'unavailable' } }])).toHaveLength(1)
    expect(summarizeSupportMap(null)).toEqual({ regions: 0, measured: 0, gaps: [] })
  })
})

describe('digest identity and tolerance metadata', () => {
  it('reports conflation among source, canonical geometry and manifest digests', () => {
    const ids = digestIdentities({
      source_artifact_digest: 'a'.repeat(64),
      geometry_digest: 'b'.repeat(64),
      processing_manifest_digest: 'c'.repeat(64),
      package_digest: 'd'.repeat(64),
    })
    expect(ids.sourceArtifact).toBe('a'.repeat(64))
    expect(ids.packageContent).toBe('d'.repeat(64))
    expect(
      digestConflationErrors({
        source_artifact_digest: 'a'.repeat(64),
        geometry_digest: 'b'.repeat(64),
        processing_manifest_digest: 'c'.repeat(64),
      }),
    ).toEqual([])
    expect(
      digestConflationErrors({
        source_artifact_digest: 'a'.repeat(64),
        geometry_digest: 'a'.repeat(64),
        processing_manifest_digest: 'a'.repeat(64),
      }),
    ).toEqual([
      'source artifact digest equals canonical geometry digest',
      'processing manifest digest equals canonical geometry digest',
      'source artifact digest equals processing manifest digest',
    ])
  })

  it('carries verifier-side tolerance profile metadata with design-only distinct from measurement', () => {
    expect(findToleranceProfile('design-only/v1')?.class).toBe('design')
    expect(findToleranceProfile('measurement/standard-v1')?.max_uncertainty_m).toBe(0.5)
    expect(findToleranceProfile('measurement/survey-v1')?.require_independent_validation).toBe(true)
    expect(findToleranceProfile('missing/v9')).toBeUndefined()
  })
})

describe('compute-market eligibility and selection preview', () => {
  it('fails closed on empty privacy_classes for private work but allows public', () => {
    const noPrivacy = offer({ privacy_classes: [] })
    const privateExplanation = explainOfferEligibility(noPrivacy, requirements, budget)
    expect(privateExplanation.eligible).toBe(false)
    expect(privateExplanation.reasons).toContain(
      "privacy class not declared for 'private'",
    )
    const publicExplanation = explainOfferEligibility(
      noPrivacy,
      { ...requirements, privacy_requirement: 'public' },
      budget,
    )
    expect(publicExplanation.eligible).toBe(true)
  })

  it('rejects offers that would lower the declared output profile or minimum quality', () => {
    const phoneOnlyMinimum = offer({
      provider_id: 'phone',
      capability_class: 'phone',
      capability_classes: ['phone'],
      output_profiles: ['minimum'],
      price: 50,
    })
    const required = explainOfferEligibility(phoneOnlyMinimum, requirements, budget)
    expect(required.eligible).toBe(false)
    expect(required.reasons).toEqual(
      expect.arrayContaining([
        "capability class 'phone' does not match task",
        "output profile 'standard' is not supported",
        "minimum quality 'standard' is not supported",
      ]),
    )
    // The same offer is eligible when the task genuinely asks for minimum.
    expect(
      explainOfferEligibility(
        phoneOnlyMinimum,
        { ...requirements, capability_classes: ['phone'], output_profile: 'minimum' },
        { ...budget, min_quality: 'minimum' },
      ).selectable,
    ).toBe(true)
  })

  it('checks capability, privacy flags, acceptance, budget ceiling and deadline', () => {
    expect(
      explainOfferEligibility(offer({ accepted_task_profile: false }), requirements, budget).reasons,
    ).toContain('provider does not accept this task profile')
    expect(
      explainOfferEligibility(offer({ privacy_ok: false }), requirements, budget).reasons,
    ).toContain('provider does not accept the privacy requirement')
    expect(
      explainOfferEligibility(offer({ acceptance_ok: false }), requirements, budget).reasons,
    ).toContain('provider does not accept the acceptance terms')
    const tooExpensive = explainOfferEligibility(offer({ price: 1500 }), requirements, budget)
    expect(tooExpensive.eligible).toBe(true)
    expect(tooExpensive.selectable).toBe(false)
    expect(tooExpensive.reasons).toContain('price exceeds authorized budget ceiling')
    const tooSlow = explainOfferEligibility(offer({ expected_hours: 3 }), requirements, budget)
    expect(tooSlow.selectable).toBe(false)
    expect(tooSlow.reasons).toContain('expected duration exceeds deadline')
  })

  it('computes expected cost times risk and never uses hardware class or sponsorship as trust', () => {
    expect(expectedRiskCost({ price: 500, risk: 0.05 })).toBeCloseTo(525)
    expect(expectedRiskCost({ price: 500, risk: 2 })).toBeCloseTo(1000)
    const offers = [
      offer({ provider_id: 'cheap-risky', price: 500, risk: 0.2 }),
      offer({ provider_id: 'safe', price: 540, risk: 0.0 }),
    ]
    const task: ReconstructionTask = {
      task_id: 'task-1',
      requirements,
      budget,
      input_digests: ['a'.repeat(64)],
      processing_manifest_digest: 'b'.repeat(64),
      dependencies: [],
    }
    // 500 * 1.2 = 600 > 540 * 1.0, so higher hardware/risk does not win by price alone.
    expect(previewTaskSelection(task, offers).providerId).toBe('safe')
  })

  it('previews assigned, deferred over-budget, and no-eligible-offer outcomes', () => {
    const task: ReconstructionTask = {
      task_id: 'task-1',
      requirements,
      budget,
      input_digests: [],
      processing_manifest_digest: 'b'.repeat(64),
      dependencies: [],
    }
    const assigned = previewTaskSelection(task, [
      offer({ provider_id: 'a', price: 600, risk: 0 }),
      offer({ provider_id: 'b', price: 500, risk: 0.05 }),
    ])
    expect(assigned.outcome).toBe('assigned')
    expect(assigned.providerId).toBe('b')
    expect(assigned.quote?.quoted_cost).toBe(500)
    expect(assigned.quote?.max_cost).toBe(1000)

    const overBudget = previewTaskSelection(
      { ...task, budget: { ...budget, max_cost: 100 } },
      [offer({ price: 500 })],
    )
    expect(overBudget.outcome).toBe('over_budget')
    expect(overBudget.quote).toBeNull()
    expect(selectionOutcomeLabel(overBudget.outcome)).toMatch(/quality not lowered/i)

    const none = previewTaskSelection(
      { ...task, requirements: { ...requirements, capability_classes: ['npu'] } },
      [offer({ capability_class: 'gpu' })],
    )
    expect(none.outcome).toBe('no_eligible_offer')
    expect(selectionOutcomeLabel('assigned')).toMatch(/not a validation claim/i)
  })
})

describe('validation-state preflight and adversarial summary', () => {
  const measuredMap = {
    regions: [
      {
        region_id: 'roof-1',
        provenance_class: 'surveyed',
        uncertainty: { method: 'rtk', status: 'measured', value: 0.04, units: 'm' },
      },
    ],
  }

  it('blocks design-only geometry and presentation assets from measurement validation', () => {
    const design = preflightValidationTransition(
      {
        validation_state: 'pending',
        tolerance_profile_ref: 'design-only/v1',
        evidence_support_map: measuredMap,
      },
      'technically_valid',
    )
    expect(design.allowed).toBe(false)
    expect(design.reasons).toContain('design-only profile cannot claim measurement validation')

    const presentation = preflightValidationTransition(
      {
        validation_state: 'pending',
        tolerance_profile_ref: 'measurement/standard-v1',
        asset_kind: 'splat',
        evidence_support_map: measuredMap,
      },
      'independently_valid',
    )
    expect(presentation.allowed).toBe(false)
    expect(presentation.reasons.some((reason) => reason.includes('presentation-only'))).toBe(true)
  })

  it('enforces the transition graph and terminal rejected state', () => {
    expect(
      preflightValidationTransition({ validation_state: 'pending' }, 'independently_valid').allowed,
    ).toBe(false)
    expect(
      preflightValidationTransition({ validation_state: 'rejected' }, 'technically_valid').reasons,
    ).toEqual(['rejected is terminal'])
    expect(
      preflightValidationTransition({ validation_state: 'technically_valid' }, 'rejected'),
    ).toEqual({ allowed: true, reasons: [], serverChecksPending: false })
    expect(
      preflightValidationTransition({ validation_state: 'pending' }, 'bogus').allowed,
    ).toBe(false)
  })

  it('requires an evidence support map and independent checkpoints for independent validity', () => {
    const missingMap = preflightValidationTransition(
      { validation_state: 'pending', tolerance_profile_ref: 'measurement/standard-v1' },
      'technically_valid',
    )
    expect(missingMap.allowed).toBe(false)
    expect(missingMap.reasons).toContain('region-level evidence support map is required')

    const noCheckpoints = preflightValidationTransition(
      {
        validation_state: 'technically_valid',
        tolerance_profile_ref: 'measurement/standard-v1',
        evidence_support_map: measuredMap,
        resolution: 0.02,
      },
      'independently_valid',
    )
    expect(noCheckpoints.allowed).toBe(false)
    expect(noCheckpoints.reasons).toContain(
      'independently_valid requires accuracy_input with independent checkpoints',
    )

    const ok = preflightValidationTransition(
      {
        validation_state: 'technically_valid',
        tolerance_profile_ref: 'measurement/standard-v1',
        evidence_support_map: measuredMap,
        resolution: 0.02,
        accuracy_input: {
          resolution_m: 0.02,
          capture_method: 'drone',
          independent_checkpoints: [{ id: 'cp-1', residual_m: 0.03 }],
        },
      },
      'independently_valid',
    )
    expect(ok.allowed).toBe(true)
    expect(ok.serverChecksPending).toBe(true)
  })

  it('summarizes adversarial findings without hiding blocking codes', () => {
    const report = {
      passed: false,
      findings: [
        { code: 'digest_conflation', severity: 'blocking', detail: 'digests must stay distinct', blocking: true },
        { code: 'note', severity: 'warning', detail: 'informational', blocking: false },
      ],
    }
    expect(blockingAdversarialFindings(report)).toHaveLength(1)
    expect(summarizeAdversarialReport(report)).toContain('digest_conflation')
    expect(summarizeAdversarialReport({ passed: true, findings: [] })).toBe(
      'Adversarial checks passed',
    )
  })
})

describe('reconstruction amendment API client', () => {
  it('signs and posts capture-task planning requests with snake_case fields', async () => {
    let capturedUrl = ''
    let capturedInit: RequestInit | undefined
    const fetchMock = vi.fn(async (input: string, init?: RequestInit) => {
      capturedUrl = input
      capturedInit = init
      return new Response(
        JSON.stringify([
          {
            id: 'uuid-1',
            task_id: 'capture-1',
            source_package_id: null,
            source_component_id: null,
            region_id: 'roof-1',
            priority: 1,
            reason: 'model_reported',
            current_status: 'model_reported',
            current_provenance: 'reconstructed',
            target_profile: 'measurement/standard-v1',
            required_uncertainty_m: 0.5,
            recommended_actions: ['survey'],
            acceptance_criteria: ['<= 0.5 m'],
            status: 'open',
            created_by: 'wallet-1',
            created_at: '2026-12-27T00:00:00Z',
            updated_at: '2026-12-27T00:00:00Z',
          },
        ]),
        { status: 201 },
      )
    })
    vi.stubGlobal('fetch', fetchMock)
    const s = signer()
    const tasks = await planCaptureTasks(
      {
        source_package_id: 'comp-1',
        tolerance_profile_ref: 'measurement/standard-v1',
      },
      s,
    )
    expect(tasks[0].priority).toBe(1)
    expect(capturePriorityLabel(tasks[0].priority)).toMatch(/physical evidence gap/i)
    expect(capturedUrl).toMatch(/\/reconstruction\/capture-tasks\/plan$/)
    expect(capturedInit?.method).toBe('POST')
    const headers = capturedInit?.headers as Record<string, string>
    expect(headers.Authorization).toMatch(/^Signature /)
    expect(headers['x-wallet']).toBe('wallet-1')
    expect(headers['Content-Type']).toBe('application/json')
    expect(s.signMessage).toHaveBeenCalledTimes(1)
    const signedBody = String(capturedInit?.body)
    expect(JSON.parse(signedBody)).toEqual({
      source_package_id: 'comp-1',
      tolerance_profile_ref: 'measurement/standard-v1',
    })
  })

  it('builds alias-safe paths and signed validation-state payloads', async () => {
    const calls: Array<{ url: string; init?: RequestInit }> = []
    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: string, init?: RequestInit) => {
        calls.push({ url: input, init })
        return new Response(JSON.stringify({ id: 'uuid', validation_state: 'technically_valid' }), {
          status: 200,
        })
      }),
    )
    await getComponentByAlias('a'.repeat(64))
    expect(calls[0].url).toMatch(new RegExp(`/components/${'a'.repeat(64)}$`))
    expect(calls[0].init?.method).toBe('GET')

    const s = signer()
    await updateComponentValidationState('comp/with space', 'technically_valid', s, 'checked')
    expect(calls[1].url).toMatch(/\/components\/comp%2Fwith%20space\/validation-state$/)
    expect(JSON.parse(String(calls[1].init?.body))).toEqual({
      to_state: 'technically_valid',
      reason: 'checked',
    })

    await updateComponentValidationState('comp-1', 'rejected', s)
    expect(JSON.parse(String(calls[2].init?.body))).toEqual({ to_state: 'rejected' })
  })

  it('encodes list query filters and exposes typed errors with server detail', async () => {
    const urls: string[] = []
    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: string) => {
        urls.push(input)
        return new Response(JSON.stringify([]), { status: 200 })
      }),
    )
    await listCaptureTasks({ status: 'open', source_component_id: 'comp-1' })
    await listConflicts('open', 'comp-2')
    expect(urls[0]).toMatch(/capture-tasks\?status=open&source_component_id=comp-1$/)
    expect(urls[1]).toMatch(/cad\/conflicts\?status=open&target_asset_id=comp-2$/)

    vi.stubGlobal(
      'fetch',
      vi.fn(async () =>
        new Response(JSON.stringify({ error: 'design-only profile cannot claim validation' }), {
          status: 400,
          statusText: 'Bad Request',
        }),
      ),
    )
    const error = await updateComponentValidationState('comp-1', 'technically_valid', signer()).catch(
      (err: unknown) => err,
    )
    expect(error).toBeInstanceOf(ReconstructionAmendmentApiError)
    expect((error as ReconstructionAmendmentApiError).status).toBe(400)
    expect((error as Error).message).toContain('design-only profile cannot claim validation')
    expect((error as Error).message).toContain('failed (400)')
  })
})
