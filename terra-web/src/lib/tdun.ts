// TDUN reference implementation for RFC-006.
//
// Two modes share one protocol (not versions):
// - federated: composition of independent-domain uniqueness signals (no new
//   cryptography; honest that it makes duplicates costly/detectable, not
//   impossible).
// - threshold: threshold OPRF (2HashDH over ristretto255 with DLEQ proofs) +
//   threshold Ed25519 signing (Shamir + two-round FROST-style partial
//   signatures). This is a reference implementation for tests and pilots;
//   a security review is recommended before high-value production use.
import { ed25519, ristretto255, ristretto255_hasher } from '@noble/curves/ed25519'

export const ED25519_ORDER = ed25519.CURVE.n
export const TDUN_DOMAIN = 'terra.tdun'

export function mod(value: bigint, modulus: bigint = ED25519_ORDER): bigint {
  const r = value % modulus
  return r >= 0n ? r : r + modulus
}

export function modInv(value: bigint, modulus: bigint = ED25519_ORDER): bigint {
  let a = mod(value, modulus)
  let b = modulus
  let x0 = 1n
  let x1 = 0n
  while (b !== 0n) {
    const q = a / b
    ;[a, b] = [b, a - q * b]
    ;[x0, x1] = [x1, x0 - q * x1]
  }
  if (a !== 1n) throw new Error('Value is not invertible')
  return mod(x0, modulus)
}

export function bytesToBigInt(bytes: Uint8Array): bigint {
  let out = 0n
  for (const b of bytes) out = (out << 8n) | BigInt(b)
  return out
}

export function bigIntToBytes32(value: bigint): Uint8Array {
  let v = mod(value)
  const out = new Uint8Array(32)
  for (let i = 31; i >= 0; i--) {
    out[i] = Number(v & 0xffn)
    v >>= 8n
  }
  return out
}

/** Ed25519 scalars and SHA-512 challenges are little-endian. */
export function bigIntToBytes32LE(value: bigint): Uint8Array {
  let v = mod(value)
  const out = new Uint8Array(32)
  for (let i = 0; i < 32; i++) {
    out[i] = Number(v & 0xffn)
    v >>= 8n
  }
  return out
}

export function bytesToBigIntLE(bytes: Uint8Array): bigint {
  let out = 0n
  for (let i = bytes.length - 1; i >= 0; i--) out = (out << 8n) | BigInt(bytes[i])
  return out
}

export function bytesToHex(bytes: Uint8Array): string {
  return Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('')
}

export function hexToBytes(hex: string): Uint8Array {
  const clean = hex.replace(/^0x/, '')
  if (clean.length % 2 !== 0) throw new Error('Invalid hex')
  const out = new Uint8Array(clean.length / 2)
  for (let i = 0; i < out.length; i++) out[i] = parseInt(clean.slice(i * 2, i * 2 + 2), 16)
  return out
}

async function digest(algorithm: 'SHA-256' | 'SHA-512', data: Uint8Array): Promise<Uint8Array> {
  const source = new Uint8Array(data.length)
  source.set(data)
  const out = await crypto.subtle.digest(algorithm, source)
  return new Uint8Array(out)
}

export async function sha256(data: Uint8Array): Promise<Uint8Array> {
  return digest('SHA-256', data)
}

export async function sha512(data: Uint8Array): Promise<Uint8Array> {
  return digest('SHA-512', data)
}

function concatBytes(...parts: Uint8Array[]): Uint8Array {
  const total = parts.reduce((sum, p) => sum + p.length, 0)
  const out = new Uint8Array(total)
  let offset = 0
  for (const p of parts) {
    out.set(p, offset)
    offset += p.length
  }
  return out
}

const enc = new TextEncoder()

export async function hashToScalar(domain: string, ...parts: Uint8Array[]): Promise<bigint> {
  const data = concatBytes(enc.encode(domain), ...parts)
  return mod(bytesToBigInt(await sha512(data)))
}

// ---------------------------------------------------------------------------
// TDUN federated mode — independent-domain composition
// ---------------------------------------------------------------------------

export interface DomainUniquenessSignal {
  domain: string
  jurisdiction?: string
  active: boolean
  /** Optional evidence hash / issuer attestation reference (opaque, no PII). */
  proofRef?: string
  fetchedAt?: number
}

