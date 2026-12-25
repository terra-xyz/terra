// Reconstruction accuracy discipline for RFC-013 / RFC-015 / Chapter 11.
//
// Resolution (GSD) is not accuracy. Relative accuracy (internal model
// consistency), absolute accuracy (real-world coordinate placement),
// resolution (smallest represented detail) and uncertainty (confidence in the
// measured geometry) are reported separately. No phone capture without survey
// control and independent checkpoints can receive a centimeter-grade absolute
// label, and a fixed control-point count is never treated as sufficient —
// spatial distribution and independent checkpoints are required.

export type ReconstructionCaptureMethod =
  | 'phone'
  | 'drone'
  | 'lidar'
  | 'satellite'
  | 'survey'
  | 'unknown'

export type ControlPointType =
  | 'survey'
  | 'gnss-rtk'
  | 'gnss-consumer'
  | 'image'
  | 'unknown'

export interface ReconstructionControlPoint {
  id: string
  type: ControlPointType
  /** Normalized component coordinates in [0,1] when available. */
  x?: number
  y?: number
  residualM?: number
}

export interface IndependentCheckpoint {
  id: string
  residualM: number
}

export interface ReconstructionAccuracyInput {
  /** Nominal ground sample distance / finest represented detail (metres). */
  resolutionM: number
  captureMethod: ReconstructionCaptureMethod
  cameraCalibrated?: boolean
  crs?: string
  elevationReference?: string
  processingQuality?: 'low' | 'medium' | 'high' | 'unknown'
  controlPoints?: ReconstructionControlPoint[]
  /** Checkpoints held out from calibration/registration; validates absolute error. */
  independentCheckpoints?: IndependentCheckpoint[]
  relativeAccuracyM?: number
  uncertaintyM?: number
  /** Claimed by a contributor/engine; never accepted without validation. */
  claimedAbsoluteAccuracyM?: number
}

export type AccuracyGrade =
  | 'survey-grade'
  | 'centimeter'
  | 'decimeter'
  | 'meter'
  | 'unverified'

export type ControlDistribution = 'well-distributed' | 'clustered' | 'unknown'

export interface AccuracyAssessment {
  resolution: { valueM: number; note: string }
  relative: { valueM?: number; note: string }
  absolute: {
    valueM?: number
    grade: AccuracyGrade
    independentlyValidated: boolean
    controlDistribution: ControlDistribution
  }
  uncertainty?: { valueM: number }
  warnings: string[]
  labels: string[]
}

const SURVEY_CONTROL_TYPES: readonly ControlPointType[] = ['survey', 'gnss-rtk']

function isFiniteNonNegative(value: number | undefined): value is number {
  return value !== undefined && Number.isFinite(value) && value >= 0
}

function surveyControl(points: ReconstructionControlPoint[]): ReconstructionControlPoint[] {
  return points.filter((point) => SURVEY_CONTROL_TYPES.includes(point.type))
}

/**
 * Spatial distribution check over normalized coordinates. A count threshold is
 * not enough: two points are collinear, clustered points have limited spread,
 * and missing coordinates yield `unknown`.
 */
export function controlDistribution(points: ReconstructionControlPoint[]): ControlDistribution {
  const located = points.filter(
    (point): point is ReconstructionControlPoint & { x: number; y: number } =>
      Number.isFinite(point.x) && Number.isFinite(point.y),
  )
  if (located.length < 3) return 'unknown'
  const xs = located.map((point) => point.x as number)
  const ys = located.map((point) => point.y as number)
  const spanX = Math.max(...xs) - Math.min(...xs)
  const spanY = Math.max(...ys) - Math.min(...ys)
  if (spanX < 0.2 || spanY < 0.2) return 'clustered'
  // Check whether points are effectively collinear (zero area triangle among
  // the widest pair and a third point).
  let maxCross = 0
  for (let i = 0; i < located.length; i++) {
    for (let j = i + 1; j < located.length; j++) {
      for (let k = j + 1; k < located.length; k++) {
        const ax = (located[j].x as number) - (located[i].x as number)
        const ay = (located[j].y as number) - (located[i].y as number)
        const bx = (located[k].x as number) - (located[i].x as number)
        const by = (located[k].y as number) - (located[i].y as number)
        maxCross = Math.max(maxCross, Math.abs(ax * by - ay * bx))
      }
    }
  }
  // Normalize by the bounding-box area to compare collinearity across scales.
  if (maxCross / (spanX * spanY) < 0.05) return 'clustered'
  return 'well-distributed'
}

function gradeFromRms(rms: number): AccuracyGrade {
  if (rms <= 0.02) return 'survey-grade'
  if (rms <= 0.05) return 'centimeter'
  if (rms <= 0.5) return 'decimeter'
  return 'meter'
}

function rmsOfCheckpoints(checkpoints: IndependentCheckpoint[]): number | undefined {
  if (checkpoints.length === 0) return undefined
  if (checkpoints.some((checkpoint) => !isFiniteNonNegative(checkpoint.residualM))) return undefined
  const meanSquare =
    checkpoints.reduce((sum, checkpoint) => sum + checkpoint.residualM ** 2, 0) /
    checkpoints.length
  return Math.sqrt(meanSquare)
}

