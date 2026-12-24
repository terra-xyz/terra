import { API_BASE } from './constants'
import { buildSignedHeaders, canonicalSignedPath, type WalletRequestSigner } from './signedRequest'

export type { WalletRequestSigner }

export interface AuthStatusView {
  protocol: string
  authority_configured: boolean
  pq_configured: boolean
  replay_window_secs: number
  replay_cache_size: number
  replay_cache_cap: number
  signed_payload_format: string
  required_headers: string[]
  wallet_header: string
}

export interface AuthWhoamiView {
  authenticated: boolean
  authority: boolean
  wallet: string | null
}

// ---- Off-chain API: /api/v1/parcels --------------------------------------

export interface OffChainParcel {
  id: string
  name: string
  holder: string
  status: string
  geometry: string | null // GeoJSON string
  area_m2: number | null
  created_at: string
  updated_at: string
  /** On-chain Parcel PDA address (base58) when linked to a chain record. */
  onchain_id?: string | null
}

/** Verification state of a parcel's geometry version. Keyed by geometry
 *  version hash (not parcel id) so the same geometry on any parcel shares
 *  one state. Green requires two distinct ClaimReview approvals. */
export type VerificationState =
  | 'estimated'
  | 'observed'
  | 'evidence-backed'
  | 'validator-verified'
  | 'disputed'
  | 'frozen'
  | 'superseded'

export const VERIFICATION_STATE_ORDER: VerificationState[] = [
  'estimated',
  'observed',
  'evidence-backed',
  'validator-verified',
  'disputed',
  'frozen',
  'superseded',
]

export const VERIFICATION_STATE_COLORS: Record<
  VerificationState,
  { fill: string; outline: string; label: string; dashed: boolean }
> = {
  estimated: { fill: '#b7c0c5', outline: '#94a3b8', label: 'Estimated', dashed: false },
  observed: { fill: '#f59e0b', outline: '#d97706', label: 'Observed', dashed: false },
  'evidence-backed': { fill: '#3b82f6', outline: '#2563eb', label: 'Evidence-backed', dashed: false },
  'validator-verified': { fill: '#22c55e', outline: '#16a34a', label: 'Validator-verified', dashed: false },
  disputed: { fill: '#ef4444', outline: '#dc2626', label: 'Disputed', dashed: false },
  frozen: { fill: '#6b7280', outline: '#4b5563', label: 'Frozen', dashed: false },
  superseded: { fill: '#a78bfa', outline: '#7c3aed', label: 'Historical record', dashed: true },
}

export interface NewParcelInput {
  name: string
  holder: string
  status?: string
  geometry: unknown // GeoJSON Polygon
  /// On-chain parcel PDA address (base58), links mirror row to chain record.
  onchain_id?: string
}

// ---- Off-chain API: /api/v1/geo ------------------------------------------

export interface RoadAccess {
  lon: number
  lat: number
  distance_m: number
  road_name: string | null
  highway: string
}

export interface Poi {
  id: number
  name: string | null
  category: string
  kind: string
  lon: number
  lat: number
}

export interface BboxQuery {
  minx: number
  miny: number
  maxx: number
  maxy: number
}

export interface AssetOwner {
  owner: string
  share_bps: number
  role: 'owner' | 'co-owner' | 'manager' | 'beneficiary'
}

export interface AssetRecord {
  id: string
  name: string
  asset_type: 'building' | 'house' | 'structure' | 'infrastructure' | 'other'
  description: string
  osm_id: number | null
  parcel_id: string | null
  geometry: { type: string; coordinates: unknown } | null
  metadata: Record<string, unknown>
  status: 'active' | 'planned' | 'demolished' | 'archived'
  created_by: string
  created_at: string
  updated_at: string
  owners: AssetOwner[]
}

export interface CreateAssetInput {
  name: string
  asset_type?: AssetRecord['asset_type']
  description?: string
  osm_id?: number | null
  parcel_id?: string | null
  geometry?: { type: string; coordinates: unknown } | null
  metadata?: Record<string, unknown>
  owners?: AssetOwner[]
}

export interface UpdateAssetInput {
  name?: string
  asset_type?: AssetRecord['asset_type']
  description?: string
  osm_id?: number | null
  parcel_id?: string | null
  geometry?: { type: string; coordinates: unknown } | null
  metadata?: Record<string, unknown>
  status?: AssetRecord['status']
}

export interface UpsertAssetOwnerInput {
  owner: string
  share_bps: number
  role: AssetOwner['role']
}

export interface OsmBuildingFootprint {
  osm_id: number
  name: string | null
  building: string
  /** `building:part=*` value when this is a building component. */
  building_part?: string | null
  /** Mapped height in metres (`height=*`), when present. */
  height_m?: number | null
  /** Mapped storey count (`building:levels=*`), when present. */
  levels?: number | null
  /** Approximate mapped roof form (`roof:shape=*`), when present. */
  roof_shape?: string | null
  /** Mapped roof height in metres (`roof:height=*`), when present. */
  roof_height_m?: number | null
  /** Mapped material/colour tags, when present (OSM values are not verified). */
  material?: string | null
  colour?: string | null
  roof_material?: string | null
  roof_colour?: string | null
  geometry: { type: 'Polygon'; coordinates: number[][][] }
}

export interface GeoStats {
  nodes?: number
  roads?: number
  road_segments?: number
  road_length_km?: number
  pois?: number
  building_footprints?: number
  bbox?: { min_lon: number; min_lat: number; max_lon: number; max_lat: number }
  loaded?: boolean
}

// ---- Off-chain API: /api/v1/fusion ---------------------------------------

export interface ReachabilityResult {
  nearest_road_m: number
  boundary_accesses: number
  component_km: number
  sealed_reachable: boolean
  sealed_network_m: number | null
  flags: number
  access_hash: string
}

export interface RoadRow {
  id: number
  name: string | null
  highway: string
  oneway: boolean
  length_m: number
  geometry: string | null
  ingested_at: string
}

export interface PoiRow {
  id: number
  name: string | null
  category: string
  kind: string
  tags?: Record<string, unknown>
  geometry: string | null
  ingested_at: string
}

export interface FusionStats {
  roads?: number
  pois?: number
  pilot_zones?: number
  photogrammetry_assets?: number
}

// ---- Off-chain API: /api/v1/pilot-zones ----------------------------------

export interface PilotZone {
  id: string
  name: string
  description: string | null
  geometry: string | null
  created_at: string
}

export interface PhotogrammetryAsset {
  id: string
  pilot_zone_id: string
  asset_type: string
  name: string
  format: string | null
  file_path: string | null
  resolution_m: number | null
  point_count: number | null
  metadata?: Record<string, unknown>
  geometry: string | null
  created_at: string
}

// ---- Off-chain API: identities + wallet passation --------------------------

export interface BindIdentityInput {
  identity_hash: string // hex(32) sha256 over the person's identity credential
  primary_admin: string // base58 wallet the person holds as root authority
  recovery: string // base58 backup/recovery wallet
  display_name?: string
  national_id?: string
  phone?: string
}

export interface IdentityRow {
  id: string
  identity_hash: string
  primary_admin: string
  recovery: string
  parcel_count: number
  wallet_count: number
  created_at: string
  /** Mirror of on-chain Identity.pq_keyset_root (ADR-030 Phase 2); '' while unbound. */
  pq_keyset_root?: string
  /** Mirror of on-chain Identity.pq_keyset_epoch; 0 while unbound. */
  pq_keyset_epoch?: number
}

