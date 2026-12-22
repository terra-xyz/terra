import { useState } from 'react'
import { Link } from 'react-router-dom'

export default function BuildingCreatePage() {
  const [name, setName] = useState('')

  return (
    <div className="st-page">
      <header className="land-head">
        <h1 className="land-title">Create Building Asset</h1>
        <p className="text-xs text-muted">Parcel-linked or standalone SpatialAsset creation</p>
      </header>
      <div className="dm-panel">
        <label className="text-xs text-muted">Name</label>
        <input className="dm-input" value={name} onChange={(e) => setName(e.target.value)} />
        <p className="text-xs text-muted mt-2">
          Supports parcel-linked (USAGE/EASEMENT rights) and standalone buildings.
          Transfer and fractional prep available after creation.
        </p>
      </div>
      <Link className="btn btn-secondary px-3 py-1.5" to="/atlas">← Atlas</Link>
    </div>
  )
}
