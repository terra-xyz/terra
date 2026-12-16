// Terra Claims Board — wallet-authenticated claim, evidence and validator
// read/write helpers over the deployed terra_registry program (devnet).
//
// The helpers here are intentionally explicit about what the current program
// stores on-chain: Claim, Evidence, Observation and VerificationAttestation
// accounts. Claim-level evidence is anchored in the program's `Evidence` PDA
// (the task-bound EvidenceManifest/EvidenceArtifact PDAs are a separate flow).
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
import { sdJwtDigest } from './lifecyclePlan'
import { polygonAreaM2, validateRing, type LonLat } from './geo'

export const PROGRAM_ID = new PublicKey(TERRA_PROGRAM_ID)
export const coder = new BorshCoder(idl as never)

export const MIN_CLAIM_RING_POINTS = 3
export const MAX_ATTESTATION_REASON = 140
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
  return TERRA_RPC_URL.replace(/^(https?:\/\/)/, '').slice(0, 64)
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

export function observationPda(claim: PublicKey, validator: PublicKey): PublicKey {
  return pda(['observation', claim.toBuffer(), validator.toBuffer()])
}

export function attestationPda(claim: PublicKey, validator: PublicKey): PublicKey {
  return pda(['verification_attestation', claim.toBuffer(), validator.toBuffer()])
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
    claimId: asBytes(a.claimId),
    parcel: String((a.parcel as PublicKey).toBase58?.() ?? a.parcel),
    claimType: Number(a.claimType),
    submittedBy: String((a.submittedBy as PublicKey).toBase58?.() ?? a.submittedBy),
    status: Number(a.status),
    statementHash: asBytes(a.statementHash),
    version: Number(a.version),
    evidenceCount: Number(a.evidenceCount),
    observationCount: Number(a.observationCount),
    attestationCount: Number(a.attestationCount),
    requiredAttestations: Number(a.requiredAttestations),
    createdAt: asBigInt(a.createdAt),
    updatedAt: asBigInt(a.updatedAt),
  }
}

function decodeEvidence(raw: RawAccount): EvidenceAccount {
  const a = coder.accounts.decode('Evidence', raw.account.data as never) as Record<string, unknown>
  return {
    address: raw.publicKey.toBase58(),
    claim: String((a.claim as PublicKey).toBase58?.() ?? a.claim),
    nonce: Number(a.nonce),
    submittedBy: String((a.submittedBy as PublicKey).toBase58?.() ?? a.submittedBy),
    evidenceType: Number(a.evidenceType),
    contentHash: asBytes(a.contentHash),
    storageReference: String(a.storageReference ?? ''),
    createdAt: asBigInt(a.createdAt),
    observedAt: asBigInt(a.observedAt),
  }
}

function decodeObservation(raw: RawAccount): ObservationAccount {
  const a = coder.accounts.decode('Observation', raw.account.data as never) as Record<string, unknown>
  const locationRaw = asBytes(a.location)
  return {
    address: raw.publicKey.toBase58(),
    claim: String((a.claim as PublicKey).toBase58?.() ?? a.claim),
    validator: String((a.validator as PublicKey).toBase58?.() ?? a.validator),
    observedAt: asBigInt(a.observedAt),
    location: Array.from(locationRaw),
    method: Number(a.method),
    findingsHash: asBytes(a.findingsHash),
    confidence: Number(a.confidence),
    signatureHash: asBytes(a.signatureHash),
    createdAt: asBigInt(a.createdAt),
  }
}

function decodeAttestation(raw: RawAccount): AttestationAccount {
  const a = coder.accounts.decode('VerificationAttestation', raw.account.data as never) as Record<string, unknown>
  return {
    address: raw.publicKey.toBase58(),
    claim: String((a.claim as PublicKey).toBase58?.() ?? a.claim),
    validator: String((a.validator as PublicKey).toBase58?.() ?? a.validator),
    observation: String((a.observation as PublicKey).toBase58?.() ?? a.observation),
    credentialSubject: String((a.credentialSubject as PublicKey).toBase58?.() ?? a.credentialSubject),
    vcType: String(a.vcType ?? ''),
    issuanceDate: asBigInt(a.issuanceDate),
    expirationDate: asBigInt(a.expirationDate),
    sdJwtDigest: asBytes(a.sdJwtDigest),
    selectiveDisclosure: Boolean(a.selectiveDisclosure),
    createdAt: asBigInt(a.createdAt),
    protocolVersion: Number(a.protocolVersion),
  }
}

