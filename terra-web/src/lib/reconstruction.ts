// 3D reconstruction client (RFC-013 Ph.C/D): capture sessions, queued
// reconstruction jobs, and the resulting models. Model payloads live off-chain;
// `uri` points at a 3D Tiles tileset (or mesh) the globe can load.
//
// Wire types mirror the Rust API's snake_case JSON. Accuracy is reported
// separately from resolution (GSD) and model confidence; GSD alone is never an
// accuracy claim.

import { API_BASE } from './constants'
import { buildSignedHeaders, type WalletRequestSigner } from './signedRequest'
import type {
  AccuracyAssessment,
  AccuracyGrade,
  ControlDistribution,
  ControlPointType,
  IndependentCheckpoint,
  ReconstructionAccuracyInput,
  ReconstructionCaptureMethod,
  ReconstructionControlPoint,
} from './reconstructionAccuracy'

export interface CaptureSession {
  id: string
  parcel_id: string | null
  title: string | null
  captured_by: string | null
  captured_at: string | null
  media_count: number
  evidence_refs: string[]
  created_at: string
}

export interface ReconstructionJob {
  id: string
  capture_session_id: string
  status: string
  progress: number
  error: string | null
  artifact_uri: string | null
  created_at: string
  updated_at: string
}

export interface ThreeDModel {
  id: string
  parcel_id: string | null
  reconstruction_job_id: string | null
  uri: string
  format: string | null
  content_hash: string | null
  created_at: string
  /** Structured accuracy assessment mirrored from the draft, when present. */
  accuracy_assessment?: AccuracyAssessmentApi | null
}

// ---------------------------------------------------------------------------
// Accuracy wire types (snake_case, matching geo-engine)
// ---------------------------------------------------------------------------

export interface ReconstructionControlPointApi {
  id: string
  type: ControlPointType
  x?: number
  y?: number
  residual_m?: number
}

export interface IndependentCheckpointApi {
  id: string
  residual_m: number
}

export interface ReconstructionAccuracyInputApi {
  resolution_m: number
  capture_method: ReconstructionCaptureMethod
  camera_calibrated?: boolean
  crs?: string
  elevation_reference?: string
  processing_quality?: 'low' | 'medium' | 'high' | 'unknown'
  control_points?: ReconstructionControlPointApi[]
  independent_checkpoints?: IndependentCheckpointApi[]
  relative_accuracy_m?: number
  uncertainty_m?: number
  claimed_absolute_accuracy_m?: number
}

export interface AccuracyAssessmentApi {
  resolution: { value_m: number; note: string }
  relative: { value_m?: number; note: string }
  absolute: {
    value_m?: number
    grade: AccuracyGrade
    independently_validated: boolean
    control_distribution: ControlDistribution
  }
  uncertainty?: { value_m: number }
  warnings: string[]
  labels: string[]
}

function toControlPointApi(point: ReconstructionControlPoint): ReconstructionControlPointApi {
  return {
    id: point.id,
    type: point.type,
    ...(point.x !== undefined ? { x: point.x } : {}),
    ...(point.y !== undefined ? { y: point.y } : {}),
    ...(point.residualM !== undefined ? { residual_m: point.residualM } : {}),
  }
}

function toCheckpointApi(checkpoint: IndependentCheckpoint): IndependentCheckpointApi {
  return { id: checkpoint.id, residual_m: checkpoint.residualM }
}

/** Convert the UI's camelCase accuracy policy input to API snake_case. */
export function toReconstructionAccuracyInputApi(
  input: ReconstructionAccuracyInput,
): ReconstructionAccuracyInputApi {
  return {
    resolution_m: input.resolutionM,
    capture_method: input.captureMethod,
    ...(input.cameraCalibrated !== undefined
      ? { camera_calibrated: input.cameraCalibrated }
      : {}),
    ...(input.crs !== undefined ? { crs: input.crs } : {}),
    ...(input.elevationReference !== undefined
      ? { elevation_reference: input.elevationReference }
      : {}),
    ...(input.processingQuality !== undefined
      ? { processing_quality: input.processingQuality }
      : {}),
    ...(input.controlPoints !== undefined
      ? { control_points: input.controlPoints.map(toControlPointApi) }
      : {}),
    ...(input.independentCheckpoints !== undefined
      ? { independent_checkpoints: input.independentCheckpoints.map(toCheckpointApi) }
      : {}),
    ...(input.relativeAccuracyM !== undefined
      ? { relative_accuracy_m: input.relativeAccuracyM }
      : {}),
    ...(input.uncertaintyM !== undefined ? { uncertainty_m: input.uncertaintyM } : {}),
    ...(input.claimedAbsoluteAccuracyM !== undefined
      ? { claimed_absolute_accuracy_m: input.claimedAbsoluteAccuracyM }
      : {}),
  }
}

