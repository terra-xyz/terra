// Illustrative demo geography for /network. Country limits are simplified
// polygons for the routing-network visualisation — never cadastral limits.
// Live jurisdictions come from the API; these backing shapes let the map show
// where a registered jurisdiction sits when its country is represented.

export type JurisdictionProtocolStatus = 'signed' | 'unsigned'

export interface DemoJurisdiction {
  code: string
  name: string
  region: string
  capital: string
  cities: Array<{ name: string; lon: number; lat: number }>
  /** [minLon, minLat, maxLon, maxLat] */
  bounds: [number, number, number, number]
  /** Simplified illustrative territory rings (lon, lat). */
  rings: Array<Array<[number, number]>>
  status: JurisdictionProtocolStatus
  authorityOrg: string
  registryMode: 'peer-consensus' | 'bootstrap' | 'external'
}

export const JURISDICTION_STATUS_LABEL: Record<JurisdictionProtocolStatus, string> = {
  signed: 'Signed into protocol',
  unsigned: 'Not signed',
}

export const ACTIVITY_KINDS = [
  { id: 'survey', label: 'Survey / observation', color: '#0ea5e9' },
  { id: 'evidence', label: 'Evidence manifest', color: '#8b5cf6' },
  { id: 'review', label: 'Validator review', color: '#3b82f6' },
  { id: 'attestation', label: 'Attestation', color: '#14b8a6' },
  { id: 'transfer', label: 'Rights transfer', color: '#f59e0b' },
] as const

export function activityForValidator(tasksCompleted: number, accuracyBps: number) {
  const quality = Math.max(0.6, Math.min(1.15, accuracyBps / 10_000))
  return {
    survey: Math.max(3, Math.round(tasksCompleted * 0.3 * quality)),
    evidence: Math.max(2, Math.round(tasksCompleted * 0.23 * quality)),
    review: Math.max(1, Math.round(tasksCompleted * 0.14 * quality)),
    attestation: Math.max(1, Math.round(tasksCompleted * 0.19 * quality)),
    transfer: Math.max(1, Math.round(tasksCompleted * 0.1 * quality)),
  }
}
