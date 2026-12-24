import { Link } from 'react-router-dom'
import { DEMO_PARCELS, DEMO_BUILDINGS } from '../lib/demoData'

export default function AllAssetsPage() {
  return (
    <div style={{ padding: 24 }}>
      <h1>All Parcels & Assets</h1>
      <h2>Parcels ({DEMO_PARCELS.length})</h2>
      <ul>
        {DEMO_PARCELS.map((p) => (
          <li key={p.id}>
            <Link to={`/parcel/${p.id}`}>{p.name}</Link> — {p.status}
          </li>
        ))}
      </ul>
      <h2>Buildings ({DEMO_BUILDINGS.length})</h2>
      <ul>
        {DEMO_BUILDINGS.map((b: any) => (
          <li key={b.id ?? b.osm_id}>
            <Link to={`/building/${b.id ?? b.osm_id}`}>{b.name ?? 'Building'}</Link>
          </li>
        ))}
      </ul>
    </div>
  )
}
