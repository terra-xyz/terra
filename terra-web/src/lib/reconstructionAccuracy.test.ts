import { describe, expect, it } from 'vitest'
import {
  assessReconstructionAccuracy,
  controlDistribution,
  type ReconstructionControlPoint,
  type ReconstructionAccuracyInput,
} from './reconstructionAccuracy'

function surveyPoints(
  coords: Array<[number, number]>,
): ReconstructionControlPoint[] {
  return coords.map(([x, y], index) => ({
    id: `gcp-${index + 1}`,
    type: 'survey' as const,
    x,
    y,
  }))
}

function baseInput(
  overrides: Partial<ReconstructionAccuracyInput> = {},
): ReconstructionAccuracyInput {
  return {
    resolutionM: 0.01,
    captureMethod: 'drone',
    cameraCalibrated: true,
    crs: 'EPSG:32632',
    elevationReference: 'EGM2008',
    processingQuality: 'high',
    controlPoints: surveyPoints([
      [0.1, 0.1],
      [0.9, 0.1],
      [0.5, 0.9],
    ]),
    independentCheckpoints: [
      { id: 'cp-1', residualM: 0.02 },
      { id: 'cp-2', residualM: 0.03 },
      { id: 'cp-3', residualM: 0.04 },
    ],
    relativeAccuracyM: 0.015,
    uncertaintyM: 0.03,
    ...overrides,
  }
}

