// Terra Claims Board — wallet-authenticated claim, evidence and validator
// read/write helpers over the deployed terra_registry program (devnet).
//
// The helpers here are intentionally explicit about what the current program
// stores on-chain: Claim, Evidence, ClaimObservation, VerificationAttestation,
// ClaimReview, and claim-bound EvidenceManifest/EvidenceArtifact accounts.
// New claim evidence uploads dual-write Evidence + EvidenceManifest +
// EvidenceArtifact in one `add_claim_evidence` instruction.
import { BorshCoder, BN } from '@coral-xyz/anchor'
import {
  PublicKey,
  SystemProgram,
  Transaction,
  type Connection,
  type TransactionInstruction,
} from '@solana/web3.js'
import idl from '../idl/terra_registry.json'
import {
  TERRA_CLUSTER,
  TERRA_PROGRAM_ID,
  TERRA_RPC_URL,
} from './constants'
import { bytesToHex } from './codec'
import { polygonAreaM2, validateRing, type LonLat } from './geo'

export const PROGRAM_ID = new PublicKey(TERRA_PROGRAM_ID)
export const coder = new BorshCoder(idl as never)

export const MIN_CLAIM_RING_POINTS = 3
export const MAX_REVIEW_REASON = 128
export const CLAIM_TYPE_BOUNDARY = 1
export const CLAIM_STATUS = ['SUBMITTED', 'UNDER_VERIFICATION', 'VERIFIED', 'REJECTED', 'CHALLENGED'] as const
export type ClaimStatusName = (typeof CLAIM_STATUS)[number]

export interface ClaimAccount {
  address: string
  claimId: Uint8Array
  parcel: string
  claimType: number
  submittedBy: string
  status: number
  statementHash: Uint8Array
  version: number
  evidenceCount: number
  observationCount: number
  attestationCount: number
  requiredAttestations: number
  createdAt: number
  updatedAt: number
}

export interface EvidenceAccount {
  address: string
  claim: string
  nonce: number
  submittedBy: string
  evidenceType: number
  contentHash: Uint8Array
  storageReference: string
  createdAt: number
  observedAt: number
}

export interface EvidenceManifestAccount {
  address: string
  taskId: Uint8Array
  submitter: string
  nonce: number
  observation: string
  artifactCount: number
  rootHash: Uint8Array
  createdAt: number
}

export interface EvidenceArtifactAccount {
  address: string
  manifest: string
  artifactIndex: number
  kind: number
  source: number
  provenance: number
  contentHash: Uint8Array
  storageReference: string
  createdAt: number
}

export interface ObservationAccount {
  address: string
  claim: string
  validator: string
  observedAt: number
  location: number[]
  method: number
  findingsHash: Uint8Array
  confidence: number
  signatureHash: Uint8Array
  createdAt: number
}

export interface AttestationAccount {
  address: string
  claim: string
  validator: string
  observation: string
  credentialSubject: string
  vcType: string
  issuanceDate: number
  expirationDate: number
  sdJwtDigest: Uint8Array
  selectiveDisclosure: boolean
  createdAt: number
  protocolVersion: number
}

export interface ClaimReviewAccount {
  address: string
  claim: string
  reviewer: string
  decision: number
  reason: string
  createdAt: number
}

export interface ParcelAccountView {
  address: string
  name: string
  geometryHash: Uint8Array
  status: number
}

export interface ValidatorReputationAccount {
  validator: string
  status: number
  totalAttestations: number
  confirmedAttestations: number
  disputedAttestations: number
  reputationScore: number
}

export interface ClaimTxLinks {
  address: string
  signatures: string[]
}

export interface ClaimBundle {
  address: string
  claim: ClaimAccount
  parcel: ParcelAccountView | null
  evidence: EvidenceRecord[]
  observations: ObservationAccount[]
  attestations: AttestationRecord[]
  reviews: ClaimReviewRecord[]
  signatures: ClaimTxLinks[]
}

export interface EvidenceRecord {
  address: string
  nonce: number
  evidenceType: number
  contentHashHex: string
  storageReference: string
  createdAt: number
  observedAt: number
  manifestAddress: string | null
  artifactAddress: string | null
  signatures: string[]
}

export interface AttestationRecord {
  address: string
  validator: string
  observation: string
  vcType: string
  createdAt: number
  signatures: string[]
}

export interface ClaimReviewRecord {
  address: string
  reviewer: string
  decision: number
  reason: string
  createdAt: number
  signatures: string[]
}

export type AttestationDecision = 'approve' | 'reject'

export interface LocalAttestationNote {
  decision: AttestationDecision
  reason: string
  at: number
}

const enc = new TextEncoder()

export function clusterQuery(cluster = TERRA_CLUSTER): string {
  if (cluster === 'mainnet-beta') return ''
  return `?cluster=${encodeURIComponent(cluster)}`
}

export function explorerAddressUrl(address: string, cluster = TERRA_CLUSTER): string {
  return `https://explorer.solana.com/address/${encodeURIComponent(address)}${clusterQuery(cluster)}`
}

export function explorerTxUrl(signature: string, cluster = TERRA_CLUSTER): string {
  return `https://explorer.solana.com/tx/${encodeURIComponent(signature)}${clusterQuery(cluster)}`
}

