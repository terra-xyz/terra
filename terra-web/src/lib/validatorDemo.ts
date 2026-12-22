// Deterministic demo dataset for /network — there is no /validators API route
// yet (listed PLANNED on /status), so the page ships with a fixed, seeded
// network: same 9 validators + 4 tasks every load. Field codes mirror
// validator_profile.rs exactly (tier / availability / capability levels).
// Wallet strings are illustrative base58 labels, NOT real pubkeys.

import type { Presence } from './routingSim'

export interface DemoValidator {
  id: string
  wallet: string
  name: string
  country: string // ISO alpha-2
  countryName: string
  /** Assigned by build-network-geo.mjs from presence → admin-1 polygon. */
  subJurisdictionCode?: string
  subJurisdictionName?: string
  subJurisdictionCentroid?: [number, number]
  tier: number
  reputation: number // bps 0..10000
  availability: number
  capabilities: Record<number, number> // capability_code → level
  presence: Presence | null
  stakeSol: number
  tasksCompleted: number
  accuracyBps: number
}

/** Demo blockhash/slot for route_seed — fixed, so every load reroutes identically. */
export const DEMO_BLOCKHASH = 'TerraDemoBlockhash9f4c2e7a1b8d5'
export const DEMO_INITIAL_SLOT = 12_345