/** Body for POST /identities/{wallet}/pq-rotation (owner-wallet signed). */
export interface RecordPqRotationInput {
  new_root: string // hex(64) Merkle root over the PQ keyset
  new_epoch: number // epoch committed by the applied on-chain rotation
}

export interface IdentityView extends IdentityRow {
  display_name?: string | null
  national_id?: string | null
  phone?: string | null
}

export interface RequestSuccessionInput {
  successor: string // base58 wallet gaining control
  kind: number // 0=successor(heir), 1=recovery, 2=transfer
  graceSecs?: number // optional grace window (defaults to 30d, clamped 7..180d)
  requiredValidations?: number // optional validator endorsements required (>=1)
  validators?: string[] // optional declared local-authority testifiers
}

export interface SuccessionRow {
  id: string
  identity_id: string
  identity_hash: string
  kind: number
  successor: string
  requested_at: string
  effective_at: string
  grace_secs: number
  required: number
  validations_count: number
  status: string
}

export interface EndorseSuccessionInput {
  validator: string // base58 wallet signing the endorsement
}

export interface JudicialForfeitureInput {
  caseHash: string // hex of the court order case hash
  newOwner: string // base58 wallet receiving the forfeited parcel
  threshold: number // validator signers required (>=2)
  validators: string[] // declared validator signers
  relayer: string // court/govt relaying authority wallet
}

// ---- Vault shard protocol (RFC-003) ----------------------------------------

export interface VaultRecord {
  id: number
  subject_pubkey: string
  vault_pubkey: string
  ciphertext_cid: string
  ciphertext_hash: string
  algorithm_id: number
  storage_uris: string[]
  shard_holders: string[]
  threshold: number
  version: number
  last_ping_at: string | null
  created_at: string
  updated_at: string
}

export interface VaultShardRotation {
  id: number
  rotation_pubkey: string
  vault_pubkey: string
  old_ciphertext_hash: string
  new_ciphertext_hash: string
  new_shard_holders: string[]
  new_threshold: number
  new_algorithm_id: number | null
  initiated_by: string
  endorsements: string[]
  required_endorsements: number
  initiated_at: string
  effective_at: string
  status: number
  created_at: string
}

export interface VaultAccessLog {
  id: number
  vault_pubkey: string
  subject_pubkey: string
  authority: string
  purpose: string
  expiry: string
  nonce: string
  block_time: string
}

export interface CreateVaultInput {
  subject_pubkey: string
  ciphertext_cid: string
  ciphertext_hash: string
  algorithm_id: number
  /** ML-KEM-768 ek ‖ X25519 public key; server derives algorithm_id when set. */
  hybrid_pubkey?: string | null
  storage_uris: string[]
  shard_holders: string[]
  threshold: number
}

export interface AuthorizeVaultAccessInput {
  authority: string
  purpose: string
  expiry: string
  nonce: string
}

export interface InitiateRotationInput {
  initiator: string
  old_ciphertext_hash: string
  new_ciphertext_hash: string
  new_shard_holders: string[]
  new_threshold: number
  /** Optional PQ upgrade applied when the rotation executes (e.g. 8 = hybrid). */
  new_algorithm_id?: number | null
}

export interface EndorseRotationInput {
  validator: string
}

export interface PingShardInput {
  validator: string
}

// ---- AuthorityRegistry v2 (progressive decentralization) -------------------

export interface AuthorityRegistry {
  id: number
  pubkey: string
  admin: string
  validators: string[]
  mode: number // 0=bootstrap, 1=peer-consensus
  created_at: string
}

export interface ValidatorEndorsement {
  id: number
  registry_pubkey: string
  proposed: string
  endorsers: string[]
  added_at: string
}

export interface AddValidatorInput {
  validator: string
}

// ---- Off-chain API: /api/v1/disputes (RFC-007) ----------------------------

export interface Dispute {
  id: string
  parcel_id: string
  filed_by: string
  case_hash: string
  status: string
  required: number
  count: number
  validators: string[]
  filed_at: string
  frozen_at: string | null
  adjudicated_at: string | null
  outcome: string | null
  new_owner: string | null
  created_at: string
  updated_at: string
}

export interface FileDisputeInput {
  case_hash: string
  required: number
  validators: string[]
  filer: string
}

export interface AdjudicateInput {
  outcome: 'owner_wins' | 'owner_loses'
  new_owner?: string
  authority: string
}

// ---- Escrow settlement (RFC-004) ----------------------------------------

export interface Escrow {
  id: string
  parcel_id: string
  seller: string
  buyer: string
  amount: number
  deposit_amount: number
  vault: string
  status: 'created' | 'deposited' | 'accepted' | 'settled' | 'cancelled' | 'disputed'
  created_at: string
  deposited_at: string | null
  accepted_at: string | null
  settle_deadline: string | null
  cancel_deadline: string
  dispute_case_hash: string | null
}

export interface CreateEscrowInput {
  parcel_id: string
  seller: string
  buyer: string
  amount: number
}

export interface DepositEscrowInput {
  escrow_id: string
  buyer: string
  deposit_amount: number
}

// ---- Time-bound credentials (RFC-009) -----------------------------------

export interface Right {
  id: string
  parcel_id: string
  rights_kind: string
  holder: string
  granter: string
  created_at: string
  expires_at: string | null
  notes: string
  status: 'active' | 'expiring' | 'expired' | 'grace' | 'renewed' | 'revoked'
  grace_period_secs: number
}

export interface RenewRightInput {
  nonce: number
  new_expires_at: string
  new_notes: string
  holder: string
  granter: string
}

export interface GrantConditionalRightInput {
  parcel_id: string
  nonce: number
  rights_kind: string
  holder: string
  expires_at: string | null
  condition_deadline: string
  condition_desc: string
  grace_period_secs: number
  notes: string
}

// ---- Cross-border identity (RFC-006) --------------------------------------

export interface Jurisdiction {
  id: string
  country_code: string
  authority: string
  jurisdiction_name: string
  credential_schema_cid: string
  revocation_registry: string
  verification_key_hash: string
  algorithm_id: number
  status: string
  created_at: string
  updated_at: string
}

export interface RegisterJurisdictionInput {
  country_code: string
  authority: string
  jurisdiction_name: string
  credential_schema_cid: string
  revocation_registry: string
  verification_key_hash: string
  algorithm_id: number
}

export interface UpdateJurisdictionInput {
  verification_key_hash?: string
  revocation_registry?: string
  status?: string
}

export interface CrossBorderBinding {
  id: string
  jurisdiction_id: string
  identity_hash: string
  credential_commitment: string
  nullifier: string
  proof_data: string
  proof_version: number
  algorithm_id: number
  revoked: boolean
  revoked_at: string | null
  revoked_by: string | null
  bound_at: string
  expires_at: string | null
  verified: boolean
  verified_by: string | null
  version: number
  country_code: string
}

export interface BindCrossBorderIdentityInput {
  jurisdiction_id: string
  identity_hash: string
  credential_commitment: string
  proof_data: string
  nullifier_nonce: string
  expires_at: string | null
}

export interface RevokeBindingInput {
  reason: string
}

export interface RebindInput {
  credential_commitment: string
  proof_data: string
  nullifier_nonce: string
  expires_at: string | null
}

// ---- Subdivision/Amalgamation (RFC-008) -----------------------------------