export interface FederatedUniquenessResult {
  sufficient: boolean
  independentDomains: number
  jurisdictions: number
  level: 'none' | 'A1' | 'A2' | 'A3'
  reason: string
}

export function pairwiseCommitment(secret: Uint8Array, issuer: string): Promise<Uint8Array> {
  return sha256(concatBytes(enc.encode(`${TDUN_DOMAIN}.pairwise`), enc.encode(issuer), secret))
}

/** Compose independent-domain signals. Policy thresholds belong to verifiers. */
export function composeFederatedUniqueness(
  signals: DomainUniquenessSignal[],
  options: { requiredDomains?: number; requiredJurisdictions?: number } = {},
): FederatedUniquenessResult {
  const requiredDomains = options.requiredDomains ?? 2
  const requiredJurisdictions = options.requiredJurisdictions ?? 2
  const uniqueDomains = new Map<string, DomainUniquenessSignal>()
  for (const signal of signals) {
    if (!signal.active) continue
    if (!uniqueDomains.has(signal.domain)) uniqueDomains.set(signal.domain, signal)
  }
  const domains = uniqueDomains.size
  const jurisdictions = new Set(
    [...uniqueDomains.values()].map((s) => s.jurisdiction).filter((j): j is string => Boolean(j)),
  ).size
  if (domains === 0) {
    return { sufficient: false, independentDomains: 0, jurisdictions: 0, level: 'none', reason: 'No active domain uniqueness signals.' }
  }
  if (domains >= requiredDomains && jurisdictions >= requiredJurisdictions) {
    return { sufficient: true, independentDomains: domains, jurisdictions, level: 'A3', reason: `${domains} independent domains across ${jurisdictions} jurisdictions.` }
  }
  if (domains >= requiredDomains) {
    return { sufficient: true, independentDomains: domains, jurisdictions, level: 'A2', reason: `${domains} independent domains (jurisdiction spread not met).` }
  }
  return { sufficient: false, independentDomains: domains, jurisdictions, level: 'A1', reason: `Only ${domains}/${requiredDomains} independent domains.` }
}

// ---------------------------------------------------------------------------
// TDUN threshold mode — OPRF (2HashDH) + threshold Ed25519
// ---------------------------------------------------------------------------

function evalPolynomial(coefficients: bigint[], x: bigint): bigint {
  // coefficients[0] is the secret f(0)
  let result = 0n
  for (let i = coefficients.length - 1; i >= 0; i--) {
    result = mod(result * x + coefficients[i], ED25519_ORDER)
  }
  return result
}

function lagrangeAtZero(ids: number[], ownId: number): bigint {
  let numerator = 1n
  let denominator = 1n
  for (const id of ids) {
    if (id === ownId) continue
    numerator = mod(numerator * BigInt(-id), ED25519_ORDER)
    denominator = mod(denominator * BigInt(ownId - id), ED25519_ORDER)
  }
  return mod(numerator * modInv(denominator, ED25519_ORDER), ED25519_ORDER)
}

/** Recover the shared secret f(0) from at least `threshold` distinct Shamir shares. */
export function recoverSecret(shares: ShamirShare[], threshold: number): bigint {
  if (threshold < 1) throw new Error('Invalid threshold')
  const unique = new Map<number, ShamirShare>()
  for (const share of shares) {
    if (unique.has(share.id)) throw new Error(`Duplicate share id ${share.id}`)
    unique.set(share.id, share)
  }
  if (unique.size < threshold) throw new Error('Below threshold')
  const used = [...unique.values()].slice(0, threshold)
  const ids = used.map((share) => share.id)
  let secret = 0n
  for (const share of used) {
    secret = mod(secret + share.share * lagrangeAtZero(ids, share.id))
  }
  return secret
}

export interface ShamirShare {
  id: number
  share: bigint
}

export interface ShamirSetup {
  threshold: number
  shares: ShamirShare[]
  publicKey: Uint8Array
}

