import { useParams } from 'react-router-dom'
import { Link } from 'react-router-dom'

export default function BuildingPublicPage() {
  const { id } = useParams<{ id?: string }>()

  return (
    <div className="p-6">
      <h1 className="text-2xl font-bold mb-4">
        {id ? `Building ${id}` : 'Building Details'}
      </h1>
      <p className="text-gray-600">
        Building proof card, 3D model, evidence, and rights
      </p>
      <Link className="mt-4 inline-block px-4 py-2 rounded-md text-sm font-medium text-primary-600 hover:bg-primary-100 transition-colors" to="/">
        ← Go home
      </Link>
    </div>
  )
}