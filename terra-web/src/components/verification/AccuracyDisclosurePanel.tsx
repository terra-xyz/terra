import { useMemo, useState } from 'react'
import { AlertTriangle, Ruler } from 'lucide-react'
import {
  assessReconstructionAccuracy,
  controlDistribution,
  type AccuracyGrade,
  type ReconstructionCaptureMethod,
  type ReconstructionControlPoint,
  type ReconstructionAccuracyInput,
} from '../../lib/reconstructionAccuracy'

type ControlPreset = 'none' | 'two' | 'well-distributed' | 'clustered'
type CheckpointPreset = 'none' | 'meter' | 'centimeter'

const CAPTURE_METHODS: Array<{ value: ReconstructionCaptureMethod; label: string }> = [
  { value: 'phone', label: 'Phone capture' },
  { value: 'drone', label: 'Drone' },
  { value: 'lidar', label: 'LiDAR' },
  { value: 'satellite', label: 'Satellite' },
  { value: 'survey', label: 'Survey' },
  { value: 'unknown', label: 'Unknown' },
]

const CONTROL_POINTS: Record<ControlPreset, ReconstructionControlPoint[]> = {
  none: [],
  two: [
    { id: 'gcp-1', type: 'survey', x: 0.15, y: 0.15 },
    { id: 'gcp-2', type: 'survey', x: 0.85, y: 0.85 },
  ],
  'well-distributed': [
    { id: 'gcp-1', type: 'survey', x: 0.1, y: 0.1 },
    { id: 'gcp-2', type: 'gnss-rtk', x: 0.9, y: 0.1 },
    { id: 'gcp-3', type: 'survey', x: 0.9, y: 0.9 },
    { id: 'gcp-4', type: 'gnss-rtk', x: 0.1, y: 0.9 },
  ],
  clustered: [
    { id: 'gcp-1', type: 'survey', x: 0.42, y: 0.42 },
    { id: 'gcp-2', type: 'gnss-rtk', x: 0.43, y: 0.42 },
    { id: 'gcp-3', type: 'survey', x: 0.42, y: 0.43 },
    { id: 'gcp-4', type: 'gnss-rtk', x: 0.43, y: 0.43 },
  ],
}

const GRADE_TONE: Record<AccuracyGrade, string> = {
  'survey-grade': 'text-emerald-700',
  centimeter: 'text-emerald-700',
  decimeter: 'text-amber-700',
  meter: 'text-amber-700',
  unverified: 'text-red-600',
}

function optionalNumber(value: string): number | undefined {
  if (value.trim() === '') return undefined
  const parsed = Number(value)
  return Number.isFinite(parsed) ? parsed : undefined
}