export function splitSecret(secret: bigint, threshold: number, count: number, coefficients?: bigint[]): ShamirSetup {
  if (threshold < 1 || threshold > count) throw new Error('Invalid threshold')
  const coeffs: bigint[] = [mod(secret)]
  for (let i = 1; i < threshold; i++) {
    coeffs.push(coefficients?.[i - 1] ?? mod(bytesToBigInt(crypto.getRandomValues(new Uint8Array(32)))))
  }
  const shares: ShamirShare[] = []
  for (let id = 1; id <= count; id++) {
    shares.push({ id, share: evalPolynomial(coeffs, BigInt(id)) })
  }
  const publicKey = ristretto255.Point.BASE.multiply(mod(secret)).toBytes()
  return { threshold, shares, publicKey }
}

export interface DleqProof {
  commitment: Uint8Array // B_i = B * share
  baseShare: Uint8Array // G_i = G * share
  c: bigint
  s: bigint
}

type RPoint = ReturnType<typeof ristretto255.Point.fromBytes>

function pointFromBytes(bytes: Uint8Array): RPoint {
  return ristretto255.Point.fromBytes(bytes)
}

async function dleqChallenge(
  B: Uint8Array,
  B_i: Uint8Array,
  G_i: Uint8Array,
  T1: Uint8Array,
  T2: Uint8Array,
): Promise<bigint> {
  const G = ristretto255.Point.BASE.toBytes()
  return hashToScalar(
    `${TDUN_DOMAIN}.dleq`,
    B,
    G,
    G_i,
    B_i,
    T1,
    T2,
  )
}

export async function verifyDleqProof(BBytes: Uint8Array, proof: DleqProof): Promise<boolean> {
  try {
    const B = pointFromBytes(BBytes)
    const B_i = pointFromBytes(proof.commitment)
    const G_i = pointFromBytes(proof.baseShare)
    const G = ristretto255.Point.BASE
    const expectedT1 = B.multiply(proof.s).add(B_i.multiply(proof.c).negate())
    const expectedT2 = G.multiply(proof.s).add(G_i.multiply(proof.c).negate())
    const c = await dleqChallenge(
      BBytes,
      proof.commitment,
      proof.baseShare,
      expectedT1.toBytes(),
      expectedT2.toBytes(),
    )
    return c === proof.c
  } catch {
    return false
  }
}

export interface ThresholdOprfInput {
  /** OPRF node setup shares (holder never sees node shares in a real deploy). */
  setup: ShamirSetup
  /** Selected node ids (must be >= threshold). */
  selectedIds: number[]
  /** Holder's secret input bytes (never sent unblinded to nodes). */
  input: Uint8Array
  /** Deterministic blinding scalar for test vectors; random by default. */
  blinding?: bigint
}

export interface OprfNodeResponse {
  id: number
  proof: DleqProof
}

export interface ThresholdOprfResult {
  blinded: Uint8Array
  responses: OprfNodeResponse[]
  /** y = H(input)^secret raw ristretto encoding before final hash. */
  rawOutput: Uint8Array
  /** Final PRF bytes = SHA-256(domain || y). */
  output: Uint8Array
}

/**
 * Holder-side blind + node evaluation + DLEQ proof verification + unblind.
 * In a real deployment node evaluation happens on separate servers/processes;
 * this reference keeps the same algebra in one call for deterministic tests.
 */