export function explorerParcelUrl(address: string, cluster = TERRA_CLUSTER): string {
  return explorerAddressUrl(address, cluster)
}

export function rpcLabel(): string {
  // Never render query parameters (provider API keys) in public UI.
  return TERRA_RPC_URL.replace(/^https?:\/\//, '').split(/[/?#]/)[0]
}

export function regionToBytes(region: string): [number, number] {
  const clean = region.toUpperCase().replace(/[^A-Z]/g, '').padEnd(2, '\0')
  return [clean.charCodeAt(0) & 0xff, clean.charCodeAt(1) & 0xff]
}

export function regionFromBytes(bytes: number[] | Uint8Array): string {
  return Array.from(bytes)
    .map((b) => (b >= 65 && b <= 90 ? String.fromCharCode(b) : ''))
    .join('')
    .slice(0, 2)
}

export function claimStatusName(status: number): ClaimStatusName {
  return CLAIM_STATUS[status] ?? 'SUBMITTED'
}

export function claimStatusLabel(status: number): string {
  switch (claimStatusName(status)) {
    case 'SUBMITTED':
      return 'Pending review'
    case 'UNDER_VERIFICATION':
      return 'Pending quorum'
    case 'VERIFIED':
      return 'Verified'
    case 'REJECTED':
      return 'Rejected'
    case 'CHALLENGED':
      return 'Challenged'
  }
}

export function isClaimOpen(status: number): boolean {
  return status === 0 || status === 1
}

export function evidenceTypeForFile(file: Pick<File, 'type' | 'name'>): number {
  if (file.type.startsWith('image/') || /\.(png|jpe?g|webp|gif|heic|tiff?)$/i.test(file.name)) return 1
  return 3 // DOCUMENT
}

export function evidenceTypeLabel(kind: number): string {
  return kind === 1 ? 'Photo' : kind === 2 ? 'Video' : kind === 3 ? 'Document' : kind === 4 ? 'Survey' : 'Evidence'
}

export function shortAddress(value: string, head = 6, tail = 4): string {
  if (value.length <= head + tail + 1) return value
  return `${value.slice(0, head)}…${value.slice(-tail)}`
}

export async function sha256Bytes(input: BufferSource | string): Promise<Uint8Array> {
  const source =
    typeof input === 'string'
      ? new TextEncoder().encode(input)
      : input instanceof Uint8Array
        ? input
        : new Uint8Array(input as ArrayBuffer)
  const digest = await crypto.subtle.digest('SHA-256', source as BufferSource)
  return new Uint8Array(digest)
}

export async function sha256Hex(input: BufferSource | string): Promise<string> {
  return bytesToHex(await sha256Bytes(input))
}

function pda(seeds: (Uint8Array | string)[]): PublicKey {
  return PublicKey.findProgramAddressSync(
    seeds.map((seed) => (typeof seed === 'string' ? enc.encode(seed) : seed)),
    PROGRAM_ID,
  )[0]
}

export function parcelPda(parcelId: Uint8Array): PublicKey {
  return pda(['parcel', parcelId])
}

export function ownershipPda(parcel: PublicKey): PublicKey {
  return pda(['ownership', parcel.toBuffer()])
}

export function claimPda(parcel: PublicKey, claimId: Uint8Array): PublicKey {
  return pda(['claim', parcel.toBuffer(), claimId])
}

export function evidencePda(claim: PublicKey, nonce: number): PublicKey {
  return pda(['evidence', claim.toBuffer(), Uint8Array.of(nonce & 0xff)])
}

export function claimEvidenceManifestPda(
  claim: PublicKey,
  submitter: PublicKey,
  nonce: number,
): PublicKey {
  return pda([
    'claim_evidence_manifest',
    claim.toBuffer(),
    submitter.toBuffer(),
    Uint8Array.of(nonce & 0xff),
  ])
}

export function evidenceArtifactPda(manifest: PublicKey, artifactIndex = 0): PublicKey {
  const le = new Uint8Array(2)
  le[0] = artifactIndex & 0xff
  le[1] = (artifactIndex >> 8) & 0xff
  return pda(['evidence_artifact', manifest.toBuffer(), le])
}

export function claimObservationPda(claim: PublicKey, validator: PublicKey): PublicKey {
  return pda(['claim_observation', claim.toBuffer(), validator.toBuffer()])
}

export function attestationPda(claim: PublicKey, validator: PublicKey): PublicKey {
  return pda(['verification_attestation', claim.toBuffer(), validator.toBuffer()])
}

export function claimReviewPda(claim: PublicKey, reviewer: PublicKey): PublicKey {
  return pda(['claim_review', claim.toBuffer(), reviewer.toBuffer()])
}

export function validatorReputationPda(validator: PublicKey): PublicKey {
  return pda(['validator_reputation', validator.toBuffer()])
}

export interface ClaimDraftInput {
  label: string
  region: string
  ring: LonLat[]
  now?: number
}

export interface ClaimDraft {
  label: string
  region: string
  regionBytes: [number, number]
  parcelName: string
  ring: LonLat[]
  geometry: { type: 'Polygon'; coordinates: LonLat[][] }
  geometryHash: Uint8Array
  geometryHashHex: string
  parcelId: Uint8Array
  claimId: Uint8Array
  claimIdHex: string
  statementHash: Uint8Array
  statementHashHex: string
  statement: string
  parcelAddress: string
  claimAddress: string
  ownershipAddress: string
  areaM2: number
}

export function normalizeRing(ring: LonLat[]): LonLat[] {
  const clean = ring.filter(([lon, lat]) => Number.isFinite(lon) && Number.isFinite(lat))
  if (clean.length < 2) return clean
  const first = clean[0]
  const last = clean[clean.length - 1]
  const closed = first[0] === last[0] && first[1] === last[1] ? clean : [...clean, first]
  return closed
}

export function validateClaimRing(ring: LonLat[]): { ok: boolean; reason?: string } {
  if (ring.length < MIN_CLAIM_RING_POINTS) return { ok: false, reason: `Click at least ${MIN_CLAIM_RING_POINTS} corners.` }
  const a = Math.min(...ring.map((p) => p[0]))
  const b = Math.max(...ring.map((p) => p[0]))
  const c = Math.min(...ring.map((p) => p[1]))
  const d = Math.max(...ring.map((p) => p[1]))
  if (Math.abs(b - a) < 1e-9 || Math.abs(d - c) < 1e-9) return { ok: false, reason: 'Polygon area is empty.' }
  const checked = validateRing(ring)
  return checked.ok ? { ok: true } : { ok: false, reason: 'Polygon edges must not self-intersect.' }
}

export async function prepareClaimDraft(input: ClaimDraftInput): Promise<ClaimDraft> {
  const label = input.label.trim()
  if (!label) throw new Error('Parcel label is required.')
  if (label.length > 96) throw new Error('Parcel label must be 96 characters or fewer.')
  const regionText = input.region.trim().toUpperCase()
  if (!/^[A-Z]{2}$/.test(regionText)) throw new Error('Region must be a two-letter code (for example CM).')
  const validation = validateClaimRing(input.ring)
  if (!validation.ok) throw new Error(validation.reason ?? 'Invalid parcel polygon.')
  const ring = normalizeRing(input.ring)
  const now = input.now ?? Date.now()
  const regionBytes = regionToBytes(regionText)
  const geometry = { type: 'Polygon' as const, coordinates: [ring] }
  const geometryJson = JSON.stringify(geometry)
  const geometryHash = await sha256Bytes(geometryJson)
  const geometryHashHex = bytesToHex(geometryHash)
  const parcelId = geometryHash
  const parcelPk = parcelPda(parcelId)
  const ownershipPk = ownershipPda(parcelPk)
  const parcelName = `${label} · ${regionText}`
  const statement = JSON.stringify({
    schema: 'terra.claim.v1',
    label,
    region: regionText,
    parcel: parcelPk.toBase58(),
    geometry_hash: geometryHashHex,
    created_at: now,
  })
  const statementHash = await sha256Bytes(statement)
  const claimId = await sha256Bytes(`${parcelPk.toBase58()}:${regionText}:${label}:${geometryHashHex}:${now}`)
  const claimPk = claimPda(parcelPk, claimId)
  return {
    label,
    region: regionText,
    regionBytes,
    parcelName,
    ring,
    geometry,
    geometryHash,
    geometryHashHex,
    parcelId,
    claimId,
    claimIdHex: bytesToHex(claimId),
    statementHash,
    statementHashHex: bytesToHex(statementHash),
    statement,
    parcelAddress: parcelPk.toBase58(),
    claimAddress: claimPk.toBase58(),
    ownershipAddress: ownershipPk.toBase58(),
    areaM2: polygonAreaM2(ring),
  }
}

// ---------------------------------------------------------------------------
// Account decoding and reads
// ---------------------------------------------------------------------------

interface RawAccount {
  publicKey: PublicKey
  account: { data: TransactionInstruction['data'] }
}

function asBigInt(value: unknown): number {
  if (typeof value === 'number') return value
  if (typeof value === 'bigint') return Number(value)
  if (value && typeof value === 'object' && 'toNumber' in value) {
    return (value as { toNumber: () => number }).toNumber()
  }
  return Number(value ?? 0)
}

function asBytes(value: unknown): Uint8Array {
  if (value instanceof Uint8Array) return value
  if (Array.isArray(value)) return Uint8Array.from(value as number[])
  return new Uint8Array()
}

function decodeClaim(raw: RawAccount): ClaimAccount {
  const a = coder.accounts.decode('Claim', raw.account.data as never) as Record<string, unknown>
  return {
    address: raw.publicKey.toBase58(),
    claimId: asBytes(a.claim_id),
    parcel: String((a.parcel as PublicKey).toBase58?.() ?? a.parcel),
    claimType: Number(a.claim_type),
    submittedBy: String((a.submitted_by as PublicKey).toBase58?.() ?? a.submitted_by),
    status: Number(a.status),
    statementHash: asBytes(a.statement_hash),
    version: Number(a.version),
    evidenceCount: Number(a.evidence_count),
    observationCount: Number(a.observation_count),
    attestationCount: Number(a.attestation_count),
    requiredAttestations: Number(a.required_attestations),
    createdAt: asBigInt(a.created_at),
    updatedAt: asBigInt(a.updated_at),
  }
}

function decodeEvidence(raw: RawAccount): EvidenceAccount {
  const a = coder.accounts.decode('Evidence', raw.account.data as never) as Record<string, unknown>
  return {
    address: raw.publicKey.toBase58(),
    claim: String((a.claim as PublicKey).toBase58?.() ?? a.claim),
    nonce: Number(a.nonce),
    submittedBy: String((a.submitted_by as PublicKey).toBase58?.() ?? a.submitted_by),
    evidenceType: Number(a.evidence_type),
    contentHash: asBytes(a.content_hash),
    storageReference: String(a.storage_reference ?? ''),
    createdAt: asBigInt(a.created_at),
    observedAt: asBigInt(a.observed_at),
  }
}

function decodeEvidenceManifest(raw: RawAccount): EvidenceManifestAccount {
  const a = coder.accounts.decode('EvidenceManifest', raw.account.data as never) as Record<string, unknown>
  return {
    address: raw.publicKey.toBase58(),
    taskId: asBytes(a.task_id),
    submitter: String((a.submitter as PublicKey).toBase58?.() ?? a.submitter),
    nonce: Number(a.nonce),
    observation: String((a.observation as PublicKey).toBase58?.() ?? a.observation),
    artifactCount: Number(a.artifact_count),
    rootHash: asBytes(a.root_hash),
    createdAt: asBigInt(a.created_at),
  }
}

function decodeEvidenceArtifact(raw: RawAccount): EvidenceArtifactAccount {
  const a = coder.accounts.decode('EvidenceArtifact', raw.account.data as never) as Record<string, unknown>
  return {
    address: raw.publicKey.toBase58(),
    manifest: String((a.manifest as PublicKey).toBase58?.() ?? a.manifest),
    artifactIndex: Number(a.artifact_index),
    kind: Number(a.kind),
    source: Number(a.source),
    provenance: Number(a.provenance),
    contentHash: asBytes(a.content_hash),
    storageReference: String(a.storage_reference ?? ''),
    createdAt: asBigInt(a.created_at),
  }
}

function decodeObservation(raw: RawAccount): ObservationAccount {
  const a = coder.accounts.decode('ClaimObservation', raw.account.data as never) as Record<string, unknown>
  const locationRaw = asBytes(a.location)
  return {
    address: raw.publicKey.toBase58(),
    claim: String((a.claim as PublicKey).toBase58?.() ?? a.claim),
    validator: String((a.validator as PublicKey).toBase58?.() ?? a.validator),
    observedAt: asBigInt(a.observed_at),
    location: Array.from(locationRaw),
    method: Number(a.method),
    findingsHash: asBytes(a.findings_hash),
    confidence: Number(a.confidence),
    signatureHash: asBytes(a.signature_hash),
    createdAt: asBigInt(a.created_at),
  }
}

function decodeAttestation(raw: RawAccount): AttestationAccount {
  const a = coder.accounts.decode('VerificationAttestation', raw.account.data as never) as Record<string, unknown>
  return {
    address: raw.publicKey.toBase58(),
    claim: String((a.claim as PublicKey).toBase58?.() ?? a.claim),
    validator: String((a.validator as PublicKey).toBase58?.() ?? a.validator),
    observation: String((a.observation as PublicKey).toBase58?.() ?? a.observation),
    credentialSubject: String((a.credential_subject as PublicKey).toBase58?.() ?? a.credential_subject),
    vcType: String(a.vc_type ?? ''),
    issuanceDate: asBigInt(a.issuance_date),
    expirationDate: asBigInt(a.expiration_date),
    sdJwtDigest: asBytes(a.sd_jwt_digest),
    selectiveDisclosure: Boolean(a.selective_disclosure),
    createdAt: asBigInt(a.created_at),
    protocolVersion: Number(a.protocol_version),
  }
}

function decodeClaimReview(raw: RawAccount): ClaimReviewAccount {
  const a = coder.accounts.decode('ClaimReview', raw.account.data as never) as Record<string, unknown>
  return {
    address: raw.publicKey.toBase58(),
    claim: String((a.claim as PublicKey).toBase58?.() ?? a.claim),
    reviewer: String((a.reviewer as PublicKey).toBase58?.() ?? a.reviewer),
    decision: Number(a.decision),
    reason: String(a.reason ?? ''),
    createdAt: asBigInt(a.created_at),
  }
}

function decodeParcel(raw: RawAccount, address: string): ParcelAccountView {
  const a = coder.accounts.decode('Parcel', raw.account.data as never) as Record<string, unknown>
  return {
    address,
    name: String(a.name ?? ''),
    geometryHash: asBytes(a.geometry_hash),
    status: Number(a.status),
  }
}

export async function fetchClaimAccount(conn: Connection, address: string): Promise<ClaimAccount | null> {
  const pk = new PublicKey(address)
  const info = await conn.getAccountInfo(pk)
  if (!info || !info.owner.equals(PROGRAM_ID)) return null
  return decodeClaim({ publicKey: pk, account: { data: info.data as unknown as TransactionInstruction['data'] } })
}

export async function fetchParcelView(conn: Connection, address: string): Promise<ParcelAccountView | null> {
  const pk = new PublicKey(address)
  const info = await conn.getAccountInfo(pk)
  if (!info || !info.owner.equals(PROGRAM_ID)) return null
  return decodeParcel({ publicKey: pk, account: { data: info.data as unknown as TransactionInstruction['data'] } }, address)
}

export async function fetchReputation(
  conn: Connection,
  validator: PublicKey,
): Promise<ValidatorReputationAccount | null> {
  const pk = validatorReputationPda(validator)
  const info = await conn.getAccountInfo(pk)
  if (!info || !info.owner.equals(PROGRAM_ID)) return null
  const a = coder.accounts.decode('ValidatorReputation', info.data as never) as Record<string, unknown>
  return {
    validator: String((a.validator as PublicKey).toBase58?.() ?? a.validator),
    status: Number(a.status),
    totalAttestations: asBigInt(a.total_attestations),
    confirmedAttestations: asBigInt(a.confirmed_attestations),
    disputedAttestations: asBigInt(a.disputed_attestations),
    reputationScore: Number(a.reputation_score),
  }
}

type RpcAccountRow = Readonly<{
  pubkey: PublicKey
  account: Readonly<{ data: Uint8Array }>
}>

function toRawAccounts(rows: readonly RpcAccountRow[]): RawAccount[] {
  return rows.map((row) => ({
    publicKey: row.pubkey,
    account: { data: row.account.data as unknown as TransactionInstruction['data'] },
  }))
}

async function fetchAccountsByClaim(
  conn: Connection,
  claim: PublicKey,
): Promise<RawAccount[]> {
  const rows = await conn.getProgramAccounts(PROGRAM_ID, {
    filters: [{ memcmp: { offset: 8, bytes: claim.toBase58() } }],
  })
  return toRawAccounts(rows)
}

async function decodeMany<T>(
  raws: RawAccount[],
  decoder: (raw: RawAccount) => T,
): Promise<T[]> {
  const out: T[] = []
  for (const raw of raws) {
    try {
      out.push(decoder(raw))
    } catch {
      // Another account type can share the first field offset; skip non-matches.
    }
  }
  return out
}

export async function fetchEvidenceForClaim(
  conn: Connection,
  claim: PublicKey,
): Promise<EvidenceAccount[]> {
  const raws = await fetchAccountsByClaim(conn, claim)
  const decoded = await decodeMany(raws, decodeEvidence)
  return decoded.filter((e) => e.claim === claim.toBase58()).sort((a, b) => a.nonce - b.nonce)
}

export async function fetchEvidenceManifestsForClaim(
  conn: Connection,
  claim: PublicKey,
): Promise<EvidenceManifestAccount[]> {
  const raws = await fetchAccountsByClaim(conn, claim)
  const decoded = await decodeMany(raws, decodeEvidenceManifest)
  const claimHex = bytesToHex(claim.toBuffer())
  return decoded
    .filter((m) => bytesToHex(m.taskId) === claimHex)
    .sort((a, b) => a.nonce - b.nonce)
}

export async function fetchEvidenceArtifactsForManifests(
  conn: Connection,
  manifests: EvidenceManifestAccount[],
): Promise<EvidenceArtifactAccount[]> {
  const pks: PublicKey[] = []
  for (const manifest of manifests) {
    const manifestKey = new PublicKey(manifest.address)
    for (let index = 0; index < manifest.artifactCount; index++) {
      pks.push(evidenceArtifactPda(manifestKey, index))
    }
  }
  if (pks.length === 0) return []
  const infos = await conn.getMultipleAccountsInfo(pks)
  const artifacts: EvidenceArtifactAccount[] = []
  for (let i = 0; i < infos.length; i++) {
    const info = infos[i]
    if (!info || !info.owner.equals(PROGRAM_ID)) continue
    try {
      artifacts.push(
        decodeEvidenceArtifact({
          publicKey: pks[i],
          account: { data: info.data as unknown as TransactionInstruction['data'] },
        }),
      )
    } catch {
      // skip unexpectedly shaped account
    }
  }
  return artifacts
}

function matchEvidenceManifest(
  evidence: EvidenceAccount,
  manifests: EvidenceManifestAccount[],
  artifacts: EvidenceArtifactAccount[],
): { manifestAddress: string | null; artifactAddress: string | null } {
  const manifest = manifests.find(
    (m) => m.submitter === evidence.submittedBy && m.nonce === evidence.nonce,
  )
  if (!manifest) return { manifestAddress: null, artifactAddress: null }
  const artifact = artifacts.find(
    (a) => a.manifest === manifest.address && a.artifactIndex === 0,
  )
  return {
    manifestAddress: manifest.address,
    artifactAddress: artifact?.address ?? null,
  }
}

export async function fetchObservationsForClaim(
  conn: Connection,
  claim: PublicKey,
): Promise<ObservationAccount[]> {
  const raws = await fetchAccountsByClaim(conn, claim)
  const decoded = await decodeMany(raws, decodeObservation)
  return decoded.filter((o) => o.claim === claim.toBase58())
}

export async function fetchAttestationsForClaim(
  conn: Connection,
  claim: PublicKey,
): Promise<AttestationAccount[]> {
  const raws = await fetchAccountsByClaim(conn, claim)
  const decoded = await decodeMany(raws, decodeAttestation)
  return decoded.filter((a) => a.claim === claim.toBase58())
}

export async function fetchClaimReviewsForClaim(
  conn: Connection,
  claim: PublicKey,
): Promise<ClaimReviewAccount[]> {
  const raws = await fetchAccountsByClaim(conn, claim)
  const decoded = await decodeMany(raws, decodeClaimReview)
  return decoded.filter((r) => r.claim === claim.toBase58()).sort((a, b) => a.createdAt - b.createdAt)
}

export async function fetchClaims(conn: Connection): Promise<ClaimAccount[]> {
  const rows = await conn.getProgramAccounts(PROGRAM_ID, {
    filters: [{ dataSize: 159 }],
  })
  const raws = toRawAccounts(rows)
  const decoded: ClaimAccount[] = []
  for (const raw of raws) {
    try {
      decoded.push(decodeClaim(raw))
    } catch {
      // Skip 159-byte accounts from other account types with different discriminators.
    }
  }
  return decoded.sort((a, b) => b.createdAt - a.createdAt)
}

export async function fetchMyClaims(conn: Connection, wallet: string): Promise<ClaimAccount[]> {
  const rows = await conn.getProgramAccounts(PROGRAM_ID, {
    filters: [
      { dataSize: 159 },
      { memcmp: { offset: 73, bytes: wallet } },
    ],
  })
  const raws = toRawAccounts(rows)
  const decoded: ClaimAccount[] = []
  for (const raw of raws) {
    try {
      decoded.push(decodeClaim(raw))
    } catch {
      // skip non-Claim matches
    }
  }
  return decoded.sort((a, b) => b.createdAt - a.createdAt)
}

export async function fetchClaimTransactions(
  conn: Connection,
  address: string,
  limit = 8,
): Promise<string[]> {
  try {
    const rows = await conn.getSignaturesForAddress(new PublicKey(address), { limit })
    return rows.map((r) => r.signature)
  } catch {
    return []
  }
}

export async function fetchEnrichedClaim(
  conn: Connection,
  address: string,
): Promise<{
  claim: ClaimAccount
  evidence: EvidenceRecord[]
  attestations: AttestationRecord[]
  reviews: ClaimReviewRecord[]
} | null> {
  const claim = await fetchClaimAccount(conn, address)
  if (!claim) return null
  const claimKey = new PublicKey(address)
  const [evidenceAccounts, manifestAccounts, attestationAccounts, reviewAccounts] =
    await Promise.all([
      fetchEvidenceForClaim(conn, claimKey),
      fetchEvidenceManifestsForClaim(conn, claimKey),
      fetchAttestationsForClaim(conn, claimKey),
      fetchClaimReviewsForClaim(conn, claimKey),
    ])
  const artifactAccounts = await fetchEvidenceArtifactsForManifests(conn, manifestAccounts)
  const [evidence, attestations, reviews] = await Promise.all([
    Promise.all(
      evidenceAccounts.map(async (e) => ({
        address: e.address,
        nonce: e.nonce,
        evidenceType: e.evidenceType,
        contentHashHex: bytesToHex(e.contentHash),
        storageReference: e.storageReference,
        createdAt: e.createdAt,
        observedAt: e.observedAt,
        ...matchEvidenceManifest(e, manifestAccounts, artifactAccounts),
        signatures: await fetchClaimTransactions(conn, e.address, 4),
      })),
    ),
    Promise.all(
      attestationAccounts.map(async (a) => ({
        address: a.address,
        validator: a.validator,
        observation: a.observation,
        vcType: a.vcType,
        createdAt: a.createdAt,
        signatures: await fetchClaimTransactions(conn, a.address, 4),
      })),
    ),
    Promise.all(
      reviewAccounts.map(async (r) => ({
        address: r.address,
        reviewer: r.reviewer,
        decision: r.decision,
        reason: r.reason,
        createdAt: r.createdAt,
        signatures: await fetchClaimTransactions(conn, r.address, 4),
      })),
    ),
  ])
  return { claim, evidence, attestations, reviews }
}

export async function fetchClaimBundle(conn: Connection, address: string): Promise<ClaimBundle | null> {
  const claim = await fetchClaimAccount(conn, address)
  if (!claim) return null
  const claimKey = new PublicKey(address)
  const [parcel, evidence, manifestAccounts, observations, attestations, reviews] =
    await Promise.all([
      fetchParcelView(conn, claim.parcel),
      fetchEvidenceForClaim(conn, claimKey),
      fetchEvidenceManifestsForClaim(conn, claimKey),
      fetchObservationsForClaim(conn, claimKey),
      fetchAttestationsForClaim(conn, claimKey),
      fetchClaimReviewsForClaim(conn, claimKey),
    ])
  const artifactAccounts = await fetchEvidenceArtifactsForManifests(conn, manifestAccounts)
  const evidencePairs = evidence.map((e) => ({
    evidence: e,
    ...matchEvidenceManifest(e, manifestAccounts, artifactAccounts),
  }))
  const signatureTargets = [
    address,
    ...evidence.map((e) => e.address),
    ...evidencePairs.flatMap((e) =>
      [e.manifestAddress, e.artifactAddress].filter((v): v is string => Boolean(v)),
    ),
    ...attestations.map((a) => a.address),
    ...reviews.map((r) => r.address),
  ]
  const uniqueSignatureTargets = [...new Set(signatureTargets)]
  const signatures = await Promise.all(
    uniqueSignatureTargets.map(async (target) => ({
      address: target,
      signatures: await fetchClaimTransactions(conn, target, 8),
    })),
  )
  const sigByAddress = new Map(signatures.map((row) => [row.address, row.signatures]))
  const evidenceRecords: EvidenceRecord[] = evidencePairs.map(({ evidence: e, manifestAddress, artifactAddress }) => ({
    address: e.address,
    nonce: e.nonce,
    evidenceType: e.evidenceType,
    contentHashHex: bytesToHex(e.contentHash),
    storageReference: e.storageReference,
    createdAt: e.createdAt,
    observedAt: e.observedAt,
    manifestAddress,
    artifactAddress,
    signatures: sigByAddress.get(e.address) ?? [],
  }))
  const attestationRecords: AttestationRecord[] = attestations.map((a) => ({
    address: a.address,
    validator: a.validator,
    observation: a.observation,
    vcType: a.vcType,
    createdAt: a.createdAt,
    signatures: sigByAddress.get(a.address) ?? [],
  }))
  const reviewRecords: ClaimReviewRecord[] = reviews.map((r) => ({
    address: r.address,
    reviewer: r.reviewer,
    decision: r.decision,
    reason: r.reason,
    createdAt: r.createdAt,
    signatures: sigByAddress.get(r.address) ?? [],
  }))
  return {
    address,
    claim,
    parcel,
    evidence: evidenceRecords,
    observations,
    attestations: attestationRecords,
    reviews: reviewRecords,
    signatures,
  }
}

export function claimTxExplorerLinks(bundle: ClaimBundle, cluster = TERRA_CLUSTER): { signature: string; url: string }[] {
  const unique = new Set<string>()
  for (const row of bundle.signatures) {
    for (const signature of row.signatures) unique.add(signature)
  }
  return [...unique].map((signature) => ({
    signature,
    url: explorerTxUrl(signature, cluster),
  }))
}

// ---------------------------------------------------------------------------
// Writes (wallet signs & sends; no API dependency)
// ---------------------------------------------------------------------------

export interface WalletSender {
  publicKey: PublicKey
  send: (tx: Transaction) => Promise<string>
}

function encodeIx(name: string, args: Record<string, unknown>): Uint8Array {
  return coder.instruction.encode(name, args as never) as Uint8Array
}

function ix(
  name: string,
  keys: { pubkey: PublicKey; isSigner: boolean; isWritable: boolean }[],
  args: Record<string, unknown>,
): TransactionInstruction {
  return {
    programId: PROGRAM_ID,
    keys,
    data: encodeIx(name, args) as TransactionInstruction['data'],
  }
}

export async function createClaimOnChain(
  conn: Connection,
  wallet: WalletSender,
  draft: ClaimDraft,
): Promise<{ claimAddress: string; txSignature: string; parcelCreated: boolean }> {
  const owner = wallet.publicKey
  const parcelPk = new PublicKey(draft.parcelAddress)
  const claimPk = new PublicKey(draft.claimAddress)
  const ownershipPk = new PublicKey(draft.ownershipAddress)
  const existingParcel = await conn.getAccountInfo(parcelPk)
  const instructions: TransactionInstruction[] = []
  if (!existingParcel) {
    instructions.push(
      ix(
        'register_parcel',
        [
          { pubkey: parcelPk, isSigner: false, isWritable: true },
          { pubkey: owner, isSigner: true, isWritable: true },
          { pubkey: ownershipPk, isSigner: false, isWritable: true },
          { pubkey: SystemProgram.programId, isSigner: false, isWritable: false },
        ],
        {
          id: Array.from(draft.parcelId),
          name: draft.parcelName,
          geometry_hash: Array.from(draft.geometryHash),
        },
      ),
    )
  }
  instructions.push(
    ix(
      'create_claim',
      [
        { pubkey: claimPk, isSigner: false, isWritable: true },
        { pubkey: parcelPk, isSigner: false, isWritable: false },
        { pubkey: owner, isSigner: true, isWritable: true },
        { pubkey: SystemProgram.programId, isSigner: false, isWritable: false },
      ],
      {
        claim_id: Array.from(draft.claimId),
        claim_type: CLAIM_TYPE_BOUNDARY,
        statement_hash: Array.from(draft.statementHash),
        parcel_type: 0,
        region: draft.regionBytes,
      },
    ),
  )
  const tx = new Transaction().add(...instructions)
  const txSignature = await wallet.send(tx)
  return { claimAddress: draft.claimAddress, txSignature, parcelCreated: !existingParcel }
}

export interface AddEvidenceInput {
  claimAddress: string
  evidenceType: number
  contentHash: Uint8Array
  storageReference: string
  observedAt?: number
}

export async function addEvidenceOnChain(
  conn: Connection,
  wallet: WalletSender,
  input: AddEvidenceInput,
): Promise<{
  evidenceAddress: string
  manifestAddress: string
  artifactAddress: string
  txSignature: string
}> {
  const claimPk = new PublicKey(input.claimAddress)
  const claim = await fetchClaimAccount(conn, input.claimAddress)
  if (!claim) throw new Error('Claim account not found on devnet.')
  if (claim.submittedBy !== wallet.publicKey.toBase58()) {
    throw new Error('Only the claim submitter can attach evidence to this claim.')
  }
  if (!isClaimOpen(claim.status)) throw new Error('This claim is finalized; evidence can no longer be attached.')
  if (input.storageReference.length === 0) throw new Error('Evidence storage reference is empty.')
  if (input.storageReference.length > 256) throw new Error('Evidence storage reference must be 256 characters or fewer for the current program schema.')
  const evidencePk = evidencePda(claimPk, claim.evidenceCount)
  const manifestPk = claimEvidenceManifestPda(claimPk, wallet.publicKey, claim.evidenceCount)
  const artifactPk = evidenceArtifactPda(manifestPk, 0)
  const observedAt = Math.floor((input.observedAt ?? Date.now()) / 1000)
  const instruction = ix(
    'add_claim_evidence',
    [
      { pubkey: evidencePk, isSigner: false, isWritable: true },
      { pubkey: manifestPk, isSigner: false, isWritable: true },
      { pubkey: artifactPk, isSigner: false, isWritable: true },
      { pubkey: claimPk, isSigner: false, isWritable: true },
      { pubkey: wallet.publicKey, isSigner: true, isWritable: true },
      { pubkey: SystemProgram.programId, isSigner: false, isWritable: false },
    ],
    {
      evidence_type: input.evidenceType,
      content_hash: Array.from(input.contentHash),
      storage_reference: input.storageReference,
      observed_at: new BN(observedAt),
    },
  )
  const txSignature = await wallet.send(new Transaction().add(instruction))
  return {
    evidenceAddress: evidencePk.toBase58(),
    manifestAddress: manifestPk.toBase58(),
    artifactAddress: artifactPk.toBase58(),
    txSignature,
  }
}

export interface SubmitClaimReviewInput {
  claimAddress: string
  decision: AttestationDecision
  reason: string
}

export interface SubmitClaimReviewResult {
  reviewAddress: string
  txSignature: string
  verified: boolean
}

/** Submit an on-chain approve/reject ClaimReview with a short reason. */
export async function submitClaimReviewOnChain(
  conn: Connection,
  wallet: WalletSender,
  input: SubmitClaimReviewInput,
): Promise<SubmitClaimReviewResult> {
  const reason = input.reason.trim()
  if (!reason) throw new Error('Add a short reason for your review.')
  if (reason.length > MAX_REVIEW_REASON) {
    throw new Error(`Reason must be ${MAX_REVIEW_REASON} characters or fewer.`)
  }
  const claimPk = new PublicKey(input.claimAddress)
  const claim = await fetchClaimAccount(conn, input.claimAddress)
  if (!claim) throw new Error('Claim account not found on devnet.')
  if (claim.submittedBy === wallet.publicKey.toBase58()) {
    throw new Error('Owners cannot review their own claim.')
  }
  if (!isClaimOpen(claim.status)) throw new Error('This claim is already finalized.')
  const reviewPk = claimReviewPda(claimPk, wallet.publicKey)
  if (await conn.getAccountInfo(reviewPk)) {
    throw new Error('This wallet has already reviewed this claim.')
  }
  const decisionCode = input.decision === 'approve' ? 0 : 1
  const instruction = ix(
    'submit_claim_review',
    [
      { pubkey: reviewPk, isSigner: false, isWritable: true },
      { pubkey: claimPk, isSigner: false, isWritable: true },
      { pubkey: wallet.publicKey, isSigner: true, isWritable: true },
      { pubkey: SystemProgram.programId, isSigner: false, isWritable: false },
    ],
    {
      decision: decisionCode,
      reason,
    },
  )
  const txSignature = await wallet.send(new Transaction().add(instruction))
  const verified =
    input.decision === 'approve' &&
    claim.attestationCount + 1 >= claim.requiredAttestations
  return { reviewAddress: reviewPk.toBase58(), txSignature, verified }
}

export async function finalizeClaimOnChain(
  conn: Connection,
  wallet: WalletSender,
  claimAddress: string,
): Promise<string> {
  const claimPk = new PublicKey(claimAddress)
  const claim = await fetchClaimAccount(conn, claimAddress)
  if (!claim) throw new Error('Claim account not found.')
  if (claim.attestationCount < claim.requiredAttestations) throw new Error('Quorum has not been reached yet.')
  const instruction = ix(
    'verify_claim',
    [{ pubkey: claimPk, isSigner: false, isWritable: true }],
    {},
  )
  return wallet.send(new Transaction().add(instruction))
}

// ---------------------------------------------------------------------------
// Local UI metadata (browser-only until the program stores decision/reason)
// ---------------------------------------------------------------------------

const NOTE_KEY = 'terra.claim.attestationNotes.v1'

export function loadAttestationNotes(): Record<string, LocalAttestationNote> {
  try {
    const raw = localStorage.getItem(NOTE_KEY)
    return raw ? (JSON.parse(raw) as Record<string, LocalAttestationNote>) : {}
  } catch {
    return {}
  }
}

export function saveAttestationNote(
  claimAddress: string,
  validator: string,
  note: LocalAttestationNote,
): void {
  try {
    const all = loadAttestationNotes()
    all[`${claimAddress}:${validator}`] = note
    localStorage.setItem(NOTE_KEY, JSON.stringify(all))
  } catch {
    /* storage unavailable */
  }
}
