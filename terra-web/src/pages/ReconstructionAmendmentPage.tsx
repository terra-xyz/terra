// /reconstruction — workspace for the 2026-12-26 reconstruction amendment
// (RFC-013 / RFC-014 / RFC-015 / Book of Intents Chapter 11).
//
// Every client-side computation on this page is a presentation or preflight
// helper. The geo-engine and API remain authoritative for package conformance,
// digest identity, tolerance/validation predicates, offer eligibility and
// conflict handling. Nothing here turns resolution (GSD), model confidence,
// human-authored geometry or sponsorship into protocol truth.

import { useCallback, useEffect, useState, type FormEvent, type ReactNode } from 'react'
import {
  AlertTriangle,
  Building2,
  CheckCircle2,
  Cloud,
  Database,
  HardDrive,
  Loader2,
  Play,
  RefreshCw,
  ShieldAlert,
  Wrench,
} from 'lucide-react'
import { useWallet } from '../lib/wallet'
import type { WalletRequestSigner } from '../lib/signedRequest'
import {
  TOLERANCE_PROFILES,
  capturePriorityLabel,
  createOffer,
  createTask,
  digestConflationErrors,
  digestIdentities,
  explainOfferEligibility,
  getComponentByAlias,
  listBenchmarks,
  listCadSources,
  listCaptureTasks,
  listChangeSets,
  listConflicts,
  listOffers,
  listTasks,
  planCaptureTasks,
  preflightValidationTransition,
  previewTaskSelection,
  resolveConflict,
  selectOfferForTask,
  selectionOutcomeLabel,
  submitCadSource,
  submitChangeSet,
  summarizeSupportMap,
  updateComponentValidationState,
  validationStateLabel,
  type BenchmarkResponse,
  type CadBimSourceRow,
  type CaptureTaskRow,
  type ChangeSetResponse,
  type ChangeSetRow,
  type ComponentConflictRow,
  type ComponentRow,
  type ProviderOfferRow,
  type TaskRow,
} from '../lib/reconstructionAmendment'

function describeError(err: unknown): string {
  return err instanceof Error ? err.message : String(err)
}

function listFromText(value: string): string[] {
  return value
    .split(/[\n,]/)
    .map((entry) => entry.trim())
    .filter(Boolean)
}

function shortDigest(value: string | null | undefined): string {
  if (!value) return '—'
  return value.length <= 20 ? value : `${value.slice(0, 12)}…${value.slice(-6)}`
}

function finiteNumber(value: string, label: string): number {
  const parsed = Number(value)
  if (!Number.isFinite(parsed)) throw new Error(`${label} must be a finite number`)
  return parsed
}

const DEFAULT_GEOMETRY = JSON.stringify({
  crs: 'EPSG:4326',
  elevation_ref: 'EGM2008',
  vertical_units: 'm',
  precision: 7,
  type: 'Polygon',
  coordinates: [
    [
      [8.5, 47.4, 400.0],
      [8.6, 47.4, 401.0],
      [8.6, 47.5, 402.0],
      [8.5, 47.5, 401.0],
      [8.5, 47.4, 400.0],
    ],
  ],
})

function StatusPill({ ok, children }: { ok: boolean; children: ReactNode }) {
  return (
    <span
      className={`inline-flex items-center gap-1 rounded px-1.5 py-0.5 text-[10px] font-semibold ${
        ok ? 'bg-emerald-100 text-emerald-800' : 'bg-amber-100 text-amber-900'
      }`}
    >
      {children}
    </span>
  )
}