export async function thresholdOprf(
  input: ThresholdOprfInput,
): Promise<ThresholdOprfResult> {
  const { setup, input: msg } = input
  if (input.selectedIds.length < setup.threshold) throw new Error('Below threshold')
  const selected = input.selectedIds.map((id) => {
    const share = setup.shares.find((s) => s.id === id)
    if (!share) throw new Error(`Unknown node ${id}`)
    return share
  })
  const r = mod(input.blinding ?? bytesToBigInt(crypto.getRandomValues(new Uint8Array(32))))
  if (r === 0n) throw new Error('Blinding scalar must be non-zero')
  const H = ristretto255_hasher.hashToCurve(msg) as unknown as { multiply(scalar: bigint): RPoint }
  const B = H.multiply(r)
  const BBytes = B.toBytes()
  const G = ristretto255.Point.BASE

  const responses: OprfNodeResponse[] = []
  for (const node of selected) {
    // Node computes B_i = B * share_i and proves log_B(B_i) == log_G(G_i).
    const B_i = B.multiply(node.share)
    const G_i = G.multiply(node.share)
    const t = mod(bytesToBigInt(crypto.getRandomValues(new Uint8Array(32))))
    const T1 = B.multiply(t)
    const T2 = G.multiply(t)
    const B_i_bytes = B_i.toBytes()
    const G_i_bytes = G_i.toBytes()
    const c = await dleqChallenge(BBytes, B_i_bytes, G_i_bytes, T1.toBytes(), T2.toBytes())
    const s = mod(t + c * node.share)
    responses.push({ id: node.id, proof: { commitment: B_i_bytes, baseShare: G_i_bytes, c, s } })
  }

  // Holder verifies every DLEQ proof before combining shares.
  for (const response of responses) {
    if (!(await verifyDleqProof(BBytes, response.proof))) {
      throw new Error(`Dleq proof failed for node ${response.id}`)
    }
  }

  const ids = responses.map((r) => r.id)
  let combined = pointFromBytes(responses[0].proof.commitment).multiply(
    lagrangeAtZero(ids, responses[0].id),
  )
  for (let i = 1; i < responses.length; i++) {
    combined = combined.add(
      pointFromBytes(responses[i].proof.commitment).multiply(lagrangeAtZero(ids, responses[i].id)),
    )
  }
  const raw = combined.multiply(modInv(r))
  const output = await sha256(concatBytes(enc.encode(`${TDUN_DOMAIN}.oprf`), raw.toBytes()))
  return {
    blinded: BBytes,
    responses,
    rawOutput: raw.toBytes(),
    output,
  }
}

/** Verify an OPRF result against an expected input hash? Used by tests/verifiers. */
export function verifyOprfOutput(result: ThresholdOprfResult, expected: Uint8Array): boolean {
  if (result.output.length !== expected.length) return false
  let diff = 0
  for (let i = 0; i < expected.length; i++) diff |= result.output[i] ^ expected[i]
  return diff === 0
}

// --- Threshold Ed25519 (Shamir shares + two-round FROST-style) -------------

export interface ThresholdSignSetup {
  threshold: number
  shares: ShamirShare[]
  /** Compressed Ed25519 public key (matches ed25519.verify). */
  publicKey: Uint8Array
}

export function splitSigningKey(secret: bigint, threshold: number, count: number, coefficients?: bigint[]): ThresholdSignSetup {
  if (threshold < 1 || threshold > count) throw new Error('Invalid threshold')
  const coeffs: bigint[] = [mod(secret)]
  for (let i = 1; i < threshold; i++) {
    coeffs.push(coefficients?.[i - 1] ?? mod(bytesToBigInt(crypto.getRandomValues(new Uint8Array(32)))))
  }
  const shares: ShamirShare[] = []
  for (let id = 1; id <= count; id++) shares.push({ id, share: evalPolynomial(coeffs, BigInt(id)) })
  const publicKey = ed25519.Point.BASE.multiply(mod(secret)).toBytes()
  return { threshold, shares, publicKey }
}

export interface ThresholdSignature {
  signature: Uint8Array // 64-byte Ed25519 signature
  nonceCommitments: Uint8Array[]
}

export async function thresholdSign(
  setup: ThresholdSignSetup,
  signerIds: number[],
  message: Uint8Array,
  nonces?: bigint[],
): Promise<ThresholdSignature> {
  if (signerIds.length < setup.threshold) throw new Error('Below threshold')
  const signers = signerIds.map((id) => {
    const share = setup.shares.find((s) => s.id === id)
    if (!share) throw new Error(`Unknown signer ${id}`)
    return share
  })
  const nonceScalars = signers.map(
    (_, i) => mod(nonces?.[i] ?? bytesToBigInt(crypto.getRandomValues(new Uint8Array(32)))),
  )
  const R_i = nonceScalars.map((r) => ed25519.Point.BASE.multiply(r))
  const nonceCommitments = R_i.map((p) => p.toBytes())
  let R = R_i[0]
  for (let i = 1; i < R_i.length; i++) R = R.add(R_i[i])
  const RBytes = R.toBytes()
  const challenge = mod(
    bytesToBigIntLE(await sha512(concatBytes(RBytes, setup.publicKey, message))),
  )
  let s = 0n
  for (let i = 0; i < signers.length; i++) {
    const lambda = lagrangeAtZero(signerIds, signers[i].id)
    s = mod(s + nonceScalars[i] + challenge * signers[i].share * lambda)
  }
  const signature = concatBytes(RBytes, bigIntToBytes32LE(s))
  return { signature, nonceCommitments }
}

