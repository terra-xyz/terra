import { useEffect, useMemo, useState } from 'react'
import { Link } from 'react-router-dom'
import { PublicKey } from '@solana/web3.js'
import {
  AlertTriangle,
  Boxes,
  CheckCircle2,
  FilePlus2,
  Gauge,
  Link2,
  RotateCcw,
  ScrollText,
  ShieldCheck,
} from 'lucide-react'
import {
  DEFAULT_GEOMETRY_QUOROM,
  DEMO_VALIDATORS,
  ELEVATION_SOURCES,
  GEOMETRY_SOURCES,
  MAX_GEOMETRY_VERSIONS,
  MAX_MANIFEST_ARTIFACTS,
  SPATIAL_DIMENSIONS,
  elevationInvariants,
  labShape,
  useLabVault,
  type LabResult,
} from '../../lib/labStore'
import { sha256Bytes, sha256Hex, type LonLat } from '../../lib/geo'
import { reportTx } from '../../lib/txStore'
import QuorumRing from './QuorumRing'
import {
  Field,
  Pill,
  Segmented,
  SelectControl,
  Toggle,
} from '../ui/DesignKit'

function ShapePreview({ ring }: { ring: LonLat[] }) {
  const { points, areaLabel } = useMemo(() => {
    const lons = ring.map((p) => p[0])
    const lats = ring.map((p) => p[1])
    const minLon = Math.min(...lons)
    const maxLon = Math.max(...lons)
    const minLat = Math.min(...lats)
    const maxLat = Math.max(...lats)
    const spanLon = maxLon - minLon || 1e-6
    const spanLat = maxLat - minLat || 1e-6
    const pad = 10
    const w = 280
    const h = 150
    const pts = ring
      .map(([lon, lat]) => {
        const x = pad + ((lon - minLon) / spanLon) * (w - 2 * pad)
        const y = h - pad - ((lat - minLat) / spanLat) * (h - 2 * pad)
        return `${x.toFixed(1)},${y.toFixed(1)}`
      })
      .join(' ')
    const closed =
      ring.length > 1 &&
      ring[0][0] === ring[ring.length - 1][0] &&
      ring[0][1] === ring[ring.length - 1][1]
    return {
      points: pts,
      areaLabel: `${ring.length - (closed ? 1 : 0)} vertices · bbox ${spanLon.toFixed(4)}° × ${spanLat.toFixed(4)}°`,
    }
  }, [ring])

  return (
    <div className="labx-shape">
      <svg viewBox="0 0 280 150" role="img" aria-label="Parcel geometry preview">
        <defs>
          <linearGradient id="labx-shape-fill" x1="0" y1="0" x2="1" y2="1">
            <stop stopColor="#22c55e" stopOpacity=".28" />
            <stop offset="1" stopColor="#0ea5e9" stopOpacity=".1" />
          </linearGradient>
        </defs>
        <polygon points={points} fill="url(#labx-shape-fill)" stroke="#16a34a" strokeWidth="2" strokeLinejoin="round" />
      </svg>
      <p>{areaLabel}</p>
    </div>
  )
}

function ResultNote({ result }: { result: LabResult | null }) {
  if (!result) return null
  return (
    <div className={`nx-alert ${result.ok ? 'nx-alert-ok' : 'nx-alert-err'}`} role="status">
      {result.ok ? <CheckCircle2 size={15} /> : <AlertTriangle size={15} />}
      <span>{result.msg}</span>
    </div>
  )
}

