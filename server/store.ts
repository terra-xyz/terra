import { createHash, randomUUID } from 'node:crypto'
import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs'
import { join, resolve, sep } from 'node:path'

export interface LocalParcel {
  id: string
  name: string
  holder: string
  status: string
  geometry: string | null
  area_m2: number | null
  created_at: string
  updated_at: string
  onchain_id?: string | null
}

export interface LocalDispute {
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

export interface LocalEscrow {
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

export interface LocalIdentity {
  id: string
  identity_hash: string
  primary_admin: string
  recovery: string
  parcel_count: number
  wallet_count: number
  created_at: string
  pq_keyset_root: string
  pq_keyset_epoch: number
  display_name?: string | null
  national_id?: string | null
  phone?: string | null
}

export interface LocalOfflineSyncRow {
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

export interface LocalStoryRecord {
  id: string
  story_type: string
  title: string
  description: string
  author_wallet?: string | null
  duration_s: number
  created_at: string
  updated_at: string
  definition: Record<string, unknown>
}

export interface LocalStoryExport {
  id: string
  story_id: string
  aspect: string
  width: number
  height: number
  fps: number
  duration_s: number
  status: string
  progress: number
  error: string | null
  created_at: string
  updated_at: string
}

export interface LocalPilotZone {
  id: string
  name: string
  description: string | null
  geometry: string | null
  created_at: string
}

export interface LocalActivityItem {
  id: string
  kind: string
  summary: string
  at: number
  source: string
}

export interface LocalStoreData {
  parcels: LocalParcel[]
  disputes: LocalDispute[]
  escrows: LocalEscrow[]
  identities: LocalIdentity[]
  successions: Record<string, unknown>[]
  offlineSync: LocalOfflineSyncRow[]
  stories: LocalStoryRecord[]
  storyExports: LocalStoryExport[]
  pilotZones: LocalPilotZone[]
  assets: Record<string, unknown>[]
  vaults: Record<string, unknown>[]
  accessLogs: Record<string, unknown>[]
  registries: Record<string, unknown>[]
  jurisdictions: Record<string, unknown>[]
  bindings: Record<string, unknown>[]
  subdivisions: Record<string, unknown>[]
  amalgamations: Record<string, unknown>[]
  stakePools: Record<string, unknown>[]
  validatorStakes: Record<string, unknown>[]
  slashingReports: Record<string, unknown>[]
  zoneSets: Record<string, unknown>[]
  ownershipRoots: Record<string, unknown>[]
  nullifiers: Record<string, unknown>[]
  activity: LocalActivityItem[]
}

const DATA_DIR = resolve(process.cwd(), 'data')
const DB_FILE = join(DATA_DIR, 'terra-local-db.json')

function emptyStore(): LocalStoreData {
  return {
    parcels: [],
    disputes: [],
    escrows: [],
    identities: [],
    successions: [],
    offlineSync: [],
    stories: [],
    storyExports: [],
    pilotZones: [],
    assets: [],
    vaults: [],
    accessLogs: [],
    registries: [],
    jurisdictions: [],
    bindings: [],
    subdivisions: [],
    amalgamations: [],
    stakePools: [],
    validatorStakes: [],
    slashingReports: [],
    zoneSets: [],
    ownershipRoots: [],
    nullifiers: [],
    activity: [],
  }
}

export function sha256Hex(input: string | Buffer): string {
  return createHash('sha256').update(input).digest('hex')
}

export function newId(): string {
  return randomUUID()
}

export function estimateGeoJsonAreaM2(geometry: unknown): number | null {
  if (!geometry || typeof geometry !== 'object') return null
  const g = geometry as { type?: unknown; coordinates?: unknown }
  if (g.type !== 'Polygon' || !Array.isArray(g.coordinates) || !Array.isArray(g.coordinates[0])) {
    return null
  }
  const ring = g.coordinates[0] as unknown[]
  if (ring.length < 4) return null
  const pts: [number, number][] = []
  for (const p of ring) {
    if (!Array.isArray(p) || p.length < 2) return null
    const lon = Number(p[0])
    const lat = Number(p[1])
    if (!Number.isFinite(lon) || !Number.isFinite(lat)) return null
    pts.push([lon, lat])
  }
  const meanLat = pts.reduce((acc, [, lat]) => acc + lat, 0) / pts.length
  const metersPerDegLat = 111_320
  const metersPerDegLon = metersPerDegLat * Math.cos((meanLat * Math.PI) / 180)
  let sum = 0
  for (let i = 0; i < pts.length - 1; i++) {
    const x1 = pts[i][0] * metersPerDegLon
    const y1 = pts[i][1] * metersPerDegLat
    const x2 = pts[i + 1][0] * metersPerDegLon
    const y2 = pts[i + 1][1] * metersPerDegLat
    sum += x1 * y2 - x2 * y1
  }
  return Math.round(Math.abs(sum) * 0.5)
}

class LocalStore {
  data: LocalStoreData

  constructor() {
    this.data = this.load()
  }

  private load(): LocalStoreData {
    try {
      if (!existsSync(DB_FILE)) return emptyStore()
      const raw = readFileSync(DB_FILE, 'utf8')
      const parsed = JSON.parse(raw) as Record<string, unknown>
      const base = emptyStore()
      if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return base
      for (const key of Object.keys(base) as Array<keyof LocalStoreData>) {
        const value = parsed[key]
        if (Array.isArray(value)) {
          ;(base as Record<keyof LocalStoreData, unknown>)[key] = value
        }
      }
      return base
    } catch {
      return emptyStore()
    }
  }

  save(): void {
    try {
      if (!existsSync(DATA_DIR)) mkdirSync(DATA_DIR, { recursive: true, mode: 0o700 })
      const target = resolve(DB_FILE)
      if (!target.startsWith(DATA_DIR + sep)) return
      const tmp = `${target}.tmp`
      writeFileSync(tmp, JSON.stringify(this.data, null, 2), { encoding: 'utf8', mode: 0o600 })
      renameSync(tmp, target)
    } catch {
      // Keep running in memory if the container filesystem is read-only.
    }
  }

  recordActivity(kind: string, summary: string, idPrefix: string): void {
    this.data.activity.unshift({
      id: `${idPrefix}:${newId().slice(0, 8)}`,
      kind,
      summary,
      at: Date.now(),
      source: 'local-preview',
    })
    if (this.data.activity.length > 200) {
      this.data.activity.length = 200
    }
  }
}

export const store = new LocalStore()