export default function ReconstructionAmendmentPage() {
  const { publicKey, signMessage, connected } = useWallet()
  const signer: WalletRequestSigner | null =
    publicKey && signMessage ? { wallet: publicKey.toBase58(), signMessage } : null

  const [busy, setBusy] = useState<string | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [notice, setNotice] = useState<string | null>(null)

  // ---- Package lookup / digests / validation state ----
  const [alias, setAlias] = useState('')
  const [pkg, setPkg] = useState<ComponentRow | null>(null)
  const [toState, setToState] = useState('technically_valid')
  const [transitionReason, setTransitionReason] = useState('')

  // ---- Capture tasking ----
  const [captureAlias, setCaptureAlias] = useState('')
  const [captureProfile, setCaptureProfile] = useState('measurement/standard-v1')
  const [captureTasks, setCaptureTasks] = useState<CaptureTaskRow[]>([])

  // ---- Compute market ----
  const [offers, setOffers] = useState<ProviderOfferRow[]>([])
  const [tasks, setTasks] = useState<TaskRow[]>([])
  const [benchmarks, setBenchmarks] = useState<BenchmarkResponse[]>([])
  const [offerForm, setOfferForm] = useState({
    provider_id: '',
    capability_class: 'gpu',
    price: '500',
    expected_hours: '1',
    risk: '0.05',
    privacy_classes: 'private',
    output_profiles: 'standard',
    accepted_task_profile: true,
    privacy_ok: true,
    acceptance_ok: true,
    sponsored: false,
  })
  const [taskForm, setTaskForm] = useState({
    task_id: '',
    capability_classes: 'gpu',
    privacy_requirement: 'private',
    output_profile: 'standard',
    max_cost: '1000',
    deadline_hours: '2',
    min_quality: 'standard',
    input_digests: '',
    processing_manifest_digest: '',
    dependencies: '',
  })

  // ---- CAD/BIM, change sets, conflicts ----
  const [cadSources, setCadSources] = useState<CadBimSourceRow[]>([])
  const [changeSets, setChangeSets] = useState<ChangeSetRow[]>([])
  const [conflicts, setConflicts] = useState<ComponentConflictRow[]>([])
  const [cadForm, setCadForm] = useState({
    component_id: '',
    physical_entity_id: '',
    source_format: 'application/ifc',
    authoring_tool: 'Blender',
    authoring_tool_version: '4.2',
    units: 'm',
    crs: 'EPSG:4326',
    source_artifact_digest: '',
    geometry: DEFAULT_GEOMETRY,
    semantic_hierarchy: 'site, building, facade',
    conversion_loss: 'unsupported-entity:IfcBuildingElementProxy',
  })
  const [changeForm, setChangeForm] = useState({
    target_asset_id: '',
    base_package_version: 'v1',
    added: '',
    changed: '',
    removed: '',
    source_artifact_digest: '',
    all_components: '',
  })
  const [changeOutcome, setChangeOutcome] = useState<ChangeSetResponse | null>(null)

  const refreshPublicLists = useCallback(async () => {
    const results = await Promise.allSettled([
      listCaptureTasks(),
      listOffers(),
      listTasks(),
      listBenchmarks(),
      listCadSources(),
      listChangeSets(),
      listConflicts('open'),
    ])
    const [t, o, tk, b, cs, ch, cf] = results
    if (t.status === 'fulfilled') setCaptureTasks(t.value)
    if (o.status === 'fulfilled') setOffers(o.value)
    if (tk.status === 'fulfilled') setTasks(tk.value)
    if (b.status === 'fulfilled') setBenchmarks(b.value)
    if (cs.status === 'fulfilled') setCadSources(cs.value)
    if (ch.status === 'fulfilled') setChangeSets(ch.value)
    if (cf.status === 'fulfilled') setConflicts(cf.value)
  }, [])

  useEffect(() => {
    const timer = window.setTimeout(() => {
      void refreshPublicLists()
    }, 0)
    return () => window.clearTimeout(timer)
  }, [refreshPublicLists])

  function resetMessages() {
    setError(null)
    setNotice(null)
  }

  async function run(label: string, action: () => Promise<void>) {
    resetMessages()
    setBusy(label)
    try {
      await action()
    } catch (err) {
      setError(describeError(err))
    } finally {
      setBusy(null)
    }
  }

  // ---- Handlers ----
  function handleLookup(event: FormEvent) {
    event.preventDefault()
    void run('lookup', async () => {
      const row = await getComponentByAlias(alias.trim(), signer)
      setPkg(row)
      setToState(row.validation_state === 'pending' ? 'technically_valid' : row.validation_state === 'technically_valid' ? 'independently_valid' : 'rejected')
      setNotice(`Loaded ${row.component_id} (${row.validation_state})`)
    })
  }

  function handleTransition(event: FormEvent) {
    event.preventDefault()
    if (!pkg || !signer) return
    void run('transition', async () => {
      const updated = await updateComponentValidationState(
        pkg.component_id,
        toState,
        signer,
        transitionReason,
      )
      setPkg(updated)
      setNotice(`Validation state updated to ${updated.validation_state}`)
    })
  }

  function handlePlanCapture(event: FormEvent) {
    event.preventDefault()
    if (!signer) return
    void run('capture-plan', async () => {
      const planned = await planCaptureTasks(
        {
          source_package_id: captureAlias.trim() || null,
          tolerance_profile_ref: captureProfile,
        },
        signer,
      )
      setCaptureTasks((current) => {
        const seen = new Set(planned.map((row) => row.task_id))
        return [...planned, ...current.filter((row) => !seen.has(row.task_id))]
      })
      setNotice(
        planned.length === 0
          ? 'No evidence gaps were found for this profile'
          : `Planned ${planned.length} capture task(s)`,
      )
    })
  }

  function handleCreateOffer(event: FormEvent) {
    event.preventDefault()
    if (!signer) return
    void run('create-offer', async () => {
      const created = await createOffer(
        {
          provider_id: offerForm.provider_id.trim(),
          capability_class: offerForm.capability_class,
          capability_classes: [offerForm.capability_class],
          accepted_task_profile: offerForm.accepted_task_profile,
          privacy_ok: offerForm.privacy_ok,
          acceptance_ok: offerForm.acceptance_ok,
          price: finiteNumber(offerForm.price, 'price'),
          expected_hours: finiteNumber(offerForm.expected_hours, 'expected hours'),
          risk: finiteNumber(offerForm.risk, 'risk'),
          sponsored: offerForm.sponsored,
          privacy_classes: listFromText(offerForm.privacy_classes),
          output_profiles: listFromText(offerForm.output_profiles),
          data_residency: null,
        },
        signer,
      )
      setOffers((current) => [created, ...current])
      setNotice(`Created offer for ${created.provider_id}`)
    })
  }

  function handleCreateTask(event: FormEvent) {
    event.preventDefault()
    if (!signer) return
    void run('create-task', async () => {
      const created = await createTask(
        {
          task_id: taskForm.task_id.trim(),
          requirements: {
            capability_classes: listFromText(taskForm.capability_classes),
            privacy_requirement: taskForm.privacy_requirement,
            output_profile: taskForm.output_profile,
          },
          budget: {
            max_cost: finiteNumber(taskForm.max_cost, 'max cost'),
            deadline_hours: finiteNumber(taskForm.deadline_hours, 'deadline hours'),
            min_quality: taskForm.min_quality,
          },
          input_digests: listFromText(taskForm.input_digests),
          processing_manifest_digest: taskForm.processing_manifest_digest.trim(),
          dependencies: listFromText(taskForm.dependencies),
        },
        signer,
      )
      setTasks((current) => [created, ...current.filter((row) => row.task_id !== created.task_id)])
      setNotice(`Created task ${created.task_id}`)
    })
  }

  function handleSelectOffer(taskId: string) {
    if (!signer) return
    void run(`select-${taskId}`, async () => {
      const selection = await selectOfferForTask(taskId, signer)
      setTasks((current) =>
        current.map((row) => (row.task_id === taskId ? { ...row, selection } : row)),
      )
      setNotice(selectionOutcomeLabel(selection.outcome))
    })
  }

  function handleCadSubmit(event: FormEvent) {
    event.preventDefault()
    if (!signer) return
    void run('cad-submit', async () => {
      const result = await submitCadSource(
        {
          component_id: cadForm.component_id.trim(),
          physical_entity_id: cadForm.physical_entity_id.trim(),
          source_format: cadForm.source_format.trim(),
          authoring_tool: cadForm.authoring_tool.trim(),
          authoring_tool_version: cadForm.authoring_tool_version.trim(),
          units: cadForm.units === 'ft' ? 'ft' : 'm',
          crs: cadForm.crs.trim(),
          source_artifact_digest: cadForm.source_artifact_digest.trim(),
          geometry: cadForm.geometry,
          semantic_hierarchy: listFromText(cadForm.semantic_hierarchy),
          conversion_loss: listFromText(cadForm.conversion_loss),
        },
        signer,
      )
      setPkg(result.package)
      setCadSources((current) => [result.source, ...current])
      setNotice(
        `Stored design-only package ${result.package.component_id} (pending; no measurement validation)`,
      )
    })
  }

  function handleChangeSet(event: FormEvent) {
    event.preventDefault()
    if (!signer) return
    void run('change-set', async () => {
      const response = await submitChangeSet(
        {
          target_asset_id: changeForm.target_asset_id.trim(),
          base_package_version: changeForm.base_package_version.trim(),
          added: listFromText(changeForm.added),
          changed: listFromText(changeForm.changed),
          removed: listFromText(changeForm.removed),
          source_artifact_digest: changeForm.source_artifact_digest.trim(),
          all_components: listFromText(changeForm.all_components),
        },
        signer,
      )
      setChangeOutcome(response)
      await refreshPublicLists()
      setNotice(
        response.outcome === 'accepted'
          ? `Change set accepted; affected: ${response.affected_components.join(', ') || 'none'}`
          : `Stale base preserved as conflict ${response.conflict_id ?? ''}`,
      )
    })
  }

  function handleResolveConflict(id: string) {
    if (!signer) return
    void run(`conflict-${id}`, async () => {
      const resolved = await resolveConflict(id, signer, { status: 'resolved' })
      setConflicts((current) => current.filter((row) => row.id !== resolved.id))
      setNotice(`Conflict ${resolved.id} resolved`)
    })
  }

  // ---- Derived previews ----
  const supportSummary = summarizeSupportMap(pkg?.evidence_support_map ?? null)
  const digests = pkg
    ? digestIdentities({
        source_artifact_digest: pkg.source_artifact_digest,
        geometry_digest: pkg.geometry_digest,
        processing_manifest_digest: pkg.processing_manifest_digest,
        package_digest: pkg.package_digest,
      })
    : null
  const conflation = pkg ? digestConflationErrors(pkg) : []
  const transitionPreview = pkg
    ? preflightValidationTransition(
        {
          validation_state: pkg.validation_state,
          asset_kind: pkg.asset_kind,
          tolerance_profile_ref: pkg.tolerance_profile_ref,
          evidence_support_map: pkg.evidence_support_map,
          resolution: pkg.resolution,
        },
        toState,
      )
    : null

  return (
    <div className="st-page space-y-4">
      <header className="land-head">
        <h1 className="land-title">Reconstruction amendment</h1>
        <p className="text-xs text-muted">
          RFC-013 / RFC-014 / RFC-015 · Book of Intents Chapter 11 · observation ≠ evidence ≠
          verification ≠ consensus ≠ legal recognition
        </p>
      </header>

      <div className="dm-panel text-xs text-muted space-y-2">
        <p>
          Client previews and preflight only. The geo-engine and API remain authoritative for
          package conformance, three distinct digest identities (source artifact, canonical
          geometry, processing manifest), tolerance/validation predicates, compute offer
          eligibility and conflict preservation.
        </p>
        <p>
          The first conventional reconstruction engine is <strong>COLMAP</strong>. Presentation
          assets (splats, NeRF, LOD visuals) never inherit measurement or validation status
          without conversion and validation. Resolution (GSD) is never accuracy, and phone
          capture without survey control never receives centimeter-grade absolute labels.
        </p>
        <p>
          {connected && signer
            ? `Signing wallet: ${publicKey?.toBase58()}`
            : 'Connect a wallet with message signing to submit signed reconstruction actions.'}
        </p>
      </div>

      {error && (
        <div className="rounded border border-red-300 p-2 text-xs text-red-700 flex items-start gap-2">
          <AlertTriangle size={14} className="mt-0.5 shrink-0" />
          <span>{error}</span>
        </div>
      )}
      {notice && (
        <div className="rounded border border-emerald-300 p-2 text-xs text-emerald-800 flex items-start gap-2">
          <CheckCircle2 size={14} className="mt-0.5 shrink-0" />
          <span>{notice}</span>
        </div>
      )}

      {/* 1. Package alias lookup, digests, support map, validation state */}
      <section className="dm-panel space-y-3" aria-label="Component package and validation state">
        <div className="dm-panel-h">
          <Database size={14} /> Package identity, support map and validation state
        </div>
        <form className="flex flex-wrap items-end gap-2" onSubmit={handleLookup}>
          <label className="text-[11px] text-muted flex flex-col gap-1">
            Component id / UUID / package digest alias
            <input
              className="text-input"
              value={alias}
              onChange={(event) => setAlias(event.target.value)}
              placeholder="component id, UUID or 64-hex package digest"
            />
          </label>
          <button className="btn btn-secondary px-2.5 py-1.5 text-[11px]" type="submit" disabled={busy !== null || !alias.trim()}>
            {busy === 'lookup' ? <Loader2 size={12} /> : <RefreshCw size={12} />} Look up
          </button>
        </form>

        {pkg && digests && (
          <div className="space-y-3 text-xs">
            <div className="flex flex-wrap gap-2">
              <StatusPill ok={pkg.validation_state !== 'rejected'}>
                {validationStateLabel(pkg.validation_state)}
              </StatusPill>
              <StatusPill ok={!conflation.length && digestConflationErrors(pkg).length === 0}>
                {conflation.length ? 'Digest conflation detected' : 'Three digests distinct'}
              </StatusPill>
              <StatusPill ok={pkg.asset_kind === 'canonical_measurement' || pkg.asset_kind === 'measurement'}>
                asset kind: {pkg.asset_kind ?? 'unspecified'}
              </StatusPill>
              <StatusPill ok={pkg.provenance_classification !== 'unknown'}>
                provenance: {pkg.provenance_classification}
              </StatusPill>
            </div>
            <dl className="grid grid-cols-[auto_1fr] gap-x-3 gap-y-1 font-mono text-[11px]">
              <dt className="text-muted">component id</dt>
              <dd>{pkg.component_id} · {pkg.component_version}</dd>
              <dt className="text-muted">source artifact digest</dt>
              <dd title={digests.sourceArtifact ?? undefined}>{shortDigest(digests.sourceArtifact)}</dd>
              <dt className="text-muted">canonical geometry digest</dt>
              <dd title={digests.canonicalGeometry}>{shortDigest(digests.canonicalGeometry)}</dd>
              <dt className="text-muted">processing manifest digest</dt>
              <dd title={digests.processingManifest ?? undefined}>{shortDigest(digests.processingManifest)}</dd>
              <dt className="text-muted">package content digest</dt>
              <dd title={digests.packageContent ?? undefined}>{shortDigest(digests.packageContent)}</dd>
              <dt className="text-muted">tolerance profile</dt>
              <dd>{pkg.tolerance_profile_ref ?? 'none'}</dd>
              <dt className="text-muted">resolution / LOD</dt>
              <dd>{pkg.resolution} m · LOD {pkg.lod}</dd>
              <dt className="text-muted">engine</dt>
              <dd>{pkg.reconstruction_engine_id} {pkg.reconstruction_engine_version}</dd>
            </dl>
            {conflation.length > 0 && (
              <ul className="list-disc pl-5 text-red-700">
                {conflation.map((entry) => <li key={entry}>{entry}</li>)}
              </ul>
            )}
            <div className="rounded border border-amber-300 p-2">
              <p className="font-semibold mb-1">
                Region-level support map: {supportSummary.regions} regions · {supportSummary.measured} with measured uncertainty · {supportSummary.gaps.length} gaps
              </p>
              {supportSummary.regions === 0 ? (
                <p className="text-muted">No support map — an evidence gap, not a default value.</p>
              ) : (
                <ul className="space-y-1">
                  {summarizeSupportMap(pkg.evidence_support_map).gaps.map((gap, index) => (
                    <li key={`${gap.regionId}-${index}`}>
                      <span className="font-mono">{gap.regionId}</span> · {gap.provenance} · {gap.uncertaintyStatus} — {gap.reason}
                    </li>
                  ))}
                </ul>
              )}
            </div>
            <form className="flex flex-wrap items-end gap-2 border-t border-[var(--border)] pt-3" onSubmit={handleTransition}>
              <label className="text-[11px] text-muted flex flex-col gap-1">
                Next validation state
                <select className="text-input" value={toState} onChange={(event) => setToState(event.target.value)}>
                  <option value="pending">pending</option>
                  <option value="technically_valid">technically_valid</option>
                  <option value="independently_valid">independently_valid</option>
                  <option value="rejected">rejected</option>
                </select>
              </label>
              <label className="text-[11px] text-muted flex flex-col gap-1">
                Reason (optional)
                <input className="text-input" value={transitionReason} onChange={(event) => setTransitionReason(event.target.value)} />
              </label>
              <button className="btn btn-secondary px-2.5 py-1.5 text-[11px]" type="submit" disabled={!signer || busy !== null}>
                {busy === 'transition' ? <Loader2 size={12} /> : <ShieldAlert size={12} />} Request transition
              </button>
              {transitionPreview && (
                <div className="w-full text-[11px]">
                  {transitionPreview.allowed ? (
                    <p className="text-emerald-700">
                      Preflight allows this transition. Server predicate still runs and is authoritative
                      {transitionPreview.serverChecksPending ? ' (support-map/tolerance checks pending server-side).' : '.'}
                    </p>
                  ) : (
                    <ul className="list-disc pl-5 text-red-700">
                      {transitionPreview.reasons.map((reason) => <li key={reason}>{reason}</li>)}
                    </ul>
                  )}
                </div>
              )}
            </form>
          </div>
        )}
      </section>

      {/* 2. Uncertainty-to-capture tasking */}
      <section className="dm-panel space-y-3" aria-label="Uncertainty to capture tasking">
        <div className="dm-panel-h">
          <HardDrive size={14} /> Uncertainty-to-capture tasking
        </div>
        <form className="flex flex-wrap items-end gap-2" onSubmit={handlePlanCapture}>
          <label className="text-[11px] text-muted flex flex-col gap-1">
            Source package alias
            <input className="text-input" value={captureAlias} onChange={(event) => setCaptureAlias(event.target.value)} placeholder="component id / UUID / package digest" />
          </label>
          <label className="text-[11px] text-muted flex flex-col gap-1">
            Target tolerance profile
            <select className="text-input" value={captureProfile} onChange={(event) => setCaptureProfile(event.target.value)}>
              {TOLERANCE_PROFILES.map((profile) => (
                <option key={profile.profile_id} value={profile.profile_id}>{profile.profile_id} — {profile.class}</option>
              ))}
            </select>
          </label>
          <button className="btn btn-secondary px-2.5 py-1.5 text-[11px]" type="submit" disabled={!signer || !captureAlias.trim() || busy !== null}>
            {busy === 'capture-plan' ? <Loader2 size={12} /> : <Play size={12} />} Plan tasks
          </button>
        </form>
        <p className="text-[11px] text-muted">
          {TOLERANCE_PROFILES.find((profile) => profile.profile_id === captureProfile)?.description}
        </p>
        {captureTasks.length === 0 ? (
          <p className="text-xs text-muted">No capture tasks recorded yet.</p>
        ) : (
          <div className="space-y-2">
            {captureTasks.slice(0, 20).map((task) => (
              <div key={task.id} className="rounded border border-[var(--border)] p-2 text-[11px]">
                <div className="flex flex-wrap items-center gap-2">
                  <StatusPill ok={task.priority > 1}>{capturePriorityLabel(task.priority)}</StatusPill>
                  <span className="font-mono">{task.region_id}</span>
                  <span className="text-muted">{task.reason}</span>
                </div>
                <p className="mt-1">
                  current: {task.current_provenance} / {task.current_status} → target {task.target_profile}
                  {task.required_uncertainty_m != null ? ` · ≤ ${task.required_uncertainty_m} m` : ''}
                </p>
                <p className="text-muted">
                  actions: {Array.isArray(task.recommended_actions) ? task.recommended_actions.join(', ') : String(task.recommended_actions)}
                  {' · '}acceptance: {Array.isArray(task.acceptance_criteria) ? task.acceptance_criteria.join('; ') : String(task.acceptance_criteria)}
                </p>
              </div>
            ))}
          </div>
        )}
      </section>

      {/* 3. Compute market */}
      <section className="dm-panel space-y-3" aria-label="Cost aware compute market">
        <div className="dm-panel-h">
          <Cloud size={14} /> Cost-aware compute market
        </div>
        <p className="text-[11px] text-muted">
          Providers offer capability classes voluntarily. Eligibility filters capability, privacy and
          acceptance terms; budgets are ceilings, never a reason to silently lower quality.
          Selection minimizes expected cost × risk among eligible offers. Hardware class and
          sponsorship are never trust or voting weight.
        </p>

        <form className="grid gap-2 border-b border-[var(--border)] pb-3" onSubmit={handleCreateOffer}>
          <p className="text-xs font-semibold">Publish offer</p>
          <div className="flex flex-wrap items-end gap-2">
            <label className="text-[11px] text-muted flex flex-col gap-1">Provider<input className="text-input" value={offerForm.provider_id} onChange={(e) => setOfferForm((f) => ({ ...f, provider_id: e.target.value }))} /></label>
            <label className="text-[11px] text-muted flex flex-col gap-1">Capability
              <select className="text-input" value={offerForm.capability_class} onChange={(e) => setOfferForm((f) => ({ ...f, capability_class: e.target.value }))}>
                {['phone', 'cpu', 'gpu', 'npu', 'specialized'].map((c) => <option key={c} value={c}>{c}</option>)}
              </select>
            </label>
            <label className="text-[11px] text-muted flex flex-col gap-1">Price<input className="text-input" type="number" step="any" value={offerForm.price} onChange={(e) => setOfferForm((f) => ({ ...f, price: e.target.value }))} /></label>
            <label className="text-[11px] text-muted flex flex-col gap-1">Expected hours<input className="text-input" type="number" step="any" value={offerForm.expected_hours} onChange={(e) => setOfferForm((f) => ({ ...f, expected_hours: e.target.value }))} /></label>
            <label className="text-[11px] text-muted flex flex-col gap-1">Risk (0..1)<input className="text-input" type="number" step="any" value={offerForm.risk} onChange={(e) => setOfferForm((f) => ({ ...f, risk: e.target.value }))} /></label>
            <label className="text-[11px] text-muted flex flex-col gap-1">Privacy classes<input className="text-input" value={offerForm.privacy_classes} onChange={(e) => setOfferForm((f) => ({ ...f, privacy_classes: e.target.value }))} /></label>
            <label className="text-[11px] text-muted flex flex-col gap-1">Output profiles<input className="text-input" value={offerForm.output_profiles} onChange={(e) => setOfferForm((f) => ({ ...f, output_profiles: e.target.value }))} /></label>
          </div>
          <div className="flex flex-wrap items-center gap-3 text-[11px]">
            <label className="flex items-center gap-1"><input type="checkbox" checked={offerForm.accepted_task_profile} onChange={(e) => setOfferForm((f) => ({ ...f, accepted_task_profile: e.target.checked }))} /> accepts task profile</label>
            <label className="flex items-center gap-1"><input type="checkbox" checked={offerForm.privacy_ok} onChange={(e) => setOfferForm((f) => ({ ...f, privacy_ok: e.target.checked }))} /> privacy ok</label>
            <label className="flex items-center gap-1"><input type="checkbox" checked={offerForm.acceptance_ok} onChange={(e) => setOfferForm((f) => ({ ...f, acceptance_ok: e.target.checked }))} /> acceptance ok</label>
            <label className="flex items-center gap-1"><input type="checkbox" checked={offerForm.sponsored} onChange={(e) => setOfferForm((f) => ({ ...f, sponsored: e.target.checked }))} /> sponsored (no trust weight)</label>
            <button className="btn btn-secondary px-2.5 py-1.5 text-[11px]" type="submit" disabled={!signer || !offerForm.provider_id.trim() || busy !== null}>
              {busy === 'create-offer' ? <Loader2 size={12} /> : <Wrench size={12} />} Publish offer
            </button>
          </div>
        </form>

        <div className="flex flex-wrap gap-2 text-[11px]">
          {offers.slice(0, 12).map((offer) => (
            <span key={offer.id} className="rounded border border-[var(--border)] px-2 py-1">
              <span className="font-mono">{offer.provider_id}</span> · {offer.capability_class} · price {offer.price} · {offer.expected_hours}h · risk {offer.risk}
              {offer.sponsored ? ' · sponsored' : ''}
            </span>
          ))}
          {offers.length === 0 && <span className="text-muted">No offers recorded yet.</span>}
        </div>

        <form className="grid gap-2 border-y border-[var(--border)] py-3" onSubmit={handleCreateTask}>
          <p className="text-xs font-semibold">Create reconstruction task</p>
          <div className="flex flex-wrap items-end gap-2">
            <label className="text-[11px] text-muted flex flex-col gap-1">Task id<input className="text-input" value={taskForm.task_id} onChange={(e) => setTaskForm((f) => ({ ...f, task_id: e.target.value }))} placeholder="task-1" /></label>
            <label className="text-[11px] text-muted flex flex-col gap-1">Capability classes<input className="text-input" value={taskForm.capability_classes} onChange={(e) => setTaskForm((f) => ({ ...f, capability_classes: e.target.value }))} /></label>
            <label className="text-[11px] text-muted flex flex-col gap-1">Privacy requirement<input className="text-input" value={taskForm.privacy_requirement} onChange={(e) => setTaskForm((f) => ({ ...f, privacy_requirement: e.target.value }))} /></label>
            <label className="text-[11px] text-muted flex flex-col gap-1">Output profile
              <select className="text-input" value={taskForm.output_profile} onChange={(e) => setTaskForm((f) => ({ ...f, output_profile: e.target.value }))}>
                <option value="minimum">minimum</option><option value="standard">standard</option><option value="survey">survey</option>
              </select>
            </label>
            <label className="text-[11px] text-muted flex flex-col gap-1">Min quality
              <select className="text-input" value={taskForm.min_quality} onChange={(e) => setTaskForm((f) => ({ ...f, min_quality: e.target.value }))}>
                <option value="minimum">minimum</option><option value="standard">standard</option><option value="survey">survey</option>
              </select>
            </label>
            <label className="text-[11px] text-muted flex flex-col gap-1">Max cost<input className="text-input" type="number" step="any" value={taskForm.max_cost} onChange={(e) => setTaskForm((f) => ({ ...f, max_cost: e.target.value }))} /></label>
            <label className="text-[11px] text-muted flex flex-col gap-1">Deadline hours<input className="text-input" type="number" step="any" value={taskForm.deadline_hours} onChange={(e) => setTaskForm((f) => ({ ...f, deadline_hours: e.target.value }))} /></label>
          </div>
          <div className="flex flex-wrap items-end gap-2">
            <label className="text-[11px] text-muted flex flex-col gap-1">Input digests<input className="text-input" value={taskForm.input_digests} onChange={(e) => setTaskForm((f) => ({ ...f, input_digests: e.target.value }))} placeholder="comma or newline separated" /></label>
            <label className="text-[11px] text-muted flex flex-col gap-1">Manifest digest<input className="text-input" value={taskForm.processing_manifest_digest} onChange={(e) => setTaskForm((f) => ({ ...f, processing_manifest_digest: e.target.value }))} /></label>
            <label className="text-[11px] text-muted flex flex-col gap-1">Dependencies<input className="text-input" value={taskForm.dependencies} onChange={(e) => setTaskForm((f) => ({ ...f, dependencies: e.target.value }))} /></label>
            <button className="btn btn-secondary px-2.5 py-1.5 text-[11px]" type="submit" disabled={!signer || !taskForm.task_id.trim() || busy !== null}>
              {busy === 'create-task' ? <Loader2 size={12} /> : <Play size={12} />} Create task
            </button>
          </div>
        </form>

        {tasks.length > 0 && (
          <div className="space-y-2">
            {tasks.slice(0, 10).map((task) => {
              const preview = previewTaskSelection(task, offers)
              const offerExplanations = offers.map((offer) => ({
                id: offer.id,
                provider: offer.provider_id,
                explanation: explainOfferEligibility(offer, task.requirements, task.budget),
              }))
              return (
                <div key={task.task_id} className="rounded border border-[var(--border)] p-2 text-[11px] space-y-1">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="font-mono">{task.task_id}</span>
                    <StatusPill ok={task.selection?.outcome === 'assigned'}>
                      server: {task.selection ? selectionOutcomeLabel(task.selection.outcome) : 'unselected'}
                    </StatusPill>
                    <StatusPill ok={preview.outcome === 'assigned'}>
                      client preview: {selectionOutcomeLabel(preview.outcome)}
                    </StatusPill>
                    <button className="btn btn-ghost px-2 py-1 text-[11px]" type="button" disabled={!signer || busy !== null} onClick={() => handleSelectOffer(task.task_id)}>
                      Select authoritative offer
                    </button>
                  </div>
                  <p className="text-muted">
                    requires {task.requirements.capability_classes.join(', ')} · {task.requirements.privacy_requirement} · {task.requirements.output_profile} · budget {task.budget.max_cost} / {task.budget.deadline_hours}h · min quality {task.budget.min_quality}
                  </p>
                  {preview.quote && (
                    <p>
                      preview quote: {preview.quote.provider_id} @ {preview.quote.quoted_cost} ({preview.quote.expected_hours}h, risk {preview.quote.risk})
                    </p>
                  )}
                  {offerExplanations.length > 0 && (
                    <details>
                      <summary className="cursor-pointer text-muted">Offer eligibility details ({offerExplanations.filter((e) => e.explanation.selectable).length} selectable)</summary>
                      <ul className="mt-1 space-y-0.5">
                        {offerExplanations.map(({ id, provider, explanation }) => (
                          <li key={id}>
                            <span className="font-mono">{provider}</span>: {explanation.selectable ? 'selectable' : explanation.reasons.join('; ')} · expected cost×risk {explanation.expectedRiskCost.toFixed(2)}
                          </li>
                        ))}
                      </ul>
                    </details>
                  )}
                  {task.selection?.quote && (
                    <p className="font-mono">
                      server quote {task.selection.quote.quote_id}: {task.selection.quote.provider_id} @ {task.selection.quote.quoted_cost}
                    </p>
                  )}
                </div>
              )
            })}
          </div>
        )}

        <div className="border-t border-[var(--border)] pt-3 text-[11px]">
          <p className="font-semibold mb-1">Benchmarks (cost per accepted result)</p>
          {benchmarks.length === 0 ? (
            <p className="text-muted">No benchmarks recorded.</p>
          ) : (
            <ul className="space-y-0.5">
              {benchmarks.slice(0, 10).map((benchmark) => (
                <li key={benchmark.id}>
                  <span className="font-mono">{benchmark.report.dataset}</span> · {benchmark.report.engine} {benchmark.report.engine_version} · {benchmark.report.hardware_class} · accepted {String(benchmark.report.accepted)} · cost/accepted {benchmark.report.cost_per_accepted ?? '—'} · validation {benchmark.report.validation_status ?? '—'}
                </li>
              ))}
            </ul>
          )}
        </div>
      </section>

      {/* 4. CAD/BIM ingestion, scoped change sets, preserved conflicts */}
      <section className="dm-panel space-y-3" aria-label="CAD BIM ingestion and change sets">
        <div className="dm-panel-h">
          <Building2 size={14} /> CAD/BIM ingestion, scoped change sets and conflict preservation
        </div>
        <p className="text-[11px] text-muted">
          Human-authored CAD geometry is <code>human_authored</code> with a design-only profile and
          starts <code>pending</code>; it is published as design-only without claiming verification.
          The original source artifact digest is stored separately from canonical geometry and
          manifest digests. Change sets are scoped and never silently modify unrelated components;
          stale base revisions are preserved as conflicts.
        </p>
        <form className="grid gap-2 border-b border-[var(--border)] pb-3" onSubmit={handleCadSubmit}>
          <p className="text-xs font-semibold">Submit CAD/BIM design source</p>
          <div className="flex flex-wrap items-end gap-2">
            <label className="text-[11px] text-muted flex flex-col gap-1">Component id<input className="text-input" value={cadForm.component_id} onChange={(e) => setCadForm((f) => ({ ...f, component_id: e.target.value }))} placeholder="cad-component-1" /></label>
            <label className="text-[11px] text-muted flex flex-col gap-1">Physical entity id<input className="text-input" value={cadForm.physical_entity_id} onChange={(e) => setCadForm((f) => ({ ...f, physical_entity_id: e.target.value }))} placeholder="parcel-1" /></label>
            <label className="text-[11px] text-muted flex flex-col gap-1">Source format<input className="text-input" value={cadForm.source_format} onChange={(e) => setCadForm((f) => ({ ...f, source_format: e.target.value }))} /></label>
            <label className="text-[11px] text-muted flex flex-col gap-1">Authoring tool<input className="text-input" value={cadForm.authoring_tool} onChange={(e) => setCadForm((f) => ({ ...f, authoring_tool: e.target.value }))} /></label>
            <label className="text-[11px] text-muted flex flex-col gap-1">Tool version<input className="text-input" value={cadForm.authoring_tool_version} onChange={(e) => setCadForm((f) => ({ ...f, authoring_tool_version: e.target.value }))} /></label>
            <label className="text-[11px] text-muted flex flex-col gap-1">Units
              <select className="text-input" value={cadForm.units} onChange={(e) => setCadForm((f) => ({ ...f, units: e.target.value }))}>
                <option value="m">m</option><option value="ft">ft</option>
              </select>
            </label>
            <label className="text-[11px] text-muted flex flex-col gap-1">CRS<input className="text-input" value={cadForm.crs} onChange={(e) => setCadForm((f) => ({ ...f, crs: e.target.value }))} /></label>
            <label className="text-[11px] text-muted flex flex-col gap-1">Original source digest<input className="text-input" value={cadForm.source_artifact_digest} onChange={(e) => setCadForm((f) => ({ ...f, source_artifact_digest: e.target.value }))} placeholder="64-hex digest of original file" /></label>
          </div>
          <div className="flex flex-wrap items-end gap-2">
            <label className="text-[11px] text-muted flex flex-col gap-1">Semantic hierarchy<input className="text-input" value={cadForm.semantic_hierarchy} onChange={(e) => setCadForm((f) => ({ ...f, semantic_hierarchy: e.target.value }))} /></label>
            <label className="text-[11px] text-muted flex flex-col gap-1">Conversion loss<input className="text-input" value={cadForm.conversion_loss} onChange={(e) => setCadForm((f) => ({ ...f, conversion_loss: e.target.value }))} /></label>
            <label className="text-[11px] text-muted flex flex-col gap-1 grow min-w-[280px]">Canonical GeoJSON geometry
              <textarea className="text-input font-mono" rows={3} value={cadForm.geometry} onChange={(e) => setCadForm((f) => ({ ...f, geometry: e.target.value }))} />
            </label>
            <button className="btn btn-secondary px-2.5 py-1.5 text-[11px]" type="submit" disabled={!signer || !cadForm.component_id.trim() || !cadForm.physical_entity_id.trim() || busy !== null}>
              {busy === 'cad-submit' ? <Loader2 size={12} /> : <Building2 size={12} />} Store design-only package
            </button>
          </div>
        </form>

        <form className="grid gap-2 border-b border-[var(--border)] pb-3" onSubmit={handleChangeSet}>
          <p className="text-xs font-semibold">Submit scoped change set</p>
          <div className="flex flex-wrap items-end gap-2">
            <label className="text-[11px] text-muted flex flex-col gap-1">Target asset id<input className="text-input" value={changeForm.target_asset_id} onChange={(e) => setChangeForm((f) => ({ ...f, target_asset_id: e.target.value }))} /></label>
            <label className="text-[11px] text-muted flex flex-col gap-1">Base version<input className="text-input" value={changeForm.base_package_version} onChange={(e) => setChangeForm((f) => ({ ...f, base_package_version: e.target.value }))} /></label>
            <label className="text-[11px] text-muted flex flex-col gap-1">Added<input className="text-input" value={changeForm.added} onChange={(e) => setChangeForm((f) => ({ ...f, added: e.target.value }))} /></label>
            <label className="text-[11px] text-muted flex flex-col gap-1">Changed<input className="text-input" value={changeForm.changed} onChange={(e) => setChangeForm((f) => ({ ...f, changed: e.target.value }))} /></label>
            <label className="text-[11px] text-muted flex flex-col gap-1">Removed<input className="text-input" value={changeForm.removed} onChange={(e) => setChangeForm((f) => ({ ...f, removed: e.target.value }))} /></label>
            <label className="text-[11px] text-muted flex flex-col gap-1">Source digest<input className="text-input" value={changeForm.source_artifact_digest} onChange={(e) => setChangeForm((f) => ({ ...f, source_artifact_digest: e.target.value }))} /></label>
            <label className="text-[11px] text-muted flex flex-col gap-1">Known components<input className="text-input" value={changeForm.all_components} onChange={(e) => setChangeForm((f) => ({ ...f, all_components: e.target.value }))} placeholder="for stale-base conflict check" /></label>
            <button className="btn btn-secondary px-2.5 py-1.5 text-[11px]" type="submit" disabled={!signer || !changeForm.target_asset_id.trim() || busy !== null}>
              {busy === 'change-set' ? <Loader2 size={12} /> : <Play size={12} />} Submit change set
            </button>
          </div>
          {changeOutcome && (
            <p className="text-[11px]">
              outcome: <code>{changeOutcome.outcome}</code> · affected [{changeOutcome.affected_components.join(', ')}] · unchanged [{changeOutcome.unchanged_components.join(', ')}]
              {changeOutcome.conflict_id ? ` · conflict ${changeOutcome.conflict_id}` : ''}
            </p>
          )}
        </form>

        <div className="grid gap-3 text-[11px]" style={{ gridTemplateColumns: 'repeat(auto-fit, minmax(220px, 1fr))' }}>
          <div>
            <p className="font-semibold mb-1">CAD/BIM sources ({cadSources.length})</p>
            {cadSources.length === 0 && <p className="text-muted">None recorded.</p>}
            {cadSources.slice(0, 8).map((source) => (
              <div key={source.id} className="rounded border border-[var(--border)] p-1.5 mb-1">
                <p className="font-mono">{source.component_id}</p>
                <p>{source.authoring_tool} {source.authoring_tool_version} · {source.units} · {source.crs}</p>
                <p className="text-muted">source digest {shortDigest(source.source_artifact_digest)} · loss {Array.isArray(source.conversion_loss) ? source.conversion_loss.length : 0}</p>
              </div>
            ))}
          </div>
          <div>
            <p className="font-semibold mb-1">Change sets ({changeSets.length})</p>
            {changeSets.length === 0 && <p className="text-muted">None recorded.</p>}
            {changeSets.slice(0, 8).map((change) => (
              <div key={change.id} className="rounded border border-[var(--border)] p-1.5 mb-1">
                <p className="font-mono">{change.target_asset_id} @ {change.base_package_version}</p>
                <p>{change.outcome} · affected [{change.affected_components.join(', ')}]</p>
                <p className="text-muted">+{change.added.length} ~{change.changed.length} −{change.removed.length}</p>
              </div>
            ))}
          </div>
          <div>
            <p className="font-semibold mb-1">Open conflicts ({conflicts.length})</p>
            {conflicts.length === 0 && <p className="text-muted">None recorded.</p>}
            {conflicts.slice(0, 8).map((conflict) => (
              <div key={conflict.id} className="rounded border border-[var(--border)] p-1.5 mb-1">
                <p className="font-mono">{conflict.target_asset_id}</p>
                <p>{conflict.reason}</p>
                <p className="text-muted">submitted {conflict.submitted_against} vs current {conflict.current_base_version}</p>
                <button className="btn btn-ghost px-2 py-1 text-[11px]" type="button" disabled={!signer || busy !== null} onClick={() => handleResolveConflict(conflict.id)}>
                  Resolve
                </button>
              </div>
            ))}
          </div>
        </div>
      </section>
    </div>
  )
}