export function verifyThresholdSignature(
  publicKey: Uint8Array,
  message: Uint8Array,
  signature: Uint8Array,
): boolean {
  try {
    return ed25519.verify(signature, message, publicKey)
  } catch {
    return false
  }
}

// ---------------------------------------------------------------------------
// Holder secret, document dedup, scoped nullifier (RFC-006 §1.B.5–§1.B.7)
// ---------------------------------------------------------------------------

/** Minimum entropy-bearing input length for each K contribution. */
export const MIN_HOLDER_ENTROPY_BYTES = 16
export const HOLDER_SECRET_DOMAIN = `${TDUN_DOMAIN}.holder-secret`
export const DOCUMENT_DEDUP_DOMAIN = `${TDUN_DOMAIN}.document`

/**
 * Derive holder secret K from a chip/document secret plus holder randomness.
 * Never use the MRZ or public chip fields alone: both inputs must carry at
 * least 16 bytes of high-entropy material. The result stays in the vault.
 */
export async function deriveHolderSecret(
  chipSecret: Uint8Array,
  holderRandomness: Uint8Array,
): Promise<Uint8Array> {
  if (chipSecret.length < MIN_HOLDER_ENTROPY_BYTES || holderRandomness.length < MIN_HOLDER_ENTROPY_BYTES) {
    throw new Error('Holder secret requires high-entropy chip secret and holder randomness.')
  }
  return sha256(concatBytes(enc.encode(HOLDER_SECRET_DOMAIN), chipSecret, holderRandomness))
}

/** x = H(TDUN_DOMAIN || "personhood" || K): deterministic non-biometric OPRF input. */
export async function tdunUniquenessInput(holderSecret: Uint8Array): Promise<Uint8Array> {
  if (holderSecret.length !== 32) throw new Error('Holder secret must be 32 bytes.')
  return sha256(concatBytes(enc.encode(TDUN_DOMAIN), enc.encode('personhood'), holderSecret))
}

/** N_s = H(y || scope): scoped nullifier from the threshold OPRF output y. */
export async function scopedNullifier(oprfOutput: Uint8Array, scope: string): Promise<Uint8Array> {
  if (oprfOutput.length < 16 || scope.length === 0) {
    throw new Error('Scoped nullifier requires OPRF output and a non-empty scope.')
  }
  return sha256(concatBytes(oprfOutput, enc.encode(scope)))
}

/**
 * Document-level dedup key = H("terra.tdun.document" || H(SOD signature)).
 * The same physical document presented through two issuer domains yields the
 * same SOD signature, hence the same key. The key is a correlation handle:
 * never publish it raw on-chain; use it inside a dedup set / OPRF input.
 */
export async function documentDedupKey(sodSignature: Uint8Array): Promise<Uint8Array> {
  if (sodSignature.length === 0) throw new Error('SOD signature required.')
  return sha256(concatBytes(enc.encode(DOCUMENT_DEDUP_DOMAIN), await sha256(sodSignature)))
}

export interface ResidualSybilMultiplier {
  multiplier: number
  note: string
}

/**
 * Honest residual bound for cross-document duplicates: each independent
 * document/issuer credential a person can obtain can mint a separate nullifier.
 * MHE graphs, issuer face-match and verifier thresholds reduce but cannot
 * cryptographically eliminate this multiplier.
 */
export function residualSybilMultiplier(independentDocumentsPerPerson: number): ResidualSybilMultiplier {
  if (!Number.isFinite(independentDocumentsPerPerson) || independentDocumentsPerPerson < 1) {
    throw new Error('Independent document count must be at least 1.')
  }
  const multiplier = Math.floor(independentDocumentsPerPerson)
  return {
    multiplier,
    note: `${multiplier} independent document credential(s) per person can each mint a scoped identity; publish this residual and rely on MHE graphs, issuer face-match and verifier thresholds.`,
  }
}

/** Deterministic secret scalar from a hex seed (for test vectors only). */
export function scalarFromSeed(seed: string): bigint {
  return mod(bytesToBigInt(hexToBytes(seed)))
}
