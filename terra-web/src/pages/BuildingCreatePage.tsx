import { useEffect, useMemo, useState } from 'react'
import { Link, useSearchParams } from 'react-router-dom'
import { Loader2, Plus, CheckCircle2, AlertTriangle, Trash2 } from 'lucide-react'
import { useWallet } from '../lib/wallet'
import { api, type AssetOwner, type AssetRecord } from '../lib/api'
import type { WalletRequestSigner } from '../lib/signedRequest'
import { useLocale, type TranslationKey } from '../lib/locale'
import { useAppStore } from '../store/appStore'
import { classifyOsmBuildingKind } from '../lib/openData/sessionAssets'

const ASSET_TYPES: { value: AssetRecord['asset_type']; key: TranslationKey }[] = [
  { value: 'building', key: 'assetTypeBuilding' },
  { value: 'house', key: 'assetTypeHouse' },
  { value: 'structure', key: 'assetTypeStructure' },
  { value: 'infrastructure', key: 'assetTypeInfrastructure' },
  { value: 'other', key: 'assetTypeOther' },
]

const ROLES: AssetOwner['role'][] = ['owner', 'co-owner', 'manager', 'beneficiary']

export default function BuildingCreatePage() {
  const { publicKey, signMessage } = useWallet()
  const { t } = useLocale()
  const [searchParams] = useSearchParams()
  const initialOsm = searchParams.get('osm_id') ?? ''
  const initialParcel = searchParams.get('parcel_id') ?? ''
  const dataMode = useAppStore((s) => s.dataMode)
  const openDataBuildings = useAppStore((s) => s.openDataBuildings)

  const prefilledBuilding = useMemo(() => {
    if (!initialOsm) return null
    const numeric = Number(initialOsm)
    if (!Number.isFinite(numeric)) return null
    return openDataBuildings.find((b) => b.osm_id === numeric) ?? null
  }, [initialOsm, openDataBuildings])

  const [name, setName] = useState(() => prefilledBuilding?.name ?? '')
  const [assetType, setAssetType] = useState<AssetRecord['asset_type']>(() =>
    prefilledBuilding ? (classifyOsmBuildingKind(prefilledBuilding.building_part || prefilledBuilding.building) as AssetRecord['asset_type']) : 'building',
  )
  const [description, setDescription] = useState('')
  const [parcelId, setParcelId] = useState(initialParcel)
  const [osmId, setOsmId] = useState(initialOsm)

  useEffect(() => {
    if (dataMode === 'demo-open' && initialOsm && !prefilledBuilding) {
      const numeric = Number(initialOsm)
      if (Number.isFinite(numeric) && numeric > 0) {
        void import('../lib/openData/sessionAssets').then(({ ensureOpenDataBuildingById }) =>
          ensureOpenDataBuildingById(numeric),
        )
      }
    }
  }, [dataMode, initialOsm, prefilledBuilding])

  useEffect(() => {
    if (!prefilledBuilding) return
    /* eslint-disable react-hooks/set-state-in-effect -- prefill form fields from the open-data record once it resolves */
    setName((prev) => prev || prefilledBuilding.name || `Building #${prefilledBuilding.osm_id}`)
    const kind = classifyOsmBuildingKind(prefilledBuilding.building_part || prefilledBuilding.building)
    if (kind !== 'land') setAssetType(kind)
    /* eslint-enable react-hooks/set-state-in-effect */
  }, [prefilledBuilding])
  const [owners, setOwners] = useState<AssetOwner[]>([])
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [created, setCreated] = useState<AssetRecord | null>(null)

  const wallet = publicKey?.toBase58() ?? ''
  // Until the user edits the owner list, the connected wallet is the sole
  // owner (100% = 10,000 bps). No effect/setState needed.
  const effectiveOwners = useMemo<AssetOwner[]>(() => {
    if (owners.length > 0) return owners
    if (!wallet) return []
    return [{ owner: wallet, share_bps: 10_000, role: 'owner' }]
  }, [owners, wallet])

  const setOwner = (index: number, patch: Partial<AssetOwner>) => {
    const base = effectiveOwners.map((o) => ({ ...o }))
    base[index] = { ...base[index], ...patch }
    setOwners(base)
  }

  const addOwner = () => {
    setOwners([...effectiveOwners.map((o) => ({ ...o })), { owner: '', share_bps: 0, role: 'co-owner' }])
  }

  const removeOwner = (index: number) => {
    setOwners(effectiveOwners.filter((_, i) => i !== index).map((o) => ({ ...o })))
  }

  const shareTotal = effectiveOwners.reduce((sum, o) => sum + (Number.isFinite(o.share_bps) ? o.share_bps : 0), 0)

  const submit = async () => {
    setError(null)
    setCreated(null)
    if (!publicKey || !signMessage) {
      setError(t('assetConnectingWallet'))
      return
    }
    if (!name.trim()) {
      setError(t('assetName'))
      return
    }
    if (
      effectiveOwners.length === 0 ||
      effectiveOwners.some((o) => !o.owner.trim() || !ROLES.includes(o.role)) ||
      shareTotal > 10_000 ||
      effectiveOwners.some((o) => o.share_bps < 0 || o.share_bps > 10_000)
    ) {
      setError(t('assetInvalidOwners'))
      return
    }
    setLoading(true)
    try {
      const signer: WalletRequestSigner = {
        wallet: wallet,
        signMessage,
      }
      const parsedOsm = osmId.trim() ? Number(osmId.trim()) : null
      if (parsedOsm !== null && !Number.isFinite(parsedOsm)) {
        throw new Error(t('assetInvalidOwners'))
      }
      const createdAsset = await api.createAsset(
        {
          name: name.trim(),
          asset_type: assetType,
          description: description.trim(),
          osm_id: parsedOsm,
          parcel_id: parcelId.trim() || null,
          owners: effectiveOwners.map((o) => ({
            owner: o.owner.trim(),
            share_bps: Math.round(o.share_bps),
            role: o.role,
          })),
        },
        signer,
      )
      setCreated(createdAsset)
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Failed to register asset')
    } finally {
      setLoading(false)
    }
  }

  return (
    <div className="st-page">
      <header className="land-head">
        <h1 className="land-title">{t('assetCreateTitle')}</h1>
        <p className="text-xs text-muted">{t('assetCreateSubtitle')}</p>
      </header>
      <div className="dm-panel">
        <div className="st-form">
          <label className="st-label">{t('assetName')}</label>
          <input className="text-input" value={name} onChange={(e) => setName(e.target.value)} placeholder={t('assetName')} />

          <label className="st-label">{t('assetTypeLabel')}</label>
          <select
            className="text-input"
            value={assetType}
            onChange={(e) => setAssetType(e.target.value as AssetRecord['asset_type'])}
          >
            {ASSET_TYPES.map((opt) => (
              <option key={opt.value} value={opt.value}>
                {t(opt.key)}
              </option>
            ))}
          </select>

          <label className="st-label">{t('assetDescription')}</label>
          <textarea
            className="text-input"
            rows={2}
            value={description}
            onChange={(e) => setDescription(e.target.value)}
            placeholder={t('assetDescription')}
          />

          <label className="st-label">{t('assetOsmId')}</label>
          <input className="text-input" value={osmId} onChange={(e) => setOsmId(e.target.value)} placeholder="OSM id" />

          <label className="st-label">{t('assetParcelContext')}</label>
          <input
            className="text-input"
            value={parcelId}
            onChange={(e) => setParcelId(e.target.value)}
            placeholder={t('assetParcelContext')}
          />
          <p className="text-[11px] text-muted">{t('assetOwnershipNote')}</p>

          <div className="mt-2 flex items-center justify-between gap-2">
            <label className="st-label mb-0">{t('assetOwners')}</label>
            <button type="button" className="btn btn-secondary px-2 py-1 text-xs" onClick={addOwner}>
              <Plus size={12} /> {t('assetAddOwner')}
            </button>
          </div>
          <p className="text-[11px] text-muted">{t('assetOwnersHelp')}</p>
          {effectiveOwners.map((owner, index) => (
            <div key={index} className="flex flex-wrap items-end gap-1.5">
              <div className="min-w-[180px] flex-1">
                <label className="st-label">{t('assetOwnerWallet')}</label>
                <input
                  className="text-input font-mono text-xs"
                  value={owner.owner}
                  onChange={(e) => setOwner(index, { owner: e.target.value })}
                  placeholder="Solana wallet"
                  disabled={index === 0 && owners.length === 0 && !!wallet}
                />
              </div>
              <div className="w-24">
                <label className="st-label">{t('assetOwnerShare')}</label>
                <input
                  className="text-input"
                  type="number"
                  min={0}
                  max={10000}
                  step={100}
                  value={owner.share_bps}
                  onChange={(e) => setOwner(index, { share_bps: Number(e.target.value) })}
                />
              </div>
              <div className="w-28">
                <label className="st-label">{t('assetOwnerRole')}</label>
                <select
                  className="text-input"
                  value={owner.role}
                  onChange={(e) => setOwner(index, { role: e.target.value as AssetOwner['role'] })}
                >
                  {ROLES.map((role) => (
                    <option key={role} value={role}>
                      {role}
                    </option>
                  ))}
                </select>
              </div>
              {effectiveOwners.length > 1 && (
                <button
                  type="button"
                  className="btn btn-ghost p-1.5"
                  onClick={() => removeOwner(index)}
                  title={t('assetRemove')}
                  aria-label={t('assetRemove')}
                >
                  <Trash2 size={14} />
                </button>
              )}
            </div>
          ))}
          <p className={`text-[11px] ${shareTotal > 10_000 ? 'text-red-500' : 'text-muted'}`}>
            {shareTotal} / 10000 bps
          </p>
        </div>

        <div className="mt-3 flex flex-wrap items-center gap-2">
          <button
            className="btn btn-primary px-3 py-1.5"
            onClick={submit}
            disabled={loading || !wallet || !name.trim()}
          >
            {loading ? <Loader2 size={14} className="spin" /> : <Plus size={14} />} {t('assetCreateAction')}
          </button>
          {!wallet && <span className="text-xs text-muted">{t('assetConnectingWallet')}</span>}
          <Link className="btn btn-secondary px-3 py-1.5" to="/buildings">
            ← {t('back')}
          </Link>
        </div>
        {error && (
          <div className="mt-2 flex items-start gap-1.5 text-xs text-red-400">
            <AlertTriangle size={13} className="mt-0.5 shrink-0" /> {error}
          </div>
        )}
        {created && (
          <div className="mt-2 space-y-1 text-xs text-green-500">
            <div className="flex items-center gap-1.5">
              <CheckCircle2 size={13} /> {t('assetCreated', { id: created.id })}
            </div>
            <div className="flex flex-wrap gap-2">
              {created.osm_id != null && (
                <Link className="font-medium underline" to={`/building/${created.osm_id}`}>
                  {t('assetOwnership')} →
                </Link>
              )}
              <Link className="font-medium underline" to="/buildings">
                {t('hubBuildings')} →
              </Link>
            </div>
          </div>
        )}
      </div>
    </div>
  )
}