export default function AccuracyDisclosurePanel() {
  const [captureMethod, setCaptureMethod] = useState<ReconstructionCaptureMethod>('phone')
  const [resolutionM, setResolutionM] = useState('0.03')
  const [crs, setCrs] = useState('EPSG:4326')
  const [elevationReference, setElevationReference] = useState('unknown')
  const [cameraCalibrated, setCameraCalibrated] = useState(false)
  const [processingQuality, setProcessingQuality] = useState<'low' | 'medium' | 'high' | 'unknown'>('medium')
  const [controlPreset, setControlPreset] = useState<ControlPreset>('none')
  const [checkpointPreset, setCheckpointPreset] = useState<CheckpointPreset>('none')
  const [relativeAccuracyM, setRelativeAccuracyM] = useState('')
  const [uncertaintyM, setUncertaintyM] = useState('0.15')
  const [claimedAbsoluteAccuracyM, setClaimedAbsoluteAccuracyM] = useState('0.02')

  const assessment = useMemo(() => {
    const input: ReconstructionAccuracyInput = {
      resolutionM: Number(resolutionM),
      captureMethod,
      cameraCalibrated,
      crs,
      elevationReference,
      processingQuality,
      controlPoints: CONTROL_POINTS[controlPreset],
      independentCheckpoints:
        checkpointPreset === 'none'
          ? []
          : checkpointPreset === 'meter'
            ? [{ id: 'check-1', residualM: 0.85 }]
            : [
                { id: 'check-1', residualM: 0.03 },
                { id: 'check-2', residualM: 0.035 },
              ],
      relativeAccuracyM: optionalNumber(relativeAccuracyM),
      uncertaintyM: optionalNumber(uncertaintyM),
      claimedAbsoluteAccuracyM: optionalNumber(claimedAbsoluteAccuracyM),
    }
    try {
      return { result: assessReconstructionAccuracy(input), error: null as string | null }
    } catch (error) {
      return {
        result: null,
        error: error instanceof Error ? error.message : String(error),
      }
    }
  }, [
    captureMethod,
    resolutionM,
    cameraCalibrated,
    crs,
    elevationReference,
    processingQuality,
    controlPreset,
    checkpointPreset,
    relativeAccuracyM,
    uncertaintyM,
    claimedAbsoluteAccuracyM,
  ])

  const distribution = controlDistribution(CONTROL_POINTS[controlPreset])

  return (
    <section className="dm-panel space-y-3" aria-label="Reconstruction accuracy disclosure">
      <div className="flex items-start gap-2">
        <Ruler size={16} className="mt-0.5 shrink-0" />
        <div>
          <h2 className="text-sm font-semibold">Reconstruction accuracy label</h2>
          <p className="text-xs text-muted">
            Resolution/GSD is not accuracy. Relative accuracy, absolute accuracy,
            resolution and uncertainty stay separate; verifier thresholds are
            configurable reference defaults, not protocol guarantees.
          </p>
        </div>
      </div>

      <div className="grid gap-3 sm:grid-cols-2">
        <label className="text-xs text-muted block">
          Capture method
          <select
            className="dm-input mt-1"
            value={captureMethod}
            onChange={(e) => setCaptureMethod(e.target.value as ReconstructionCaptureMethod)}
          >
            {CAPTURE_METHODS.map((method) => (
              <option key={method.value} value={method.value}>
                {method.label}
              </option>
            ))}
          </select>
        </label>
        <label className="text-xs text-muted block">
          Nominal resolution / GSD (m)
          <input
            className="dm-input mt-1"
            type="number"
            step="0.01"
            min="0"
            value={resolutionM}
            onChange={(e) => setResolutionM(e.target.value)}
          />
        </label>
        <label className="text-xs text-muted block">
          CRS
          <input
            className="dm-input mt-1"
            value={crs}
            onChange={(e) => setCrs(e.target.value)}
            placeholder="EPSG:32633"
          />
        </label>
        <label className="text-xs text-muted block">
          Elevation reference
          <input
            className="dm-input mt-1"
            value={elevationReference}
            onChange={(e) => setElevationReference(e.target.value)}
            placeholder="EGM2008 / WGS84-ELLIPSOID"
          />
        </label>
        <label className="text-xs text-muted block">
          Survey/RTK control points
          <select
            className="dm-input mt-1"
            value={controlPreset}
            onChange={(e) => setControlPreset(e.target.value as ControlPreset)}
          >
            <option value="none">None</option>
            <option value="two">Two survey points (fixed count)</option>
            <option value="well-distributed">Four well-distributed survey/RTK points</option>
            <option value="clustered">Four clustered points</option>
          </select>
          <span className="text-[10px] text-muted block mt-1">
            Distribution: {distribution}
          </span>
        </label>
        <label className="text-xs text-muted block">
          Independent checkpoints (held out)
          <select
            className="dm-input mt-1"
            value={checkpointPreset}
            onChange={(e) => setCheckpointPreset(e.target.value as CheckpointPreset)}
          >
            <option value="none">None</option>
            <option value="meter">Two checkpoints (0.85 m RMS)</option>
            <option value="centimeter">Two checkpoints (0.03 m RMS)</option>
          </select>
        </label>
        <label className="text-xs text-muted block">
          Relative accuracy (m, optional)
          <input
            className="dm-input mt-1"
            type="number"
            step="0.01"
            min="0"
            value={relativeAccuracyM}
            onChange={(e) => setRelativeAccuracyM(e.target.value)}
            placeholder="not measured"
          />
        </label>
        <label className="text-xs text-muted block">
          Uncertainty (m, optional)
          <input
            className="dm-input mt-1"
            type="number"
            step="0.01"
            min="0"
            value={uncertaintyM}
            onChange={(e) => setUncertaintyM(e.target.value)}
          />
        </label>
        <label className="text-xs text-muted block">
          Claimed absolute accuracy (m) — never trusted unvalidated
          <input
            className="dm-input mt-1"
            type="number"
            step="0.01"
            min="0"
            value={claimedAbsoluteAccuracyM}
            onChange={(e) => setClaimedAbsoluteAccuracyM(e.target.value)}
          />
        </label>
        <div className="text-xs text-muted space-y-1">
          <label className="flex items-center gap-2">
            <input
              type="checkbox"
              checked={cameraCalibrated}
              onChange={(e) => setCameraCalibrated(e.target.checked)}
            />
            Camera calibrated
          </label>
          <label className="flex items-center gap-2">
            <span>Processing quality</span>
            <select
              className="dm-input"
              value={processingQuality}
              onChange={(e) =>
                setProcessingQuality(
                  e.target.value as 'low' | 'medium' | 'high' | 'unknown',
                )
              }
            >
              <option value="low">low</option>
              <option value="medium">medium</option>
              <option value="high">high</option>
              <option value="unknown">unknown</option>
            </select>
          </label>
        </div>
      </div>

      {assessment.error ? (
        <p className="text-xs text-red-600">{assessment.error}</p>
      ) : (
        assessment.result && (
          <div className="space-y-2">
            <div className="grid gap-2 sm:grid-cols-2 lg:grid-cols-4">
              <div className="rounded border p-2">
                <div className="text-[10px] uppercase tracking-wide text-muted">Resolution</div>
                <div className="text-sm font-semibold">{assessment.result.resolution.valueM} m</div>
                <div className="text-[10px] text-muted">GSD, not accuracy</div>
              </div>
              <div className="rounded border p-2">
                <div className="text-[10px] uppercase tracking-wide text-muted">Relative</div>
                <div className="text-sm font-semibold">
                  {assessment.result.relative.valueM !== undefined
                    ? `${assessment.result.relative.valueM} m`
                    : 'not measured'}
                </div>
                <div className="text-[10px] text-muted">internal consistency only</div>
              </div>
              <div className="rounded border p-2">
                <div className="text-[10px] uppercase tracking-wide text-muted">Absolute</div>
                <div className={`text-sm font-semibold ${GRADE_TONE[assessment.result.absolute.grade]}`}>
                  {assessment.result.absolute.grade}
                </div>
                <div className="text-[10px] text-muted">
                  {assessment.result.absolute.valueM !== undefined
                    ? `RMS ${assessment.result.absolute.valueM.toFixed(3)} m · `
                    : ''}
                  {assessment.result.absolute.independentlyValidated
                    ? 'independently validated'
                    : 'not independently validated'}
                </div>
              </div>
              <div className="rounded border p-2">
                <div className="text-[10px] uppercase tracking-wide text-muted">Uncertainty</div>
                <div className="text-sm font-semibold">
                  {assessment.result.uncertainty
                    ? `±${assessment.result.uncertainty.valueM} m`
                    : 'not reported'}
                </div>
                <div className="text-[10px] text-muted">kept separate from accuracy</div>
              </div>
            </div>

            <div className="flex flex-wrap gap-1.5">
              {assessment.result.labels.map((label) => (
                <span key={label} className="text-[10px] px-1.5 py-0.5 rounded border">
                  {label}
                </span>
              ))}
            </div>

            {assessment.result.warnings.length > 0 && (
              <ul className="text-[11px] text-amber-700 space-y-1">
                {assessment.result.warnings.map((warning) => (
                  <li key={warning} className="flex gap-1.5">
                    <AlertTriangle size={12} className="mt-0.5 shrink-0" />
                    <span>{warning}</span>
                  </li>
                ))}
              </ul>
            )}
          </div>
        )
      )}

      <p className="text-[10px] text-muted">
        Reference policy assessed locally in the browser. Stored reconstruction jobs
        use the API assessment from the same discipline; phone capture without
        survey control is never labeled centimeter-grade.
      </p>
    </section>
  )
}