describe('reconstruction accuracy discipline', () => {
  it('never treats GSD alone or a claimed accuracy as verified absolute accuracy', () => {
    const result = assessReconstructionAccuracy(
      baseInput({
        captureMethod: 'phone',
        controlPoints: [],
        independentCheckpoints: [],
        relativeAccuracyM: undefined,
        uncertaintyM: undefined,
        crs: undefined,
        elevationReference: undefined,
        claimedAbsoluteAccuracyM: 0.02,
      }),
    )

    expect(result.resolution.valueM).toBe(0.01)
    expect(result.resolution.note).toMatch(/GSD; not an absolute accuracy claim/i)
    expect(result.absolute.grade).toBe('unverified')
    expect(result.absolute.valueM).toBeUndefined()
    expect(result.absolute.independentlyValidated).toBe(false)
    expect(result.warnings.join(' ')).toMatch(/claimed absolute accuracy/i)
    expect(result.warnings.join(' ')).toMatch(/CRS/i)
    expect(result.warnings.join(' ')).toMatch(/Elevation reference/i)
    expect(result.warnings.join(' ')).toMatch(/Uncertainty was not reported/i)
    expect(result.labels.join(' ')).not.toMatch(/absolute accuracy: (centimeter|survey-grade)/i)
  })

  it('does not treat a fixed two-GCP demonstration as sufficient', () => {
    const twoPoints = surveyPoints([
      [0.1, 0.1],
      [0.9, 0.9],
    ])
    expect(controlDistribution(twoPoints)).toBe('unknown')

    const result = assessReconstructionAccuracy(
      baseInput({ controlPoints: twoPoints }),
    )
    expect(result.absolute.controlDistribution).toBe('unknown')
    expect(result.absolute.grade).toBe('unverified')
    expect(result.warnings.join(' ')).toMatch(/point count alone is not sufficient/i)

    const goodCheckpoints = assessReconstructionAccuracy(
      baseInput({
        controlPoints: surveyPoints([
          [0.1, 0.1],
          [0.5, 0.1],
          [0.9, 0.1],
          [0.1, 0.9],
          [0.9, 0.9],
        ]),
        independentCheckpoints: [
          { id: 'cp-1', residualM: 0.03 },
          { id: 'cp-2', residualM: 0.03 },
        ],
      }),
    )
    expect(goodCheckpoints.absolute.controlDistribution).toBe('well-distributed')
    expect(goodCheckpoints.absolute.grade).toBe('centimeter')
  })

  it('rejects clustered, collinear, and duplicate control points', () => {
    const clustered = assessReconstructionAccuracy(
      baseInput({
        controlPoints: surveyPoints([
          [0.40, 0.40],
          [0.42, 0.42],
          [0.44, 0.44],
          [0.46, 0.46],
        ]),
      }),
    )
    expect(clustered.absolute.controlDistribution).toBe('clustered')
    expect(clustered.absolute.grade).toBe('unverified')

    const collinear = surveyPoints([
      [0.0, 0.0],
      [0.5, 0.5],
      [1.0, 1.0],
    ])
    expect(controlDistribution(collinear)).toBe('clustered')
    expect(
      assessReconstructionAccuracy(baseInput({ controlPoints: collinear })).absolute.grade,
    ).toBe('unverified')

    const duplicate = surveyPoints([
      [0.5, 0.5],
      [0.5, 0.5],
      [0.5, 0.5],
    ])
    expect(controlDistribution(duplicate)).toBe('clustered')

    // Non-survey points cannot satisfy the survey-control requirement.
    const consumerOnly = assessReconstructionAccuracy(
      baseInput({
        controlPoints: [
          { id: 'img-1', type: 'image', x: 0.1, y: 0.1 },
          { id: 'img-2', type: 'image', x: 0.9, y: 0.1 },
          { id: 'gnss-1', type: 'gnss-consumer', x: 0.5, y: 0.9 },
        ],
      }),
    )
    expect(consumerOnly.absolute.grade).toBe('unverified')
    expect(consumerOnly.warnings.join(' ')).toMatch(/No survey-grade or RTK control points/i)
  })

  it('certifies centimeter grade only with well-distributed survey control and independent checkpoints', () => {
    const result = assessReconstructionAccuracy(
      baseInput({ claimedAbsoluteAccuracyM: 0.01 }),
    )

    expect(result.resolution.valueM).toBe(0.01)
    expect(result.relative.valueM).toBe(0.015)
    expect(result.uncertainty?.valueM).toBe(0.03)
    expect(result.absolute.controlDistribution).toBe('well-distributed')
    expect(result.absolute.independentlyValidated).toBe(true)
    expect(result.absolute.valueM).toBeCloseTo(Math.sqrt((0.02 ** 2 + 0.03 ** 2 + 0.04 ** 2) / 3), 10)
    expect(result.absolute.grade).toBe('centimeter')
    expect(result.warnings.join(' ')).toMatch(/Claimed absolute accuracy.*ignored/i)
    expect(result.warnings.join(' ')).not.toMatch(/not certified|unverified/i)
    expect(result.labels.join(' ')).toMatch(/absolute accuracy: centimeter/i)
    expect(result.labels.join(' ')).toContain('resolution: 0.01 m (GSD, not accuracy)')
    expect(result.labels.join(' ')).toContain('relative accuracy: 0.015 m')
    expect(result.labels.join(' ')).toContain('uncertainty: ±0.03 m')
  })

  it('never automatically labels uncontrolled phone capture as centimeter grade', () => {
    const result = assessReconstructionAccuracy(
      baseInput({
        captureMethod: 'phone',
        controlPoints: [],
        independentCheckpoints: [
          { id: 'cp-1', residualM: 0.005 },
          { id: 'cp-2', residualM: 0.006 },
        ],
        cameraCalibrated: false,
      }),
    )
    expect(result.absolute.grade).toBe('unverified')
    expect(result.warnings.join(' ')).toMatch(/Phone capture without survey control/i)
    expect(result.warnings.join(' ')).toMatch(/Camera calibration is missing/i)
    expect(result.warnings.join(' ')).toMatch(/not certified/i)
    expect(result.labels.join(' ')).not.toMatch(/absolute accuracy: centimeter/i)
  })

  it('throws on invalid resolution and reports unverified when checkpoints are invalid or missing', () => {
    for (const bad of [0, -0.01, Number.NaN, Number.POSITIVE_INFINITY]) {
      expect(() =>
        assessReconstructionAccuracy(baseInput({ resolutionM: bad })),
      ).toThrow(/Resolution\/GSD/)
    }

    const noCheckpoints = assessReconstructionAccuracy(
      baseInput({ independentCheckpoints: [] }),
    )
    expect(noCheckpoints.absolute.independentlyValidated).toBe(false)
    expect(noCheckpoints.absolute.grade).toBe('unverified')
    expect(noCheckpoints.warnings.join(' ')).toMatch(/independent checkpoints are missing/i)

    const invalidCheckpoint = assessReconstructionAccuracy(
      baseInput({
        independentCheckpoints: [{ id: 'cp-1', residualM: Number.NaN }],
      }),
    )
    expect(invalidCheckpoint.absolute.independentlyValidated).toBe(false)
    expect(invalidCheckpoint.absolute.grade).toBe('unverified')
  })

  it('reports meter grade for large validated residuals and preserves uncertainty independently', () => {
    const result = assessReconstructionAccuracy(
      baseInput({
        captureMethod: 'satellite',
        resolutionM: 30,
        independentCheckpoints: [
          { id: 'cp-1', residualM: 4 },
          { id: 'cp-2', residualM: 6 },
        ],
        uncertaintyM: 8,
      }),
    )
    expect(result.absolute.grade).toBe('meter')
    expect(result.absolute.valueM).toBeCloseTo(Math.sqrt((16 + 36) / 2), 10)
    expect(result.resolution.valueM).toBe(30)
    expect(result.uncertainty?.valueM).toBe(8)
  })
})