/** Convert an API accuracy assessment back to the shared camelCase shape. */
export function accuracyAssessmentFromApi(api: AccuracyAssessmentApi): AccuracyAssessment {
  return {
    resolution: { valueM: api.resolution.value_m, note: api.resolution.note },
    relative: {
      ...(api.relative.value_m !== undefined ? { valueM: api.relative.value_m } : {}),
      note: api.relative.note,
    },
    absolute: {
      ...(api.absolute.value_m !== undefined ? { valueM: api.absolute.value_m } : {}),
      grade: api.absolute.grade,
      independentlyValidated: api.absolute.independently_validated,
      controlDistribution: api.absolute.control_distribution,
    },
    ...(api.uncertainty ? { uncertainty: { valueM: api.uncertainty.value_m } } : {}),
    warnings: [...api.warnings],
    labels: [...api.labels],
  }
}

// ---------------------------------------------------------------------------
// Draft / completion wire types
// ---------------------------------------------------------------------------

export interface GeometryDraft {
  id: string
  reconstruction_job_id: string
  parcel_id: string | null
  method: string
  geometry_geojson: string
  geometry_hash: string
  storage_reference: string
  source: number
  dimension: number
  elevation_min_mm: number
  elevation_max_mm: number
  elevation_source: number
  anchor_status: string
  anchor_signature: string | null
  /** `deterministic`, `ai-inference`, or `ai-assisted` — provenance, not verification. */
  provenance_kind: string
  model_provider: string | null
  model_name: string | null
  model_version: string | null
  model_confidence: number | null
  accuracy_assessment: AccuracyAssessmentApi | null
  created_at: string
}

export interface AnchorPrep {
  program_id: string
  instruction: string
  accounts: {
    asset: string
    geometry_version: string
    payer: string
    system_program: string
  }
  next_version: number
  args: {
    geometry_hash: string
    source: number
    dimension: number
    storage_reference: string
    elevation_min_mm: number
    elevation_max_mm: number
    elevation_source: number
  }
}

export interface ReconstructionCompleteInput {
  artifact_uri?: string | null
  content_hash?: string | null
  format?: string | null
  capture_points?: Array<[number, number]> | null
  elevation_min_mm?: number | null
  elevation_max_mm?: number | null
  elevation_source?: number | null
  source?: number | null
  dimension?: number | null
  provenance_kind?: 'deterministic' | 'ai-inference' | 'ai-assisted' | null
  model_provider?: string | null
  model_name?: string | null
  model_version?: string | null
  model_confidence?: number | null
  accuracy?: ReconstructionAccuracyInputApi | null
}

export interface ReconstructionCompleteResponse {
  job: ReconstructionJob
  model: ThreeDModel | null
  draft: GeometryDraft
  accuracy_assessment: AccuracyAssessmentApi | null
  anchor_prep: AnchorPrep | null
}

/** Normalize draft accuracy into the shared assessment shape, if present. */
export function draftAccuracy(draft: GeometryDraft): AccuracyAssessment | null {
  return draft.accuracy_assessment
    ? accuracyAssessmentFromApi(draft.accuracy_assessment)
    : null
}