export interface SubdivisionRecord {
  id: string
  original_parcel_id: string
  sub_parcel_id: string
  original_geometry_hash: string
  new_geometry_hash: string
  surveyor_attestation_id: string | null
  rights_migrated: boolean
  initiated_by: string
  created_at: string
  completed_at: string | null
  status: string
}

export interface CreateSubdivisionInput {
  original_parcel_id: string
  sub_parcel_id: string
  original_geometry_hash: string
  new_geometry_hash: string
  surveyor_attestation_id?: string | null
  initiated_by: string
}

export interface AmalgamationRecord {
  id: string
  result_parcel_id: string
  source_parcel_id: string
  source_geometry_hash: string
  result_geometry_hash: string
  rights_merged: boolean
  initiated_by: string
  created_at: string
  completed_at: string | null
  status: string
}

export interface CreateAmalgamationInput {
  result_parcel_id: string
  source_parcel_id: string
  source_geometry_hash: string
  result_geometry_hash: string
  initiated_by: string
}

// ---- Staking / Slashing (RFC-005) -----------------------------------------

export interface StakePool {
  stake_pool_address: string
  region_registry_address: string
  total_staked_lamports: number
  reward_rate_bps: number
  accumulated_rewards_lamports: number
  last_reward_distribution: string
  slash_count: number
  created_at: string
  updated_at: string
}

export interface ValidatorStake {
  validator_stake_address: string
  stake_pool_address: string
  validator_address: string
  staked_lamports: number
  unbonding_lamports: number
  unbonding_starts_at: number // epoch seconds; 0 = not unbonding
  rewards_accrued_lamports: number
  slash_history: number
  created_at: string
  updated_at: string
}

export interface SlashingReport {
  slashing_report_address: string
  stake_pool_address: string
  reporter_address: string
  evidence_hash: string
  offender_address: string
  offense_type: number
  offense_details: string
  reporter_bond_lamports: number
  status: number
  filed_at: string
  appeal_deadline: string
  resolved_at: number // epoch seconds; 0 = unresolved
  created_at: string
}

export interface CreateStakePoolInput {
  stake_pool_address: string
  region_registry_address: string
  reward_rate_bps: number
}

export interface CreateValidatorStakeInput {
  validator_stake_address: string
  stake_pool_address: string
  validator_address: string
}

export interface CreateSlashingReportInput {
  slashing_report_address: string
  stake_pool_address: string
  reporter_address: string
  evidence_hash: string
  offender_address: string
  offense_type: number
  offense_details: string
  reporter_bond_lamports: number
  appeal_deadline: string
}

// ---- Guardian & Recovery Council (RFC-010) ----------------------------------

export interface GuardianshipSuccession {
  id: string
  identity_id: string
  identity_hash: string
  kind: number // 3 = guardianship, 4 = court-appointed guardian
  successor: string
  requested_at: string
  effective_at: string
  grace_secs: number
  required: number
  validations_count: number
  status: string
  case_hash: string
  scope_notes: string
}

export interface RequestGuardianshipInput {
  successor: string
  kind: 3 | 4
  grace_secs?: number
  required_validations?: number
  validators: string[]
  case_hash?: string
  scope_notes?: string
}

export interface RevokeGuardianshipInput {
  new_admin: string
  revoked_by: string
  is_admin?: boolean
}

export interface GuardianshipRevocation {
  id: string
  identity_hash: string
  previous_guardian: string
  new_admin: string
  revoked_by: string
  block_time: string
  created_at: string
}

// ---- Zero-knowledge ownership proofs (RFC-011) -------------------------------

export interface ZoneSet {
  id: string
  zone_set_address: string
  zone_id: string
  authority: string
  parcel_count: number
  current_root_version: number
  created_at: string
  updated_at: string
}

export interface OwnershipRoot {
  id: string
  zone_set_id: string
  root_address: string
  merkle_root: string
  version: number
  commitment_count: number
  algorithm_id: number
  verification_key_hash: string
  snapshot_cid: string
  snapshot_hash: string
  authority_signature: string
  created_at: string
  updated_at: string
}

export interface NullifierRecord {
  id: string
  nullifier_hash: string
  zone_set_id: string
  root_version: number
  prover: string
  proof_purpose: string
  disclosure_type: number
  block_time: string
  created_at: string
}

export interface RegisterZoneSetInput {
  zone_set_address: string
  zone_id: string
  authority: string
  snapshot_cid: string
  snapshot_hash: string
  root_address: string
  merkle_root: string
}

export interface GenerateRootInput {
  root_address: string
  merkle_root: string
  snapshot_cid: string
  snapshot_hash: string
  commitment_count: number
  authority_signature?: string
}

export interface VerifyProofInput {
  nullifier_hash: string
  root_version: number
  presenter: string
  proof_purpose: string
  disclosure_type: number
  proof_data: string
}

export interface ZkServiceStatus {
  mode: 'disabled' | 'development' | 'production'
  verification_enabled: boolean
  development_proving_enabled: boolean
  circuit: string
  tree_depth: number
  verification_key_hash: string | null
  note: string
}

export interface PrepareDevProofInput {
  root_version: number
  presenter: string
  proof_purpose: string
  disclosure_type: number
  secret: string
}

export interface PrepareDevProofResponse {
  nullifier_hash: string
  statement: string
  development_only: boolean
}

export interface GenerateDevProofInput extends PrepareDevProofInput {
  siblings: string[]
  path_indices: boolean[]
  statement_signature: string
}

export interface GenerateDevProofResponse {
  proof_data: string
  verification_key_hash: string
  development_only: boolean
}

// ---- PostGIS spatial architecture --------------------------------------------

export interface ParcelSpatialStats {
  id: string
  name: string
  holder: string
  status: string
  onchain_id: string | null
  area_m2: number | null
  geometry: string | null
  centroid: string | null
  minx: number | null
  miny: number | null
  maxx: number | null
  maxy: number | null
}

export interface NearParcel {
  id: string
  name: string
  holder: string
  status: string
  area_m2: number | null
  distance_m: number | null
  centroid: string | null
}

export interface ZoneParcelCount {
  zone_id: string
  zone_name: string
  parcel_count: number
  total_area_m2: number
}

// ---- Post-quantum root of trust (RFC-016 Phase 3) -------------------------

export interface PqCheckpointSummary {
  id: number
  keyset_root: string
  keyset_epoch: number
  authorizes: string
  message_digest: string
  algorithm: string
  issued_at: string
  created_at: string
  signature_bytes: number
}

export interface PqStatus {
  configured: boolean
  algorithm: string
  algorithm_id: number
  nist_level: number | null
  public_key_bytes: number | null
  signature_bytes: number | null
  checkpoint_count: number
  latest: PqCheckpointSummary | null
  note: string
}

export interface PqKeysetEntry {
  algorithm_id: number
  public_key_hex: string
}

export interface PqKeysetRoot {
  keyset_root: string
  leaf_count: number
  algorithms: string[]
}

// ---- Privacy enforcement mirrors (RFC-016 Phase 3) ------------------------

export interface PrivacyStateView {
  subject: string
  state: string
  state_code: number
  version: number
  remedy: number | null
  restriction_request: string | null
  expires_at: string | null
  protocol_updated_at: string | null
  chain_verified: boolean
  source_pubkey: string | null
  observed_at: string
}

export interface PrivacyVerdict {
  subject: string
  state: string
  state_code: number
  version: number
  allowed: boolean
  redacted: boolean
  protocol_backed: boolean
  chain_verified: boolean
  expires_at: string | null
  local_measure_id: number | null
  reason: string
}