function decodeParcel(raw: RawAccount, address: string): ParcelAccountView {
  const a = coder.accounts.decode('Parcel', raw.account.data as never) as Record<string, unknown>
  return {
    address,
    name: String(a.name ?? ''),
    geometryHash: asBytes(a.geometryHash),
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
    totalAttestations: asBigInt(a.totalAttestations),
    confirmedAttestations: asBigInt(a.confirmedAttestations),
    disputedAttestations: asBigInt(a.disputedAttestations),
    reputationScore: Number(a.reputationScore),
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
): Promise<{ claim: ClaimAccount; evidence: EvidenceRecord[]; attestations: AttestationRecord[] } | null> {
  const claim = await fetchClaimAccount(conn, address)
  if (!claim) return null
  const claimKey = new PublicKey(address)
  const [evidenceAccounts, attestationAccounts] = await Promise.all([
    fetchEvidenceForClaim(conn, claimKey),
    fetchAttestationsForClaim(conn, claimKey),
  ])
  const [evidence, attestations] = await Promise.all([
    Promise.all(
      evidenceAccounts.map(async (e) => ({
        address: e.address,
        nonce: e.nonce,
        evidenceType: e.evidenceType,
        contentHashHex: bytesToHex(e.contentHash),
        storageReference: e.storageReference,
        createdAt: e.createdAt,
        observedAt: e.observedAt,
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
  ])
  return { claim, evidence, attestations }
}

export async function fetchClaimBundle(conn: Connection, address: string): Promise<ClaimBundle | null> {
  const claim = await fetchClaimAccount(conn, address)
  if (!claim) return null
  const claimKey = new PublicKey(address)
  const [parcel, evidence, observations, attestations] = await Promise.all([
    fetchParcelView(conn, claim.parcel),
    fetchEvidenceForClaim(conn, claimKey),
    fetchObservationsForClaim(conn, claimKey),
    fetchAttestationsForClaim(conn, claimKey),
  ])
  const signatureTargets = [address, ...evidence.map((e) => e.address), ...attestations.map((a) => a.address)]
  const signatures = await Promise.all(
    signatureTargets.map(async (target) => ({
      address: target,
      signatures: await fetchClaimTransactions(conn, target, 8),
    })),
  )
  const sigByAddress = new Map(signatures.map((row) => [row.address, row.signatures]))
  const evidenceRecords: EvidenceRecord[] = evidence.map((e) => ({
    address: e.address,
    nonce: e.nonce,
    evidenceType: e.evidenceType,
    contentHashHex: bytesToHex(e.contentHash),
    storageReference: e.storageReference,
    createdAt: e.createdAt,
    observedAt: e.observedAt,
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
  return {
    address,
    claim,
    parcel,
    evidence: evidenceRecords,
    observations,
    attestations: attestationRecords,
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
): Promise<{ evidenceAddress: string; txSignature: string }> {
  const claimPk = new PublicKey(input.claimAddress)
  const claim = await fetchClaimAccount(conn, input.claimAddress)
  if (!claim) throw new Error('Claim account not found on devnet.')
  if (claim.submittedBy !== wallet.publicKey.toBase58()) {
    throw new Error('Only the claim submitter can attach evidence to this claim.')
  }
  if (!isClaimOpen(claim.status)) throw new Error('This claim is finalized; evidence can no longer be attached.')
  if (input.storageReference.length === 0) throw new Error('Evidence storage reference is empty.')
  if (input.storageReference.length > 128) throw new Error('Evidence storage reference must be 128 characters or fewer for the current program schema.')
  const evidencePk = evidencePda(claimPk, claim.evidenceCount)
  const observedAt = Math.floor((input.observedAt ?? Date.now()) / 1000)
  const instruction = ix(
    'add_evidence',
    [
      { pubkey: evidencePk, isSigner: false, isWritable: true },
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
  return { evidenceAddress: evidencePk.toBase58(), txSignature }
}

export interface SubmitAttestationInput {
  claimAddress: string
  decision: AttestationDecision
  reason: string
}

export interface SubmitAttestationResult {
  attestationAddress: string
  observationAddress: string
  txSignature: string
  verified: boolean
}

export async function submitAttestationOnChain(
  conn: Connection,
  wallet: WalletSender,
  input: SubmitAttestationInput,
): Promise<SubmitAttestationResult> {
  const reason = input.reason.trim()
  if (!reason) throw new Error('Add a short reason for your review.')
  if (reason.length > MAX_ATTESTATION_REASON) throw new Error(`Reason must be ${MAX_ATTESTATION_REASON} characters or fewer.`)
  if (input.decision === 'reject') {
    throw new Error('On-chain rejection is not supported by the deployed program yet; no reject instruction exists in terra_registry. This UI does not count a reject toward approval quorum.')
  }
  const claimPk = new PublicKey(input.claimAddress)
  const claim = await fetchClaimAccount(conn, input.claimAddress)
  if (!claim) throw new Error('Claim account not found on devnet.')
  if (claim.submittedBy === wallet.publicKey.toBase58()) {
    throw new Error('Owners cannot review or attest their own claim.')
  }
  if (!isClaimOpen(claim.status)) throw new Error('This claim is already finalized.')
  const observationPk = observationPda(claimPk, wallet.publicKey)
  const attestationPk = attestationPda(claimPk, wallet.publicKey)
  const [obsInfo, attInfo] = await Promise.all([
    conn.getAccountInfo(observationPk),
    conn.getAccountInfo(attestationPk),
  ])
  if (attInfo) throw new Error('This wallet has already attested to this claim.')
  const reputationPk = validatorReputationPda(wallet.publicKey)
  const rep = await fetchReputation(conn, wallet.publicKey)
  if (!rep) {
    throw new Error(
      'Validator reputation PDA is not initialized for this wallet. The deployed program requires an admin-created validator_reputation account before attestations can be submitted.',
    )
  }
  if (rep.status !== 0) throw new Error('This validator reputation account is not active.')

  const instructions: TransactionInstruction[] = []
  if (!obsInfo) {
    const findings = await sha256Bytes(`${input.decision}:${reason}`)
    const signatureHash = await sha256Bytes(
      `${wallet.publicKey.toBase58()}:${input.claimAddress}:${input.decision}:${reason}`,
    )
    instructions.push(
      ix(
        'submit_observation',
        [
          { pubkey: observationPk, isSigner: false, isWritable: true },
          { pubkey: claimPk, isSigner: false, isWritable: true },
          { pubkey: wallet.publicKey, isSigner: true, isWritable: true },
          { pubkey: SystemProgram.programId, isSigner: false, isWritable: false },
        ],
        {
          location: [new BN(0), new BN(0)],
          method: 0,
          findings_hash: Array.from(findings),
          confidence: input.decision === 'approve' ? 90 : 20,
          signature_hash: Array.from(signatureHash),
        },
      ),
    )
  }
  const now = Math.floor(Date.now() / 1000)
  const expiration = now + 365 * 24 * 3600
  const vcType = 'VerificationAttestation'
  const credentialSubject = claimPk
  const vcDigest = await sdJwtDigest(
    claimPk,
    wallet.publicKey,
    observationPk,
    credentialSubject,
    vcType,
    now,
    expiration,
  )
  instructions.push(
    ix(
      'submit_verification_attestation',
      [
        { pubkey: attestationPk, isSigner: false, isWritable: true },
        { pubkey: claimPk, isSigner: false, isWritable: true },
        { pubkey: observationPk, isSigner: false, isWritable: false },
        { pubkey: wallet.publicKey, isSigner: true, isWritable: true },
        { pubkey: SystemProgram.programId, isSigner: false, isWritable: false },
        { pubkey: reputationPk, isSigner: false, isWritable: false },
      ],
      {
        vc_type: vcType,
        credential_subject: credentialSubject,
        issuance_date: new BN(now),
        expiration_date: new BN(expiration),
        sd_jwt_digest: Array.from(vcDigest),
        selective_disclosure: false,
      },
    ),
  )
  const willReachQuorum = claim.attestationCount + 1 >= claim.requiredAttestations
  if (willReachQuorum) {
    instructions.push(
      ix(
        'verify_claim',
        [{ pubkey: claimPk, isSigner: false, isWritable: true }],
        {},
      ),
    )
  }
  const txSignature = await wallet.send(new Transaction().add(...instructions))
  return {
    attestationAddress: attestationPk.toBase58(),
    observationAddress: observationPk.toBase58(),
    txSignature,
    verified: willReachQuorum,
  }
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
