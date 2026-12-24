import { useEffect, useState } from 'react'
import { Link } from 'react-router-dom'
import { ShieldCheck, Wallet } from 'lucide-react'
import { api, type AssetRecord } from '../lib/api'
import { shortAddress } from '../lib/claims'
import { useLocale } from '../lib/locale'

type LookupState =
  | { status: 'loading' }
  | { status: 'missing' }
  | { status: 'error' }
  | { status: 'ready'; asset: AssetRecord }

/**
 * Displays who owns a building/structure asset identified by its OSM id.
 * Asset ownership is independent from land/parcel ownership, so this is the
 * authoritative owner display for map-click and building detail views.
 */
export default function AssetOwnership({ osmId }: { osmId: number }) {
  const { t } = useLocale()
  const [state, setState] = useState<LookupState>({ status: 'loading' })

  useEffect(() => {
    let cancelled = false
    api
      .getAssetByOsm(osmId)
      .then((asset) => {
        if (!cancelled) setState({ status: 'ready', asset })
      })
      .catch((err: unknown) => {
        if (cancelled) return
        const message = err instanceof Error ? err.message : ''
        setState({ status: message.startsWith('404') ? 'missing' : 'error' })
      })
    return () => {
      cancelled = true
    }
  }, [osmId])

  if (state.status === 'loading') {
    return <p className="text-[11px] text-muted">{t('assetLoading')}</p>
  }
  if (state.status === 'error') {
    return <p className="text-[11px] text-muted">{t('assetUnavailable')}</p>
  }
  if (state.status === 'missing') {
    return (
      <div className="space-y-1 text-[11px] text-muted">
        <p>{t('assetNotRegistered')}</p>
        <p>{t('assetOwnershipNote')}</p>
        <Link
          to={`/building/create?osm_id=${osmId}`}
          className="inline-block font-medium text-emerald-700 hover:underline"
        >
          {t('assetRegisterCta')} →
        </Link>
      </div>
    )
  }

  const { asset } = state
  const protectedCount = Number(asset.metadata?.owners_protected_count ?? 0)
  const restricted = asset.metadata?.owners_disclosure === 'restricted'

  return (
    <div className="space-y-2 text-[12px]">
      <div className="flex items-center gap-1.5 text-muted">
        <ShieldCheck size={13} className="text-emerald-700" />
        <span className="font-medium">{t('assetOwnership')}</span>
      </div>
      <p className="text-[11px] text-muted">{t('assetOwnershipNote')}</p>
      {restricted ? (
        <>
          <p className="text-[11px] text-muted">{t('assetProtected')}</p>
          {protectedCount > 0 && (
            <p className="text-[11px] text-muted">{t('assetHiddenOwners', { n: protectedCount })}</p>
          )}
        </>
      ) : (
        <>
          {asset.name && asset.name !== 'redacted' && (
            <p className="font-medium text-slate-900">{asset.name}</p>
          )}
          {asset.owners.length > 0 && (
            <ul className="space-y-1">
              {asset.owners.map((owner) => (
                <li key={`${owner.owner}-${owner.role}`} className="flex items-center justify-between gap-2">
                  <span className="flex min-w-0 items-center gap-1.5">
                    <Wallet size={12} className="shrink-0 text-slate-500" />
                    <code className="truncate font-mono text-[11px]">
                      {owner.owner === '[redacted]'
                        ? t('assetProtected')
                        : shortAddress(owner.owner, 6, 4)}
                    </code>
                  </span>
                  <span className="shrink-0 text-[10px] text-muted">
                    {owner.role} · {t('assetShareBps', { bps: owner.share_bps })}
                  </span>
                </li>
              ))}
            </ul>
          )}
          {protectedCount > 0 && (
            <p className="text-[11px] text-muted">{t('assetHiddenOwners', { n: protectedCount })}</p>
          )}
        </>
      )}
    </div>
  )
}