export interface PrivacySubjectState {
  effective: PrivacyVerdict
  versions: PrivacyStateView[]
  protocol_backed: boolean
}

export interface PrivacyStatus {
  mirrored_subjects: number
  restricted_subjects: number
  active_local_measures: number
  audit_events: number
  slh_dsa_root_checkpoints: number
  max_local_measure_secs: number
}

// ---- client ---------------------------------------------------------------

async function requestUrl<T>(
  url: string,
  init?: RequestInit,
  retries = 1,
  timeoutMs = 30_000,
): Promise<T> {
  const controller = new AbortController()
  const timeout = setTimeout(() => controller.abort(), timeoutMs)
  try {
    const res = await fetch(url, {
      headers: { 'Content-Type': 'application/json' },
      ...init,
      signal: controller.signal,
    })
    if (!res.ok) {
      let detail = res.statusText
      try {
        const body = await res.json()
        detail = body?.message ?? body?.error ?? detail
      } catch {
        /* ignore */
      }
      throw new Error(`${res.status}: ${detail}`)
    }
    if (res.status === 204) return undefined as T
    return (await res.json()) as T
  } catch (err) {
    // Retry only safe reads after network-level failures; writes may have
    // succeeded remotely even when their response was lost.
    const networkFailure =
      err instanceof DOMException && err.name === 'AbortError'
      || err instanceof TypeError
    const method = init?.method?.toUpperCase() ?? 'GET'
    if (retries > 0 && networkFailure && (method === 'GET' || method === 'HEAD')) {
      await new Promise((r) => setTimeout(r, 1000))
      return requestUrl<T>(url, init, retries - 1, timeoutMs)
    }
    throw err
  } finally {
    clearTimeout(timeout)
  }
}

async function request<T>(
  path: string,
  init?: RequestInit,
  retries = 1,
  timeoutMs = 30_000,
): Promise<T> {
  return requestUrl<T>(`${API_BASE}${path}`, init, retries, timeoutMs)
}

async function signedIdentityRequest<T>(
  input: BindIdentityInput,
  signMessage: (message: Uint8Array) => Promise<Uint8Array>,
): Promise<T> {
  const body = JSON.stringify(input)
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(body))
  const bodyHash = Array.from(new Uint8Array(digest), (byte) =>
    byte.toString(16).padStart(2, '0'),
  ).join('')
  const timestamp = Math.floor(Date.now() / 1000)
  const payload = `POST\n${canonicalSignedPath('/identities')}\n${bodyHash}\n${timestamp}`
  const signature = await signMessage(new TextEncoder().encode(payload))
  const signatureBase64 = btoa(String.fromCharCode(...signature))

  return request<T>('/identities', {
    method: 'POST',
    body,
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Signature ${signatureBase64}`,
      'x-timestamp': String(timestamp),
      'x-body-hash': bodyHash,
      'x-wallet': input.primary_admin,
    },
  })
}

/** Owner-wallet-signed mirror write for an applied on-chain PQ rotation
 * (ADR-030 Phase 2). Signs `POST\n{API_BASE}/identities/{wallet}/pq-rotation\n…`
 * exactly as the API verifies. */
async function signedPqRotationRequest(
  wallet: string,
  input: RecordPqRotationInput,
  signMessage: (message: Uint8Array) => Promise<Uint8Array>,
): Promise<IdentityRow> {
  const body = JSON.stringify(input)
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(body))
  const bodyHash = Array.from(new Uint8Array(digest), (byte) =>
    byte.toString(16).padStart(2, '0'),
  ).join('')
  const timestamp = Math.floor(Date.now() / 1000)
  const path = canonicalSignedPath(`/identities/${wallet}/pq-rotation`)
  const payload = `POST\n${path}\n${bodyHash}\n${timestamp}`
  const signature = await signMessage(new TextEncoder().encode(payload))
  const signatureBase64 = btoa(String.fromCharCode(...signature))

  return request<IdentityRow>(`/identities/${wallet}/pq-rotation`, {
    method: 'POST',
    body,
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Signature ${signatureBase64}`,
      'x-timestamp': String(timestamp),
      'x-body-hash': bodyHash,
      'x-wallet': wallet,
    },
  })
}

/** Authority-signed store of a PQ v2 manifest envelope. The API accepts
 * the Ed25519 API-authority signature (via `signMessage`) or PQ-signature
 * headers; browser publisher tooling signs with the authority key exactly
 * as the API verifies (`POST\n{API_BASE}/manifests/signed/pq\n…`). */
