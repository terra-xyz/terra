// Explicit live/demo data mode helpers shared by the store and map pages.
//
// Live mode shows only records returned by the off-chain API. Demo mode shows
// bundled illustrative records and locally-created demo parcels; it never
// writes to the API or chain. There is no silent fallback between the two.
import type { OffChainParcel } from './api'

export type DataMode = 'live' | 'demo' | 'demo-open'

export const DEFAULT_DATA_MODE: DataMode = 'live'

export function parseDataMode(value: string | null | undefined): DataMode {
  return value === 'demo' ? 'demo' : value === 'demo-open' ? 'demo-open' : DEFAULT_DATA_MODE
}

/** First list wins on duplicate ids (locals are prepended, so they stay on top). */
export function mergeParcels(locals: OffChainParcel[], rest: OffChainParcel[]): OffChainParcel[] {
  const seen = new Set<string>()
  const out: OffChainParcel[] = []
  for (const p of [...locals, ...rest]) {
    if (seen.has(p.id)) continue
    seen.add(p.id)
    out.push(p)
  }
  return out
}

export function parcelsForMode(
  mode: DataMode,
  locals: OffChainParcel[],
  live: OffChainParcel[],
  demo: OffChainParcel[],
): OffChainParcel[] {
  return mode === 'demo' ? mergeParcels(locals, demo) : live
}

/** Routes explicitly linked to demo content force full Demo data mode. */
export function isDemoRoute(pathname: string, search = ''): boolean {
  if (pathname === '/demo') return true
  if (pathname.startsWith('/story/demo-')) return true
  return new URLSearchParams(search).get('demo') === '1'
}