/**
 * Assess reconstruction accuracy without turning GSD or a fixed GCP count into
 * protocol guarantees. Thresholds are configurable reference defaults for
 * verifier-side policy, not consensus rules.
 */
export function assessReconstructionAccuracy(
  input: ReconstructionAccuracyInput,
): AccuracyAssessment {
  if (!Number.isFinite(input.resolutionM) || input.resolutionM <= 0) {
    throw new Error('Resolution/GSD must be a positive finite number of metres.')
  }
  const warnings: string[] = []
  const labels: string[] = []
  const points = input.controlPoints ?? []
  const survey = surveyControl(points)
  const distribution = controlDistribution(survey)
  const checkpoints = input.independentCheckpoints ?? []
  const rms = rmsOfCheckpoints(checkpoints)

  const resolution = {
    valueM: input.resolutionM,
    note: 'Nominal spatial resolution / GSD; not an absolute accuracy claim.',
  }
  labels.push(`resolution: ${input.resolutionM} m (GSD, not accuracy)`)

  const relative =
    isFiniteNonNegative(input.relativeAccuracyM)
      ? {
          valueM: input.relativeAccuracyM,
          note: 'Internal model consistency only; does not establish real-world placement.',
        }
      : { note: 'Relative accuracy was not measured.' }
  if (relative.valueM !== undefined) labels.push(`relative accuracy: ${relative.valueM} m`)

  if (input.crs === undefined || !input.crs.trim() || input.crs.toLowerCase() === 'unknown') {
    warnings.push('CRS must be declared; absolute position/accuracy cannot be certified without it.')
  }
  if (
    input.elevationReference === undefined ||
    !input.elevationReference.trim() ||
    input.elevationReference.toLowerCase() === 'unknown'
  ) {
    warnings.push('Elevation reference must be declared (EGM2008, WGS84-ELLIPSOID, local or unknown).')
  }
  if (input.cameraCalibrated === false) {
    warnings.push('Camera calibration is missing; relative reconstruction quality is limited.')
  }
  if (input.processingQuality === 'low') {
    warnings.push('Low processing quality reported; do not present a high accuracy label.')
  }
  if (points.length > 0 && survey.length === 0) {
    warnings.push('No survey-grade or RTK control points; consumer/image points do not establish absolute control.')
  }
  if (points.length < 3) {
    warnings.push('Fewer than three located control points cannot demonstrate spatial distribution.')
  }
  if (distribution !== 'well-distributed') {
    warnings.push(
      `Control-point distribution is ${distribution}; point count alone is not sufficient for absolute accuracy.`,
    )
  }

  let absoluteValue: number | undefined
  let absoluteGrade: AccuracyGrade = 'unverified'
  let independentlyValidated = false
  const phoneWithoutControl =
    input.captureMethod === 'phone' &&
    (survey.length === 0 || distribution !== 'well-distributed')
  if (phoneWithoutControl) {
    warnings.push(
      'Phone capture without survey control can never automatically receive a centimeter-grade label.',
    )
  }

  if (rms === undefined) {
    warnings.push(
      'Absolute accuracy unverified: independent checkpoints are missing or invalid.',
    )
    if (input.claimedAbsoluteAccuracyM !== undefined) {
      warnings.push(
        `Claimed absolute accuracy (${input.claimedAbsoluteAccuracyM} m) is not accepted without independent checkpoints.`,
      )
    }
  } else {
    independentlyValidated = true
    absoluteValue = rms
    absoluteGrade = gradeFromRms(rms)
    if (input.claimedAbsoluteAccuracyM !== undefined) {
      warnings.push(
        'Claimed absolute accuracy was ignored; validated RMS is reported instead.',
      )
    }
    const surveyControlled = survey.length > 0 && distribution === 'well-distributed'
    if (!surveyControlled) {
      warnings.push(
        'Absolute accuracy not certified: well-distributed survey/RTK control is required in addition to independent checkpoints.',
      )
      absoluteGrade = 'unverified'
    }
    if (phoneWithoutControl) {
      absoluteGrade = 'unverified'
    }
  }

  const uncertainty = isFiniteNonNegative(input.uncertaintyM)
    ? { valueM: input.uncertaintyM }
    : undefined
  if (uncertainty) labels.push(`uncertainty: ±${uncertainty.valueM} m`)
  else warnings.push('Uncertainty was not reported; keep it separate from accuracy and resolution.')

  labels.push(
    `absolute accuracy: ${absoluteGrade}${absoluteValue !== undefined ? ` (RMS ${absoluteValue} m)` : ''}`,
  )

  return {
    resolution,
    relative,
    absolute: {
      valueM: absoluteValue,
      grade: absoluteGrade,
      independentlyValidated,
      controlDistribution: distribution,
    },
    uncertainty,
    warnings,
    labels,
  }
}