async function signedPqManifestStoreRequest(
  input: StoreSignedManifestPqInput,
  signMessage: (message: Uint8Array) => Promise<Uint8Array>,
): Promise<StoreSignedManifestPqResponse> {
  const body = JSON.stringify(input)
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(body))
  const bodyHash = Array.from(new Uint8Array(digest), (byte) =>
    byte.toString(16).padStart(2, '0'),
  ).join('')
  const timestamp = Math.floor(Date.now() / 1000)
  const payload = `POST\n${canonicalSignedPath('/manifests/signed/pq')}\n${bodyHash}\n${timestamp}`
  const signature = await signMessage(new TextEncoder().encode(payload))
  const signatureBase64 = btoa(String.fromCharCode(...signature))

  return request<StoreSignedManifestPqResponse>('/manifests/signed/pq', {
    method: 'POST',
    body,
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Signature ${signatureBase64}`,
      'x-timestamp': String(timestamp),
      'x-body-hash': bodyHash,
    },
  })
}

// ---- Offline-first sync queue (RFC-006 Rev. B) ---------------------------

export interface OfflineSyncItemInput {
  kind: 'personhood' | 'evidence' | 'endorsement'
  nonceHex: string
  deviceCounter: number
  timestamp: number
  payload: Record<string, unknown>
}

export interface OfflineSyncBatchRequest {
  wallet: string
  items: OfflineSyncItemInput[]
}

export interface OfflineSyncItemResult {
  nonceHex: string
  kind: string
  status: string
  conflictReason: string | null
  bundleHash: string
}

export interface OfflineSyncBatchResponse {
  accepted: OfflineSyncItemResult[]
  conflicts: OfflineSyncItemResult[]
}

export interface OfflineSyncRow {
  id: string
  wallet: string
  kind: string
  nonceHex: string
  deviceCounter: number
  timestamp: number
  payload: Record<string, unknown>
  status: string
  conflictReason: string | null
  bundleHash: string
}

async function signedOfflineSyncRequest(
  input: OfflineSyncBatchRequest,
  signMessage: (message: Uint8Array) => Promise<Uint8Array>,
): Promise<OfflineSyncBatchResponse> {
  const body = JSON.stringify(input)
  const signedHeaders = await buildSignedHeaders('POST', '/offline/sync', body, signMessage, input.wallet)

  return request<OfflineSyncBatchResponse>('/offline/sync', {
    method: 'POST',
    body,
    headers: {
      'Content-Type': 'application/json',
      ...signedHeaders,
    },
  })
}

async function maybeSignedRequest<T>(
  method: string,
  path: string,
  bodyObj?: unknown,
  signer?: WalletRequestSigner,
): Promise<T> {
  const body = bodyObj !== undefined ? JSON.stringify(bodyObj) : undefined
  const headers: Record<string, string> = {}
  if (body !== undefined) {
    headers['Content-Type'] = 'application/json'
  }
  if (signer) {
    Object.assign(headers, await buildSignedHeaders(method, path, body ?? '', signer.signMessage, signer.wallet))
  }
  return request<T>(path, {
    method,
    ...(body !== undefined ? { body } : {}),
    ...(Object.keys(headers).length > 0 ? { headers } : {}),
  })
}

// ---- Demo scenario engine (B5/B6): deterministic, seeded, demo-labelled ----

export interface DemoScenarioInfo {
  name: string
  description: string
  method: string
  path: string
  badge?: string
}

export interface DemoScenarioEvent {
  seq: number
  t_offset_ms: number
  kind: string
  detail: string
  ref: string
}

export interface DemoScenarioResult {
  demo: true
  deterministic: true
  scenario: string
  seed: string
  result: string
  events: DemoScenarioEvent[]
  note: string
  [key: string]: unknown
}

// ---- Activity feed (B4): real off-chain API rows, newest first ----

export interface ActivityItemDto {
  id: string
  kind: string
  summary: string
  /** epoch ms */
  at: number
  source: string
}

export interface ActivityResponse {
  items: ActivityItemDto[]
  source: string
  note: string
}

/** Wire envelope for `terra.manifest.pq` (ADR-030): full PQ signatures
 * stay off-chain; only on-chain commitments exist. */
export interface ManifestEnvelopeWire {
  schema: string
  algorithm_id: number
  keyset_epoch: number
  keyset_root: string
  content_address: string
  payload_digest: string
  publisher_public_key: string
  signature: string
}

/** Canonical manifest payload (geo-engine `ManifestPayload` JSON). Typed
 * loosely: the API re-canonicalizes via the Rust struct; unknown fields
 * are ignored by serde. */
export type ManifestPayloadJson = Record<string, unknown>

export interface StoreSignedManifestPqInput {
  payload: ManifestPayloadJson
  envelope: ManifestEnvelopeWire
}

export interface StoreSignedManifestPqResponse {
  content_address: string
  keyset_root: string
  algorithm_id: number
  keyset_epoch: number
  created: boolean
  region_id: string
  version: number
}

export interface SignedManifestPqResponse {
  payload: ManifestPayloadJson
  envelope: ManifestEnvelopeWire
}

export interface SignedManifestPqSummary {
  content_address: string
  keyset_root: string
  algorithm_id: number
  keyset_epoch: number
  region_id: string
  region_name: string
  version: number
  region_cell: string
  /** True only when the Phase 2 identity-mirror pin matched at store time. */
  verified: boolean
  created_at: string
}

export const api = {
  serviceHealth: () => requestUrl<{ status: string; database: string; osm_loaded: boolean }>('/health'),

  // ---- Post-quantum root of trust (RFC-016 Phase 3) ------------------------
  pqStatus: () => request<PqStatus>('/pq/root/status'),
  pqCheckpoints: (limit = 50) =>
    request<PqCheckpointSummary[]>(`/pq/root/checkpoints?limit=${limit}`),
  pqLatestCheckpoint: () => request<PqCheckpointSummary | null>('/pq/root/checkpoints/latest'),
  pqKeysetRoot: (entries: PqKeysetEntry[]) =>
    request<PqKeysetRoot>('/pq/root/keyset', {
      method: 'POST',
      body: JSON.stringify(entries),
    }),

  // ---- PQ signed manifests (ADR-030 Phase 1 storage + Phase 2 pinning) ----
  storeSignedManifestPq: (
    input: StoreSignedManifestPqInput,
    signMessage: (message: Uint8Array) => Promise<Uint8Array>,
  ) => signedPqManifestStoreRequest(input, signMessage),
  listSignedManifestsPq: (params?: { regionId?: string; cell?: string; limit?: number }) => {
    const q = new URLSearchParams()
    if (params?.regionId) q.set('region_id', params.regionId)
    if (params?.cell) q.set('cell', params.cell)
    if (params?.limit !== undefined) q.set('limit', String(params.limit))
    const suffix = q.size > 0 ? `?${q.toString()}` : ''
    return request<SignedManifestPqSummary[]>(`/manifests/signed/pq${suffix}`)
  },
  getSignedManifestPq: (address: string) =>
    request<SignedManifestPqResponse>(`/manifests/signed/pq/${encodeURIComponent(address)}`),

  // ---- Privacy mirrors / enforcement (RFC-016 Phase 3) ---------------------
  privacyStatus: () => request<PrivacyStatus>('/privacy/status'),
  privacyStates: (limit = 100, nonPublic = false) =>
    request<PrivacyStateView[]>(
      `/privacy/states?limit=${limit}${nonPublic ? '&non_public=true' : ''}`,
    ),
  privacySubject: (subject: string) =>
    request<PrivacySubjectState>(`/privacy/states/${encodeURIComponent(subject)}`),
  consoleRequest: (
    path: string,
    method: 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE',
    body?: unknown,
    query?: Record<string, string>,
  ) => {
    if (!path.startsWith('/') || path.startsWith('//') || path.split('/').includes('..')) {
      return Promise.reject(new Error('Invalid backend route path'))
    }
    const params = new URLSearchParams(query)
    const suffix = params.size > 0 ? `?${params.toString()}` : ''
    return request<unknown>(`${path}${suffix}`, {
      method,
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    }, 0)
  },
  // auth
  authStatus: () => request<AuthStatusView>('/auth/status'),
  authWhoami: (signer?: WalletRequestSigner) => maybeSignedRequest<AuthWhoamiView>('GET', '/auth/whoami', undefined, signer),

  // parcels
  listParcels: (bbox?: { minx: number; miny: number; maxx: number; maxy: number }) => {
    const q = bbox
      ? `?minx=${bbox.minx}&miny=${bbox.miny}&maxx=${bbox.maxx}&maxy=${bbox.maxy}`
      : ''
    return request<OffChainParcel[]>(`/parcels${q}`)
  },
  getParcel: (id: string, signer?: WalletRequestSigner) =>
    maybeSignedRequest<OffChainParcel>('GET', `/parcels/${id}`, undefined, signer),
  createParcel: (input: NewParcelInput, signer?: WalletRequestSigner) =>
    maybeSignedRequest<OffChainParcel>('POST', `/parcels`, input, signer),
  deleteParcel: (id: string, signer?: WalletRequestSigner) =>
    maybeSignedRequest<void>('DELETE', `/parcels/${id}`, undefined, signer),

  // assets (buildings / houses / structures — ownership independent of parcels)
  listAssets: (
    filter?: {
      bbox?: BboxQuery
      parcel_id?: string
      osm_id?: number
      owner?: string
      asset_type?: string
      limit?: number
      offset?: number
    },
    signer?: WalletRequestSigner,
  ) => {
    const q = new URLSearchParams()
    if (filter?.bbox) {
      q.set('minx', String(filter.bbox.minx))
      q.set('miny', String(filter.bbox.miny))
      q.set('maxx', String(filter.bbox.maxx))
      q.set('maxy', String(filter.bbox.maxy))
    }
    if (filter?.parcel_id) q.set('parcel_id', filter.parcel_id)
    if (filter?.osm_id != null) q.set('osm_id', String(filter.osm_id))
    if (filter?.owner) q.set('owner', filter.owner)
    if (filter?.asset_type) q.set('asset_type', filter.asset_type)
    if (filter?.limit != null) q.set('limit', String(filter.limit))
    if (filter?.offset != null) q.set('offset', String(filter.offset))
    const suffix = q.size > 0 ? `?${q.toString()}` : ''
    return maybeSignedRequest<AssetRecord[]>('GET', `/assets${suffix}`, undefined, signer)
  },
  getAsset: (id: string, signer?: WalletRequestSigner) =>
    maybeSignedRequest<AssetRecord>('GET', `/assets/${id}`, undefined, signer),
  getAssetByOsm: (osmId: number, signer?: WalletRequestSigner) =>
    maybeSignedRequest<AssetRecord>('GET', `/assets/by-osm/${osmId}`, undefined, signer),
  createAsset: (input: CreateAssetInput, signer: WalletRequestSigner) =>
    maybeSignedRequest<AssetRecord>('POST', '/assets', input, signer),
  updateAsset: (id: string, input: UpdateAssetInput, signer: WalletRequestSigner) =>
    maybeSignedRequest<AssetRecord>('PATCH', `/assets/${id}`, input, signer),
  deleteAsset: (id: string, signer: WalletRequestSigner) =>
    maybeSignedRequest<void>('DELETE', `/assets/${id}`, undefined, signer),
  upsertAssetOwner: (id: string, input: UpsertAssetOwnerInput, signer: WalletRequestSigner) =>
    maybeSignedRequest<AssetRecord>('POST', `/assets/${id}/owners`, input, signer),
  removeAssetOwner: (id: string, owner: string, signer: WalletRequestSigner) =>
    maybeSignedRequest<AssetRecord>(
      'DELETE',
      `/assets/${id}/owners/${encodeURIComponent(owner)}`,
      undefined,
      signer,
    ),

  // geo (in-memory OSM — only when server loaded a PBF)
  nearestRoads: (lon: number, lat: number, limit = 5) =>
    request<RoadAccess[]>(`/geo/nearest-roads?lon=${lon}&lat=${lat}&limit=${limit}`),
  pois: (lon: number, lat: number, radius = 1000, category?: string, limit = 20) =>
    request<Poi[]>(
      `/geo/pois?lon=${lon}&lat=${lat}&radius=${radius}&limit=${limit}` +
        (category ? `&category=${encodeURIComponent(category)}` : ''),
    ),
  geoStats: () => request<GeoStats>(`/geo/stats`),
  osmBuildingFootprints: (limit = 500, offset = 0, bbox?: BboxQuery) => {
    const q = bbox
      ? `&minx=${bbox.minx}&miny=${bbox.miny}&maxx=${bbox.maxx}&maxy=${bbox.maxy}`
      : ''
    return request<OsmBuildingFootprint[]>(`/geo/buildings?limit=${limit}&offset=${offset}${q}`)
  },

  // fusion (PostGIS — requires ingestion)
  fusionStats: () => request<FusionStats>(`/fusion/stats`),
  roads: (bbox?: { minx: number; miny: number; maxx: number; maxy: number }) => {
    const q = bbox
      ? `?minx=${bbox.minx}&miny=${bbox.miny}&maxx=${bbox.maxx}&maxy=${bbox.maxy}`
      : ''
    return request<RoadRow[]>(`/fusion/roads${q}`)
  },
  poisFusion: (bbox?: { minx: number; miny: number; maxx: number; maxy: number }) => {
    const q = bbox
      ? `?minx=${bbox.minx}&miny=${bbox.miny}&maxx=${bbox.maxx}&maxy=${bbox.maxy}`
      : ''
    return request<PoiRow[]>(`/fusion/pois${q}`)
  },
  ingestOsm: () => request<{ roads_upserted: number; pois_upserted: number }>(
    `/fusion/ingest`,
    { method: 'POST' },
  ),
  reachability: (parcelIdHex: string, geometry: unknown) =>
    request<ReachabilityResult>(`/fusion/reachability`, {
      method: 'POST',
      body: JSON.stringify({ parcel_id: parcelIdHex, geometry }),
    }),

  // pilot zones
  listPilotZones: () => request<PilotZone[]>(`/pilot-zones`),
  getPilotZone: (id: string) => request<PilotZone>(`/pilot-zones/${id}`),
  createPilotZone: (input: { name: string; description?: string; geometry: unknown }) =>
    request<PilotZone>(`/pilot-zones`, { method: 'POST', body: JSON.stringify(input) }),
  listZoneAssets: (zoneId: string) => request<PhotogrammetryAsset[]>(`/pilot-zones/${zoneId}/assets`),
  createZoneAsset: (zoneId: string, input: Partial<PhotogrammetryAsset>) =>
    request<PhotogrammetryAsset>(`/pilot-zones/${zoneId}/assets`, {
      method: 'POST',
      body: JSON.stringify(input),
    }),

  offlineSync: (
    input: OfflineSyncBatchRequest,
    signMessage: (message: Uint8Array) => Promise<Uint8Array>,
  ) => signedOfflineSyncRequest(input, signMessage),
  offlineSyncQueue: (wallet: string, signer?: WalletRequestSigner) =>
    maybeSignedRequest<OfflineSyncRow[]>('GET', `/offline/sync/${encodeURIComponent(wallet)}`, undefined, signer),

  // identities + wallet passation (person->wallet binding, recovery, succession)
  bindIdentity: (input: BindIdentityInput, signMessage: (message: Uint8Array) => Promise<Uint8Array>) =>
    signedIdentityRequest<IdentityView>(input, signMessage),
  getIdentityByWallet: (wallet: string, signer?: WalletRequestSigner) =>
    maybeSignedRequest<IdentityView>('GET', `/identities/${wallet}`, undefined, signer),
  recordPqRotation: (
    wallet: string,
    input: RecordPqRotationInput,
    signMessage: (message: Uint8Array) => Promise<Uint8Array>,
  ) => signedPqRotationRequest(wallet, input, signMessage),
  requestSuccession: (identityHash: string, input: RequestSuccessionInput) =>
    request<SuccessionRow>(`/identities/${identityHash}/successions`, {
      method: 'POST',
      body: JSON.stringify(input),
    }),
  cancelSuccession: (identityHash: string, successor: string) =>
    request<SuccessionRow>(`/identities/${identityHash}/successions/${successor}/cancel`, {
      method: 'POST',
    }),
  claimSuccession: (identityHash: string, successor: string) =>
    request<IdentityRow>(`/identities/${identityHash}/successions/${successor}/claim`, {
      method: 'POST',
    }),
  endorseSuccession: (identityHash: string, successor: string, input: EndorseSuccessionInput) =>
    request<SuccessionRow>(
      `/identities/${identityHash}/successions/${successor}/endorsement`,
      { method: 'POST', body: JSON.stringify(input) },
    ),

  // judicial forfeiture (collective validator seizure per court order)
  judicialForfeiture: (parcelId: string, input: JudicialForfeitureInput) =>
    request<{ parcel_id: string; from: string; to: string; threshold: number }>(
      `/parcels/${parcelId}/forfeiture`,
      { method: 'POST', body: JSON.stringify(input) },
    ),

  // ---- Vault shard protocol (RFC-003) -----------------------------------

  createVault: (input: CreateVaultInput) =>
    request<VaultRecord>('/vaults', { method: 'POST', body: JSON.stringify(input) }),

  getVault: (vaultPubkey: string) =>
    request<VaultRecord>(`/vaults/${vaultPubkey}`),

  listVaults: () =>
    request<VaultRecord[]>('/vaults'),

  authorizeVaultAccess: (vaultPubkey: string, input: AuthorizeVaultAccessInput) =>
    request<VaultAccessLog>(`/vaults/${vaultPubkey}/access`, {
      method: 'POST', body: JSON.stringify(input),
    }),

  initiateShardRotation: (vaultPubkey: string, input: InitiateRotationInput) =>
    request<VaultShardRotation>(`/vaults/${vaultPubkey}/rotations`, {
      method: 'POST', body: JSON.stringify(input),
    }),

  endorseShardRotation: (vaultPubkey: string, rotationPubkey: string, input: EndorseRotationInput) =>
    request<VaultShardRotation>(`/vaults/${vaultPubkey}/rotations/${rotationPubkey}/endorse`, {
      method: 'POST', body: JSON.stringify(input),
    }),

  executeShardRotation: (vaultPubkey: string, rotationPubkey: string) =>
    request<VaultRecord>(`/vaults/${vaultPubkey}/rotations/${rotationPubkey}/execute`, {
      method: 'POST',
    }),

  cancelShardRotation: (vaultPubkey: string, rotationPubkey: string) =>
    request<VaultShardRotation>(`/vaults/${vaultPubkey}/rotations/${rotationPubkey}/cancel`, {
      method: 'POST',
    }),

  pingShard: (vaultPubkey: string, input: PingShardInput) =>
    request<VaultRecord>(`/vaults/${vaultPubkey}/ping`, {
      method: 'POST', body: JSON.stringify(input),
    }),

  listAccessLogs: (vaultPubkey: string) =>
    request<VaultAccessLog[]>(`/vaults/${vaultPubkey}/access-logs`),

  // ---- AuthorityRegistry v2 (progressive decentralization) ----------------

  listRegistries: () => request<AuthorityRegistry[]>('/authority-registry'),
  getRegistry: (pubkey: string) => request<AuthorityRegistry>(`/authority-registry/${pubkey}`),
  addValidator: (pubkey: string, input: AddValidatorInput) =>
    request<AuthorityRegistry>(`/authority-registry/${pubkey}/validators`, {
      method: 'POST', body: JSON.stringify(input),
    }),
  removeValidator: (pubkey: string, validator: string) =>
    request<AuthorityRegistry>(`/authority-registry/${pubkey}/validators/${validator}`, {
      method: 'DELETE',
    }),
  endorseValidatorAdd: (pubkey: string, validator: string) =>
    request<ValidatorEndorsement>(`/authority-registry/${pubkey}/endorsements`, {
      method: 'POST', body: JSON.stringify({ validator }),
    }),
  flipToConsensus: (pubkey: string) =>
    request<AuthorityRegistry>(`/authority-registry/${pubkey}/flip`, { method: 'POST' }),

  // ---- Dispute resolution (RFC-007) ----------------------------------------

  listDisputes: () => request<Dispute[]>('/disputes'),
  getDispute: (id: string) => request<Dispute>(`/disputes/${id}`),
  fileDispute: (parcelId: string, input: FileDisputeInput, signer?: WalletRequestSigner) =>
    maybeSignedRequest<Dispute>('POST', `/parcels/${parcelId}/disputes`, input, signer),
  freezeDispute: (id: string, signer?: WalletRequestSigner) =>
    maybeSignedRequest<Dispute>('POST', `/disputes/${id}/freeze`, undefined, signer),
  adjudicateDispute: (id: string, input: AdjudicateInput, signer?: WalletRequestSigner) =>
    maybeSignedRequest<Dispute>('POST', `/disputes/${id}/adjudicate`, input, signer),
  executeJudgment: (id: string, signer?: WalletRequestSigner) =>
    maybeSignedRequest<{ dispute_id: string; parcel_id: string; outcome: string; status: string }>(
      'POST',
      `/disputes/${id}/execute`,
      undefined,
      signer,
    ),
  cancelDispute: (id: string, signer?: WalletRequestSigner) =>
    maybeSignedRequest<void>('DELETE', `/disputes/${id}`, undefined, signer),

  // ---- Escrow settlement (RFC-004) ----------------------------------------

  listEscrows: () => request<Escrow[]>('/escrows'),
  getEscrow: (id: string) => request<Escrow>(`/escrows/${id}`),
  createEscrow: (input: CreateEscrowInput, signer?: WalletRequestSigner) =>
    maybeSignedRequest<Escrow>('POST', '/escrows', input, signer),
  depositEscrow: (id: string, input: DepositEscrowInput, signer?: WalletRequestSigner) =>
    maybeSignedRequest<Escrow>('POST', `/escrows/${id}/deposit`, input, signer),
  acceptEscrow: (id: string, seller: string, signer?: WalletRequestSigner) =>
    maybeSignedRequest<Escrow>('POST', `/escrows/${id}/accept`, { seller }, signer),
  settleEscrow: (id: string, settler: string, signer?: WalletRequestSigner) =>
    maybeSignedRequest<Escrow>('POST', `/escrows/${id}/settle`, { settler }, signer),
  cancelEscrow: (id: string, canceller: string, buyer: string, signer?: WalletRequestSigner) =>
    maybeSignedRequest<Escrow>('POST', `/escrows/${id}/cancel`, { canceller, buyer }, signer),
  disputeEscrow: (id: string, input: FileDisputeInput, signer?: WalletRequestSigner) =>
    maybeSignedRequest<Escrow>('POST', `/escrows/${id}/dispute`, input, signer),
  expireEscrow: (id: string, caller: string, signer?: WalletRequestSigner) =>
    maybeSignedRequest<Escrow>('POST', `/escrows/${id}/expire`, { caller }, signer),

  // ---- Time-bound credentials (RFC-009) -----------------------------------

  renewRight: (parcelId: string, rightNonce: number, input: RenewRightInput) =>
    request<Right>(`/parcels/${parcelId}/rights/${rightNonce}/renew`, {
      method: 'POST', body: JSON.stringify(input),
    }),
  sweepExpiredRight: (parcelId: string, rightNonce: number, keeper: string) =>
    request<Right>(`/parcels/${parcelId}/rights/${rightNonce}/sweep`, {
      method: 'POST', body: JSON.stringify({ keeper }),
    }),
  grantConditionalRight: (input: GrantConditionalRightInput) =>
    request<Right>('/rights/conditional', {
      method: 'POST', body: JSON.stringify(input),
    }),

  // ---- Cross-border identity (RFC-006) -------------------------------------

  listJurisdictions: () => request<Jurisdiction[]>('/cross-border/jurisdictions'),
  getJurisdiction: (id: string) => request<Jurisdiction>(`/cross-border/jurisdictions/${id}`),
  registerJurisdiction: (input: RegisterJurisdictionInput) =>
    request<Jurisdiction>('/cross-border/jurisdictions', {
      method: 'POST', body: JSON.stringify(input),
    }),
  updateJurisdiction: (id: string, input: UpdateJurisdictionInput) =>
    request<Jurisdiction>(`/cross-border/jurisdictions/${id}`, {
      method: 'PATCH', body: JSON.stringify(input),
    }),
  listBindings: () => request<CrossBorderBinding[]>('/cross-border/bindings'),
  getBinding: (id: string) => request<CrossBorderBinding>(`/cross-border/bindings/${id}`),
  bindCrossBorderIdentity: (input: BindCrossBorderIdentityInput) =>
    request<CrossBorderBinding>('/cross-border/bindings', {
      method: 'POST', body: JSON.stringify(input),
    }),
  verifyMembership: (id: string, validator: string) =>
    request<CrossBorderBinding>(`/cross-border/bindings/${id}/verify`, {
      method: 'POST', body: JSON.stringify({ validator }),
    }),
  revokeBinding: (id: string, input: RevokeBindingInput) =>
    request<CrossBorderBinding>(`/cross-border/bindings/${id}/revoke`, {
      method: 'POST', body: JSON.stringify(input),
    }),
  rebindIdentity: (id: string, input: RebindInput) =>
    request<CrossBorderBinding>(`/cross-border/bindings/${id}/rebind`, {
      method: 'POST', body: JSON.stringify(input),
    }),

  // ---- Subdivision/Amalgamation (RFC-008) -----------------------------------

  listSubdivisions: () => request<SubdivisionRecord[]>('/subdivision/subdivisions'),
  getSubdivision: (id: string) => request<SubdivisionRecord>(`/subdivision/subdivisions/${id}`),
  createSubdivision: (input: CreateSubdivisionInput) =>
    request<SubdivisionRecord>('/subdivision/subdivisions', {
      method: 'POST', body: JSON.stringify(input),
    }),
  updateSubdivision: (id: string, input: Partial<{ rights_migrated: boolean; status: string }>) =>
    request<SubdivisionRecord>(`/subdivision/subdivisions/${id}`, {
      method: 'PATCH', body: JSON.stringify(input),
    }),
  listAmalgamations: () => request<AmalgamationRecord[]>('/subdivision/amalgamations'),
  getAmalgamation: (id: string) => request<AmalgamationRecord>(`/subdivision/amalgamations/${id}`),
  createAmalgamation: (input: CreateAmalgamationInput) =>
    request<AmalgamationRecord>('/subdivision/amalgamations', {
      method: 'POST', body: JSON.stringify(input),
    }),
  updateAmalgamation: (id: string, input: Partial<{ rights_merged: boolean; status: string }>) =>
    request<AmalgamationRecord>(`/subdivision/amalgamations/${id}`, {
      method: 'PATCH', body: JSON.stringify(input),
    }),

  // ---- Staking / Slashing (RFC-005) ----------------------------------------

  listStakePools: () => request<StakePool[]>('/staking/pools'),
  getStakePool: (address: string) => request<StakePool>(`/staking/pools/${address}`),
  createStakePool: (input: CreateStakePoolInput) =>
    request<StakePool>('/staking/pools', { method: 'POST', body: JSON.stringify(input) }),
  updateStakePool: (address: string, input: Partial<StakePool>) =>
    request<StakePool>(`/staking/pools/${address}`, { method: 'PUT', body: JSON.stringify(input) }),

  listValidatorStakes: () => request<ValidatorStake[]>('/staking/stakes'),
  getValidatorStake: (address: string) => request<ValidatorStake>(`/staking/stakes/${address}`),
  createValidatorStake: (input: CreateValidatorStakeInput) =>
    request<ValidatorStake>('/staking/stakes', { method: 'POST', body: JSON.stringify(input) }),
  updateValidatorStake: (address: string, input: Partial<ValidatorStake>) =>
    request<ValidatorStake>(`/staking/stakes/${address}`, { method: 'PUT', body: JSON.stringify(input) }),

  listSlashingReports: () => request<SlashingReport[]>('/staking/reports'),
  getSlashingReport: (address: string) => request<SlashingReport>(`/staking/reports/${address}`),
  createSlashingReport: (input: CreateSlashingReportInput) =>
    request<SlashingReport>('/staking/reports', { method: 'POST', body: JSON.stringify(input) }),
  updateSlashingReport: (address: string, input: Partial<SlashingReport>) =>
    request<SlashingReport>(`/staking/reports/${address}`, { method: 'PUT', body: JSON.stringify(input) }),

  // ---- Guardian & Recovery Council (RFC-010) --------------------------------

  requestGuardianship: (identityHash: string, input: RequestGuardianshipInput) =>
    request<GuardianshipSuccession>(`/identities/${identityHash}/successions`, {
      method: 'POST', body: JSON.stringify(input),
    }),
  revokeGuardianship: (identityHash: string, input: RevokeGuardianshipInput) =>
    request<GuardianshipSuccession & { primary_admin?: string }>(`/identities/${identityHash}/revoke-guardianship`, {
      method: 'POST', body: JSON.stringify(input),
    }),

  // ---- Zero-knowledge ownership proofs (RFC-011) -----------------------------

  zkStatus: () => request<ZkServiceStatus>('/zk/status'),
  listZoneSets: () => request<ZoneSet[]>('/zk'),
  getZoneSet: (id: string) => request<ZoneSet>(`/zk/${id}`),
  registerZoneSet: (input: RegisterZoneSetInput) =>
    request<ZoneSet>('/zk', { method: 'POST', body: JSON.stringify(input) }),
  listOwnershipRoots: (zoneId: string) => request<OwnershipRoot[]>(`/zk/${zoneId}/roots`),
  generateOwnershipRoot: (zoneId: string, input: GenerateRootInput) =>
    request<OwnershipRoot>(`/zk/${zoneId}/roots`, { method: 'POST', body: JSON.stringify(input) }),
  verifyOwnershipProof: (zoneId: string, input: VerifyProofInput) =>
    request<NullifierRecord>(`/zk/${zoneId}/proofs`, { method: 'POST', body: JSON.stringify(input) }),
  prepareDevProof: (zoneId: string, input: PrepareDevProofInput) =>
    request<PrepareDevProofResponse>(`/zk/${zoneId}/dev/prepare`, {
      method: 'POST',
      body: JSON.stringify(input),
    }),
  generateDevProof: (zoneId: string, input: GenerateDevProofInput) =>
    request<GenerateDevProofResponse>(`/zk/${zoneId}/dev/prove`, {
      method: 'POST',
      body: JSON.stringify(input),
    }, 0, 180_000),
  listNullifiers: (zoneId: string) => request<NullifierRecord[]>(`/zk/${zoneId}/proofs`),
  invalidateProofVersion: (zoneId: string, version: number) =>
    request<ZoneSet>(`/zk/${zoneId}/invalidate/${version}`, { method: 'POST' }),

  // ---- PostGIS spatial architecture ------------------------------------------

  parcelsNear: (lon: number, lat: number, radius_m = 1000, limit = 20) =>
    request<NearParcel[]>(`/spatial/parcels/near?lon=${lon}&lat=${lat}&radius_m=${radius_m}&limit=${limit}`),
  parcelSpatialStats: (id: string) => request<ParcelSpatialStats>(`/spatial/parcels/${id}/stats`),
  zoneSpatialStats: () => request<ZoneParcelCount[]>('/spatial/zones/stats'),
  parcelsWithinZone: (zoneId: string) => request<ParcelSpatialStats[]>(`/spatial/zones/${zoneId}/parcels`),

  // ---- Demo scenario engine -----------------------------------------------

  listDemoScenarios: () =>
    request<{ demo: true; deterministic: true; scenarios: DemoScenarioInfo[] }>('/demo/scenarios'),
  runDemoScenario: (name: string, seed?: string) =>
    request<DemoScenarioResult>(`/demo/scenarios/${name}`, {
      method: 'POST',
      body: JSON.stringify(seed ? { seed } : {}),
    }),

  // ---- Activity feed (B4) --------------------------------------------------

  listActivity: (limit = 50) => request<ActivityResponse>(`/activity?limit=${limit}`),
}

export function parseGeoJSON<T>(geoJson: string | null | undefined): T | null {
  if (!geoJson) return null
  try {
    return JSON.parse(geoJson) as T
  } catch {
    return null
  }
}
