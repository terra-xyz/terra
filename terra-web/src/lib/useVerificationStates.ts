// Live + demo verification-state hook.
//
// Live mode derives state from chain records: Claim accounts are read from
// terra_registry, then each matching parcel's ClaimBundle (EvidenceManifest /
// EvidenceArtifact, observations, legacy attestations and ClaimReview
// approvals) is read back. Reviews are counted only when they are approvals
// (decision 0) from distinct wallets that are not the claim submitter, and the
// green validator-verified state requires the required quorum (min 2).
//
// Demo mode derives deterministic fixture states from the demo dataset and
// labels them as demo fixtures in every summary.
import { useEffect, useState } from 'react'
import type { OffChainParcel, VerificationState } from './api'
import { connection } from './wallet'
import { fetchClaimBundle, fetchClaims } from './claims'
import {
  buildVerificationStatesMap,
  demoStateForIndex,
  demoVerificationSummary,
  deriveFromClaimBundle,
  externalObservationSummary,
  parcelGeometryKey,
  type ParcelVerificationSummary,
} from './verificationState'

export interface VerificationStateData {
  /** Styling map keyed by geometry-version hash (never parcel id). */
  verificationStates: Record<string, VerificationState>
  /** Summaries keyed by off-chain parcel id. */
  summaries: Record<string, ParcelVerificationSummary>
  /** Summaries keyed by Claim account address (for public/claim views). */
  claimSummaries: Record<string, ParcelVerificationSummary>
  loading: boolean
}

export function useVerificationStates(
  parcels: OffChainParcel[],
  demoMode: boolean,
  openDataMode = false,
): VerificationStateData {
  const [verificationStates, setVerificationStates] = useState<Record<string, VerificationState>>({})
  const [summaries, setSummaries] = useState<Record<string, ParcelVerificationSummary>>({})
  const [claimSummaries, setClaimSummaries] = useState<Record<string, ParcelVerificationSummary>>({})
  const [loading, setLoading] = useState(false)
  useEffect(() => {
    let cancelled = false
    queueMicrotask(() => {
      if (cancelled) return
      const currentParcels = parcels
      if (openDataMode) {
        const states = buildVerificationStatesMap(currentParcels, () => 'observed')
        const nextSummaries: Record<string, ParcelVerificationSummary> = {}
        for (const parcel of currentParcels) {
          const meta = parcel as OffChainParcel & {
            __source?: string
            __evidence?: { sourceId?: string; retrievedAt?: string }
          }
          nextSummaries[parcel.id] = externalObservationSummary(parcel, {
            sourceId: meta.__evidence?.sourceId ?? meta.__source,
            retrievedAt: meta.__evidence?.retrievedAt,
          })
        }
        setVerificationStates(states)
        setSummaries(nextSummaries)
        setClaimSummaries({})
        setLoading(false)
        return
      }
      if (demoMode) {
        const states = buildVerificationStatesMap(currentParcels, (_parcel, index) =>
          demoStateForIndex(index),
        )
        const nextSummaries: Record<string, ParcelVerificationSummary> = {}
        currentParcels.forEach((parcel, index) => {
          nextSummaries[parcel.id] = demoVerificationSummary(demoStateForIndex(index), {
            geometryVersion: 0,
            claimAddress: parcel.onchain_id ?? parcel.id,
          })
        })
        setVerificationStates(states)
        setSummaries(nextSummaries)
        setClaimSummaries({})
        setLoading(false)
        return
      }
      if (currentParcels.length === 0) {
        setVerificationStates({})
        setSummaries({})
        setClaimSummaries({})
        setLoading(false)
        return
      }
      setLoading(true)
      void (async () => {
        try {
          const claims = await fetchClaims(connection)
          if (cancelled) return
          // Match claims to visible parcels via the Parcel PDA. Only claims
          // that actually map to a parcel on this map need a full bundle.
          const parcelByPda = new Map<string, OffChainParcel>()
          for (const parcel of currentParcels) {
            if (parcel.onchain_id) parcelByPda.set(parcel.onchain_id, parcel)
          }
          const matched = claims.filter((claim) => parcelByPda.has(claim.parcel))
          const bundles = await Promise.all(
            matched.map(async (claim) => ({
              claim,
              bundle: await fetchClaimBundle(connection, claim.address).catch(() => null),
            })),
          )
          if (cancelled) return
          const nextStates: Record<string, VerificationState> = {}
          const nextSummaries: Record<string, ParcelVerificationSummary> = {}
          const nextClaimSummaries: Record<string, ParcelVerificationSummary> = {}
          for (const { claim, bundle } of bundles) {
            if (!bundle) continue
            const { summary } = deriveFromClaimBundle(bundle)
            const linkedSummary = { ...summary, claimAddress: claim.address }
            nextClaimSummaries[claim.address] = linkedSummary
            const parcel = parcelByPda.get(claim.parcel)
            if (!parcel) continue
            const key = parcelGeometryKey(parcel)
            if (!key) continue
            nextStates[key] = linkedSummary.state
            nextSummaries[parcel.id] = linkedSummary
          }
          setVerificationStates(nextStates)
          setSummaries(nextSummaries)
          setClaimSummaries(nextClaimSummaries)
        } catch {
          if (cancelled) return
          setVerificationStates({})
          setSummaries({})
          setClaimSummaries({})
        } finally {
          if (!cancelled) setLoading(false)
        }
      })()
    })
    return () => {
      cancelled = true
    }
  }, [parcels, demoMode, openDataMode])

  return { verificationStates, summaries, claimSummaries, loading }
}

export function summaryForParcel(
  summaries: Record<string, ParcelVerificationSummary>,
  parcel: OffChainParcel | null | undefined,
): ParcelVerificationSummary | null {
  if (!parcel) return null
  return summaries[parcel.id] ?? null
}