export default function GeometryVault() {
  const v = useLabVault()
  const [msg, setMsg] = useState<LabResult | null>(null)
  const [dim, setDim] = useState('1')
  const [elevMin, setElevMin] = useState(0)
  const [elevMax, setElevMax] = useState(1200)
  const [source, setSource] = useState('3')
  const [vDim, setVDim] = useState('1')
  const [storageRef, setStorageRef] = useState('')
  const [vElevMin, setVElevMin] = useState(40)
  const [vElevMax, setVElevMax] = useState(860)
  const [vElevSource, setVElevSource] = useState('1')
  const [fromEvidence, setFromEvidence] = useState(false)
  const [artifactCount, setArtifactCount] = useState(1)
  const [quorumInput, setQuorumInput] = useState(String(DEFAULT_GEOMETRY_QUOROM))
  const [inspected, setInspected] = useState<number | null>(null)
  const [keys, setKeys] = useState<{ authorityB58: string; validatorB58: string } | null>(null)

  useEffect(() => {
    let cancelled = false
    ;(async () => {
      const [authority, validator] = await Promise.all([
        sha256Bytes('terra-lab-registrar'),
        sha256Bytes('terra-lab-validator'),
      ])
      if (cancelled) return
      setKeys({
        authorityB58: new PublicKey(authority).toBase58(),
        validatorB58: new PublicKey(validator).toBase58(),
      })
    })()
    return () => {
      cancelled = true
    }
  }, [])

  const shape = useMemo(() => labShape(v.shapeIndex), [v.shapeIndex])
  const [digest, setDigest] = useState<string | null>(null)
  useEffect(() => {
    let cancelled = false
    sha256Hex(JSON.stringify(shape)).then((d) => {
      if (!cancelled) setDigest(d)
    })
    return () => {
      cancelled = true
    }
  }, [shape])

  const inspectedEntry =
    inspected !== null ? (v.versions.find((entry) => entry.version === inspected) ?? null) : null
  const focusEntry =
    inspectedEntry ?? (v.versions.length > 0 ? v.versions[v.versions.length - 1] : null)
  const nextIndex = v.versions.length
  const activeStorageRef = storageRef.trim() || `postgis://lab/geometry-v${nextIndex}.geojson`
  const required = focusEntry?.required ?? (v.quorumConfig > 0 ? v.quorumConfig : DEFAULT_GEOMETRY_QUOROM)

  const invariants = useMemo(() => {
    const assetMin = v.initialized ? v.elevationMinMm : Math.round(elevMin * 1000)
    const assetMax = v.initialized ? v.elevationMaxMm : Math.round(elevMax * 1000)
    return elevationInvariants(
      Number(vElevSource),
      Number(vDim),
      Math.round(vElevMin * 1000),
      Math.round(vElevMax * 1000),
      assetMin,
      assetMax,
    )
  }, [elevMax, elevMin, v.initialized, v.elevationMaxMm, v.elevationMinMm, vDim, vElevMax, vElevMin, vElevSource])

  const nextValidator = focusEntry
    ? DEMO_VALIDATORS.find((validator) => !focusEntry.attestors.includes(validator))
    : undefined

  const run = (handlers: () => LabResult, ix: string) => {
    const result = handlers()
    setMsg(result)
    reportTx(ix, result.ok, result.msg)
  }

  return (
    <div className="labx-grid">
      <div className="labx-column">
        <section className="nx-panel labx-card">
          <div className="nx-panel-head">
            <span className="nx-panel-title"><Boxes size={14} /> Current geometry shape</span>
            <div className="labx-card-actions">
              <button
                type="button"
                className="nx-btn nx-btn-secondary nx-btn-sm"
                onClick={v.nextShape}
              >
                New shape
              </button>
              <Link className="nx-btn nx-btn-ghost nx-btn-sm" to="/lab/land?v=claim">
                Land view ↗
              </Link>
            </div>
          </div>
          <div className="nx-panel-body">
            <ShapePreview ring={shape} />
            <div className="labx-hash-row">
              <span>sha256(ring)</span>
              <code title={digest ?? ''}>{digest ? `${digest.slice(0, 34)}…` : 'hashing…'}</code>
            </div>
          </div>
        </section>

        {!v.initialized ? (
          <form
            className="nx-panel labx-card"
            onSubmit={(event) => {
              event.preventDefault()
              run(
                () =>
                  v.initAsset(
                    keys?.authorityB58 ?? '',
                    Number(dim),
                    Math.round(elevMin * 1000),
                    Math.round(elevMax * 1000),
                  ),
                'init_spatial_asset',
              )
            }}
          >
            <div className="nx-panel-head">
              <span className="nx-panel-title">1 · Initialize spatial asset</span>
              <Pill tone="info">permissionless anchor</Pill>
            </div>
            <div className="nx-panel-body labx-form">
              <p className="nx-panel-note">
                Anchor the parcel PDA <span className="nx-mono">[&quot;spatial_asset&quot;, parcel]</span> with its
                dimensional model and elevation envelope.
              </p>
              <Field label="Dimensionality">
                <SelectControl
                  ariaLabel="Asset dimensionality"
                  value={dim}
                  onChange={setDim}
                  options={SPATIAL_DIMENSIONS.map((d) => ({
                    value: String(d.code),
                    label: `${d.code} · ${d.label}`,
                    hint: d.note,
                  }))}
                />
              </Field>
              <div className="labx-field-grid">
                <Field label="Elevation min (m)">
                  <input
                    className="nx-input"
                    type="number"
                    value={elevMin}
                    onChange={(event) => setElevMin(Number(event.target.value) || 0)}
                  />
                </Field>
                <Field label="Elevation max (m)">
                  <input
                    className="nx-input"
                    type="number"
                    value={elevMax}
                    onChange={(event) => setElevMax(Number(event.target.value) || 0)}
                  />
                </Field>
              </div>
              <button type="submit" className="nx-btn nx-btn-primary" disabled={!keys}>
                <Boxes size={14} /> Initialize asset
              </button>
              <ResultNote result={msg} />
            </div>
          </form>
        ) : (
          <section className="nx-panel labx-card">
            <div className="nx-panel-head">
              <span className="nx-panel-title">
                <FilePlus2 size={14} /> 2 · Append geometry version
              </span>
              <Pill tone={fromEvidence ? 'info' : 'neutral'}>
                {fromEvidence ? 'from evidence' : 'standalone'}
              </Pill>
            </div>
            <div className="nx-panel-body labx-form">
              <div className="labx-field-grid">
                <Field label="Geometry source">
                  <SelectControl
                    ariaLabel="Geometry source"
                    value={source}
                    onChange={setSource}
                    options={GEOMETRY_SOURCES.map((s) => ({
                      value: String(s.code),
                      label: `${s.code} · ${s.label}`,
                    }))}
                  />
                </Field>
                <Field label="Dimension">
                  <SelectControl
                    ariaLabel="Version dimension"
                    value={vDim}
                    onChange={setVDim}
                    options={SPATIAL_DIMENSIONS.map((d) => ({
                      value: String(d.code),
                      label: `${d.code} · ${d.label}`,
                      hint: d.note,
                    }))}
                  />
                </Field>
              </div>
              <Field label="Storage reference" hint="1–128 characters · postgis:// / ipfs:// / https://">
                <input
                  className="nx-input nx-input-mono"
                  value={storageRef}
                  placeholder={activeStorageRef}
                  onChange={(event) => setStorageRef(event.target.value)}
                />
              </Field>

              <div className="labx-subblock">
                <div className="labx-subblock-head">
                  <Gauge size={13} /> Elevation provenance
                  <Pill tone="info">RFC-013 Phase B</Pill>
                </div>
                <div className="labx-field-grid labx-field-grid--three">
                  <Field label="Elev min (m)">
                    <input
                      className="nx-input"
                      type="number"
                      value={vElevMin}
                      onChange={(event) => setVElevMin(Number(event.target.value) || 0)}
                    />
                  </Field>
                  <Field label="Elev max (m)">
                    <input
                      className="nx-input"
                      type="number"
                      value={vElevMax}
                      onChange={(event) => setVElevMax(Number(event.target.value) || 0)}
                    />
                  </Field>
                  <Field label="Elevation source">
                    <SelectControl
                      ariaLabel="Elevation source"
                      value={vElevSource}
                      onChange={setVElevSource}
                      options={ELEVATION_SOURCES.map((s) => ({
                        value: String(s.code),
                        label: `${s.code} · ${s.label}`,
                      }))}
                    />
                  </Field>
                </div>
                <div className="labx-invariants">
                  {invariants.map((inv) => (
                    <span key={inv.id} className={inv.ok ? 'ok' : 'bad'}>
                      {inv.ok ? '✓' : '✗'} {inv.label}
                    </span>
                  ))}
                </div>
              </div>

              <div className="labx-subblock">
                <div className="labx-subblock-head">
                  <Link2 size={13} /> Evidence anchor
                </div>
                <Toggle
                  checked={fromEvidence}
                  onChange={setFromEvidence}
                  label="Append from evidence"
                  hint="Uses task + manifest PDAs and requires a non-empty manifest."
                />
                <div className="labx-inline-controls">
                  <Field label="Artifact count">
                    <input
                      className="nx-input"
                      type="number"
                      min={0}
                      max={MAX_MANIFEST_ARTIFACTS}
                      value={artifactCount}
                      onChange={(event) => setArtifactCount(Number(event.target.value) || 0)}
                    />
                  </Field>
                  <button
                    type="button"
                    className="nx-btn nx-btn-secondary nx-btn-sm"
                    onClick={() => run(() => v.submitManifest(artifactCount), 'submit_evidence_manifest')}
                  >
                    <ScrollText size={13} /> Submit manifest
                  </button>
                  <Pill
                    tone={
                      v.manifestNonce === null
                        ? 'warn'
                        : v.manifestArtifacts >= 1
                          ? 'ok'
                          : 'err'
                    }
                  >
                    {v.manifestNonce === null
                      ? 'no manifest'
                      : `#${v.manifestNonce} · ${v.manifestArtifacts} artifacts`}
                  </Pill>
                </div>
                <Toggle
                  checked={v.taskCancelled}
                  onChange={v.setTaskCancelled}
                  label="Cancel verification task (terminal)"
                  hint="Anchored appends then fail with TaskAlreadyFinalized (6174)."
                />
              </div>

              <div className="labx-subblock">
                <div className="labx-subblock-head">
                  <Gauge size={13} /> Quorum config
                </div>
                <div className="labx-inline-controls">
                  <Field label="Required attestations">
                    <input
                      className="nx-input"
                      type="number"
                      min={1}
                      max={8}
                      value={quorumInput}
                      onChange={(event) => setQuorumInput(event.target.value)}
                    />
                  </Field>
                  <button
                    type="button"
                    className="nx-btn nx-btn-secondary nx-btn-sm"
                    onClick={() =>
                      run(() => v.setQuorumConfig(Number(quorumInput)), 'set_quorum_config')
                    }
                  >
                    Set global required
                  </button>
                  <Pill tone={v.quorumConfig > 0 ? 'info' : 'warn'}>
                    {v.quorumConfig > 0 ? `global = ${v.quorumConfig}` : 'fallback = 2'}
                  </Pill>
                </div>
              </div>

              <div className="labx-append-row">
                <span className="nx-muted">
                  Version cursor <strong>{v.versions.length}</strong> / {MAX_GEOMETRY_VERSIONS}
                </span>
                <button
                  type="button"
                  className="nx-btn nx-btn-primary"
                  disabled={!keys}
                  onClick={async () => {
                    const result = await v.appendVersion(
                      shape,
                      Number(source),
                      Number(vDim),
                      activeStorageRef,
                      keys?.validatorB58 ?? 'payer',
                      Math.round(vElevMin * 1000),
                      Math.round(vElevMax * 1000),
                      Number(vElevSource),
                      fromEvidence,
                    )
                    setMsg(result)
                    reportTx(
                      fromEvidence ? 'append_geometry_version_from_evidence' : 'append_geometry_version',
                      result.ok,
                      result.msg,
                    )
                  }}
                >
                  <FilePlus2 size={14} /> Anchor version {nextIndex}
                  {fromEvidence ? ' from evidence' : ''}
                </button>
              </div>
              <ResultNote result={msg} />
            </div>
          </section>
        )}
      </div>

      <div className="labx-column">
        <section className="nx-panel labx-card">
          <div className="nx-panel-head">
            <span className="nx-panel-title">Geometry history</span>
            <div className="labx-card-actions">
              <span className="nx-pill nx-pill-neutral">{v.versions.length} anchored</span>
              <button
                type="button"
                className="nx-icon-btn"
                title="Reset vault experiment"
                onClick={() => {
                  v.reset()
                  setMsg(null)
                  setStorageRef('')
                  setInspected(null)
                }}
              >
                <RotateCcw size={14} />
              </button>
            </div>
          </div>
          {v.versions.length === 0 ? (
            <div className="nx-empty">
              <Boxes size={20} />
              No geometry versions anchored yet. Initialize the asset, then append the first shape.
            </div>
          ) : (
            <div className="labx-history">
              {v.versions.map((entry) => {
                const active = inspected === entry.version
                return (
                  <div key={entry.version} className={`labx-version${active ? ' is-active' : ''}`}>
                    <button
                      type="button"
                      className="labx-version-main"
                      onClick={() => setInspected(entry.version)}
                      aria-pressed={active}
                    >
                      <span className="labx-version-head">
                        <strong>v{entry.version}</strong>
                        <span className="nx-muted">
                          {GEOMETRY_SOURCES[entry.source]?.label ?? '?'} ·{' '}
                          {SPATIAL_DIMENSIONS[entry.dimension]?.label ?? '?'}
                        </span>
                        <span className="labx-version-spacer" />
                        <Pill tone={entry.verified ? 'ok' : 'warn'}>
                          {entry.verified ? 'verified' : `${entry.attestors.length}/${entry.required}`}
                        </Pill>
                      </span>
                      <code className="labx-version-hash">{entry.geometryHash.slice(0, 28)}…</code>
                      <span className="labx-version-meta">
                        elev {entry.elevationMinMm}…{entry.elevationMaxMm} mm ·{' '}
                        {ELEVATION_SOURCES[entry.elevationSource]?.id ?? '?'} · {entry.storageReference}
                        {entry.evidenceManifest ? ` · ${entry.evidenceManifest}` : ''}
                      </span>
                      <span className="labx-quorum-dots" aria-hidden="true">
                        {Array.from({ length: entry.required }).map((_, index) => (
                          <i key={index} className={index < entry.attestors.length ? 'on' : ''} />
                        ))}
                      </span>
                    </button>
                    <div className="labx-version-actions">
                      {!entry.verified && (
                        <button
                          type="button"
                          className="nx-btn nx-btn-secondary nx-btn-sm"
                          disabled={!keys}
                          onClick={() => {
                            const validator = DEMO_VALIDATORS.find(
                              (candidate) => !entry.attestors.includes(candidate),
                            )
                            if (!validator) return
                            run(() => v.attestVersion(entry.version, validator), 'verify_geometry_version')
                          }}
                        >
                          <ShieldCheck size={13} /> Attest
                        </button>
                      )}
                      <Link className="nx-btn nx-btn-ghost nx-btn-sm" to={`/lab/land?v=${entry.version}`}>
                        Open land view ↗
                      </Link>
                    </div>
                  </div>
                )
              })}
            </div>
          )}
        </section>

        <section className="nx-panel labx-card">
          <div className="nx-panel-head">
            <span className="nx-panel-title">
              <ShieldCheck size={14} /> Validator quorum
            </span>
            <Segmented
              ariaLabel="Inspected version"
              value={inspected === null ? 'latest' : String(inspected)}
              onChange={(value) => setInspected(value === 'latest' ? null : Number(value))}
              options={[
                { value: 'latest', label: 'Latest' },
                ...v.versions.map((entry) => ({
                  value: String(entry.version),
                  label: `v${entry.version}`,
                })),
              ]}
            />
          </div>
          <div className="nx-panel-body">
            {focusEntry ? (
              <>
                <QuorumRing
                  attestors={focusEntry.attestors}
                  required={required}
                  verified={focusEntry.verified}
                  quorumConfig={v.quorumConfig}
                  validators={DEMO_VALIDATORS}
                  disabled={!focusEntry}
                  onAttest={(validator) =>
                    run(() => v.attestVersion(focusEntry.version, validator), 'verify_geometry_version')
                  }
                />
                {!focusEntry.verified && nextValidator && (
                  <p className="labx-hint">
                    Next attestation uses <span className="nx-mono">{nextValidator}</span>. Quorum flips
                    verified at {required} distinct validators.
                  </p>
                )}
              </>
            ) : (
              <div className="nx-empty">
                <ShieldCheck size={20} />
                Anchor a version to start collecting validator attestations.
              </div>
            )}
          </div>
        </section>
      </div>
    </div>
  )
}
