import type { TranslationKey } from './locale'

// Protocol advancement summary — compact module table used by the public
// progress widget. Status reflects end-to-end capability verified against the
// `dev` source tree (handler + IDL + integration tests where applicable); a
// Rust fn existing is NOT enough for "implemented".

export type StatusLevel = 'implemented' | 'partial' | 'experimental' | 'planned'
export type StatusTrack = 'protocol' | 'infra' | 'frontend'

export interface StatusModule {
  id: string
  name: string
  track: StatusTrack
  status: StatusLevel
}

export const STATUS_META: Record<StatusLevel, { labelKey: TranslationKey; badge: string }> = {
  implemented: { labelKey: 'stImplemented', badge: 'lab-badge-ok' },
  partial: { labelKey: 'stPartial', badge: 'lab-badge-warn' },
  experimental: { labelKey: 'stExperimental', badge: 'lab-badge-info' },
  planned: { labelKey: 'stPlanned', badge: 'lab-badge-mut' },
}

export const TRACK_META: Record<StatusTrack, { labelKey: TranslationKey; hintKey: TranslationKey }> = {
  protocol: { labelKey: 'trackProtocol', hintKey: 'trackProtocolHint' },
  infra: { labelKey: 'trackInfra', hintKey: 'trackInfraHint' },
  frontend: { labelKey: 'trackFrontend', hintKey: 'trackFrontendHint' },
}

export const STATUS_LEVELS: StatusLevel[] = ['implemented', 'partial', 'experimental', 'planned']
export const STATUS_TRACKS: StatusTrack[] = ['protocol', 'infra', 'frontend']

export const STATUS_MODULES: StatusModule[] = [
  { id: 'parcel-registry', name: 'Parcel registry & ownership', track: 'protocol', status: 'implemented' },
  { id: 'rights', name: 'Rights lifecycle', track: 'protocol', status: 'implemented' },
  { id: 'identity', name: 'Identity program', track: 'protocol', status: 'implemented' },
  { id: 'world-registry', name: 'World / jurisdiction registry', track: 'protocol', status: 'partial' },
  { id: 'validator-registry', name: 'Validator registry & governance', track: 'protocol', status: 'implemented' },
  { id: 'validator-profile', name: 'Validator profile & capability', track: 'protocol', status: 'partial' },
  { id: 'routing', name: 'Validator routing', track: 'protocol', status: 'implemented' },
  { id: 'verification-tasks', name: 'Verification tasks', track: 'protocol', status: 'implemented' },
  { id: 'task-economics', name: 'Task economics & escrow rewards', track: 'protocol', status: 'implemented' },
  { id: 'claims-observations', name: 'Claims, observations & attestations', track: 'protocol', status: 'implemented' },
  { id: 'evidence-manifest', name: 'Evidence manifests (RFC-013)', track: 'protocol', status: 'partial' },
  { id: 'quorum', name: 'Geometry & claim quorum', track: 'protocol', status: 'implemented' },
  { id: 'disputes', name: 'Disputes & judgment', track: 'protocol', status: 'implemented' },
  { id: 'escrow', name: 'Escrow', track: 'protocol', status: 'implemented' },
  { id: 'cross-border', name: 'Cross-border identity & verification', track: 'protocol', status: 'implemented' },
  { id: 'fraud-governance', name: 'Fraud governance', track: 'protocol', status: 'implemented' },
  { id: 'staking', name: 'Staking & slashing', track: 'protocol', status: 'partial' },
  { id: 'device-identity', name: 'Device identity', track: 'protocol', status: 'partial' },
  { id: 'vault', name: 'Evidence vault & shard rotation', track: 'protocol', status: 'partial' },
  { id: 'recovery', name: 'Recovery & quorum health', track: 'protocol', status: 'implemented' },
  { id: 'spatial-versions', name: 'Spatial registry & geometry versions', track: 'protocol', status: 'implemented' },
  { id: 'spatial-pipeline', name: 'Spatial intelligence pipeline', track: 'protocol', status: 'planned' },
  { id: 'subdivision', name: 'Subdivision & amalgamation', track: 'protocol', status: 'implemented' },
  { id: 'zk', name: 'ZK ownership proofs', track: 'protocol', status: 'experimental' },
  { id: 'api-rest', name: 'REST API (Axum + PostGIS)', track: 'infra', status: 'partial' },
  { id: 'event-stream', name: 'Event stream / indexer', track: 'infra', status: 'planned' },
  { id: 'demo-engine', name: 'Demo scenario engine', track: 'infra', status: 'implemented' },
  { id: 'devnet-e2e', name: 'Full devnet end-to-end loop', track: 'infra', status: 'experimental' },
  { id: 'globe', name: 'Globe (3D + 2D fallback)', track: 'frontend', status: 'implemented' },
  { id: 'wallet-parcels', name: 'Wallet & real parcel I/O', track: 'frontend', status: 'partial' },
  { id: 'transactions-ui', name: 'Transaction observability', track: 'frontend', status: 'partial' },
  { id: 'lab-geometry', name: 'Lab — Geometry Vault & land view', track: 'frontend', status: 'implemented' },
  { id: 'lab-verification', name: 'Lab — Verification pipeline', track: 'frontend', status: 'implemented' },
  { id: 'lab-crossborder', name: 'Lab — Cross-border gate', track: 'frontend', status: 'implemented' },
  { id: 'parcel-panel', name: 'Parcel intelligence panel (B2)', track: 'frontend', status: 'partial' },
  { id: 'network-page', name: 'Validator network page (B3)', track: 'frontend', status: 'partial' },
  { id: 'activity-feed', name: 'Live network activity (B4)', track: 'frontend', status: 'partial' },
  { id: 'demo-scenarios-ui', name: 'Demo scenario runner & protocol playground (B5–B7)', track: 'frontend', status: 'implemented' },
  { id: 'protocol-status', name: 'Protocol advancement summary (B10)', track: 'frontend', status: 'implemented' },
]

export function statusCounts(modules: StatusModule[] = STATUS_MODULES): Record<StatusLevel, number> {
  const counts: Record<StatusLevel, number> = { implemented: 0, partial: 0, experimental: 0, planned: 0 }
  for (const m of modules) counts[m.status] += 1
  return counts
}