/** Convert a completion request written in camelCase into API snake_case. */
export function toReconstructionCompleteInput(input: {
  artifactUri?: string | null
  contentHash?: string | null
  format?: string | null
  capturePoints?: Array<[number, number]> | null
  elevationMinMm?: number | null
  elevationMaxMm?: number | null
  elevationSource?: number | null
  source?: number | null
  dimension?: number | null
  provenanceKind?: 'deterministic' | 'ai-inference' | 'ai-assisted' | null
  modelProvider?: string | null
  modelName?: string | null
  modelVersion?: string | null
  modelConfidence?: number | null
  accuracy?: ReconstructionAccuracyInput | null
}): ReconstructionCompleteInput {
  return {
    ...(input.artifactUri !== undefined ? { artifact_uri: input.artifactUri } : {}),
    ...(input.contentHash !== undefined ? { content_hash: input.contentHash } : {}),
    ...(input.format !== undefined ? { format: input.format } : {}),
    ...(input.capturePoints !== undefined ? { capture_points: input.capturePoints } : {}),
    ...(input.elevationMinMm !== undefined ? { elevation_min_mm: input.elevationMinMm } : {}),
    ...(input.elevationMaxMm !== undefined ? { elevation_max_mm: input.elevationMaxMm } : {}),
    ...(input.elevationSource !== undefined
      ? { elevation_source: input.elevationSource }
      : {}),
    ...(input.source !== undefined ? { source: input.source } : {}),
    ...(input.dimension !== undefined ? { dimension: input.dimension } : {}),
    ...(input.provenanceKind !== undefined ? { provenance_kind: input.provenanceKind } : {}),
    ...(input.modelProvider !== undefined ? { model_provider: input.modelProvider } : {}),
    ...(input.modelName !== undefined ? { model_name: input.modelName } : {}),
    ...(input.modelVersion !== undefined ? { model_version: input.modelVersion } : {}),
    ...(input.modelConfidence !== undefined
      ? { model_confidence: input.modelConfidence }
      : {}),
    ...(input.accuracy !== undefined
      ? { accuracy: input.accuracy ? toReconstructionAccuracyInputApi(input.accuracy) : input.accuracy }
      : {}),
  }
}

// ---------------------------------------------------------------------------
// Reads
// ---------------------------------------------------------------------------

export async function listModels(parcelId?: string): Promise<ThreeDModel[]> {
  const qs = parcelId ? `?parcel_id=${encodeURIComponent(parcelId)}` : ''
  const res = await fetch(`${API_BASE}/reconstruction/models${qs}`)
  if (!res.ok) throw new Error(`models list failed: ${res.status}`)
  return (await res.json()) as ThreeDModel[]
}

export async function listCaptureSessions(parcelId?: string): Promise<CaptureSession[]> {
  const qs = parcelId ? `?parcel_id=${encodeURIComponent(parcelId)}` : ''
  const res = await fetch(`${API_BASE}/reconstruction/sessions${qs}`)
  if (!res.ok) throw new Error(`sessions list failed: ${res.status}`)
  return (await res.json()) as CaptureSession[]
}

export async function getJob(id: string): Promise<ReconstructionJob> {
  const res = await fetch(`${API_BASE}/reconstruction/jobs/${id}`)
  if (!res.ok) throw new Error(`job fetch failed: ${res.status}`)
  return (await res.json()) as ReconstructionJob
}

export async function getJobDraft(id: string): Promise<GeometryDraft> {
  const res = await fetch(`${API_BASE}/reconstruction/jobs/${id}/draft`)
  if (!res.ok) throw new Error(`draft fetch failed: ${res.status}`)
  return (await res.json()) as GeometryDraft
}

// ---------------------------------------------------------------------------
// Writes (SignedRequest)
// ---------------------------------------------------------------------------

function errorDetail(body: unknown, fallback: string): string {
  if (body && typeof body === 'object') {
    const record = body as Record<string, unknown>
    for (const key of ['error', 'message']) {
      if (typeof record[key] === 'string') return record[key] as string
    }
  }
  return fallback
}

/**
 * Complete a leased reconstruction job with a signed draft payload. Accuracy
 * input is optional; when supplied the server assesses it with the shared
 * verifier-side policy and rejects invalid resolution/GSD values.
 */
export async function completeReconstructionJob(
  id: string,
  input: ReconstructionCompleteInput,
  signer: WalletRequestSigner,
): Promise<ReconstructionCompleteResponse> {
  const path = `/reconstruction/jobs/${encodeURIComponent(id)}/complete`
  const body = JSON.stringify(input)
  const headers = await buildSignedHeaders(
    'POST',
    path,
    body,
    signer.signMessage,
    signer.wallet,
  )
  const res = await fetch(`${API_BASE}${path}`, {
    method: 'POST',
    body,
    headers: { 'Content-Type': 'application/json', ...headers },
  })
  if (!res.ok) {
    let detail = res.statusText
    try {
      detail = errorDetail(await res.json(), detail)
    } catch {
      /* non-JSON error body */
    }
    throw new Error(`complete failed (${res.status}): ${detail}`)
  }
  return (await res.json()) as ReconstructionCompleteResponse
}
